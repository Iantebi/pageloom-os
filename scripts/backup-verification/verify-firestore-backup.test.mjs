import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeFirestoreExports } from "./verify-firestore-backup.mjs";

test("reports fresh when the latest export object is recent", () => {
  const now = new Date("2026-09-05T00:00:00Z");
  const summary = summarizeFirestoreExports([{ timeCreated: "2026-09-04T02:30:00Z" }], now);
  assert.equal(summary.status, "fresh");
  assert.equal(summary.objectCount, 1);
});

test("reports STALE when the latest export object is past the 27h threshold", () => {
  const now = new Date("2026-09-05T00:00:00Z");
  const summary = summarizeFirestoreExports([{ timeCreated: "2026-09-01T00:00:00Z" }], now);
  assert.equal(summary.status, "STALE");
});

test("reports unknown when no export objects were found", () => {
  const summary = summarizeFirestoreExports([], new Date());
  assert.equal(summary.status, "unknown");
  assert.equal(summary.objectCount, 0);
});

test("picks the most recent object out of several, regardless of list order", () => {
  const now = new Date("2026-09-05T00:00:00Z");
  const summary = summarizeFirestoreExports(
    [{ timeCreated: "2026-09-02T00:00:00Z" }, { timeCreated: "2026-09-04T02:30:00Z" }, { timeCreated: "2026-09-01T00:00:00Z" }],
    now,
  );
  assert.equal(summary.latest, new Date("2026-09-04T02:30:00Z").toISOString());
});

test("reads the snake_case timestamps that `gcloud storage objects list --format=json` really returns (creation_time / update_time)", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const s = summarizeFirestoreExports([{ creation_time: "2026-12-10T00:31:03+0000" }, { update_time: "2026-12-09T00:31:03+0000" }], now);
  assert.equal(s.status, "fresh");
  assert.equal(s.objectCount, 2);
});
