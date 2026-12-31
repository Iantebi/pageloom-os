import { describe, expect, it } from "vitest";
import { buildAccountEmail } from "../src/email-templates.js";

const LINK = "https://portal.example.test/auth/action?mode=verifyEmail&oobCode=abc\"<x>";

describe("branded account e-mails", () => {
  it("both kinds in both languages carry PageLoom branding, direction and the link, and no platform names", () => {
    for (const kind of ["verify", "reset", "invite", "roundReceived", "roundForOwner"] as const) for (const lang of ["he", "en"] as const) {
      const m = buildAccountEmail(kind, lang, LINK);
      expect(m.fromName).toBe("PageLoom");
      expect(m.subject).toContain("PageLoom");
      expect(m.html).toContain(`dir="${lang === "he" ? "rtl" : "ltr"}"`);
      expect(m.text).toContain(LINK);
      expect(JSON.stringify(m)).not.toMatch(/base44|firebase|google|%[A-Z_]+%/i);
    }
  });
  it("the link cannot break out of the HTML, and only https is accepted", () => {
    const m = buildAccountEmail("reset", "en", LINK);
    expect(m.html).not.toContain("<x>");
    expect(m.html).toContain("&#34;&#60;x&#62;");
    for (const bad of ["http://portal.example.test/a", "javascript:alert(1)", "not a link"]) expect(() => buildAccountEmail("verify", "he", bad)).toThrow();
  });
});
