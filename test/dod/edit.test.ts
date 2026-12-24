import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addItem, refreshScanItems, toFileItems } from '../../src/dod/edit.ts';
import { parseConfig } from '../../src/dod/load.ts';

const scan = (name: string, run: string, extra: object = {}) => ({ name, run, source: 'scan' as const, ...extra });

test('refresh replaces scan items and never touches the user\'s own', () => {
  const file = [{ name: 'tests', run: 'npm test', source: 'scan' }, { name: 'mine', run: 'npm run smoke' }, { name: 'old', run: 'x', source: 'scan' }];
  const next = refreshScanItems(file, [scan('tests', 'npm run check'), scan('typecheck', 'npm run typecheck')]);
  assert.deepEqual(next, [{ name: 'tests', run: 'npm run check', source: 'scan' }, { name: 'mine', run: 'npm run smoke' }, { name: 'typecheck', run: 'npm run typecheck', source: 'scan' }]);
});

test('refresh does not add a scan item whose name the user already uses', () => {
  const next = refreshScanItems([{ name: 'tests', run: 'make test' }], [scan('tests', 'npm test')]);
  assert.deepEqual(next, [{ name: 'tests', run: 'make test' }]);
});

test('refresh keeps a suggested rule switched on if the user switched it on', () => {
  const file = [{ name: 'lint', run: 'npm run lint', source: 'scan' }]; // the user removed "off": true
  const next = refreshScanItems(file, [scan('lint', 'npm run lint', { off: true })]);
  assert.deepEqual(next, [{ name: 'lint', run: 'npm run lint', source: 'scan' }]);
  const stillOff = refreshScanItems([{ name: 'lint', run: 'npm run lint', off: true, source: 'scan' }], [scan('lint', 'npm run lint', { off: true })]);
  assert.deepEqual(stillOff, [{ name: 'lint', run: 'npm run lint', off: true, source: 'scan' }]);
});

test('refresh leaves the user\'s own items as the very same objects', () => {
  const mine = { name: 'mine', run: 'npm run smoke', when: { changed: ['src/**'] } };
  const next = refreshScanItems([mine], []);
  assert.equal(next[0], mine);
});

test('addItem appends a valid item, trims it, and the result still parses', () => {
  const next = addItem([{ name: 'tests', run: 'npm test' }], { name: ' checkout smoke ', run: ' npm run smoke:checkout ', when: ['src/checkout/**'] });
  assert.deepEqual(next.at(-1), { name: 'checkout smoke', run: 'npm run smoke:checkout', when: { changed: ['src/checkout/**'] } });
  assert.doesNotThrow(() => parseConfig(JSON.stringify({ done: next })));
});

test('addItem refuses a duplicate name (any case), an empty command, a multi-line command and a bad pattern', () => {
  const file = [{ name: 'Tests', run: 'npm test' }];
  assert.throws(() => addItem(file, { name: 'tests', run: 'x' }), /already/);
  assert.throws(() => addItem(file, { name: 'a', run: '  ' }), /command/);
  assert.throws(() => addItem(file, { name: 'a', run: 'npm test\nrm x' }), /one line/);
  assert.throws(() => addItem(file, { name: 'a', run: 'npm test', when: ['src/{a,b}'] }), /pattern/);
  assert.throws(() => addItem(file, { name: ' ', run: 'x' }), /name/);
});

test('toFileItems writes off flags and sources but never the reasons', () => {
  const withReason = { name: 'lint', run: 'npm run lint', off: true, source: 'scan', reason: 'found' } as never;
  assert.deepEqual(toFileItems([withReason]), [{ name: 'lint', run: 'npm run lint', off: true, source: 'scan' }]);
});

test('addItem refuses control characters, long names, junk commands and a 201st item', () => {
  assert.throws(() => addItem([], { name: 'bad\u001b[31mname', run: 'npm test' }), /control characters/);
  assert.throws(() => addItem([], { name: 'ok', run: 'npm\u001b[0m test' }), /control characters/);
  assert.throws(() => addItem([], { name: 'x'.repeat(81), run: 'npm test' }), /80 characters/);
  assert.doesNotThrow(() => addItem([], { name: 'x'.repeat(80), run: 'npm test' }));
  for (const junk of [';;', ')', '&& ls', '|']) assert.throws(() => addItem([], { name: 'j', run: junk }), /does not start like a command/);
  for (const good of ['npm test', './scripts/check.sh', 'make ok', 'python -m pytest', '$HOME/bin/x']) assert.doesNotThrow(() => addItem([], { name: 'g', run: good }), good);
  const full = Array.from({ length: 200 }, (_, i) => ({ name: `c${i}`, run: 'make ok' }));
  assert.throws(() => addItem(full, { name: 'one more', run: 'make ok' }), /most I will keep \(200\)/);
});
