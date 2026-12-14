#!/usr/bin/env node
// Usage (all local, dummy or real data is the caller's choice; this tool makes no network calls and creates no credentials):
//   ENTITY_EXPORT_PASSPHRASE=... node cli.mjs pack   <inputDir> <outDir>     inputDir holds one <Entity>.json (array of records) per entity
//   ENTITY_EXPORT_PASSPHRASE=... node cli.mjs verify <archive> <manifest>
//   ENTITY_EXPORT_PASSPHRASE=... node cli.mjs restore <archive> <manifest> <outDir>
import fs from 'node:fs'; import path from 'node:path';
import { pack, verify, restore } from './entity-export.mjs';
const [cmd, a, b, c] = process.argv.slice(2), pass = process.env.ENTITY_EXPORT_PASSPHRASE;
const fail = m => { console.error(m); process.exit(1); };
if (!pass) fail('Set ENTITY_EXPORT_PASSPHRASE (at least 16 characters, kept in a password manager, never in a repository).');
if (cmd === 'pack' && a && b) {
  const entities = {};
  for (const f of fs.readdirSync(a).filter(x => x.endsWith('.json'))) entities[path.basename(f, '.json')] = JSON.parse(fs.readFileSync(path.join(a, f), 'utf8'));
  const { archive, manifest } = pack(entities, pass);
  fs.mkdirSync(b, { recursive: true });
  const stamp = manifest.createdAt.slice(0, 10);
  fs.writeFileSync(path.join(b, `entities-${stamp}.enc`), archive); fs.writeFileSync(path.join(b, `entities-${stamp}.manifest.json`), JSON.stringify(manifest, null, 2));
  console.log(`packed ${manifest.totalRecords} records in ${Object.keys(manifest.entities).length} entities -> ${b}`);
} else if (cmd === 'verify' && a && b) {
  const r = verify(fs.readFileSync(a), JSON.parse(fs.readFileSync(b, 'utf8')), pass);
  console.log(r.ok ? 'OK: archive intact, counts and hashes match' : 'FAILED: ' + r.problems.join('; ')); process.exit(r.ok ? 0 : 2);
} else if (cmd === 'restore' && a && b && c) {
  const files = restore(fs.readFileSync(a), JSON.parse(fs.readFileSync(b, 'utf8')), pass);
  fs.mkdirSync(c, { recursive: true }); for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(c, n), t);
  console.log(`restored ${Object.keys(files).length} entity files -> ${c}`);
} else fail('usage: pack <inputDir> <outDir> | verify <archive> <manifest> | restore <archive> <manifest> <outDir>');
