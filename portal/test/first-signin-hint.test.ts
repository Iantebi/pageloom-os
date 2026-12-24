import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("review button first-sign-in hint", () => {
  const src = readFileSync(new URL("../public/feedback-ui.js", import.meta.url), "utf8");
  it("explains pressing the button again after the first sign-in, in both languages", () => {
    expect(src).toContain("אחרי ההתחברות לאתר, חזרו לכאן ולחצו שוב על הכפתור");
    expect(src).toContain("after you sign in to the site, come back here and press this button again");
  });
});
