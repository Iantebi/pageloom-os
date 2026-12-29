import { describe, expect, it } from "vitest";
// @ts-expect-error plain browser module
import { clearInvite, loadInvite, MAX_AGE_MS } from "../public/invite-store.js";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }; };
const TOK = "A".repeat(43), T0 = 1_800_000_000_000;

describe("invitation kept across refresh", () => {
  it("reads the token from the link, remembers it, and still returns it after a refresh (no ?invite) or in a new tab", () => {
    const s = mem();
    expect(loadInvite(`?invite=${TOK}`, s, T0)).toBe(TOK);
    expect(loadInvite("", s, T0 + 3_600_000)).toBe(TOK);
  });
  it("expires: older than the maximum age (or dated in the future) it is ignored and removed", () => {
    const s = mem(); loadInvite(`?invite=${TOK}`, s, T0);
    expect(loadInvite("", s, T0 + MAX_AGE_MS)).toBe(TOK);
    expect(loadInvite("", s, T0 + MAX_AGE_MS + 1)).toBeNull(); expect(s.m.size).toBe(0);
    loadInvite(`?invite=${TOK}`, s, T0); expect(loadInvite("", s, T0 - 1)).toBeNull(); expect(s.m.size).toBe(0);
  });
  it("a new link replaces an older stored one (the latest invitation wins)", () => {
    const s = mem(); loadInvite(`?invite=${TOK}`, s, T0); const other = "B".repeat(43);
    expect(loadInvite(`?invite=${other}`, s, T0 + 1)).toBe(other); expect(loadInvite("", s, T0 + 2)).toBe(other);
  });
  it("a final answer clears it; nothing else is stored; malformed tokens and foreign values are ignored and removed", () => {
    const s = mem(); loadInvite(`?invite=${TOK}`, s, T0); clearInvite(s);
    expect(loadInvite("", s, T0)).toBeNull(); expect(s.m.size).toBe(0);
    expect(loadInvite("?invite=short", s, T0)).toBeNull(); expect(loadInvite("?invite=<script>", s, T0)).toBeNull(); expect(s.m.size).toBe(0);
    s.m.set("pl_invite", "not json"); expect(loadInvite("", s, T0)).toBeNull(); expect(s.m.size).toBe(0);
    s.m.set("pl_invite", JSON.stringify({ t: "<img src=x onerror=1>", at: T0 })); expect(loadInvite("", s, T0)).toBeNull(); expect(s.m.size).toBe(0);
  });
  it("a broken storage never breaks sign-in: the token from the link still works", () => {
    const bad = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); }, removeItem: () => { throw new Error("x"); } };
    expect(loadInvite(`?invite=${TOK}`, bad, T0)).toBe(TOK); expect(loadInvite("", bad, T0)).toBeNull(); expect(() => clearInvite(bad)).not.toThrow();
  });
});
