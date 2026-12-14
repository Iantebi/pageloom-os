import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Consent evidence guard: the wording next to the form's checkbox is pinned to the version label the form sends with every enquiry.
 * Changing the wording without bumping CONSENT_VERSION (or the reverse) fails here, so stored versions always say which wording was shown.
 * Pure file checks: no emulators needed.
 */
const read = (f: string) => readFileSync(new URL(`../templates/dear-ra-mona/${f}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const WORDING_BY_VERSION: Record<string, string> = {
  "dear-form-1": "אני מאשרת שהפרטים שאמלא יישמרו לצורך מענה לפנייה בלבד.",
};

describe("consent wording and version evidence", () => {
  const version = /CONSENT_VERSION = "([^"]+)"/.exec(read("form.js"))?.[1] ?? "";
  it("the version the form sends has a pinned wording, and the build shows exactly that wording next to a required, unticked checkbox", () => {
    expect(WORDING_BY_VERSION[version], `no pinned wording for version ${version}; add it when the wording changes`).toBeTruthy();
    const build = read("build.mjs");
    expect(build).toContain(`<span>${WORDING_BY_VERSION[version]} <span aria-hidden=\\"true\\">*</span></span>`);
    const input = /<input id=\\"dear-consent\\"[^>]*>/.exec(build)?.[0] ?? "";
    expect(input).toContain("required"); expect(input).not.toContain("checked");
  });
  it("the form refuses to send without an explicit tick and always includes the version label", () => {
    const js = read("form.js");
    expect(js).toContain("v.consent !== true");
    expect(js).toContain("consentVersion: CONSENT_VERSION");
  });
});
