import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  it("reads files of any name, and skips binary ones", () => {
    const dir = mkdtempSync(join(tmpdir(), "scan-"));
    try {
      const key = "AIza" + "A".repeat(35);
      for (const name of ["Dockerfile", "server.pem", "noextension"]) writeFileSync(join(dir, name), key);
      writeFileSync(join(dir, "image.png"), Buffer.concat([Buffer.from([0]), Buffer.from(key)]));
      writeFileSync(join(dir, "wide.txt"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(key, "utf16le")])); // PowerShell 5.1 redirection
      expect(scanDir(dir).map(f => f.file).sort()).toEqual(["Dockerfile", "noextension", "server.pem", "wide.txt"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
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
