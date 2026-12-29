import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeUser, PROJECT, resetAll, seedTenant, startServer } from "./helpers.js";
import { db } from "../src/firebase.js";

/** Synthetic data only: a replacement invitation for an existing client record never creates a second tenant, member or account. */
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST!;
const idt = (op: string, body: unknown) => fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:${op}?key=fake`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, json: (await r.json()) as any }));
const oob = async (email: string, type: string) => {
  const j = (await (await fetch(`http://${authHost}/emulator/v1/projects/${PROJECT}/oobCodes`)).json()) as { oobCodes: { email: string; requestType: string; oobCode: string }[] };
  return j.oobCodes.filter(c => c.email === email && c.requestType === type).map(c => c.oobCode);
};
let api: Awaited<ReturnType<typeof startServer>>, owner: { token: string };
const EMAIL = "replacement-client@example.test", PW = "First-pass-12345!", PW2 = "Second-pass-67890!", BAD = "Wrong-pass-00000!";

beforeAll(async () => { await resetAll(); await seedTenant("tn", { status: "active" }); owner = await makeUser("owner1", { role: "owner", tenantIds: [] }); api = await startServer(); });
afterAll(async () => { await api.close(); });

describe("replacing an invitation", () => {
  let oldT: string, newT: string;
  it("a 30-day invitation is accepted; more than 30 days, fractions and unknown fields are refused", async () => {
    const o = await api.call(owner.token, "POST", "/api/tenants/tn/invitations", { email: EMAIL }); expect(o.status).toBe(201); oldT = o.body.data.token;
    const n = await api.call(owner.token, "POST", "/api/tenants/tn/invitations", { email: EMAIL, ttlDays: 30 }); expect(n.status).toBe(201); newT = n.body.data.token;
    const days = (Date.parse(n.body.data.expiresAt) - Date.now()) / 86_400_000; expect(days).toBeGreaterThan(29.9); expect(days).toBeLessThanOrEqual(30);
    expect((Date.parse(o.body.data.expiresAt) - Date.now()) / 86_400_000).toBeLessThan(7.01);
    for (const bad of [{ ttlDays: 31 }, { ttlDays: 0 }, { ttlDays: 1.5 }, { ttlDays: "30" }, { extra: 1 }]) expect((await api.call(owner.token, "POST", "/api/tenants/tn/invitations", { email: EMAIL, ...bad })).status).toBe(400);
  });
  it("sign-up, verification, claim with the NEW token: exactly one account, one membership, same tenant; the old token is then useless", async () => {
    const s = await idt("signUp", { email: EMAIL, password: PW, returnSecureToken: true }); expect(s.status).toBe(200); const idToken = s.json.idToken;
    expect((await idt("sendOobCode", { requestType: "VERIFY_EMAIL", idToken })).status).toBe(200);
    expect((await idt("update", { oobCode: (await oob(EMAIL, "VERIFY_EMAIL"))[0] })).status).toBe(200);
    const si = await idt("signInWithPassword", { email: EMAIL, password: PW, returnSecureToken: true }); expect(si.status).toBe(200);
    const c = await api.call(si.json.idToken, "POST", "/api/invitations/claim", { token: newT }); expect(c.status).toBe(200);
    expect((await api.call(si.json.idToken, "POST", "/api/invitations/claim", { token: oldT })).status).toBe(400); // other invitation: member exists, nothing changes
    expect((await db.collection("members").get()).docs.filter(d => d.data().role === "client").length).toBe(1);
    expect((await db.collection("tenants").get()).size).toBe(1);
    expect((await db.collection("invitations").get()).docs.filter(d => d.data().status === "accepted").length).toBe(1);
    const lk = await idt("lookup", { idToken: si.json.idToken }); expect(lk.json.users.length).toBe(1);
  });
  it("sign-in with a wrong password fails, the password reset works for the existing account, and the new password signs in", async () => {
    expect((await idt("signInWithPassword", { email: EMAIL, password: BAD, returnSecureToken: true })).status).toBe(400);
    expect((await idt("sendOobCode", { requestType: "PASSWORD_RESET", email: EMAIL })).status).toBe(200);
    const [code] = await oob(EMAIL, "PASSWORD_RESET"); expect(code).toBeTruthy();
    expect((await idt("resetPassword", { oobCode: code, newPassword: PW2 })).status).toBe(200);
    expect((await idt("signInWithPassword", { email: EMAIL, password: PW2, returnSecureToken: true })).status).toBe(200);
  });
});
