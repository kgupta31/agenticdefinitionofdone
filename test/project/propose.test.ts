import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildProfile } from '../../src/project/profile.ts';
import { proposeAll } from '../../src/project/propose.ts';

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'agenticdone-propose-'));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}
const scan = (root: string) => proposeAll(root, buildProfile(root));
const by = (p: ReturnType<typeof scan>, name: string) => p.items.find((i) => i.name === name);
const CI = (steps: string[]) => `jobs:\n  t:\n    steps:\n${steps.map((s) => `      - run: ${s}\n`).join('')}`;
const PKG = (scripts: Record<string, string>) => JSON.stringify({ scripts });

test('layer 1: found checks keep their CI-decides rule and now carry a reason and source', () => {
  const root = project({ 'package.json': PKG({ test: 'vitest run', typecheck: 'tsc --noEmit' }), '.github/workflows/ci.yml': CI(['npm test', 'npm run typecheck']) });
  const p = scan(root);
  assert.equal(by(p, 'tests')!.source, 'scan');
  assert.equal(by(p, 'tests')!.off, undefined);
  assert.match(p.reasons.tests!, /CI runs/);
});

test('layer 1: a check CI does not run is off, and says so', () => {
  const root = project({ 'package.json': PKG({ test: 'vitest run', lint: 'eslint .' }), '.github/workflows/ci.yml': CI(['npm test']) });
  const p = scan(root);
  assert.equal(by(p, 'lint')!.off, true);
  assert.match(p.reasons.lint!, /does not run/);
});

test('layer 2: source and test folders propose "tests accompany code", off by default', () => {
  const root = project({ 'package.json': PKG({ test: 'vitest run' }), 'src/a.ts': '', 'src/a.test.ts': '' });
  const item = by(scan(root), 'tests accompany code')!;
  assert.equal(item.also, 'test-file-changed');
  assert.deepEqual(item.when, { changed: ['src/**'] });
  assert.equal(item.off, true, 'a suggested rule is opt-in');
});

test('layer 2 is not proposed when there are no test files to compare with', () => {
  const root = project({ 'package.json': PKG({ test: 'vitest run' }), 'src/a.ts': '' });
  assert.equal(by(scan(root), 'tests accompany code'), undefined);
});

test('layer 3: a check script tied to an existing folder gets a when, required if CI runs it', () => {
  const root = project({
    'package.json': PKG({ test: 'vitest run', 'check:migrations': 'node scripts/m.mjs' }),
    '.github/workflows/ci.yml': CI(['npm test', 'npm run check:migrations']),
    'db/001.sql': '',
  });
  const m = by(scan(root), 'check:migrations')!;
  assert.deepEqual(m.when, { changed: ['db/**'] });
  assert.equal(m.off, undefined);
});

test('layer 3: when the folder cannot be identified there is no when, never a guess', () => {
  const root = project({ 'package.json': PKG({ test: 'vitest run', 'check:widgets': 'node w.mjs' }), '.github/workflows/ci.yml': CI(['npm test', 'npm run check:widgets']) });
  assert.equal(by(scan(root), 'check:widgets')!.when, undefined);
});

test('layer 3: an ambiguous folder name (two candidates) gets no when', () => {
  const root = project({
    'package.json': PKG({ test: 'vitest run', 'check:billing': 'node b.mjs' }),
    '.github/workflows/ci.yml': CI(['npm test', 'npm run check:billing']),
    'src/billing/a.ts': '',
    'packages/billing/b.ts': '',
  });
  assert.equal(by(scan(root), 'check:billing')!.when, undefined);
});

test('layer 3: a folder that is only a file, not a directory, is not used', () => {
  const root = project({
    'package.json': PKG({ test: 'vitest run', 'check:billing': 'node b.mjs' }),
    '.github/workflows/ci.yml': CI(['npm test', 'npm run check:billing']),
    billing: 'not a folder',
  });
  assert.equal(by(scan(root), 'check:billing')!.when, undefined);
});

test('layer 4: gaps are listed as advice and never become items', () => {
  const root = project({ 'package.json': PKG({ test: 'vitest run' }), 'tsconfig.json': '{}' });
  const p = scan(root);
  assert.ok(p.gaps.some((g) => /typecheck/i.test(g)));
  assert.ok(p.gaps.some((g) => /lint/i.test(g)));
  assert.equal(p.items.some((i) => /typecheck|lint/.test(i.name)), false);
});

test('an empty folder yields nothing and does not crash', () => {
  const p = scan(project({}));
  assert.deepEqual(p.items, []);
});

test('a symlink loop is not followed and does not hang or throw', () => {
  const root = project({ 'package.json': PKG({ test: 'vitest run' }), 'src/a.ts': '' });
  symlinkSync(root, join(root, 'src', 'loop'), 'dir');
  const p = scan(root);
  assert.equal(by(p, 'tests accompany code'), undefined, 'a test file seen only through a link does not count');
});

test('a symlinked test folder does not count as test files', () => {
  const other = project({ 'a.test.ts': '' });
  const root = project({ 'package.json': PKG({ test: 'vitest run' }), 'src/a.ts': '' });
  symlinkSync(other, join(root, 'linked'), 'dir');
  assert.equal(by(scan(root), 'tests accompany code'), undefined);
});

test('an unreadable folder does not throw', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const root = project({ 'package.json': PKG({ test: 'vitest run' }), 'src/a.ts': '', 'secret/x.ts': '' });
  chmodSync(join(root, 'secret'), 0o000);
  try {
    const p = scan(root);
    assert.ok(Array.isArray(p.items));
  } finally {
    chmodSync(join(root, 'secret'), 0o755);
  }
});

test('a huge folder is bounded by the entry cap, so the first run stays fast', () => {
  const root = project({ 'package.json': PKG({ test: 'vitest run' }), 'src/a.ts': '' });
  mkdirSync(join(root, 'aaa'));
  for (let i = 0; i < 6000; i++) writeFileSync(join(root, 'aaa', `f${i}.txt`), '');
  mkdirSync(join(root, 'zzz'));
  writeFileSync(join(root, 'zzz', 'late.test.ts'), '');
  const started = Date.now();
  const p = scan(root);
  assert.ok(Date.now() - started < 3000);
  assert.ok(Array.isArray(p.items), 'still returns a proposal');
});

for (const word of ['coverage', 'dist', 'test', 'build', 'src']) {
  test(`layer 3: check:${word} is not tied to a ${word}/ folder, and is still required when CI runs it`, () => {
    const key = `check:${word}`;
    const root = project({
      'package.json': PKG({ test: 'vitest run', [key]: 'node c.mjs' }),
      '.github/workflows/ci.yml': CI(['npm test', `npm run ${key}`]),
      [`${word}/x.txt`]: '',
    });
    const item = by(scan(root), key)!;
    assert.ok(item, 'still proposed');
    assert.equal(item.when, undefined);
    assert.equal(item.off, undefined);
  });
}
