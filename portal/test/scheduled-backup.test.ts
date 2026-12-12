import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryStore } from "../src/storage.js";
import { resetAll, seedTenant, startServer } from "./helpers.js";

type Api = Awaited<ReturnType<typeof startServer>>;
const OK = "Bearer good-scheduler-token-0123456789";
let api: Api, store: MemoryStore;
const call = (auth?: string) => fetch(`${api.base}/api/internal/backup-all`, { method: "POST", headers: auth ? { authorization: auth } : {} });

beforeAll(async () => {
  await resetAll(); await seedTenant("tB1"); await seedTenant("tB2");
  store = new MemoryStore();
  api = await startServer({ store, backupCaller: async h => h === OK });
});
afterAll(async () => { await api?.close?.(); });

describe("scheduled backup (Cloud Scheduler trigger)", () => {
  it("refuses callers that are not the one allowed service account, and writes nothing", async () => {
    for (const h of [undefined, "Bearer other-token-0123456789abcdef", "Basic abc"]) expect((await call(h)).status).toBe(403);
    expect(await store.list("backup", "")).toEqual([]);
  });
  it("backs up every tenant and the accounts file for the allowed caller", async () => {
    const r = await call(OK);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ tenants: 2, failedTenants: 0, accounts: true });
    const keys = await store.list("backup", "");
    expect(keys.filter(k => k.startsWith("tB1/")).length).toBe(1);
    expect(keys.filter(k => k.startsWith("tB2/")).length).toBe(1);
    expect(keys.some(k => k.startsWith("_accounts/"))).toBe(true);
  });
  it("reports failure (500) when a backup cannot be written, but still tries the rest", async () => {
    const broken = new MemoryStore(); const put = broken.put.bind(broken);
    broken.put = async (z, p, ...rest) => { if (p.startsWith("tB1/")) throw new Error("boom"); return put(z, p, ...rest); };
    const api2 = await startServer({ store: broken, backupCaller: async h => h === OK });
    const r = await fetch(`${api2.base}/api/internal/backup-all`, { method: "POST", headers: { authorization: OK } });
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ tenants: 1, failedTenants: 1, accounts: true });
    await api2.close?.();
  });
  it("does not exist unless configured", async () => {
    const api3 = await startServer({ store: new MemoryStore() });
    const r = await fetch(`${api3.base}/api/internal/backup-all`, { method: "POST", headers: { authorization: OK } });
    expect(r.status).not.toBe(200);
    await api3.close?.();
  });
});
