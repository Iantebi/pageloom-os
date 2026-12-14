import test from 'node:test'; import assert from 'node:assert/strict';
import { pack, unpack, verify, restore } from './entity-export.mjs';

const PASS = 'dummy-passphrase-for-tests-only';
const data = { Lead: [{ id: '1', name: 'Dana Dummy', email: 'dana@example.test' }, { id: '2', name: 'Eli Dummy', email: 'eli@example.test' }], Task: [{ id: 't1', title: 'x' }], Empty: [] };

test('pack then verify then restore round-trips with matching counts', () => {
  const { archive, manifest } = pack(data, PASS, new Date('2026-12-14T00:00:00Z'));
  assert.equal(manifest.totalRecords, 3);
  assert.deepEqual(Object.fromEntries(Object.entries(manifest.entities).map(([k, v]) => [k, v.count])), { Empty: 0, Lead: 2, Task: 1 });
  assert.ok(verify(archive, manifest, PASS).ok);
  const files = restore(archive, manifest, PASS);
  assert.deepEqual(JSON.parse(files['Lead.json']), data.Lead);
  assert.deepEqual(Object.keys(files).sort(), ['Empty.json', 'Lead.json', 'Task.json']);
});

test('the archive and the manifest never contain readable record data', () => {
  const { archive, manifest } = pack(data, PASS);
  for (const s of ['Dana', 'dana@example.test', 'Eli']) { assert.ok(!archive.includes(Buffer.from(s))); assert.ok(!JSON.stringify(manifest).includes(s)); }
});

test('wrong passphrase, a flipped byte and a truncated archive are all detected', () => {
  const { archive, manifest } = pack(data, PASS);
  assert.equal(verify(archive, manifest, 'another-long-dummy-passphrase').ok, false);
  const bad = Buffer.from(archive); bad[bad.length - 5] ^= 1;
  assert.equal(verify(bad, manifest, PASS).ok, false);
  assert.throws(() => restore(bad, manifest, PASS), /refusing/);
  assert.equal(verify(archive.subarray(0, archive.length - 10), manifest, PASS).ok, false);
  assert.throws(() => unpack(Buffer.from('nope'), PASS));
});

test('a manifest that does not match the content is reported (count and hash)', () => {
  const { archive, manifest } = pack(data, PASS);
  const m = structuredClone(manifest); m.entities.Lead.count = 3; m.entities.Task.sha256 = '0'.repeat(64);
  const r = verify(archive, m, PASS);
  assert.equal(r.ok, false); assert.ok(r.problems.some(p => p.includes('count differs for Lead'))); assert.ok(r.problems.some(p => p.includes('content hash differs for Task')));
});

test('weak passphrases and bad entity names are refused; two packs of the same data differ (random salt)', () => {
  assert.throws(() => pack(data, 'short'));
  assert.throws(() => pack({ '../x': [] }, PASS));
  assert.throws(() => pack({ Lead: {} }, PASS));
  assert.notEqual(pack(data, PASS).archive.toString('hex'), pack(data, PASS).archive.toString('hex'));
});
