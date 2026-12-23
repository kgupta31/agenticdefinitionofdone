import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { buildProfile } from '../../src/project/profile.ts';
import { loadChecklist, parseConfig } from '../../src/dod/load.ts';

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'agenticdone-dod-'));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}
const load = (root: string) => loadChecklist(root, buildProfile(root));

test('.agenticdone.json is used when present; "off" items are skipped', () => {
  const root = project({
    '.agenticdone.json': JSON.stringify({ done: [{ name: 'tests', run: 'npm test' }, { name: 'lint', run: 'npm run lint' }, { name: 'build', run: 'npm run build', off: true }] }),
  });
  assert.deepEqual(load(root), { items: [{ name: 'tests', run: 'npm test' }, { name: 'lint', run: 'npm run lint' }], source: 'file' });
});

test('CI checks become the default definition of done', () => {
  const root = project({
    'package.json': JSON.stringify({ scripts: { verify: 'vitest run && tsc --noEmit', test: 'vitest run' } }),
    '.github/workflows/ci.yml': 'jobs:\n  t:\n    steps:\n      - run: npm run verify\n',
  });
  assert.deepEqual(load(root), { items: [{ name: 'tests', check: 'test' }, { name: 'typecheck', check: 'typecheck' }], source: 'ci' });
});

test('without CI, the project scripts and markers decide', () => {
  assert.deepEqual(load(project({ 'package.json': JSON.stringify({ scripts: { test: 'jest' } }) })), {
    items: [{ name: 'tests', check: 'test' }],
    source: 'project',
  });
  assert.deepEqual(load(project({ 'go.mod': 'module example.com/api\n' })).items, [{ name: 'tests', check: 'test' }]);
  assert.deepEqual(load(project({ 'pyproject.toml': '[tool.pytest.ini_options]\naddopts = "-q"\n' })).items, [{ name: 'tests', check: 'test' }]);
});

test('nothing to go on → no checklist (never a failure)', () => {
  assert.deepEqual(load(project({ 'README.md': '# hi' })), { items: null, source: 'none' });
  assert.deepEqual(loadChecklist('/not/here', buildProfile('/not/here')), { items: null, source: 'none' });
});

test('an invalid .agenticdone.json falls back to the default, with a clear warning', () => {
  const root = project({ '.agenticdone.json': '{ "done": [ { "name": "tests", } ] }', 'package.json': JSON.stringify({ scripts: { test: 'jest' } }) });
  const c = load(root);
  assert.equal(c.source, 'project');
  assert.match(c.warning!, /not valid JSON.*no comments or trailing commas/);
});

test('parseConfig explains each mistake', () => {
  assert.throws(() => parseConfig('{}'), /needs a "done" list/);
  assert.throws(() => parseConfig('{"done":[{"run":"npm test"}]}'), /done\[0\] needs a "name"/);
  assert.throws(() => parseConfig('{"done":[{"name":"x"}]}'), /needs a "run" command/);
  assert.throws(() => parseConfig('{"done":[{"name":"x","check":"lint"}]}'), /"check" must be "test" or "typecheck"/);
});
