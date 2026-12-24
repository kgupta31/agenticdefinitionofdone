import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { redact } from '../src/redact.ts';

// Built at runtime so this file never contains a real-looking secret literal.
const fake = (prefix: string, n = 32) => prefix + 'a1B2'.repeat(Math.ceil(n / 4)).slice(0, n);

const secrets = [
  fake('sk-ant-'),
  fake('sk-proj-'),
  fake('ghp_'),
  fake('xoxb-', 20),
  'AKIA' + 'ABCDEFGHIJKLMNOP',
  fake('sk_live_', 24),
  fake('gsk_', 40),
  'postgres://admin:' + 'hunter2hunter2' + '@db.example.com/app',
  'API_KEY=' + fake('', 24),
  '-----BEGIN PRIVATE KEY-----\n' + fake('', 64) + '\n-----END PRIVATE KEY-----',
];

for (const s of secrets) {
  test(`redacts ${s.slice(0, 12)}…`, () => {
    const out = redact(`before ${s} after`, 400);
    // The secret part must be gone; for a URL that is the password (the host may stay).
    const secretPart = s.includes('://') ? 'hunter2' : s.slice(-10);
    assert.ok(!out.includes(secretPart), out);
    assert.match(out, /\[redacted\]/);
  });
}

test('caps length and collapses whitespace', () => {
  const out = redact('word '.repeat(100), 40);
  assert.equal(out.length, 40);
  assert.ok(out.endsWith('…'));
  assert.equal(redact('a\n\n  b'), 'a b');
});

test('leaves ordinary text alone', () => {
  assert.equal(redact('All 42 tests pass.'), 'All 42 tests pass.');
});

describe('terminal safety', () => {
  test('control characters, including ESC, never survive redaction', () => {
    const out = redact('All done! \x1b[2J \x07 bell \u009b31m tests pass', 400);
    assert.doesNotMatch(out, /[\u0000-\u001f\u007f-\u009f]/);
    assert.match(out, /All done!/);
    assert.match(out, /tests pass/);
  });
  test('a hostile huge message is scanned in bounded time', () => {
    const start = Date.now();
    redact('a://x:'.repeat(40_000), 160);
    assert.ok(Date.now() - start < 500, 'redaction of a 240 KB message must stay fast');
  });
  test('stripControls removes escapes from names', async () => {
    const { stripControls } = await import('../src/redact.ts');
    assert.equal(stripControls('proj\x1b[31mX'), 'proj [31mX');
  });
});
