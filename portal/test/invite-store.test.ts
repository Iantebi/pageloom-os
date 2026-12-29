import { describe, expect, it } from "vitest";
// @ts-expect-error plain browser module
import { clearInvite, loadInvite } from "../public/invite-store.js";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }; };
const TOK = "A".repeat(43);

describe("invitation kept across refresh", () => {
  it("reads the token from the link, remembers it, and still returns it after a refresh (no ?invite) or in a new tab", () => {
    const s = mem();
    expect(loadInvite(`?invite=${TOK}`, s)).toBe(TOK);
    expect(loadInvite("", s)).toBe(TOK);
  });
  it("a final answer clears it; nothing else is stored; malformed tokens are ignored", () => {
    const s = mem(); loadInvite(`?invite=${TOK}`, s); clearInvite(s);
    expect(loadInvite("", s)).toBeNull(); expect(s.m.size).toBe(0);
    expect(loadInvite("?invite=short", s)).toBeNull(); expect(loadInvite("?invite=<script>", s)).toBeNull(); expect(s.m.size).toBe(0);
  });
  it("a broken storage never breaks sign-in: the token from the link still works", () => {
    const bad = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); }, removeItem: () => { throw new Error("x"); } };
    expect(loadInvite(`?invite=${TOK}`, bad)).toBe(TOK); expect(loadInvite("", bad)).toBeNull(); expect(() => clearInvite(bad)).not.toThrow();
  });
});
