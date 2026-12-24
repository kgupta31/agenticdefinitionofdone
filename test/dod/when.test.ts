import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig } from '../../src/dod/load.ts';

const parse = (done: unknown[], extra: object = {}) => parseConfig(JSON.stringify({ done, ...extra }));

test('an old-style file parses to exactly the same items as before', () => {
  assert.deepEqual(parse([{ name: 'tests', run: 'npm test' }, { name: 't', check: 'typecheck' }]), [
    { name: 'tests', run: 'npm test' },
    { name: 't', check: 'typecheck' },
  ]);
});

test('when, source and a companion item are accepted', () => {
  const items = parse([
    { name: 'migrations', run: 'npm run check:migrations', when: { changed: ['db/**'] }, source: 'scan' },
    { name: 'tests accompany code', also: 'test-file-changed', when: { changed: ['src/**'] } },
  ]);
  assert.deepEqual(items, [
    { name: 'migrations', run: 'npm run check:migrations', when: { changed: ['db/**'] }, source: 'scan' },
    { name: 'tests accompany code', also: 'test-file-changed', when: { changed: ['src/**'] } },
  ]);
});

test('_examples is ignored, and off items are still dropped', () => {
  const items = parse([{ name: 'a', run: 'x', off: true }, { name: 'b', run: 'y' }], { _examples: [{ name: 'example', run: 'npm run smoke' }] });
  assert.deepEqual(items, [{ name: 'b', run: 'y' }]);
});

test('a bad when names the item and the pattern', () => {
  assert.throws(() => parse([{ name: 'm', run: 'x', when: { changed: ['src/{a,b}/**'] } }]), /done\[0\].*"src\/\{a,b\}\/\*\*".*not supported/);
  assert.throws(() => parse([{ name: 'm', run: 'x', when: ['db/**'] }]), /done\[0\].*"when".*changed/);
  assert.throws(() => parse([{ name: 'm', run: 'x', when: { changed: [] } }]), /done\[0\].*at least one/);
});

test('an unknown also value is refused with the allowed value', () => {
  assert.throws(() => parse([{ name: 'x', also: 'docs-changed' }]), /done\[0\].*"also".*test-file-changed/);
});

test('a companion item needs no run, but any other item still does', () => {
  assert.doesNotThrow(() => parse([{ name: 'x', also: 'test-file-changed' }]));
  assert.throws(() => parse([{ name: 'x' }]), /needs a "run" command/);
});

test('source must be "scan" when present', () => {
  assert.throws(() => parse([{ name: 'x', run: 'y', source: 'robot' }]), /done\[0\].*"source"/);
});

test('a pattern with too many wildcard groups is refused, naming the item', () => {
  assert.throws(() => parse([{ name: 'm', run: 'x', when: { changed: ['a/*/*/*/*/*'] } }]), /done\[0\].*"a\/\*\/\*\/\*\/\*\/\*".*too many wildcards/);
});

test('more than 50 when.changed patterns is refused, naming the item', () => {
  const many = Array.from({ length: 80 }, (_, i) => `d${i}/**`);
  assert.throws(() => parse([{ name: 'a', run: 'x' }, { name: 'b', run: 'x' }, { name: 'c', run: 'x', when: { changed: many } }]), /done\[2\] "when.changed" has 80 patterns; 50 is the most/);
  assert.doesNotThrow(() => parse([{ name: 'c', run: 'x', when: { changed: many.slice(0, 50) } }]));
});

test('a companion rule cannot also be a command', () => {
  assert.throws(() => parse([{ name: 'c', also: 'test-file-changed', run: 'npm test' }]), /companion rule is not a command/);
  assert.throws(() => parse([{ name: 'c', also: 'test-file-changed', check: 'test' }]), /companion rule is not a command/);
});
