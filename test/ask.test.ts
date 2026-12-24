import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { makeAsk } from '../src/cli/ask.ts';

const streams = () => ({ input: new PassThrough(), output: new PassThrough() });

test('the real ask returns what was typed', async () => {
  const { input, output } = streams();
  const p = makeAsk(input, output)('? ');
  input.write('s\n');
  assert.equal(await p, 's');
});

test('an empty line is an empty answer, not quit', async () => {
  const { input, output } = streams();
  const p = makeAsk(input, output)('? ');
  input.write('\n');
  assert.equal(await p, '');
});

test('input that ends with no answer is "q"', async () => {
  const { input, output } = streams();
  const p = makeAsk(input, output)('? ');
  input.end();
  assert.equal(await p, 'q');
});

test('two questions in a row on one stream each get their own answer', async () => {
  const { input, output } = streams();
  const ask = makeAsk(input, output);
  const p1 = ask('1? ');
  input.write('r\n');
  assert.equal(await p1, 'r');
  const p2 = ask('2? ');
  input.write('w\n');
  assert.equal(await p2, 'w');
});
