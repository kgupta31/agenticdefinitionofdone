import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeDefinition } from '../../src/dod/write.ts';

const doc = { done: [{ name: 'tests', run: 'npm test' }] };
function withDir(fn: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'agenticdone-write-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('writes the file and leaves no temp file behind', () => {
  withDir((dir) => {
    writeDefinition(dir, doc);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, '.agenticdone.json'), 'utf8')), doc);
    assert.deepEqual(readdirSync(dir), ['.agenticdone.json']);
  });
});

test('an existing file is never clobbered unless overwrite is asked for', () => {
  withDir((dir) => {
    writeFileSync(join(dir, '.agenticdone.json'), 'MINE');
    assert.throws(() => writeDefinition(dir, doc), /already exists/);
    assert.equal(readFileSync(join(dir, '.agenticdone.json'), 'utf8'), 'MINE');
    assert.deepEqual(readdirSync(dir), ['.agenticdone.json'], 'temp file removed after the refusal');
    writeDefinition(dir, doc, { overwrite: true });
    assert.deepEqual(JSON.parse(readFileSync(join(dir, '.agenticdone.json'), 'utf8')), doc);
  });
});

test('a failed swap removes its temp file', () => {
  withDir((dir) => {
    mkdirSync(join(dir, '.agenticdone.json')); // a folder where the file should go makes the rename fail
    assert.throws(() => writeDefinition(dir, doc, { overwrite: true }));
    assert.deepEqual(readdirSync(dir), ['.agenticdone.json']);
  });
});

test('an invalid definition is refused before anything is written', () => {
  withDir((dir) => {
    assert.throws(() => writeDefinition(dir, { done: [1] }), /unusable/);
    assert.deepEqual(readdirSync(dir), []);
  });
});
