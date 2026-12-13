/**
 * Where the client's work stands compared with the live site. Pure function (no DOM), so it is unit-tested.
 *   never   - nothing was ever published: everything is a draft
 *   changed - something differs from the published version (listed in `changed`, in schema order)
 *   same    - the draft equals the published version: nothing to publish
 * A missing value and an empty one count as the same.
 */
export function draftState(schema, values, published) {
  if (!published) return { kind: "never", version: 0, publishedAt: null, changed: [] };
  const was = published.values ?? {};
  const changed = Object.keys(schema).filter(id => (values[id] ?? "") !== (was[id] ?? ""));
  return { kind: changed.length ? "changed" : "same", version: published.version, publishedAt: published.publishedAt ?? null, changed };
}
