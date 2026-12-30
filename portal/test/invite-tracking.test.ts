import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeUser, resetAll, seedTenant, startServer } from "./helpers.js";
import { db } from "../src/firebase.js";

/** Synthetic data only: creation, manual send, opening and registration are separate facts. */
let api: Awaited<ReturnType<typeof startServer>>, owner: { token: string }, client: { token: string };
beforeAll(async () => {
  await resetAll(); await seedTenant("tn", { status: "active" }); await seedTenant("tm", { status: "active" });
  owner = await makeUser("owner1", { role: "owner", tenantIds: [] }); client = await makeUser("c1", { role: "client", tenantIds: ["tn"] }); api = await startServer();
});
afterAll(async () => { await api.close(); });
const rows = async (t = "tn") => (await api.call(owner.token, "GET", `/api/tenants/${t}/invitations`)).body.data;
const opened = (token: string) => api.call(undefined as never, "POST", "/api/invitations/opened", { token });

describe("invitation tracking", () => {
  let token: string, id: string;
  it("a new invitation is created but neither sent nor opened", async () => {
    token = (await api.call(owner.token, "POST", "/api/tenants/tn/invitations", { email: "t@example.test" })).body.data.token;
    const [r] = await rows(); id = r.id;
    expect(r).toMatchObject({ status: "pending", sentAt: null, openedAt: null, acceptedAt: null }); expect(r.createdAt).toBeTruthy();
    expect(JSON.stringify(r)).not.toContain(token);
  });
  it("opening is recorded once, and an unknown link gets the same answer", async () => {
    expect((await opened(token)).status).toBe(204); const first = (await rows())[0].openedAt; expect(first).toBeTruthy();
    expect((await opened(token)).status).toBe(204); expect((await rows())[0].openedAt).toBe(first);
    expect((await opened("x".repeat(43))).status).toBe(204); expect((await db.collection("invitations").get()).size).toBe(1);
    expect((await rows())[0].sentAt).toBeNull(); // opening never implies the owner recorded a send
  });
  it("only the owner records a send; it cannot be overwritten, duplicated or applied to another tenant", async () => {
    const url = `/api/tenants/tn/invitations/${id}/sent`;
    expect((await api.call(client.token, "POST", url, { channel: "whatsapp" })).status).toBeGreaterThanOrEqual(403);
    expect((await api.call(client.token, "GET", "/api/tenants/tn/invitations")).status).toBeGreaterThanOrEqual(403);
    expect((await api.call(owner.token, "POST", `/api/tenants/tm/invitations/${id}/sent`, { channel: "sms" })).status).toBe(400);
    expect((await api.call(owner.token, "POST", url, { channel: "pigeon" })).status).toBe(400);
    const a = (await api.call(owner.token, "POST", url, { channel: "whatsapp" })).body.data;
    const b = (await api.call(owner.token, "POST", url, { channel: "email" })).body.data;
    expect(b).toEqual(a); expect((await rows())[0]).toMatchObject({ sentChannel: "whatsapp", sentAt: a.sentAt });
    expect(await rows("tm")).toEqual([]);
  });
});
