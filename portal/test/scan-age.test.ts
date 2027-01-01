// Pure rules for scanner signature freshness (build gate and daily check).
import { describe, expect, it } from "vitest";
import { ageDaysFromTags, assertFreshAtBuild, checkServing, dateStamp, parseClamdSignatureDate } from "../deploy/scan-age.mjs";

const now = new Date("2027-01-10T07:00:00Z");

describe("scanner signature age", () => {
  it("reads the loaded database date from clamd VERSION", () => {
    const d = parseClamdSignatureDate("ClamAV 1.0.9/27863/Thu Dec 31 08:23:43 2026\0");
    expect(d.toISOString()).toBe("2026-12-31T08:23:43.000Z");
    expect(dateStamp(d)).toBe("20261231");
  });
  it("fails closed when clamd reports no database date", () => {
    expect(() => parseClamdSignatureDate("ClamAV 1.0.9")).toThrow();
    expect(() => parseClamdSignatureDate("ClamAV 1.0.9/27863/garbage")).toThrow();
  });
  it("accepts a database up to 48 hours old at build time only", () => {
    expect(() => assertFreshAtBuild(new Date("2027-01-08T08:00:00Z"), now)).not.toThrow();
    expect(() => assertFreshAtBuild(new Date("2027-01-08T06:00:00Z"), now)).toThrow();
  });
  it("uses the newest sig tag, in both the old and the new tag shape", () => {
    expect(ageDaysFromTags("rev sig-20261231", now)).toBe(10);
    expect(ageDaysFromTags("rev weekly,sig-20261231,sig-20270109-ab12cd34", now)).toBe(1);
    expect(ageDaysFromTags("rev p5-1", now)).toBeNull();
    expect(ageDaysFromTags("", now)).toBeNull();
  });
  it("passes at 8 days and fails at 9, on unknown date, and with nothing serving", () => {
    expect(checkServing(["r sig-20270102"], now).ok).toBe(true);
    expect(checkServing(["r sig-20270101"], now).ok).toBe(false);
    expect(checkServing(["a sig-20270109", "b p5-1"], now).ok).toBe(false);
    expect(checkServing([], now).ok).toBe(false);
  });
});
