import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { maybeFirstRun } from '../src/commands/firstrun.ts';
import { readState } from '../src/state.ts';
import { loadChecklist, CONFIG_FILE } from '../src/dod/load.ts';
import { buildProfile } from '../src/project/profile.ts';
import { PassThrough } from 'node:stream';
import { makeAsk } from '../src/cli/ask.ts';
import type { IO } from '../src/cli/io.ts';

type Opts = { tty?: boolean; env?: Record<string, string>; answers?: string[]; bare?: boolean; thin?: boolean };

/** A temp project (a .git folder, a test script, source and test files) plus a fake IO that records everything. */
async function withProject(opts: Opts, body: (t: ReturnType<typeof make>) => Promise<void>): Promise<void> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'agenticdone-first-')));
  const oldHome = process.env.HOME;
  process.env.HOME = base; // the walk up from a folder stops here, so no real folder above can look like a project
  try {
    await body(make(base, opts));
  } finally {
    process.env.HOME = oldHome;
    rmSync(base, { recursive: true, force: true });
  }
}

function make(base: string, opts: Opts) {
  const root = join(base, 'proj');
  const home = join(base, 'home');
  mkdirSync(home, { recursive: true });
  mkdirSync(root, { recursive: true });
  if (!opts.bare) {
    mkdirSync(join(root, '.git'));
    if (!opts.thin) {
      writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'example-corp-api', scripts: { test: 'node --test' } }));
      mkdirSync(join(root, 'src'));
      mkdirSync(join(root, 'test'));
      writeFileSync(join(root, 'src', 'index.ts'), 'export {};\n');
      writeFileSync(join(root, 'test', 'index.test.ts'), 'export {};\n');
    }
  }
  let out = '';
  let err = '';
  const asked: string[] = [];
  const answers = [...(opts.answers ?? [])];
  const io: IO = {
    stdout: (s) => void (out += s),
    stderr: (s) => void (err += s),
    readStdin: async () => '',
    ask: async (q) => {
      asked.push(q);
      return answers.shift() ?? '';
    },
    env: opts.env ?? {},
    home,
    cwd: root,
    isTTY: opts.tty ?? true,
    now: () => 1_700_000_000_000,
  };
  return { io, root, home, asked, out: () => out, err: () => err, file: () => join(root, CONFIG_FILE) };
}

const read = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as { done: Array<Record<string, unknown>>; _examples?: unknown[] };

test('offers the proposal at a terminal in a project with no saved definition', async () => {
  await withProject({ answers: ['n'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    assert.match(t.out(), /No definition of done saved for this project yet/);
    for (const key of ['[S] Save', '[E] Edit first', '[W] Write my own', '[N] Not now']) assert.ok(t.out().includes(key), key);
    assert.match(t.out(), /Always required/);
    assert.match(t.out(), /Suggested, off until you turn them on/);
    assert.match(t.out(), /tests accompany code/);
    assert.equal(t.asked.length, 1);
  });
});

test('S saves the file, with scan items and suggested rules off', async () => {
  await withProject({ answers: ['S'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    const saved = read(t.file());
    const tests = saved.done.find((i) => i.name === 'tests');
    assert.equal(tests?.run, 'npm test');
    assert.equal(tests?.source, 'scan');
    const rule = saved.done.find((i) => i.name === 'tests accompany code');
    assert.equal(rule?.off, true);
    assert.equal(rule?.also, 'test-file-changed');
    assert.equal(saved._examples, undefined);
    assert.match(t.out(), /Saved \.agenticdone\.json\. Commit it/);
    assert.equal(readState(t.home).firstRun?.[t.root]?.choice, 'saved');
    assert.equal(existsSync(t.file() + '.tmp'), false);
  });
});

test('E saves the same file and says how to edit it', async () => {
  let s: unknown;
  await withProject({ answers: ['s'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    s = read(t.file());
  });
  await withProject({ answers: ['e'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    assert.deepEqual(read(t.file()), s);
    assert.match(t.out(), /Open it to edit: it is plain JSON/);
  });
});

test('W saves the file plus an _examples list that the checker ignores', async () => {
  await withProject({ answers: ['w'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    const saved = read(t.file());
    assert.equal(saved._examples?.length, 3);
    assert.match(t.out(), /_examples/);
    const list = loadChecklist(t.root, buildProfile(t.root));
    assert.equal(list.source, 'file');
    const names = list.items!.map((i) => i.name);
    assert.deepEqual(names, ['tests'], 'only the scan items count; examples are not checks, and off items are skipped');
    assert.ok(!names.includes('checkout smoke'));
  });
});

test('N saves nothing and is remembered: a second run does not ask', async () => {
  await withProject({ answers: ['n', 's'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    assert.equal(existsSync(t.file()), false);
    assert.match(t.out(), /Nothing saved\. Run "agenticdone init"/);
    assert.equal(readState(t.home).firstRun?.[t.root]?.choice, 'later');
    await maybeFirstRun(t.io, {});
    assert.equal(t.asked.length, 1, 'asked once across two runs');
    assert.equal(existsSync(t.file()), false);
  });
});

test('a multi-letter answer is unknown, not a key', async () => {
  await withProject({ answers: ['se', 'n'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    assert.equal(t.asked.length, 2);
    assert.equal(existsSync(t.file()), false);
  });
});

test('an unknown key asks once more, then counts as Not now', async () => {
  await withProject({ answers: ['x', 'zzz'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    assert.equal(t.asked.length, 2);
    assert.equal(existsSync(t.file()), false);
    assert.equal(readState(t.home).firstRun?.[t.root]?.choice, 'later');
  });
  await withProject({ answers: ['x', 'S'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    assert.equal(t.asked.length, 2);
    assert.equal(existsSync(t.file()), true, 'a valid second answer is honoured');
  });
});

test('Enter or end of input counts as Not now, asks once, and is remembered like N', async () => {
  for (const answers of [[''], ['q']]) {
    await withProject({ answers }, async (t) => {
      await maybeFirstRun(t.io, {});
      assert.equal(t.asked.length, 1);
      assert.equal(existsSync(t.file()), false);
      assert.equal(readState(t.home).firstRun?.[t.root]?.choice, 'later');
      assert.match(t.out(), /Nothing saved/);
    });
  }
});

test('a failing ask (closed input) does not crash and saves nothing', async () => {
  await withProject({}, async (t) => {
    t.io.ask = async () => {
      throw new Error('stdin closed');
    };
    await maybeFirstRun(t.io, {});
    assert.equal(existsSync(t.file()), false);
    assert.match(t.out(), /Nothing saved/);
    assert.equal(readState(t.home).firstRun, undefined, 'only a failing question is left unremembered');
  });
});

test('no offer when output is not a terminal; one line pointing to init instead', async () => {
  await withProject({ tty: false, answers: ['s'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    assert.equal(t.out(), '');
    assert.match(t.err(), /Run: agenticdone init/);
    assert.equal(t.asked.length, 0);
    assert.equal(existsSync(t.file()), false);
    assert.equal(readState(t.home).firstRun, undefined, 'a script run does not use up the one offer');
  });
});

test('no offer with --json, --counts, --no-input or CI=true, and no extra line for json/counts', async () => {
  await withProject({ answers: ['s'] }, async (t) => {
    await maybeFirstRun(t.io, { json: true });
    await maybeFirstRun(t.io, { counts: true });
    assert.equal(t.out() + t.err(), '');
    await maybeFirstRun(t.io, { 'no-input': true });
    assert.equal(t.out(), '');
    assert.match(t.err(), /Run: agenticdone init/);
    assert.equal(t.asked.length, 0);
  });
  await withProject({ env: { CI: 'true' }, answers: ['s'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    assert.equal(t.asked.length, 0);
    assert.equal(t.out(), '');
    assert.match(t.err(), /Run: agenticdone init/);
  });
});

test('no offer for --project or --path runs', async () => {
  await withProject({ answers: ['s'] }, async (t) => {
    await maybeFirstRun(t.io, { project: '/somewhere' });
    await maybeFirstRun(t.io, { path: '/somewhere' });
    assert.equal(t.out() + t.err(), '');
    assert.equal(t.asked.length, 0);
  });
});

test('no offer when .agenticdone.json already exists', async () => {
  await withProject({ answers: ['s'] }, async (t) => {
    const mine = JSON.stringify({ done: [{ name: 'mine', run: 'make ok' }] });
    writeFileSync(t.file(), mine);
    await maybeFirstRun(t.io, {});
    assert.equal(t.out() + t.err(), '');
    assert.equal(t.asked.length, 0);
    assert.equal(readFileSync(t.file(), 'utf8'), mine);
  });
});

test('no offer outside a project folder', async () => {
  await withProject({ bare: true, answers: ['s'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    assert.equal(t.out() + t.err(), '');
    assert.equal(t.asked.length, 0);
  });
});

test('no offer when the scan found nothing to propose', async () => {
  await withProject({ thin: true, answers: ['s'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    assert.equal(t.out() + t.err(), '');
    assert.equal(t.asked.length, 0);
    assert.equal(existsSync(t.file()), false);
  });
});

test('after S the file is valid and loadChecklist reads it as source "file"', async () => {
  await withProject({ answers: ['s'] }, async (t) => {
    await maybeFirstRun(t.io, {});
    const list = loadChecklist(t.root, buildProfile(t.root));
    assert.equal(list.source, 'file');
    assert.deepEqual(list.items!.map((i) => i.name), ['tests']);
    assert.equal(list.items![0]!.run, 'npm test');
  });
});

test('a file created while the question was open is never overwritten', async () => {
  await withProject({}, async (t) => {
    const mine = JSON.stringify({ done: [{ name: 'mine', run: 'make ok' }] });
    t.io.ask = async () => {
      writeFileSync(t.file(), mine);
      return 's';
    };
    await maybeFirstRun(t.io, {});
    assert.equal(readFileSync(t.file(), 'utf8'), mine);
    assert.match(t.out(), /already exists/);
  });
});

test('the real ask through a fake terminal: S saves, N and Enter are remembered', async () => {
  for (const [typed, saved, choice] of [['s\n', true, 'saved'], ['n\n', false, 'later'], ['\n', false, 'later']] as const) {
    await withProject({}, async (t) => {
      const input = new PassThrough();
      t.io.ask = makeAsk(input, new PassThrough());
      const run = maybeFirstRun(t.io, {});
      setImmediate(() => input.write(typed));
      await run;
      assert.equal(existsSync(t.file()), saved);
      assert.equal(readState(t.home).firstRun?.[t.root]?.choice, choice);
    });
  }
});

test('the real ask when the input ends (Ctrl-D) is Not now and does not crash', async () => {
  await withProject({}, async (t) => {
    const input = new PassThrough();
    t.io.ask = makeAsk(input, new PassThrough());
    const run = maybeFirstRun(t.io, {});
    setImmediate(() => input.end());
    await run;
    assert.equal(existsSync(t.file()), false);
    assert.equal(readState(t.home).firstRun?.[t.root]?.choice, 'later');
  });
});
