import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkGlob, globToRegExp, matchesAny, relativePath } from '../../src/changes/glob.ts';

test('* stays inside a folder, ** crosses folders, ? is one character', () => {
  assert.equal(globToRegExp('src/*.ts').test('src/a.ts'), true);
  assert.equal(globToRegExp('src/*.ts').test('src/deep/a.ts'), false);
  assert.equal(globToRegExp('src/**').test('src/deep/er/a.ts'), true);
  assert.equal(globToRegExp('src/**').test('lib/a.ts'), false);
  assert.equal(globToRegExp('db/migration?.sql').test('db/migration1.sql'), true);
  assert.equal(globToRegExp('db/migration?.sql').test('db/migration12.sql'), false);
});

test('a pattern with no slash matches that name at any depth', () => {
  assert.equal(matchesAny(['*.sql'], 'db/a.sql'), true);
  assert.equal(matchesAny(['*.sql'], 'a.sql'), true);
  assert.equal(matchesAny(['*.sql'], 'a.ts'), false);
});

test('regex characters in a path are literal', () => {
  assert.equal(globToRegExp('a+b/(x).ts').test('a+b/(x).ts'), true);
  assert.equal(globToRegExp('a.b/**').test('aXb/c'), false);
});

test('**/ matches zero or more folders', () => {
  assert.equal(globToRegExp('**/x.ts').test('x.ts'), true);
  assert.equal(globToRegExp('**/x.ts').test('a/b/x.ts'), true);
});

test('checkGlob explains what is wrong in plain words', () => {
  assert.equal(checkGlob('src/**'), null);
  assert.match(checkGlob('')!, /non-empty/);
  assert.match(checkGlob(42)!, /non-empty/);
  assert.match(checkGlob('src/{a,b}/**')!, /not supported/);
  assert.match(checkGlob('[ab].ts')!, /not supported/);
  assert.match(checkGlob('/abs/path')!, /relative/);
});

test('relativePath makes a project-relative, forward-slash path', () => {
  assert.equal(relativePath('/code/api', '/code/api/src/a.ts'), 'src/a.ts');
  assert.equal(relativePath('C:\\code\\api', 'C:\\code\\api\\src\\a.ts'), 'src/a.ts');
  assert.equal(relativePath('/code/api', './src/a.ts'), 'src/a.ts');
  assert.equal(relativePath(undefined, 'src/a.ts'), 'src/a.ts');
  assert.equal(relativePath('/code/api', '/other/a.ts'), '/other/a.ts');
});

test('checkGlob rejects too-long, control-character, ./ and ../ patterns', () => {
  assert.match(checkGlob('a'.repeat(201))!, /too long/);
  assert.match(checkGlob('a\u0001b')!, /control/);
  assert.match(checkGlob('./src/**')!, /\.\//);
  assert.match(checkGlob('../src/**')!, /\.\.\//);
  assert.match(checkGlob('*a*a*a*a*a*b')!, /too many wildcards/);
});

test('repeated **/ cannot cause catastrophic backtracking', () => {
  const t = performance.now();
  assert.equal(globToRegExp('**/'.repeat(12) + 'x.ts').test('a/'.repeat(30) + 'y.ts'), false);
  assert.equal(globToRegExp('**/'.repeat(12) + 'x.ts').test('a/b/x.ts'), true);
  assert.ok(performance.now() - t < 200);
});

test('a long run of stars stays fast', () => {
  const t = performance.now();
  assert.equal(globToRegExp('*'.repeat(150) + 'b').test('a'.repeat(60)), false);
  assert.equal(globToRegExp('*a'.repeat(4) + 'b').test('a'.repeat(60)), false);
  assert.throws(() => globToRegExp('*a'.repeat(8) + 'b'), /too many wildcards/);
  assert.ok(performance.now() - t < 200);
});

test('hostile patterns against long paths finish fast (no backtracking blow-up)', () => {
  const cases: Array<[string, string]> = [
    ['*a*a*a*a', 'a'.repeat(400) + 'b'],
    ['*a*a*a*a', 'a'.repeat(900) + 'b'],
    ['**a**a**a**a', 'a'.repeat(900) + 'b'],
    ['a*a*a*a*b', 'a'.repeat(900) + 'c'],
    ['**/a/**/a/**/a/**/b', 'a/'.repeat(450) + 'c'],
  ];
  for (const [pattern, path] of cases) {
    const start = process.hrtime.bigint();
    assert.equal(globToRegExp(pattern).test(path), false);
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    assert.ok(ms < 100, `${pattern} took ${ms}ms`);
  }
  // 4000 characters is not a real path: never a match, and instant
  const start = process.hrtime.bigint();
  assert.equal(matchesAny(['*a*a*a*a', '**a**a**a**a', 'a*a*a*a*b'], 'a'.repeat(4000) + 'b'), false);
  assert.ok(Number(process.hrtime.bigint() - start) / 1e6 < 100);
});

/** The old regex implementation, kept here only as a reference for semantics. */
function referenceRegExp(raw: string): RegExp {
  const pattern = raw.replace(/(?:\*\*\/)+/g, '**/').replace(/\*{3,}/g, '**');
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        i++;
        if (pattern[i + 1] === '/') {
          i++;
          re += '(?:.*/)?';
        } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${pattern.includes('/') ? '' : '(?:.*/)?'}${re}$`);
}

test('the linear matcher agrees with the reference regex on generated patterns and paths', () => {
  let seed = 12345;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
  const pick = (xs: string[]) => xs[rnd(xs.length)]!;
  const patAtoms = ['a', 'b', '.', '/', '*', '**', '?', '**/', 'ab'];
  const pathAtoms = ['a', 'b', '.', '/', 'ab'];
  let checked = 0;
  let matched = 0;
  for (let n = 0; n < 400; n++) {
    let pattern = '';
    for (let k = 1 + rnd(6); k > 0; k--) pattern += pick(patAtoms);
    if (checkGlob(pattern) !== null) continue;
    const ref = referenceRegExp(pattern);
    const mine = globToRegExp(pattern);
    for (let m = 0; m < 6; m++) {
      let path = '';
      for (let k = rnd(8); k > 0; k--) path += pick(pathAtoms);
      assert.equal(mine.test(path), ref.test(path), `pattern ${JSON.stringify(pattern)} path ${JSON.stringify(path)}`);
      checked++;
      if (ref.test(path)) matched++;
    }
  }
  assert.ok(checked >= 200, `only ${checked} pairs`);
  assert.ok(matched >= 20, `only ${matched} matching pairs, so the test would prove little`);
});

test('a path over 1000 characters never matches', () => {
  assert.equal(matchesAny(['**'], 'a/'.repeat(501)), false);
  assert.equal(matchesAny(['**'], 'a/'.repeat(499)), true);
});
