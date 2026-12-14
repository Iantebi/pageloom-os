// Self-test of the activation package: builds the per-app kit locally (DRY_RUN, no network, no gh) with a dummy app id.
import test from 'node:test'; import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process'; import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
function build(slug, app, site = '') {
  let bash = 'bash';
  const out = execFileSync(bash, [join(here, 'onboard.sh'), slug, app, site], { env: { ...process.env, DRY_RUN: '1', PAGELOOM_ORG: 'dummy-org' }, encoding: 'utf8' });
  const m = out.match(/DRY_RUN_DIR=(.+)/); assert.ok(m, out);
  return m[1].trim().replace(/^\/tmp\//, '') && m[1].trim();
}
const walk = d => readdirSync(d).flatMap(n => n === '.git' ? [] : (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));

for (const [label, site] of [['b2', ''], ['b5', 'https://demo.example.test']]) {
  test(`kit for ${label} is complete, schedule-capable and secret-free`, () => {
    const dir = build(`demo-${label}`, 'a1b2c3d4e5f6a1b2c3d4e5f6', site);
    const cfg = JSON.parse(readFileSync(join(dir, 'backup.config.json'), 'utf8'));
    assert.equal(cfg.app_id, 'a1b2c3d4e5f6a1b2c3d4e5f6'); assert.equal(cfg.site_origin, site || null);
    for (const f of ['scripts/backup.mjs', '.github/workflows/backup.yml', '.github/workflows/freshness.yml', '.gitattributes', 'README.md']) assert.ok(existsSync(join(dir, f)), f);
    const backup = readFileSync(join(dir, '.github/workflows/backup.yml'), 'utf8');
    assert.match(backup, /secrets\.BASE44_READONLY_TOKEN/); assert.match(backup, /cron:/); assert.match(backup, /workflow_dispatch/);
    assert.match(readFileSync(join(dir, '.github/workflows/freshness.yml'), 'utf8'), /contents: read/);
    for (const f of walk(dir)) assert.doesNotMatch(readFileSync(f, 'utf8'), /(ghp_|github_pat_|AIza)[A-Za-z0-9_]{10,}/, f); // no token-like values
  });
}
test('a malformed app id is refused before anything is built', () => {
  assert.throws(() => execFileSync('bash', [join(here, 'onboard.sh'), 'x', 'not-an-id'], { env: { ...process.env, DRY_RUN: '1' }, stdio: 'pipe' }));
});
