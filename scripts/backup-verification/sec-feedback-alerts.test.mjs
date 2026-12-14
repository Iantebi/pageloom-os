// Drives scripts/ops/feedback-alerts.sh against a STUB gcloud (state in flag files). No real cloud call is possible.
// Proves: dry runs change nothing, --execute needs a valid existing EMAIL channel of this project, the policies match the
// log lines the Portal writes, the run is idempotent, and --remove deletes exactly the two policies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { isolatedEnv, assertStubResolves } from "./lib/test-sandbox.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "ops", "feedback-alerts.sh");
const CH = "projects/pageloom-portal-prod/notificationChannels/123456";

// Flags: sub, app (a policy with that display name exists). Every policy JSON passed to `create` is copied to $STUB_DIR/created-N.json.
const STUB = `#!/usr/bin/env bash
echo "$*" >> "$STUB_DIR/calls"
case "$*" in
  "--version") echo stub ;;
  "config get-value account") echo alerts-test@example.invalid ;;
  "projects describe pageloom-portal-prod"*) echo pageloom-portal-prod ;;
  "alpha monitoring channels list"*) printf '${CH}\\tPageLoom email\\n' ;;
  "alpha monitoring channels describe ${CH}"*) echo email ;;
  "alpha monitoring channels describe"*) echo webhook ;;
  "alpha monitoring policies list"*"round submitted"*) [[ -f "$STUB_DIR/sub" ]] && echo projects/pageloom-portal-prod/alertPolicies/1 ;;
  "alpha monitoring policies list"*"final approval"*) [[ -f "$STUB_DIR/app" ]] && echo projects/pageloom-portal-prod/alertPolicies/2 ;;
  "alpha monitoring policies create"*)
    f=""; for a in "$@"; do case "$a" in --policy-from-file=*) f="\${a#--policy-from-file=}" ;; esac; done
    n=$(ls "$STUB_DIR" | grep -c '^created-'); cp "$f" "$STUB_DIR/created-$n.json"
    if grep -q round_submitted "$f"; then touch "$STUB_DIR/sub"; else touch "$STUB_DIR/app"; fi ;;
  "alpha monitoring policies delete projects/pageloom-portal-prod/alertPolicies/1"*) rm -f "$STUB_DIR/sub" ;;
  "alpha monitoring policies delete projects/pageloom-portal-prod/alertPolicies/2"*) rm -f "$STUB_DIR/app" ;;
  *) echo "stub: unexpected gcloud $*" >&2; exit 99 ;;
esac
`;

function sandbox(flags = []) {
  const dir = mkdtempSync(join(tmpdir(), "fbalerts-test-"));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "gcloud"), STUB.replace(/\r/g, ""));
  chmodSync(join(dir, "bin", "gcloud"), 0o755);
  for (const f of flags) writeFileSync(join(dir, f), "");
  assertStubResolves(dir, isolatedEnv(dir));
  return dir;
}
function alerts(dir, args) {
  return new Promise((resolve) => {
    const child = spawn("bash", [SCRIPT, ...args], { env: isolatedEnv(dir, { TZ: "UTC" }) });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("close", (code) => resolve({ code, out, calls: existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8") : "" }));
  });
}
const MUTATING = /policies (create|delete)/;
const created = (dir) => readdirSync(dir).filter((f) => f.startsWith("created-")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));
const done = (dir) => rmSync(dir, { recursive: true, force: true });

test("dry run without a channel lists the email channels, previews both policies and changes nothing", async () => {
  const dir = sandbox();
  const r = await alerts(dir, []);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /DRY RUN/);
  assert.match(r.out, /PageLoom email/);
  assert.match(r.out, /feedback\.round_submitted/);
  assert.match(r.out, /feedback\.approved/);
  assert.doesNotMatch(r.calls, MUTATING);
  done(dir);
});

test("only the Portal project (default) or the OS project is accepted; anything else aborts before any gcloud call", async () => {
  const dir = sandbox();
  const r = await alerts(dir, ["--project", "some-client-project"]);
  assert.notEqual(r.code, 0); assert.match(r.out, /--project must be/);
  assert.doesNotMatch(r.calls, /monitoring/);
  const ok = await alerts(dir, []);
  assert.match(ok.out, /pageloom-portal-prod/);
  done(dir);
});

test("--execute without a channel aborts before changing anything", async () => {
  const dir = sandbox();
  const r = await alerts(dir, ["--execute"]);
  assert.notEqual(r.code, 0); assert.match(r.out, /pass --channel/);
  assert.doesNotMatch(r.calls, MUTATING);
  done(dir);
});

test("a channel of another project, a malformed one, or one that is not email is refused", async () => {
  const dir = sandbox();
  for (const bad of ["projects/other-project/notificationChannels/1", "nonsense", `${CH}/x`]) {
    const r = await alerts(dir, ["--execute", "--channel", bad]);
    assert.notEqual(r.code, 0, bad); assert.match(r.out, /must look like/);
  }
  const hook = await alerts(dir, ["--execute", "--channel", "projects/pageloom-portal-prod/notificationChannels/999"]);
  assert.notEqual(hook.code, 0); assert.match(hook.out, /not an existing email channel/);
  assert.doesNotMatch(readFileSync(join(dir, "calls"), "utf8"), MUTATING);
  done(dir);
});

test("--execute creates both policies with the right log filters and channel; a second run skips them", async () => {
  const dir = sandbox();
  const r = await alerts(dir, ["--execute", "--channel", CH]);
  assert.equal(r.code, 0, r.out);
  const ps = created(dir);
  assert.equal(ps.length, 2, r.out + "\n" + r.calls);
  const byName = Object.fromEntries(ps.map((p) => [p.displayName, p]));
  assert.equal(byName["PageLoom Feedback - round submitted"].conditions[0].conditionMatchedLog.filter, 'jsonPayload.event="feedback.round_submitted"');
  assert.equal(byName["PageLoom Feedback - final approval"].conditions[0].conditionMatchedLog.filter, 'jsonPayload.event="feedback.approved"');
  for (const p of ps) {
    assert.deepEqual(p.notificationChannels, [CH]);
    assert.equal(p.enabled, true);
    assert.equal(p.alertStrategy.notificationRateLimit.period, "300s");
    assert.doesNotMatch(JSON.stringify(p), /@|password|token/i); // nothing personal or secret in the policy
  }
  const again = await alerts(dir, ["--execute", "--channel", CH]);
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /already exists, skipping/);
  assert.equal(created(dir).length, 2);
  done(dir);
});

test("--remove deletes exactly the two policies, and does nothing when they are absent", async () => {
  const dir = sandbox(["sub", "app"]);
  const r = await alerts(dir, ["--remove", "--execute"]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.calls, /policies delete projects\/pageloom-portal-prod\/alertPolicies\/1/);
  assert.match(r.calls, /policies delete projects\/pageloom-portal-prod\/alertPolicies\/2/);
  assert.ok(!existsSync(join(dir, "sub")) && !existsSync(join(dir, "app")));
  const none = await alerts(dir, ["--remove", "--execute"]);
  assert.match(none.out, /not present, nothing to remove/);
  done(dir);
});

test("--remove is a dry run unless --execute is given", async () => {
  const dir = sandbox(["sub", "app"]);
  const r = await alerts(dir, ["--remove"]);
  assert.equal(r.code, 0, r.out); assert.match(r.out, /DRY RUN/);
  assert.ok(existsSync(join(dir, "sub")) && existsSync(join(dir, "app")));
  done(dir);
});
