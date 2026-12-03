/**
 * Object keys are ALWAYS built by the server from validated ids ("{tenant}/{asset}", "{tenant}/{site}/v1.json", ...).
 * This is the last line of defence: whatever reaches a bucket adapter must be a plain, tenant-prefixed path with no
 * traversal, no empty or hidden segments and no exotic characters.
 */
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/; // never starts with "." so "." and ".." can not match
const MAX_KEY = 512;

export function assertSafeKey(key: string): string {
  if (typeof key !== "string" || key.length === 0 || key.length > MAX_KEY) throw new Error("unsafe object key");
  const parts = key.split("/");
  if (parts.length < 2 || parts.length > 6 || parts.some(p => !SEGMENT.test(p))) throw new Error("unsafe object key");
  return key;
}

/**
 * A listing prefix must END WITH "/" and name whole segments: "tenantA/" is fine, "tenantA" is refused because it
 * would also match "tenantAB/...", another tenant.
 */
export function assertSafePrefix(prefix: string): string {
  if (typeof prefix !== "string" || prefix.length < 2 || prefix.length > MAX_KEY || !prefix.endsWith("/")) throw new Error("unsafe object prefix");
  const parts = prefix.slice(0, -1).split("/");
  if (parts.length < 1 || parts.length > 5 || parts.some(p => !SEGMENT.test(p))) throw new Error("unsafe object prefix");
  return prefix;
}
