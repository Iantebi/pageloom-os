import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain browser modules, no type declarations
import { isTransient, redeemInvitation } from "../public/claim.js";
// @ts-expect-error plain browser module
import { passwordProblems } from "../public/password-policy.js";

const pub = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");
const httpErr = (status: number | undefined, code = "X") => Object.assign(new Error(code), { status, code });
const noWait = async () => {};

describe("redeeming an invitation: refresh first, retry only temporary failures", () => {
  it("refreshes the sign-in token before every attempt and claims once on success", async () => {
    const calls: string[] = [];
    const r = await redeemInvitation({ refresh: async () => { calls.push("refresh"); }, claim: async () => { calls.push("claim"); }, sleep: noWait });
    expect(r).toEqual({ state: "claimed" }); expect(calls).toEqual(["refresh", "claim"]);
  });
  it("a temporary failure (network, 5xx, 429) is retried and the invitation is not lost", async () => {
    let n = 0;
    const r = await redeemInvitation({ refresh: async () => {}, claim: async () => { if (++n < 3) throw httpErr(503, "UNAVAILABLE"); }, sleep: noWait });
    expect(r).toEqual({ state: "claimed" }); expect(n).toBe(3);
    const net = await redeemInvitation({ refresh: async () => { throw new TypeError("network"); }, claim: async () => {}, sleep: noWait });
    expect(net).toEqual({ state: "retry" });                                // still failing after all attempts: keep the token, offer a retry
    expect(isTransient(httpErr(500))).toBe(true); expect(isTransient(httpErr(429))).toBe(true); expect(isTransient(httpErr(undefined))).toBe(true);
  });
  it("a final answer (invalid, expired, other e-mail, used) is NOT retried and uses the token up", async () => {
    let n = 0;
    for (const status of [400, 403, 404, 409]) {
      const r = await redeemInvitation({ refresh: async () => {}, claim: async () => { n++; throw httpErr(status, "INVALID_INVITATION"); }, sleep: noWait });
      expect(r).toEqual({ state: "rejected", code: "INVALID_INVITATION" });
    }
    expect(n).toBe(4);                                                      // exactly one attempt each: no hammering, no oracle
  });
  it("a session that ended (UNAUTH) is passed up, never swallowed", async () => {
    await expect(redeemInvitation({ refresh: async () => {}, claim: async () => { throw new Error("UNAUTH"); }, sleep: noWait })).rejects.toThrow("UNAUTH");
  });
  it("the app keeps the token on a temporary failure and drops it only on a final answer", () => {
    const app = pub("app.js");
    expect(app).toMatch(/redeemInvitation\(\{ claim: \(\) => api\("POST", "\/api\/invitations\/claim"/);
    expect(app).toContain('if (r.state === "retry") { renderLoadFailed(); return; }');
    expect(app).toMatch(/if \(r\.state === "rejected"\) claimErr = r\.code;\s*inviteToken = null;/);
    expect(pub("auth-client.js")).toContain("getIdToken(true)");
  });
});

describe("sign-up password rules (match the production policy)", () => {
  it("lists exactly what is missing", () => {
    expect(passwordProblems("")).toEqual(["len", "lower", "upper", "digit"]);
    expect(passwordProblems("abcdefghijkl")).toEqual(["upper", "digit"]);
    expect(passwordProblems("ABCDEFGHIJKL1")).toEqual(["lower"]);
    expect(passwordProblems("Abcdefgh1")).toEqual(["len"]);
    expect(passwordProblems("Abcdefghijk1")).toEqual([]);
    expect(passwordProblems(undefined)).toEqual(["len", "lower", "upper", "digit"]);
  });
  it("the form shows the rules up front, blocks a weak password with a clear message and never sends it", () => {
    const app = pub("app.js"), i = pub("i18n.js");
    expect(app).toContain('id: "suRules"'); expect(app).toContain('if (paint(true).length) { err.replaceChildren(banner("error", t("passwordTooWeak")))');
    expect(app).toContain("auth/password-does-not-meet-requirements");
    for (const k of ["pwRule_len", "pwRule_lower", "pwRule_upper", "pwRule_digit", "passwordTooWeak"]) expect((i.match(new RegExp(`${k}:`, "g")) ?? []).length, k).toBe(2); // Hebrew and English
  });
});
