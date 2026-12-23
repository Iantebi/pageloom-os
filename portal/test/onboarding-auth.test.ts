import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeUser, PROJECT, resetAll, seedTenant, startServer } from "./helpers.js";

/**
 * Real Firebase Auth emulator, no mocks: the path a new client takes - invitation -> sign-up -> e-mail verification -> sign-in -> claim ->
 * panel access - and the password reset. The emulator never sends mail: it only records the codes (oobCodes), so nothing can reach a real address.
 */
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST!;
const idt = (op: string, body: unknown) => fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:${op}?key=fake`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, json: (await r.json()) as any }));
const oobCodes = async (email: string, requestType: string) => {
  const j = (await (await fetch(`http://${authHost}/emulator/v1/projects/${PROJECT}/oobCodes`)).json()) as { oobCodes: { email: string; requestType: string; oobCode: string }[] };
  return j.oobCodes.filter(c => c.email === email && c.requestType === requestType).map(c => c.oobCode);
};

let api: Awaited<ReturnType<typeof startServer>>;
let owner: { token: string };
const EMAIL = "new-client@example.test", PW1 = "First-pass-12345!", PW2 = "Second-pass-67890!";

beforeAll(async () => {
  await resetAll(); await seedTenant("tn", { status: "active" }); await seedTenant("other", { status: "active" });
  owner = await makeUser("owner1", { role: "owner", tenantIds: [] });
  api = await startServer();
});
afterAll(async () => { await api.close(); });

describe("invited client: sign-up, verification, claim, access", () => {
  let token: string, idToken: string;

  it("the owner invites a dummy client (the raw token is returned once, to be sent by the staff member)", async () => {
    const r = await api.call(owner.token, "POST", "/api/tenants/tn/invitations", { email: EMAIL });
    expect(r.status).toBe(201); token = r.body.data.token; expect(token.length).toBeGreaterThan(30);
  });

  it("sign-up creates an UNVERIFIED account, and an unverified account cannot claim the invitation", async () => {
    const s = await idt("signUp", { email: EMAIL, password: PW1, returnSecureToken: true });
    expect(s.status).toBe(200); idToken = s.json.idToken;
    const c = await api.call(idToken, "POST", "/api/invitations/claim", { token });
    expect(c.status).toBe(400); expect(c.body.error.code).toBe("INVALID_INVITATION");
    expect((await api.call(idToken, "GET", "/api/me")).status).toBe(403); // signed in, but no membership yet: no tenant visible
  });

  it("after verifying the e-mail (code from the emulator), the invited client claims once and sees only their own tenant", async () => {
    expect((await idt("sendOobCode", { requestType: "VERIFY_EMAIL", idToken })).status).toBe(200);
    const [code] = await oobCodes(EMAIL, "VERIFY_EMAIL"); expect(code).toBeTruthy();
    expect((await idt("update", { oobCode: code })).status).toBe(200);
    const signIn = await idt("signInWithPassword", { email: EMAIL, password: PW1, returnSecureToken: true });
    expect(signIn.status).toBe(200); const verified = signIn.json.idToken as string;
    const claim = await api.call(verified, "POST", "/api/invitations/claim", { token });
    expect(claim.status).toBe(200); expect(claim.body.data.tenantId).toBe("tn");
    const me = await api.call(verified, "GET", "/api/me");
    expect(me.status).toBe(200); expect(me.body.data.tenants.map((t: any) => t.id)).toEqual(["tn"]);
    expect((await api.call(verified, "GET", "/api/tenants/other/sites/main/content")).status).toBe(404); // no view of anyone else's tenant
    expect((await api.call(verified, "GET", "/api/tenants/tn/sites/main/content")).status).toBe(200);
    const replay = await api.call(verified, "POST", "/api/invitations/claim", { token }); // same account repeating a claim whose answer was lost
    expect(replay.status).toBe(200); expect(replay.body.data.tenantId).toBe("tn");
  });
});

describe("password reset", () => {
  it("a reset code sets a new password: the old one stops working, the new one reaches the panel", async () => {
    expect((await idt("sendOobCode", { requestType: "PASSWORD_RESET", email: EMAIL })).status).toBe(200);
    const codes = await oobCodes(EMAIL, "PASSWORD_RESET"); const code = codes[codes.length - 1]!; expect(code).toBeTruthy();
    expect((await idt("resetPassword", { oobCode: code, newPassword: PW2 })).status).toBe(200);
    expect((await idt("signInWithPassword", { email: EMAIL, password: PW1, returnSecureToken: true })).status).toBe(400);
    const ok = await idt("signInWithPassword", { email: EMAIL, password: PW2, returnSecureToken: true });
    expect(ok.status).toBe(200);
    expect((await api.call(ok.json.idToken, "GET", "/api/me")).status).toBe(200);
  });

  it("a reset code works only once", async () => {
    const codes = await oobCodes(EMAIL, "PASSWORD_RESET"); const used = codes[codes.length - 1]!;
    expect((await idt("resetPassword", { oobCode: used, newPassword: "Third-pass-24680!" })).status).toBe(400);
  });

  it("a reset for an address that has no account is only recorded by the emulator as an error; the panel itself always shows the same message", async () => {
    // The real service hides this too when e-mail enumeration protection is on (see the readiness note); the SPA swallows the error either way.
    const r = await idt("sendOobCode", { requestType: "PASSWORD_RESET", email: "nobody@example.test" });
    expect([200, 400]).toContain(r.status);
  });
});
