import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { APPROVAL_STATEMENTS, approvalDigest } from "../src/feedback.js";

const record = [{ number: 1, siteVersion: "v1", itemCount: 2, itemsHash: "abc", completedAt: "2026-01-01T00:00:00.000Z" }];

describe("approval digest", () => {
  it("version 1 records keep the original formula, so older approvals still verify", () => {
    const legacy = createHash("sha256").update(JSON.stringify({ t: "tA", s: "main", record, statementVersion: "1" })).digest("hex");
    expect(approvalDigest("tA", "main", record, "1")).toBe(legacy);
  });
  it("version 2 covers the exact statement text and every other field", () => {
    const d = approvalDigest("tA", "main", record, "2");
    expect(d).toMatch(/^[0-9a-f]{64}$/);
    expect(d).not.toBe(approvalDigest("tA", "main", record, "1"));
    expect(approvalDigest("tB", "main", record, "2")).not.toBe(d);
    expect(approvalDigest("tA", "main", [{ ...record[0], itemsHash: "x" }], "2")).not.toBe(d);
    const withText = createHash("sha256").update(JSON.stringify({ t: "tA", s: "main", record, statementVersion: "2", statement: APPROVAL_STATEMENTS["2"] })).digest("hex");
    expect(d).toBe(withText);
  });
  it("keeps both statement versions available for the export of old records", () => {
    expect(APPROVAL_STATEMENTS["1"].en.length).toBeGreaterThan(20);
    expect(APPROVAL_STATEMENTS["2"].en).toContain("does not authorize publishing");
  });
});
