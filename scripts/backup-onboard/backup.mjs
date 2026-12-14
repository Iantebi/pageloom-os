// Read-only Base44 source + media backup. GET requests only. Never prints the token or file contents.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
let CFG = {};
try { CFG = JSON.parse(fs.readFileSync('backup.config.json', 'utf8')); }
catch (e) { if (e.code !== 'ENOENT') throw e; if (!process.env.BASE44_APP_ID) { console.error('Missing backup.config.json (and no BASE44_APP_ID). Run scripts/backup-onboard/onboard.sh or add {"app_id":"<24 hex>","site_origin":null,"seed_media":[]}'); process.exit(1); } }
const APP = process.env.BASE44_APP_ID || CFG.app_id, TOKEN = process.env.BASE44_READONLY_TOKEN;
const SITE = CFG.site_origin || null;
const OUT = 'daily', API = 'https://app.base44.com/api/apps/' + APP + '/code';
const MAX_FILE = 25 * 1024 * 1024, MAX_TOTAL = 150 * 1024 * 1024, MAX_MEDIA = 100;
const EXTRA_TEXT = CFG.extra_text || ['package-lock.json', '.npmrc', '.gitignore'];
const SEED_MEDIA = CFG.seed_media || [];
const HOSTS = [/(^|\.)base44\.com$/, /(^|\.)base44\.app$/];
if (SITE) { const h = new URL(SITE).hostname; HOSTS.push({ test: x => x === h }); }
const SECRETS = /AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9_-]{20,}|pat-(na|eu)[0-9]-[a-f0-9-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY|_authToken\s*=|(^|\n)\s*_auth\s*=|_password\s*=|eyJ[A-Za-z0-9_-]{30,}\.eyJ[A-Za-z0-9_-]{20,}|[Bb]earer [A-Za-z0-9._-]{40,}|_preview_token=/;
if (!APP || !TOKEN) { console.error('Missing BASE44_APP_ID or BASE44_READONLY_TOKEN'); process.exit(1); }
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const sleep = ms => new Promise(s => setTimeout(s, ms));
const skipped = [], files = []; // files: {path, bytes, sha256, kind, data}
async function apiGet(url, tolerate404) {
  for (let i = 1; i <= 24; i++) {
    const r = await fetch(url, { method: 'GET', headers: { Authorization: 'Bearer ' + TOKEN } });
    if (r.ok) return r.json();
    if (i === 1 || i % 6 === 0 || i === 24) { const t = (await r.text().catch(() => '')).slice(0, 160).replace(/Bearer\s+\S+/g, '***'); console.error('attempt', i, 'HTTP', r.status, t); }
    if (r.status === 429 || r.status >= 500 || (r.status === 404 && i < 24)) { await sleep(Math.min(10000 * i, 30000)); continue; } // 404 can be a cold sandbox start
    if (tolerate404 && (r.status === 404 || r.status === 400 || r.status === 403)) return null;
    throw new Error('HTTP ' + r.status + ' on ' + url.replace(APP, '<app>').split('?')[0]);
  }
  throw new Error('Retries exhausted');
}
const safe = p => !(p.includes('..') || path.isAbsolute(p) || p.startsWith('.git/') || p.startsWith('.agents') || /(^|\/)\.env/.test(p));
const { paths } = await apiGet(API + '/file-list');
console.log('file-list OK, files:', paths.length);
if (process.env.LIST_ONLY === '1') process.exit(0);
const prev = fs.existsSync(OUT) ? countFiles(OUT) : 0;
if (paths.length < 20 || (prev && paths.length < prev * 0.5)) { console.error('Refusing to overwrite: suspicious file count', paths.length, 'vs', prev); process.exit(1); }
for (const p of paths) {
  if (!safe(p)) throw new Error('Unsafe path in list');
  const j = await apiGet(API + '/content?path=' + encodeURIComponent(p));
  addText(p, j.content, 'text'); await sleep(250);
}
for (const p of EXTRA_TEXT) {
  if (files.some(f => f.path === p)) continue;
  const j = await apiGet(API + '/content?path=' + encodeURIComponent(p), true);
  if (!j) { skipped.push({ path: p, reason: 'not-readable-or-absent' }); continue; }
  addText(p, j.content, 'text-extra'); await sleep(250);
}
function addText(p, content, kind) {
  if (SECRETS.test(content)) { skipped.push({ path: p, reason: 'secret-pattern-found (not stored)' }); return; }
  const data = Buffer.from(content, 'utf8'); files.push({ path: p, bytes: data.length, sha256: sha(data), kind, data });
}
// ---- media discovery (no token is ever sent to these hosts)
const cand = new Map(); // key -> {url, dest}
const rel = p => { if (!SITE) { skipped.push({ path: p, reason: 'no-site-origin-configured' }); return; } cand.set(p, { url: SITE + '/' + p.replace(/^public\//, ''), dest: p }); };
SEED_MEDIA.forEach(rel);
const REF = /["'(\s=]((?:https:\/\/[A-Za-z0-9.-]+)?\/[A-Za-z0-9_\-./%~]+\.(?:png|jpe?g|gif|webp|svg|ico|woff2?|ttf|mp4|webm|pdf))(?=["')\s?#]|$)/g;
for (const f of files) {
  if (f.kind === 'text-extra' || /\.(lock|json)$/.test(f.path) && f.path.includes('lock')) continue;
  for (const m of f.data.toString('utf8').matchAll(REF)) {
    const ref = m[1];
    try {
      if (ref.startsWith('https://')) { const u = new URL(ref); if (!HOSTS.some(h => h.test(u.hostname))) continue; cand.set(u.href, { url: u.href, dest: 'external-media/' + u.hostname + u.pathname }); }
      else if (!ref.startsWith('//')) { const key = 'public' + ref; if (!files.some(x => x.path === key.replace(/^public/, 'public'))) rel(key); }
    } catch {}
  }
}
let total = 0, n = 0;
for (const [, c] of cand) {
  if (n >= MAX_MEDIA) { skipped.push({ path: c.dest, reason: 'media-count-cap' }); continue; }
  if (files.some(f => f.path === c.dest)) continue;
  if (!safe(c.dest)) { skipped.push({ path: c.dest, reason: 'unsafe-path' }); continue; }
  try {
    const r = await fetch(c.url, { method: 'GET', redirect: 'follow' });
    const ct = r.headers.get('content-type') || '';
    if (!r.ok) { skipped.push({ path: c.dest, reason: 'http-' + r.status }); continue; }
    if (/text\/html/.test(ct)) { skipped.push({ path: c.dest, reason: 'not-found (html fallback)' }); continue; }
    const data = Buffer.from(await r.arrayBuffer());
    if (data.length > MAX_FILE) { skipped.push({ path: c.dest, reason: 'over-25MB' }); continue; }
    if (total + data.length > MAX_TOTAL) { skipped.push({ path: c.dest, reason: 'total-size-cap' }); continue; }
    if (/svg|xml|json|text/.test(ct) && SECRETS.test(data.toString('utf8'))) { skipped.push({ path: c.dest, reason: 'secret-pattern-found (not stored)' }); continue; }
    total += data.length; n++; files.push({ path: c.dest, bytes: data.length, sha256: sha(data), kind: 'media', data });
  } catch (e) { skipped.push({ path: c.dest, reason: 'fetch-error' }); }
  await sleep(150);
}
// ---- write + verify
fs.rmSync(OUT, { recursive: true, force: true });
for (const f of files) { const out = path.join(OUT, f.path); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, f.data); }
let bad = 0;
for (const f of files) if (sha(fs.readFileSync(path.join(OUT, f.path))) !== f.sha256) { bad++; console.error('SHA mismatch on disk:', f.path); }
if (bad) process.exit(1);
const list = files.map(({ data, ...m }) => m).sort((a, b) => a.path.localeCompare(b.path));
const manifest = { generated_utc: new Date().toISOString(), app_id: APP, counts: { text: list.filter(f => f.kind !== 'media').length, media: list.filter(f => f.kind === 'media').length, skipped: skipped.length }, skipped, files: list };
const mtxt = JSON.stringify(manifest, null, 2) + '\n';
fs.writeFileSync(path.join(OUT, '_manifest.json'), mtxt);
fs.writeFileSync('STATUS.json', JSON.stringify({ last_success_utc: manifest.generated_utc, run_id: process.env.GITHUB_RUN_ID || null, text_files: manifest.counts.text, media_files: manifest.counts.media, skipped: skipped.length, secret_flags: skipped.filter(s => /secret/.test(s.reason)).length, manifest_sha256: sha(Buffer.from(mtxt)) }, null, 2) + '\n');
console.log('written text:', manifest.counts.text, 'media:', manifest.counts.media, 'skipped:', skipped.length);
for (const s of skipped) console.log('SKIPPED', s.path, '-', s.reason);
function countFiles(d) { let c = 0; for (const e of fs.readdirSync(d, { withFileTypes: true })) c += e.isDirectory() ? countFiles(path.join(d, e.name)) : 1; return c; }
