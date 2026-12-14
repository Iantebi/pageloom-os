// Portable, encrypted entity-data export for apps that hold client records (no platform SDK here: records come in as plain JSON).
// Pure functions: pack -> { archive (encrypted bytes), manifest }, verify, restore. No network, no credentials, no logging of record contents.
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const MAGIC = Buffer.from('PLEE1');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const canon = records => JSON.stringify(records); // order is preserved as exported; the hash covers exactly these bytes

function deriveKey(passphrase, salt) {
  if (typeof passphrase !== 'string' || passphrase.length < 16) throw new Error('passphrase must be at least 16 characters');
  return crypto.scryptSync(passphrase, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
}

/** entities: { [name]: object[] }  ->  { archive: Buffer, manifest } . The manifest holds names, counts and hashes only (never records). */
export function pack(entities, passphrase, now = new Date()) {
  const names = Object.keys(entities).sort();
  const per = {};
  for (const n of names) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(n)) throw new Error('bad entity name');
    if (!Array.isArray(entities[n])) throw new Error('entity must be an array of records: ' + n);
    per[n] = { count: entities[n].length, sha256: sha(Buffer.from(canon(entities[n]))) };
  }
  const plain = zlib.gzipSync(Buffer.from(JSON.stringify({ format: 'pageloom-entity-export/1', createdAt: now.toISOString(), entities: Object.fromEntries(names.map(n => [n, entities[n]])) })));
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  const archive = Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
  const total = names.reduce((s, n) => s + per[n].count, 0);
  return { archive, manifest: { format: 'pageloom-entity-export-manifest/1', createdAt: now.toISOString(), entities: per, totalRecords: total, archiveBytes: archive.length, archiveSha256: sha(archive) } };
}

/** Decrypts and returns the entities. Throws on a wrong passphrase or any modification (GCM authentication). */
export function unpack(archive, passphrase) {
  if (archive.length < MAGIC.length + 44 || !archive.subarray(0, 5).equals(MAGIC)) throw new Error('not an entity export archive');
  const salt = archive.subarray(5, 21), iv = archive.subarray(21, 33), tag = archive.subarray(33, 49), body = archive.subarray(49);
  const d = crypto.createDecipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  d.setAuthTag(tag);
  let plain;
  try { plain = Buffer.concat([d.update(body), d.final()]); } catch { throw new Error('decryption failed (wrong passphrase or modified archive)'); }
  const doc = JSON.parse(zlib.gunzipSync(plain).toString('utf8'));
  if (doc.format !== 'pageloom-entity-export/1') throw new Error('unknown archive format');
  return doc;
}

/** Integrity check against the manifest: archive hash, per-entity counts and hashes. Returns { ok, problems[] } and never throws on a mismatch. */
export function verify(archive, manifest, passphrase) {
  const problems = [];
  if (sha(archive) !== manifest.archiveSha256) problems.push('archive hash differs from manifest');
  let doc;
  try { doc = unpack(archive, passphrase); } catch (e) { return { ok: false, problems: [...problems, e.message] }; }
  for (const [n, m] of Object.entries(manifest.entities)) {
    const recs = doc.entities[n];
    if (!Array.isArray(recs)) { problems.push('missing entity ' + n); continue; }
    if (recs.length !== m.count) problems.push(`count differs for ${n}: ${recs.length} vs ${m.count}`);
    if (sha(Buffer.from(canon(recs))) !== m.sha256) problems.push('content hash differs for ' + n);
  }
  for (const n of Object.keys(doc.entities)) if (!manifest.entities[n]) problems.push('entity not in manifest: ' + n);
  return { ok: problems.length === 0, problems };
}

/** Recovery drill: decrypt, verify, and return files { 'Entity.json': text } ready to import elsewhere (plain JSON). */
export function restore(archive, manifest, passphrase) {
  const v = verify(archive, manifest, passphrase);
  if (!v.ok) throw new Error('refusing to restore: ' + v.problems.join('; '));
  const doc = unpack(archive, passphrase);
  return Object.fromEntries(Object.entries(doc.entities).map(([n, recs]) => [n + '.json', JSON.stringify(recs, null, 2)]));
}
