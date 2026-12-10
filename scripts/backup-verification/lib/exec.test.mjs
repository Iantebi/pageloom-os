import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveInvocation } from "./exec.mjs";

const importCommand = { command: "gcloud", args: ["firestore", "import", "gs://bucket/firestore/2026-12-10", "--project=some-project", "--database=drill-20261210", "--format=json"] };

test("non-Windows: starts the command directly with no shell", () => {
  const r = resolveInvocation(importCommand, "linux");
  assert.deepEqual(r, { file: "gcloud", args: importCommand.args, options: {} });
});

test("Windows: runs gcloud.cmd through the shell (execFileSync cannot start a .cmd otherwise)", () => {
  const r = resolveInvocation(importCommand, "win32");
  assert.equal(r.file, "gcloud.cmd");
  assert.equal(r.options.shell, true);
  assert.deepEqual(r.args, importCommand.args);
});

test("Windows: refuses any argument that cmd.exe could interpret as syntax", () => {
  for (const bad of ["a&calc", "a|b", "a>b", "a b", "a;b", "a^b", "%PATH%", 'a"b', "a'b", "(a)", "a\nb", "", undefined]) {
    assert.throws(() => resolveInvocation({ command: "gcloud", args: ["firestore", bad] }, "win32"), /Refusing to run/, JSON.stringify(bad));
  }
});

test("non-Windows: no shell is ever used, so odd characters are passed as plain data", () => {
  assert.equal(resolveInvocation({ command: "gcloud", args: ["a&calc"] }, "linux").options.shell, undefined);
});
