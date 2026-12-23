import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { buildProfile, ciCommands, profileClassifier } from '../../src/project/profile.ts';

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'agenticdone-profile-'));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

const kinds = (root: string, cmd: string) => {
  const info = profileClassifier(buildProfile(root))(cmd);
  return info.checks ?? (info.check ? [info.check] : []);
};

test('package.json scripts of any name are resolved to what they run', () => {
  const root = project({
    'package.json': JSON.stringify({ scripts: { check: 'vitest run && tsc --noEmit', verify: 'npm run check', start: 'node server.js' } }),
  });
  assert.deepEqual(kinds(root, 'npm run check'), ['test', 'typecheck']);
  assert.deepEqual(kinds(root, 'npm run verify'), ['test', 'typecheck']);
  assert.deepEqual(kinds(root, 'pnpm check'), ['test', 'typecheck']);
  assert.deepEqual(kinds(root, 'yarn run verify'), ['test', 'typecheck']);
  assert.deepEqual(kinds(root, 'npm run start'), []);
});

test('script cycles terminate', () => {
  const root = project({ 'package.json': JSON.stringify({ scripts: { a: 'npm run b', b: 'npm run a' } }) });
  assert.deepEqual(kinds(root, 'npm run a'), []);
});

test('Makefile and justfile targets', () => {
  const root = project({
    Makefile: 'check: lint unit\n\nunit:\n\tgo test ./...\n\nlint:\n\tgolangci-lint run\n\nci:\n\t$(MAKE) check\n',
    justfile: 'verify:\n    cargo test\n    cargo clippy\n',
  });
  assert.deepEqual(kinds(root, 'make unit'), ['test']);
  assert.deepEqual(kinds(root, 'make check'), ['test']); // via prerequisites
  assert.deepEqual(kinds(root, 'make ci'), ['test']); // via $(MAKE)
  assert.deepEqual(kinds(root, 'just verify'), ['test']);
});

test('pyproject task runners, tox and nox', () => {
  const root = project({
    'pyproject.toml': '[tool.poe.tasks]\ntest = "pytest -q"\ntypes = { cmd = "mypy src" }\n\n[tool.pdm.scripts]\nunit = "pytest tests/unit"\n',
    'tox.ini': '[tox]\nenvlist = py312\n',
  });
  assert.deepEqual(kinds(root, 'poe test'), ['test']);
  assert.deepEqual(kinds(root, 'poe types'), ['typecheck']);
  assert.deepEqual(kinds(root, 'pdm run unit'), ['test']);
  assert.deepEqual(kinds(root, 'tox'), ['test']);
});

test('CI workflow steps define the default checks', () => {
  const root = project({
    'package.json': JSON.stringify({ scripts: { verify: 'jest && tsc --noEmit', lint: 'eslint .' } }),
    '.github/workflows/ci.yml': 'jobs:\n  build:\n    steps:\n      - run: npm ci\n      - run: |\n          npm run lint\n          npm run verify\n',
  });
  const p = buildProfile(root);
  assert.deepEqual([...p.ciChecks].sort(), ['test', 'typecheck']);
  assert.ok(p.sources.includes('.github/workflows/ci.yml'));
});

test('monorepo workspace package scripts are learned', () => {
  const root = project({
    'package.json': JSON.stringify({ workspaces: ['packages/*'] }),
    'packages/api/package.json': JSON.stringify({ scripts: { 'test:unit': 'vitest run' } }),
  });
  assert.deepEqual(kinds(root, 'npm run test:unit'), ['test']);
});

test('built-in knowledge still applies; masked commands stay masked', () => {
  const root = project({ 'package.json': JSON.stringify({ scripts: { check: 'vitest run' } }) });
  const classify = profileClassifier(buildProfile(root));
  assert.equal(classify('pytest -q').check, 'test');
  assert.equal(classify('npm run check | tail -5').masked, true);
  assert.equal(classify('npm run check -- --reporter=dot').check, 'test');
});

test('a missing or unreadable project gives an empty profile, never a crash', () => {
  const p = buildProfile('/definitely/not/here');
  assert.equal(p.commands.size, 0);
  const root = project({ 'package.json': '{ not json' });
  assert.equal(buildProfile(root).commands.size, 0);
});

test('ciCommands reads CircleCI run maps with name and command', () => {
  const yml = [
    'jobs:',
    '  test:',
    '    steps:',
    '      - checkout',
    '      - run:',
    '          name: Unit tests',
    '          command: npm test',
    '      - run:',
    '          name: Types',
    '          command: |',
    '            npm run typecheck',
    '      - run: npm run lint',
  ].join('\n');
  assert.deepEqual(ciCommands(yml), ['npm test', 'npm run typecheck', 'npm run lint']);
});
