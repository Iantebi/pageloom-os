import test from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "./site-check.mjs";

const good = { status: 200, certDays: 60, headers: new Headers({ "strict-transport-security": "max-age=1", "x-content-type-options": "nosniff" }) };

test("healthy site passes", () => assert.deepEqual(evaluate(good), []));
test("near expiry, error status and missing header are reported", () => {
  const p = evaluate({ status: 503, certDays: 13, headers: new Headers() });
  assert.equal(p.length, 4);
});
test("unknown certificate date fails closed", () => assert.equal(evaluate({ ...good, certDays: NaN }).length, 1));
