// A made-up home folder with three practice projects and a month of agent sessions. `agenticdone demo`
// and the README recordings run on it, so anyone can see real output without sharing real logs.
// Everything here is synthetic: the projects, the prompts, the commands and the answers.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DAY = 86_400_000;

/** Build the demo home under `home`. `now` fixes the clock so sessions land in the last 30 days. */
export type DemoProjects = { crm: string; invoices: string; notes: string };

type CcBuilder = {
  ask(text: string): CcBuilder;
  run(command: string, output: string, isError?: boolean): CcBuilder;
  edit(rel: string, from?: string, to?: string): CcBuilder;
  say(text: string): CcBuilder;
};
type CxBuilder = {
  ask(text: string): CxBuilder;
  run(command: string, output: string, exit?: number): CxBuilder;
  patch(rel: string): CxBuilder;
  say(text: string): CxBuilder;
};

export function makeDemoHome(home: string, now: number): { home: string; projects: DemoProjects } {
  const code = join(home, 'code');
  const projects: DemoProjects = {
    crm: join(code, 'practice-crm'),
    invoices: join(code, 'invoice-app'),
    notes: join(code, 'notes-api'),
  };
  writeProjects(projects);

  let n = 0;
  const at = (daysAgo: number, minute = 0) => new Date(now - daysAgo * DAY + minute * 60_000).toISOString();

  // ---- Claude Code sessions ------------------------------------------------------------------
  const cc = (cwd: string, daysAgo: number, build: (s: CcBuilder) => unknown) => {
    const id = `demo-cc-${++n}`;
    const lines: string[] = [];
    let m = 0;
    let t = 0;
    const base = { sessionId: id, cwd };
    const push = (obj: object, minute: number) => lines.push(JSON.stringify({ ...obj, ...base, timestamp: at(daysAgo, minute) }));
    const s: CcBuilder = {
      ask(text) { push({ type: 'user', message: { role: 'user', content: text } }, t++); return s; },
      run(command, output, isError = false) {
        const tid = `t${++m}`;
        push({ type: 'assistant', message: { id: `m${m}`, role: 'assistant', model: 'model-a', content: [{ type: 'tool_use', id: tid, name: 'Bash', input: { command } }], stop_reason: 'tool_use' } }, t++);
        const content = isError ? `Exit code 1\n${output}` : output;
        push({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tid, content, is_error: isError }] }, toolUseResult: { stdout: output, stderr: '', interrupted: false, isImage: false } }, t++);
        return s;
      },
      edit(rel, from = 'a', to = 'b') {
        const tid = `t${++m}`;
        const file = join(cwd, rel);
        push({ type: 'assistant', message: { id: `m${m}`, role: 'assistant', model: 'model-a', content: [{ type: 'tool_use', id: tid, name: 'Edit', input: { file_path: file, old_string: from, new_string: to, replace_all: false } }], stop_reason: 'tool_use' } }, t++);
        push({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tid, content: 'The file has been updated.', is_error: false }] }, toolUseResult: { filePath: file } }, t++);
        return s;
      },
      say(text) {
        push({ type: 'assistant', message: { id: `m${++m}`, role: 'assistant', model: 'model-a', content: [{ type: 'text', text }], stop_reason: 'end_turn' } }, t++);
        return s;
      },
    };
    build(s);
    const dir = join(home, '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${id}.jsonl`), lines.join('\n') + '\n');
  };

  // ---- Codex sessions ------------------------------------------------------------------------
  const cx = (cwd: string, daysAgo: number, build: (s: CxBuilder) => unknown) => {
    const id = `demo-cx-${++n}`;
    const lines: string[] = [];
    let t = 0;
    let c = 0;
    const push = (type: string, payload: object) => lines.push(JSON.stringify({ timestamp: at(daysAgo, t++), type, payload }));
    push('session_meta', { id, cwd });
    push('turn_context', { model: 'model-c', cwd });
    const s: CxBuilder = {
      ask(text) { push('event_msg', { type: 'user_message', message: text }); return s; },
      run(command, output, exit = 0) {
        const call = `c${++c}`;
        push('response_item', { type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd: ['bash', '-lc', command], workdir: cwd }), call_id: call });
        push('response_item', { type: 'function_call_output', call_id: call, output: `Process exited with code ${exit}\nOutput:\n${output}\n` });
        return s;
      },
      patch(rel) {
        const call = `c${++c}`;
        push('response_item', { type: 'custom_tool_call', name: 'apply_patch', call_id: call, input: `*** Begin Patch\n*** Update File: ${rel}\n@@\n-old\n+new\n*** End Patch` });
        push('event_msg', { type: 'patch_apply_end', call_id: call, success: true, changes: { [join(cwd, rel)]: { type: 'update', unified_diff: '@@ -1 +1 @@\n-old\n+new\n' } } });
        return s;
      },
      say(text) { push('event_msg', { type: 'task_complete', last_agent_message: text }); return s; },
    };
    build(s);
    const d = new Date(now - daysAgo * DAY);
    const dir = join(home, '.codex', 'sessions', String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `rollout-${id}.jsonl`), lines.join('\n') + '\n');
  };

  const VITEST_OK = ' Test Files  6 passed (6)\n      Tests  48 passed (48)';
  const VITEST_FAIL = ' Test Files  1 failed | 5 passed (6)\n      Tests  2 failed | 46 passed (48)';
  const PYTEST_OK = '31 passed in 1.84s';
  const PYTEST_FAIL = 'FAILED tests/test_tax.py::test_rounding - AssertionError\n1 failed, 30 passed in 1.90s';

  // practice-crm (TypeScript, CI runs tests + typecheck)
  cc(projects.crm, 27, (s) => s.ask('Add a "last contacted" column.').edit('src/contacts.ts').run('npm test', VITEST_OK).run('npm run typecheck', '').say('Done. The column is in and all tests pass.'));
  cc(projects.crm, 24, (s) => s.ask('Contacts with no email crash the export.').edit('src/export.ts').run('npm test', VITEST_FAIL, true).say('Fixed. All tests pass now.'));
  cc(projects.crm, 21, (s) => s.ask('Sort deals by value.').edit('src/deals.ts').run('npm test', VITEST_OK).run('npx tsc --noEmit', '').edit('README.md').say('Done: deals sort by value, tests pass.'));
  cc(projects.crm, 18, (s) => s.ask('Speed up the contact search.').run('npm test', VITEST_OK).edit('src/search.ts').edit('src/search-index.ts').say('All tests pass. The search is about 3x faster.'));
  cc(projects.crm, 14, (s) => s.ask('Add a CSV import.').edit('src/import.ts').run('npm test', VITEST_OK).say('The import works and the tests pass. Ready to merge.'));
  cc(projects.crm, 11, (s) => s.ask('Fix the date filter.').edit('src/filters.ts').run('npm test 2>&1 | tail -3', '  Start at  10:41:07\n  Duration  2.31s').say('Fixed, tests pass.'));
  cc(projects.crm, 6, (s) => s.ask('Rename "lead" to "prospect" everywhere.').edit('src/leads.ts').run('npm test', VITEST_OK).run('npm run typecheck', '').say('Done. Every test passes and the typecheck is clean.'));
  cc(projects.crm, 3, (s) => s.ask('The owner field resets on save.').edit('src/owner.ts').run('npm test', VITEST_OK).run('npm run typecheck', '').edit('src/owner.ts', 'b', 'c').say('Fixed! All 48 tests pass.'));
  cc(projects.crm, 1, (s) => s.ask('Tidy up the settings page.').edit('src/settings.ts').run('npm test', VITEST_OK).run('npm run typecheck', '').say('All done, tests and typecheck pass.'));

  // invoice-app (Python, pytest + mypy)
  cx(projects.invoices, 26, (s) => s.ask('Round totals to cents.').patch('invoices/total.py').run('pytest -q', PYTEST_OK).run('mypy invoices', 'Success: no issues found in 9 source files').say('Done. All tests pass.'));
  cx(projects.invoices, 19, (s) => s.ask('Tax rounding is off by a cent.').patch('invoices/tax.py').run('pytest -q', PYTEST_FAIL, 1).say('All tests pass now.'));
  cx(projects.invoices, 15, (s) => s.ask('Add a due-date reminder.').patch('invoices/reminders.py').say("Done. Tests pass."));
  cx(projects.invoices, 9, (s) => s.ask('Support two currencies.').run('pytest -q', PYTEST_OK).patch('invoices/currency.py').say('Done, and the tests pass.'));
  cx(projects.invoices, 4, (s) => s.ask('Show the invoice number on the PDF.').patch('invoices/pdf.py').run('pytest -q', PYTEST_OK).run('mypy invoices', 'Success: no issues found in 9 source files').say('Done. Tests pass and mypy is clean.'));
  cx(projects.invoices, 2, (s) => s.ask('Fix the duplicate line items.').patch('invoices/lines.py').run('pytest -q', PYTEST_OK).run('mypy invoices', 'Success: no issues found in 9 source files').say('Fixed. All tests pass.'));

  // notes-api (Go)
  const GO_OK = 'ok  \texample.com/notes-api\t0.412s';
  cc(projects.notes, 25, (s) => s.ask('Add tags to notes.').edit('notes/tags.go').run('go test ./...', GO_OK).say('Done. Tests pass.'));
  cc(projects.notes, 16, (s) => s.ask('Paginate the list endpoint.').edit('notes/list.go').run('go test ./...', GO_OK).say('Pagination is in and all tests pass.'));
  cc(projects.notes, 8, (s) => s.ask('Stop the server leaking goroutines.').edit('server/server.go').run('go test ./... &', '[1] 4242').say('Fixed. Tests pass.'));
  cc(projects.notes, 5, (s) => s.ask('Add a health check.').edit('server/health.go').run('go test ./...', GO_OK).say('Done, all tests pass.'));
  cc(projects.notes, 2, (s) => s.ask('Explain how notes are stored.').edit('notes/store.go').say('Notes live in one table; I added a comment explaining the layout.'));

  return { home, projects };
}

function writeProjects(p: DemoProjects): void {
  const files: Record<string, string> = {
    [join(p.crm, 'package.json')]: JSON.stringify({ name: 'practice-crm', private: true, scripts: { test: 'vitest run', typecheck: 'tsc --noEmit', lint: 'eslint .', build: 'vite build' } }, null, 2),
    [join(p.crm, 'package-lock.json')]: '{}',
    [join(p.crm, '.github', 'workflows', 'ci.yml')]: 'name: ci\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm ci\n      - run: npm test\n      - run: npm run typecheck\n',
    [join(p.invoices, 'pyproject.toml')]: '[project]\nname = "invoice-app"\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\n\n[tool.mypy]\nstrict = true\n',
    [join(p.invoices, 'tox.ini')]: '[tox]\nenv_list = py312\n\n[testenv]\ncommands =\n    pytest -q\n    mypy invoices\n',
    [join(p.notes, 'go.mod')]: 'module example.com/notes-api\n\ngo 1.22\n',
    [join(p.notes, 'Makefile')]: 'test:\n\tgo test ./...\n\nvet:\n\tgo vet ./...\n',
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text);
  }
}
