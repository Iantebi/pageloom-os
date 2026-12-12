/** Pure helpers for the one temporary IAM change of the E3-C check (fail-closed test): remove/restore the portal-api invoker binding on portal-scan. */
export interface Binding { role: string; members?: string[]; condition?: unknown }
export interface Policy { version?: number; etag?: string; bindings?: Binding[]; [k: string]: unknown }
export const INVOKER_ROLE = "roles/run.invoker";

export const hasInvoker = (p: Policy, member: string) => (p.bindings ?? []).some(b => b.role === INVOKER_ROLE && !b.condition && (b.members ?? []).includes(member));

/** Returns a COPY of the policy with `member` present/absent in the plain run.invoker binding. Nothing else is touched. */
export function withInvoker(p: Policy, member: string, present: boolean): Policy {
  const out: Policy = JSON.parse(JSON.stringify(p));
  const bindings = out.bindings ?? [];
  const i = bindings.findIndex(b => b.role === INVOKER_ROLE && !b.condition);
  if (present) {
    if (i < 0) bindings.push({ role: INVOKER_ROLE, members: [member] });
    else if (!(bindings[i]!.members ?? []).includes(member)) bindings[i]!.members = [...(bindings[i]!.members ?? []), member];
  } else if (i >= 0) {
    const rest = (bindings[i]!.members ?? []).filter(m => m !== member);
    if (rest.length) bindings[i]!.members = rest; else bindings.splice(i, 1);
  }
  out.bindings = bindings;
  return out;
}
