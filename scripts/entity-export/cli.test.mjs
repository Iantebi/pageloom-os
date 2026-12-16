// End-to-end rehearsal of the real CLI on DUMMY data only (pack -> verify -> restore, in temp folders): the procedure an owner runs for B2/B3.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawnSync } from 'node:child_process';

const CLI = path.join(import.meta.dirname, 'cli.mjs'), PASS = 'dummy-passphrase-for-tests-only-1';
const run = (args, pass = PASS) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ENTITY_EXPORT_PASSPHRASE: pass } });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ee-'));

test('CLI rehearsal: pack, verify, restore with matching counts; no readable records in the outputs', () => {
  const inDir = tmp(), outDir = tmp(), back = tmp();
  const leads = [{ id: 'a1', name: 'Dummy Person', email: 'dummy@example.test', note: 'SECRET-MARKER-123' }, { id: 'a2', name: 'Dana דמה', email: 'd2@example.test' }];
  fs.writeFileSync(path.join(inDir, 'Lead.json'), JSON.stringify(leads)); fs.writeFileSync(path.join(inDir, 'Discovery.json'), JSON.stringify([{ id: 'x' }]));
  const p = run(['pack', inDir, outDir]); assert.equal(p.status, 0, p.stderr); assert.match(p.stdout, /packed 3 records in 2 entities/);
  const [enc, man] = ['.enc', '.manifest.json'].map(e => path.join(outDir, fs.readdirSync(outDir).find(f => f.endsWith(e))));
  for (const f of [enc, man]) { const t = fs.readFileSync(f).toString('latin1'); assert.ok(!t.includes('SECRET-MARKER-123') && !t.includes('dummy@example.test')); }
  assert.equal(JSON.parse(fs.readFileSync(man, 'utf8')).totalRecords, 3);
  assert.equal(run(['verify', enc, man]).status, 0);
  const r = run(['restore', enc, man, back]); assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(back, 'Lead.json'), 'utf8')), leads);
  for (const d of [inDir, outDir, back]) fs.rmSync(d, { recursive: true, force: true });
});

test('CLI refuses: missing or short passphrase, wrong passphrase, tampered archive', () => {
  const inDir = tmp(), outDir = tmp();
  fs.writeFileSync(path.join(inDir, 'Lead.json'), JSON.stringify([{ id: 1 }]));
  assert.notEqual(run(['pack', inDir, outDir], '').status, 0);
  assert.notEqual(run(['pack', inDir, outDir], 'short').status, 0);
  assert.equal(run(['pack', inDir, outDir]).status, 0);
  const enc = path.join(outDir, fs.readdirSync(outDir).find(f => f.endsWith('.enc'))), man = path.join(outDir, fs.readdirSync(outDir).find(f => f.endsWith('.manifest.json')));
  assert.equal(run(['verify', enc, man], 'another-long-wrong-passphrase-2').status, 2);
  const b = fs.readFileSync(enc); b[b.length - 1] ^= 1; fs.writeFileSync(enc, b);
  assert.equal(run(['verify', enc, man]).status, 2);
  for (const d of [inDir, outDir]) fs.rmSync(d, { recursive: true, force: true });
});
