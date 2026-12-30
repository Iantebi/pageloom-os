import { describe, expect, it, vi } from "vitest";
import { createMailer } from "../src/mailer.js";

/** Delivery behaviour against a fake provider: no network, synthetic address. */
const mail = { to: "ra-test@example.test", subject: "s", text: "https://portal.example.test/x", html: "<p>x</p>" };
const answers = (...list: (number | "network")[]) => {
  const seen: { key: string; body: any }[] = [];
  const fake = (async (_u: string, init: RequestInit) => {
    seen.push({ key: (init.headers as Record<string, string>)["idempotency-key"]!, body: JSON.parse(init.body as string) });
    const a = list[seen.length - 1] ?? 200;
    if (a === "network") throw new Error("offline");
    return new Response(a === 200 ? JSON.stringify({ id: "m1" }) : "", { status: a });
  }) as unknown as typeof fetch;
  return { seen, send: createMailer({ apiKey: "test-key", from: "PageLoom <no-reply@example.test>", fetch: fake, wait: async () => {} }) };
};

describe("mailer", () => {
  it("sends once with the event key", async () => {
    const f = answers();
    expect(await f.send(mail, "round-t-s-1")).toEqual({ ok: true, id: "m1" });
    expect(f.seen).toHaveLength(1); expect(f.seen[0]!.key).toBe("round-t-s-1"); expect(f.seen[0]!.body.to).toEqual([mail.to]);
  });
  it("retries rate limits, server errors and lost connections with the SAME key, so nothing is delivered twice", async () => {
    const f = answers(429, "network", 200);
    expect((await f.send(mail, "k")).ok).toBe(true);
    expect(f.seen.map(s => s.key)).toEqual(["k", "k", "k"]);
  });
  it("gives up without retrying a refusal, and after three failures; the log names neither the address nor the link", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const refused = answers(422), down = answers(500, 500, 500);
    expect(await refused.send(mail, "k")).toEqual({ ok: false, status: 422 }); expect(refused.seen).toHaveLength(1);
    expect(await down.send(mail, "k")).toEqual({ ok: false, status: 500 }); expect(down.seen).toHaveLength(3);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls.join(" ")).not.toMatch(/example\.test|test-key/);
    log.mockRestore();
  });
});
