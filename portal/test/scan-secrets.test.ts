import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { scanDir, scanText } from "../scripts/scan-secrets.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

describe("CI secret scanner", () => {
  it("flags realistic credentials (fixtures are assembled at runtime so this file stays clean)", () => {
    const fixtures: [string, string][] = [
      ["-----BEGIN " + "PRIVATE KEY-----", "private key block"],
      ["const k = '" + "AIza" + "A".repeat(35) + "'", "Google API key"],
      ["ghp_" + "a1".repeat(20), "GitHub token"],
      ["AKIA" + "ABCDEFGHIJKLMNOP", "AWS access key"],
      ['const password = "' + "x9".repeat(8) + '"', "hard-coded password"],
      ['{"private_key_id": "' + "ab12".repeat(10) + '"}', "service-account JSON"],
    ];
    for (const [text, rule] of fixtures) expect(scanText(text).map(f => f.rule)).toContain(rule);
  });
  it("allows ordinary code and the emulator-only demo passwords", () => {
    expect(scanText("const x = await auth.verifyIdToken(token);\nconst port = 8787;")).toEqual([]);
    expect(scanText('password: "Dummy-pass-123!"')).toEqual([]);
  });
  it("the portal tree itself is clean, and the CI template is pinned and secret-free", () => {
    expect(scanDir(root)).toEqual([]);
    const ci = readFileSync(new URL("../ci/portal-ci.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n"); // normalise: a Windows (CRLF) checkout must pass too
    for (const line of ci.split("\n").filter(l => /uses:/.test(l))) expect(line).toMatch(/@[0-9a-f]{40}/); // every action pinned by SHA
    expect(ci).toContain("permissions:\n  contents: read"); expect(ci).not.toMatch(/secrets\./);
  });
});
