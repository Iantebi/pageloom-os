// Drives scripts/ops/sec-project-protection.sh against a STUB gcloud (state kept in flag files).
// No real cloud call is possible. Proves: dry runs change nothing, the lien stage verifies itself,
// and the vault stage refuses to run without billing or over an existing project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { isolatedEnv, assertStubResolves } from "./lib/test-sandbox.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "ops", "sec-project-protection.sh");

// Flags: lien (production lien), vault (vault project exists).
const STUB = `#!/usr/bin/env bash
echo "$*" >> "$STUB_DIR/calls"
case "$*" in
  "--version") echo stub ;;
  "config get-value account") echo protect-test@example.invalid ;;
  "projects describe pageloom-os-production"*) echo pageloom-os-production ;;
  "projects describe pageloom-backup-vault"*) [[ -f "$STUB_DIR/vault" ]] && echo pageloom-backup-vault || exit 1 ;;
  "alpha resource-manager liens list --project=pageloom-os-production"*) [[ -f "$STUB_DIR/lien" ]] && printf 'liens/1\\tpageloom-protection\\n' ;;
  "alpha resource-manager liens list --project=pageloom-backup-vault"*) [[ -f "$STUB_DIR/vaultlien" ]] && printf 'liens/2\\tpageloom-protection\\n' ;;
  "alpha resource-manager liens list"*) ;;
  "alpha resource-manager liens create --project=pageloom-os-production"*) touch "$STUB_DIR/lien" ;;
  "alpha resource-manager liens delete"*) rm -f "$STUB_DIR/lien" ;;
  "firestore databases describe"*) echo "DELETE_PROTECTION_ENABLED POINT_IN_TIME_RECOVERY_DISABLED" ;;
  "storage buckets describe gs://pageloom-backup-vault-firestore"*) [[ -f "$STUB_DIR/vaultret" ]] && echo 3024000 ;;
  "storage buckets describe"*) echo "2592000 False 604800 True" ;;
  "storage objects list gs://pageloom-os-production-backups/"*) [[ -f "$STUB_DIR/src" ]] && cat "$STUB_DIR/src" ;;
  "storage objects list gs://pageloom-backup-vault-firestore/"*) [[ -f "$STUB_DIR/dst" ]] && cat "$STUB_DIR/dst" ;;
  *) echo "stub: unexpected gcloud $*" >&2; exit 99 ;;
esac
`;

function sandbox(flags = []) {
  const dir = mkdtempSync(join(tmpdir(), "protect-test-"));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "gcloud"), STUB.replace(/\r/g, ""));
  chmodSync(join(dir, "bin", "gcloud"), 0o755);
  for (const f of flags) writeFileSync(join(dir, f), "");
  assertStubResolves(dir, isolatedEnv(dir));
  return dir;
}
function protect(dir, args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn("bash", [SCRIPT, ...args], { env: isolatedEnv(dir, { TZ: "UTC", ...env }) });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("close", (code) => resolve({ code, out, calls: existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8") : "" }));
  });
}
const inBackupWindow = new Date().getUTCHours() === 0;
const MUTATING = /liens (create|delete)|projects create|billing|services enable|buckets (create|update|add-iam)|transfer jobs/;

test("status reports a missing lien and a missing vault", async () => {
  const dir = sandbox();
  const r = await protect(dir, ["status"]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /MISSING: no lien/);
  assert.match(r.out, /MISSING: no vault/);
  assert.doesNotMatch(r.calls, MUTATING);
  rmSync(dir, { recursive: true, force: true });
});

test("dry runs print the plan and change nothing", async () => {
  const dir = sandbox();
  for (const [stage, env] of [["lien", {}], ["rollback-lien", {}], ["vault", { BILLING_ACCOUNT: "000000-000000-000000" }]]) {
    const r = await protect(dir, [stage], env);
    assert.equal(r.code, 0, `${stage}: ${r.out}`);
    assert.match(r.out, /DRY RUN/);
  }
  const calls = readFileSync(join(dir, "calls"), "utf8");
  assert.doesNotMatch(calls, MUTATING);
  assert.ok(!existsSync(join(dir, "lien")));
  rmSync(dir, { recursive: true, force: true });
});

test("lien --execute adds the lien, verifies it, and is idempotent; rollback removes it", { skip: inBackupWindow }, async () => {
  const dir = sandbox();
  const r = await protect(dir, ["lien", "--execute"]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /PASS: lien present/);
  assert.match(r.calls, /--restrictions=resourcemanager.projects.delete/);
  const again = await protect(dir, ["lien", "--execute"]);
  assert.match(again.out, /already present/);
  assert.equal((await protect(dir, ["rollback-lien", "--execute"])).code, 0);
  assert.ok(!existsSync(join(dir, "lien")));
  rmSync(dir, { recursive: true, force: true });
});

test("vault refuses without BILLING_ACCOUNT and over an existing vault project", { skip: inBackupWindow }, async () => {
  const dir = sandbox(["vault"]);
  const noBilling = await protect(dir, ["vault", "--execute"]);
  assert.equal(noBilling.code, 1);
  assert.match(noBilling.out, /set BILLING_ACCOUNT/);
  const exists = await protect(dir, ["vault", "--execute"], { BILLING_ACCOUNT: "000000-000000-000000" });
  assert.equal(exists.code, 1);
  assert.match(exists.out, /already exists/);
  assert.doesNotMatch(readFileSync(join(dir, "calls"), "utf8"), MUTATING);
  rmSync(dir, { recursive: true, force: true });
});

test("vault refuses a lifecycle that would delete before the retention ends", async () => {
  const dir = sandbox();
  const r = await protect(dir, ["vault"], { BILLING_ACCOUNT: "000000-000000-000000", VAULT_DELETE_AFTER_DAYS: "30" });
  assert.equal(r.code, 1);
  assert.match(r.out, /lifecycle delete must be later/);
  rmSync(dir, { recursive: true, force: true });
});

// vault-verify: listing lines are "<bucket path>/firestore/<day>/<object>\t<size>\t<md5>".
const DAY = "2026-11-28";
const objs = (bucket, extra = "") => [
  `gs://${bucket}/firestore/${DAY}/all_namespaces/all_kinds/output-0\t1900000\tAAA==`,
  `gs://${bucket}/firestore/${DAY}/all_namespaces/all_kinds/all_namespaces_all_kinds.export_metadata\t900\tBBB==`,
  `gs://${bucket}/firestore/${DAY}/${DAY}.overall_export_metadata\t120\tCCC==${extra}`,
].join("\n") + "\n";
function vaultSandbox({ src = true, dst = "same", lien = true, ret = true } = {}) {
  const dir = sandbox(["vault", ...(lien ? ["vaultlien"] : []), ...(ret ? ["vaultret"] : [])]);
  if (src) writeFileSync(join(dir, "src"), objs("pageloom-os-production-backups"));
  if (dst === "same") writeFileSync(join(dir, "dst"), objs("pageloom-backup-vault-firestore"));
  if (dst === "diff") writeFileSync(join(dir, "dst"), objs("pageloom-backup-vault-firestore", "x"));
  return dir;
}

test("vault-verify: identical copy with lien and retention passes", async () => {
  const dir = vaultSandbox();
  const r = await protect(dir, ["vault-verify", DAY]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /3 objects identical/);
  assert.match(r.out, /PASS: vault copy for 2026-11-28 verified/);
  assert.doesNotMatch(r.calls, MUTATING);
  rmSync(dir, { recursive: true, force: true });
});

test("vault-verify: a differing or missing copy fails; a missing lien or retention fails", async () => {
  for (const opts of [{ dst: "diff" }, { dst: "none" }, { lien: false }, { ret: false }]) {
    const dir = vaultSandbox(opts);
    const r = await protect(dir, ["vault-verify", DAY]);
    assert.equal(r.code, 1, `${JSON.stringify(opts)}: ${r.out}`);
    assert.match(r.out, /FAIL/);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("vault-verify: PENDING when there is no vault or the source export is not complete", async () => {
  const none = sandbox();
  assert.equal((await protect(none, ["vault-verify", DAY])).code, 2);
  rmSync(none, { recursive: true, force: true });
  const early = vaultSandbox({ src: false });
  const r = await protect(early, ["vault-verify", DAY]);
  assert.equal(r.code, 2);
  assert.match(r.out, /not complete yet/);
  rmSync(early, { recursive: true, force: true });
});
