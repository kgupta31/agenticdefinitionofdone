// Repo hygiene: the files that make the project safe to open up later exist and say what we promise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

test('dependabot watches npm and github actions weekly', () => {
  const y = read('.github/dependabot.yml');
  assert.match(y, /package-ecosystem: npm/);
  assert.match(y, /package-ecosystem: github-actions/);
  assert.equal((y.match(/interval: weekly/g) ?? []).length, 2);
});

test('CODEOWNERS covers everything and the sensitive paths', () => {
  const c = read('.github/CODEOWNERS');
  assert.match(c, /^\*\s+@\S+/m);
  for (const p of ['/src/readers/', '/docs/privacy.md', '/SECURITY.md']) assert.ok(c.includes(p), p);
});

test('releasing guide exists and is linked', () => {
  assert.ok(existsSync(join(root, 'docs/releasing.md')));
  assert.match(read('README.md'), /docs\/releasing\.md/);
  assert.match(read('docs/releasing.md'), /Before going public/);
});

test('npm publishing is locked unless the owner opts in', async () => {
  const { spawnSync } = await import('node:child_process');
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts.prepublishOnly, /prepublish-guard/);
  const guard = join(root, 'scripts/prepublish-guard.mjs');
  const env = { ...process.env };
  delete env.AGENTICDONE_ALLOW_PUBLISH;
  const locked = spawnSync(process.execPath, [guard], { env, encoding: 'utf8' });
  assert.equal(locked.status, 1);
  assert.match(locked.stderr, /locked/i);
  const open = spawnSync(process.execPath, [guard], { env: { ...env, AGENTICDONE_ALLOW_PUBLISH: 'yes' } });
  assert.equal(open.status, 0);
});

test('package metadata points at this repo and ships only the built file, README and licence', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.repository.url, /kgupta31\/agenticdefinitionofdone/);
  assert.deepEqual(pkg.files, ['dist/agenticdone.mjs', 'README.md']);
  assert.equal(pkg.name, 'agenticdefinitionofdone');
  assert.deepEqual(Object.keys(pkg.bin).sort(), ['agenticdefinitionofdone', 'agenticdone']);
});

test('code of conduct is the Contributor Covenant with a real contact', () => {
  const c = read('CODE_OF_CONDUCT.md');
  assert.match(c, /Contributor Covenant/);
  assert.doesNotMatch(c, /INSERT CONTACT METHOD/);
});

test('CI runs on pushes to main and on pull requests', () => {
  const y = read('.github/workflows/ci.yml');
  assert.match(y, /push:\s*\n\s+branches: \[main\]/);
  assert.match(y, /^\s+pull_request:/m);
});

test('README badges point at this repo, not the old name', () => {
  const r = read('README.md');
  assert.match(r, /kgupta31\/agenticdefinitionofdone/);
  assert.doesNotMatch(r, /kgupta31\/didit/);
});

test('no banned employer or product names anywhere in tracked docs and config', () => {
  const banned = /salesforce|agentforce|mulesoft|tableau|shadow ai/i;
  for (const f of ['README.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'CODE_OF_CONDUCT.md', 'SECURITY.md',
    'docs/releasing.md', '.github/CODEOWNERS', '.github/dependabot.yml', 'package.json']) {
    assert.doesNotMatch(read(f), banned, f);
  }
});

test('public-snapshot makes a one-commit copy with no old history', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, existsSync: ex } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dest = join(mkdtempSync(join(tmpdir(), 'snap-')), 'out');
  const log = (...a: string[]) => execFileSync('git', a, { cwd: dest, encoding: 'utf8' });
  execFileSync(process.execPath, [join(root, 'scripts/public-snapshot.mjs'), dest], { cwd: root });
  assert.equal(log('rev-list', '--count', 'HEAD').trim(), '1');
  assert.doesNotMatch(log('log', '--format=%B'), /claude\.ai\/code\/session/);
  assert.ok(ex(join(dest, 'package.json')));
  assert.ok(!ex(join(dest, 'node_modules')) && !ex(join(dest, 'dist')), 'ignored folders must not be copied');
  // refuses to overwrite a non-empty folder
  assert.throws(() => execFileSync(process.execPath, [join(root, 'scripts/public-snapshot.mjs'), dest], { cwd: root, stdio: 'pipe' }));
});

test('no wording about the maintainer\'s employer, approval processes or other ventures', async () => {
  const { readdirSync, statSync } = await import('node:fs');
  const skip = new Set(['node_modules', 'dist', '.git', 'fixtures']);
  const walk = (d: string): string[] =>
    readdirSync(join(root, d)).flatMap((f) => {
      // `.test-tmp-*` is scratch space other tests create and delete while this scan runs; it is never project content.
      if (skip.has(f) || f.startsWith('.test-tmp-')) return [];
      const rel = d ? `${d}/${f}` : f;
      return statSync(join(root, rel)).isDirectory() ? walk(rel) : /\.(md|json|ya?ml|mjs)$/.test(f) && f !== 'package-lock.json' ? [rel] : [];
    });
  const re = /open-source office|employer|owner'?s startup|moonlight|\bvisa\b/i;
  for (const f of walk('')) assert.doesNotMatch(read(f), re, f);
});
