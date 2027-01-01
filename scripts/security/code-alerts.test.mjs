import test from "node:test";
import assert from "node:assert/strict";
import { BASELINE, EXIT, classify, evaluate } from "./code-alerts.mjs";

const before = "2026-12-01T00:00:00Z", after = "2027-02-01T00:00:00Z";
const alert = (state, created_at = before, level = "high", dismissed_reason = null) => ({ state, created_at, dismissed_reason, rule: { security_severity_level: level } });
const fake = ({ alerts = [], analyses = [{}], sarif = { processing_status: "complete" } } = {}) =>
  path => path.includes("/sarifs/") ? sarif : path.includes("/analyses?") ? analyses : [alerts];
const where = { repo: "o/r", ref: "refs/heads/main" };

test("separates new, existing, false positives and accepted risks; ignores lower severities", () => {
  assert.deepEqual(classify([alert("open", after, "critical"), alert("open"), alert("open", BASELINE), alert("dismissed", before, "high", "false positive"),
    alert("dismissed", before, "high", "won't fix"), alert("fixed"), alert("open", after, "medium")]), { new: 1, existing: 2, falsePositive: 1, accepted: 1 });
});
test("exit code tells new from existing, and reviewed alerts pass", () => {
  assert.equal(evaluate(fake({ alerts: [alert("open", after), alert("open")] }), where).code, EXIT.new);
  assert.equal(evaluate(fake({ alerts: [alert("open")] }), where).code, EXIT.existing);
  assert.equal(evaluate(fake({ alerts: [alert("dismissed", after, "high", "false positive")] }), where).code, EXIT.clean);
});
test("anything unreadable throws instead of passing", () => {
  const down = () => { throw new Error("HTTP 403"); };
  for (const api of [down, fake({ analyses: [] }), fake({ analyses: {} }), fake({ alerts: [{}] }), fake({ alerts: [alert("surprise")] }), () => ({ message: "Not Found" })])
    assert.throws(() => evaluate(api, where));
  for (const sarif of [{ processing_status: "pending" }, {}, null]) assert.throws(() => evaluate(fake({ sarif }), { ...where, sarifId: "x" }));
  assert.throws(() => evaluate(fake({ sarif: {} }), { ...where, sarifId: "" }));
});
