import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRelevantChange } from '../../src/changes/relevant.ts';

const root = '/home/dev/code/api';

const relevant = ['src/auth.ts', 'lib/x.py', 'package.json', `${root}/src/a.go`, 'tests/test_auth.py', 'Makefile'];
const notRelevant = [
  'README.md',
  'docs/a.md',
  'notes.txt',
  'CHANGELOG.md',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'Cargo.lock',
  'poetry.lock',
  'src/__snapshots__/x.snap',
  'dist/x.js',
  'build/out.o',
  'coverage/lcov.info',
  '.next/cache/x',
  'node_modules/a/index.js',
  '/tmp/x.ts',
  '/home/dev/.claude/plans/p.md',
  '/home/dev/code/other/src/a.ts',
];

for (const p of relevant) test(`relevant: ${p}`, () => assert.equal(isRelevantChange(p, root), true));
for (const p of notRelevant) test(`not relevant: ${p}`, () => assert.equal(isRelevantChange(p, root), false));

test('root unknown: relative paths count, scratch paths do not', () => {
  assert.equal(isRelevantChange('src/a.ts', undefined), true);
  assert.equal(isRelevantChange('/tmp/a.ts', undefined), false);
  assert.equal(isRelevantChange('/private/var/folders/x/a.ts', undefined), false);
  assert.equal(isRelevantChange('/Users/dev/.codex/memo.md', undefined), false);
  assert.equal(isRelevantChange('/Users/dev/code/api/src/a.ts', undefined), true);
});

test('windows-style separators are handled', () => {
  assert.equal(isRelevantChange('C:\\code\\api\\src\\a.ts', 'C:\\code\\api'), true);
  assert.equal(isRelevantChange('C:\\code\\api\\README.md', 'C:\\code\\api'), false);
});

test('a project that itself lives in a temp folder still has relevant changes', () => {
  assert.equal(isRelevantChange('/tmp/work/app/src/a.ts', '/tmp/work/app'), true);
  assert.equal(isRelevantChange('/private/var/folders/x/T/app/src/a.ts', '/private/var/folders/x/T/app'), true);
  assert.equal(isRelevantChange('/tmp/work/app/.claude/notes.json', '/tmp/work/app'), false);
  assert.equal(isRelevantChange('/tmp/scratch.ts', '/home/dev/code/app'), false);
  assert.equal(isRelevantChange('/tmp/scratch.ts', undefined), false);
});
