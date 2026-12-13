import { describe, expect, it } from "vitest";
import { base32Decode, totp } from "../live/totp.js";

// RFC 6238 Appendix B, SHA-1 test vectors (secret = ASCII "12345678901234567890"; the 8-digit codes truncate to the 6-digit ones)
const secret = Buffer.from("12345678901234567890");
describe("TOTP (RFC 6238)", () => {
  it.each([[59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"], [1234567890, "89005924"], [2000000000, "69279037"]])("8-digit vector t=%i -> %s", (t, code) => {
    expect(totp(secret, t * 1000, { digits: 8 })).toBe(code);
    expect(totp(secret, t * 1000)).toBe(code.slice(-6)); // default 6 digits
  });
  it("decodes base32 secrets (RFC 4648)", () => {
    expect(base32Decode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ").toString()).toBe("12345678901234567890");
    expect(base32Decode("gezd gnbv gy3t qojq gezd gnbv gy3t qojq==").toString()).toBe("12345678901234567890");
    expect(() => base32Decode("not*valid")).toThrow();
  });
});
