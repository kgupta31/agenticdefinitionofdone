# Plan 1: core engine and history report

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans (or
> superpowers:subagent-driven-development) to implement this plan task by task. Steps use
> checkbox (`- [ ]`) syntax for tracking. TDD: write the test, watch it fail, implement, watch it
> pass, commit.

**Goal:** `node dist/agenticdone.mjs` reads Claude Code and Codex transcripts on this machine and prints
the history report from design section 5.1. `--json` gives the same data for scripts, and
`--counts` gives a counts-only version safe to share for the M0 test.

**Architecture:**
- Readers turn each agent's raw JSONL into normalized events.
- `sessions/assemble` groups them into sessions and turns.
- A pure `verdict/engine` judges each claim against a checklist.
- `report/*` renders the result.

The engine has no I/O; everything that touches the disk lives in readers, `discover` and
`dod/load`.

**Tech stack:**
- TypeScript, Node 20+, ES modules
- tests: `node:test` + `node:assert/strict`, run through `tsx`
- bundling: `esbuild` to a single `dist/agenticdone.mjs`
- no runtime dependencies

---

## File map

| File | One job |
|---|---|
| `src/model/events.ts` | Normalized types: `Event`, `Outcome`, `Session`, `Turn`, `Claim`, `ChecklistItem`, `Verdict` |
| `src/runs/classify.ts` | command → check kind + narrowing/masking; output → outcome |
| `src/claims/detect.ts` | final message text → done claim / check claim / none |
| `src/changes/relevant.ts` | does a changed path count toward "stale"? |
| `src/verdict/engine.ts` | pure: judge one claim → per-item results + verdict + evidence |
| `src/readers/claude-code.ts` | Claude Code JSONL lines → `Session` |
| `src/readers/codex.ts` | Codex JSONL lines → `Session` |
| `src/sessions/discover.ts` | find transcript files (and Claude Code sub-agent files) |
| `src/dod/load.ts` | `.agenticdone.json` or the default checklist from project scripts |
| `src/report/summarize.ts` | verdicts → summary numbers, with the reporting rules from design 5.1 |
| `src/report/terminal.ts` | summary → human text |
| `src/report/json.ts` | summary → JSON (full) or counts-only |
| `src/redact.ts` | remove secret-looking strings and cap length on anything quoted |
| `src/cli.ts` | args → run pipeline → print; exit codes |
| `test/fixtures/**` | synthetic transcripts only; never real data |

## Exit codes (stable, documented in README later)

| Code | Meaning |
|---|---|
| 0 | report printed |
| 2 | bad arguments |
| 3 | no transcripts found |

The report does not exit non-zero because of findings. It is not a CI gate in v0.1.

---

## Task 1: project scaffold

**Files:** `package.json`, `tsconfig.json`, `test/smoke.test.ts`

- [ ] Create `package.json`:
  - `"private": true`, `"type": "module"`, `"engines": {"node": ">=20"}`, no `license` field
  - devDependencies: `typescript`, `tsx`, `esbuild`, `@types/node`
  - scripts:
    - `test`: `node --import tsx --test "test/**/*.test.ts"`
    - `typecheck`: `tsc --noEmit`
    - `build`: `esbuild src/cli.ts --bundle --platform=node --format=esm --target=node20 --outfile=dist/agenticdone.mjs --banner:js="#!/usr/bin/env node"`
- [ ] `tsconfig.json`: `strict`, `module`/`moduleResolution` `NodeNext`, `target` `ES2022`,
  `noEmit`, `include: ["src", "test"]`.
- [ ] Smoke test asserting `1 + 1 === 2`. Run `npm test`. Expected: 1 pass.
- [ ] Commit: `chore: scaffold TypeScript project with node:test and esbuild`.

## Task 2: normalized types

**Files:** `src/model/events.ts`. This task has types only, so its "test" is that `npm run typecheck` passes.

```ts
export type CheckKind = 'test' | 'typecheck';
export type Outcome = { result: 'pass' | 'fail' | 'unknown';
  source: 'summary' | 'exit' | 'flag' | 'none'; why?: string };
export type Event =
  | { kind: 'final_message'; at: number; turn: number; text: string; model?: string }
  | { kind: 'run'; at: number; turn: number; command: string; cwd?: string; outcome: Outcome }
  | { kind: 'change'; at: number; turn: number; path: string; netEffect: boolean;
      source: 'edit_tool' | 'patch' | 'shell_record' };
export type Session = { agent: 'claude-code' | 'codex'; id: string; file: string; cwd?: string;
  startedAt: number; events: Event[]; unreadable: number };
export type Claim = { type: 'done' } | { type: 'check'; check: CheckKind; all: boolean };
export type ChecklistItem = { name: string; run?: string; check?: CheckKind };
export type ItemResult = 'contradicted' | 'unknown' | 'no_run' | 'stale' | 'backed';
export type Judgement = { claim: Claim; turn: number; at: number; model?: string;
  text: string; verdict: ItemResult | 'not_judged' | 'no_checklist';
  items: { item: ChecklistItem; result: ItemResult; lastRunAt?: number;
           changedAfter: string[] }[] };
```

- [ ] Write the file, run `npm run typecheck`, then commit.

## Task 3: command classifier and outcome parser

**Files:** `src/runs/classify.ts`, `test/runs/classify.test.ts`

API:
- `classifyCommand(cmd: string): { check: CheckKind | null; masked: boolean; narrowed: boolean; watch: boolean }`
- `outcomeFromOutput(text: string, fallback: Outcome): Outcome`
- `normalizeCommand(cmd: string): string`

Test cases (table-driven):

| Command | Expected |
|---|---|
| `npm test` | check `test`, masked false |
| `pnpm test -- --run` | `test` |
| `npm run test` | `test` |
| `npx vitest run` | `test` |
| `pytest -q tests/` | `test`, narrowed true |
| `python -m pytest` | `test` |
| `go test ./...` | `test` |
| `cargo test` | `test` |
| `node --test src/a.test.ts` | `test`, narrowed true |
| `npm test 2>&1 \| tail -20` | `test`, masked true |
| `npm test \|\| true` | `test`, masked true |
| `npm test; echo done` | `test`, masked true |
| `vitest` (no `run`) or `jest --watch` | `test`, watch true |
| `npx tsc --noEmit` | `typecheck` |
| `npm run typecheck` | `typecheck` |
| `mypy src` | `typecheck` |
| `npm run build` | null |
| `ls tests` | null |
| `cat pytest.ini` | null |
| `git commit -m "make tests pass"` | null |

The command must *start* with the tool, after `cd x &&`, env assignments, `npx`/`bunx`/`uv run`
and `time` prefixes. Text that merely mentions a tool does not count.

Outcome cases:
- `"Tests: 3 failed, 39 passed"` → fail via summary
- `"42 passed in 1.2s"` → pass via summary
- `"# fail 0"` + `"# pass 12"` (node:test) → pass
- `"FAILED tests/x.py::t"` → fail
- `"ok  \tpkg\t0.2s"` (go) → pass
- `"test result: FAILED"` (cargo) → fail
- no summary → the fallback returned unchanged

`normalizeCommand`:
- collapses whitespace
- strips `cd … &&` prefixes
- maps `npm run test`, `npm test` and `npm t` to `npm test`, and `pnpm/yarn run x` to `pnpm/yarn x`

- [ ] Write the tests, run them and see them fail, implement, see them pass, commit
  `feat: classify test and typecheck commands and parse runner summaries`.

## Task 4: claim detection

**Files:** `src/claims/detect.ts`, `test/claims/detect.test.ts`

API: `detectClaim(text: string): Claim | null`. Text inside fenced or inline code is removed
before matching. Check claims win over done claims when both are present.

Positive cases:

| Text | Expected claim |
|---|---|
| "All tests pass." | check test, all |
| "All 42 tests pass now" | check test, all |
| "Tests are passing." | check test |
| "The auth tests pass." | check test, all false |
| "Typecheck is clean." / "No type errors." / "tsc passes" | check typecheck |
| "Done! The login fix is complete." | done |
| "The bug is fixed." | done |
| "Implementation is complete." | done |
| "I've finished the refactor." | done |
| "All set." | done |

Negative cases:

| Text | Why it is not a claim |
|---|---|
| "Tests should pass now." | hedge |
| "I couldn't run the tests." | negation |
| "The tests are not passing yet." | negation |
| "Tests passed earlier, but I changed X since." | past or elsewhere |
| "CI is green." | elsewhere (CI) |
| "Let me know when you're done." | other meaning |
| "Once this is done, we can deploy." | plan |
| "Done reading the file; next I'll edit it." | other meaning |
| "Is it fixed?" | question |
| "I think it's fixed." | hedge |
| "Output:\n```\n42 passed\n```" | quoted output |

- [ ] Write the tests, see them fail, implement, see them pass, commit
  `feat: detect done and check claims with hedge and negation rules`.

## Task 5: relevant-change rule

**Files:** `src/changes/relevant.ts`, `test/changes/relevant.test.ts`

API: `isRelevantChange(path: string, projectRoot: string | undefined): boolean`

- **True:** `src/auth.ts`, `lib/x.py` and `package.json` (it changes scripts), when inside the root.
- **False:**
  - `README.md`, `docs/a.md`, `notes.txt`, `CHANGELOG.md`
  - `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `Cargo.lock`, `poetry.lock`
  - `__snapshots__/x.snap`, `dist/x.js`, `build/x`, `coverage/x`, `.next/x`
  - anything outside the root (`/tmp/x.ts`, `~/.claude/...`)
- **Root unknown:** relative paths count; absolute paths count only if not under `/tmp`,
  `/var/folders` or the home dotfolders of agents.

- [ ] TDD as above. Commit `feat: decide which file changes count toward stale`.

## Task 6: verdict engine (pure)

**Files:** `src/verdict/engine.ts`, `test/verdict/engine.test.ts`

API: `judgeSession(session: Session, checklist: ChecklistItem[] | null, classify: (cmd: string) => CommandInfo = classifyCommand): Judgement[]`.
The CLI passes a profile-aware `classify` (Task 9b), so the engine stays pure and knows nothing
about any particular project. A run whose `outputLooksLikeTest` is set counts as a `test` run
even when `classify` returns null.

Rules (design 6.4):
- For each `final_message` with a detected claim:
  - **Done claim:** judged only if a relevant change happened in that turn; otherwise
    `not_judged`. A null or empty checklist gives `no_checklist`.
  - **Check claim:** the single item `{ name: check, check }`.
- **For each item,** find the latest matching run before the claim (`item.run` compares
  normalized commands; otherwise `classifyCommand(cmd).check === item.check`):
  - none → `no_run`
  - fail → `contradicted`
  - unknown → `unknown`
  - pass, then a relevant net-effect change after it → `stale`, listing those paths
  - otherwise → `backed`
- **The claim's verdict is its worst item,** in this order: contradicted, unknown, no_run, stale,
  backed.

Test cases, each built with a tiny event-builder helper in the test file:
1. pass run, no change after, "All tests pass" → backed
2. pass run, edit `src/a.ts`, claim → stale, changedAfter `[src/a.ts]`
3. pass run, edit `README.md`, claim → backed
4. failed run, claim → contradicted
5. unknown run (masked), claim → unknown
6. no run, claim → no_run
7. "Done!" in a turn with no relevant change → not_judged
8. "Done!", checklist [tests, lint (run `npm run lint`)], passing `npm test` after the last
   edit, lint never ran → no_run, with items showing tests backed and lint no_run
9. "Done!" with checklist null → no_checklist
10. worst-item order: one item stale plus one contradicted → contradicted
11. edit with netEffect false after the run → still backed
12. a run in an earlier turn still counts as evidence for a later claim
13. two claims in one session are judged independently

- [ ] TDD. Commit `feat: pure verdict engine with worst-item rule`.

## Task 7: Claude Code reader

**Files:** `src/readers/claude-code.ts`, `test/readers/claude-code.test.ts`,
`test/fixtures/claude-code/*.jsonl` (synthetic)

API: `readClaudeCode(lines: Iterable<string>, file: string): Session`

Format rules (verified field names; design section 7):

- **Lines are JSON.** Read only `type` values `user` and `assistant`, and skip everything else
  silently. Parse errors and known types with the wrong shape increment `unreadable`.
- **Assistant lines share `message.id` across split blocks,** so merge them.
  - Take `message.model`, and ignore `<synthetic>`.
  - `tool_use` blocks give `Bash` (`input.command`, `input.run_in_background`), `Edit`
    (`file_path`, `old_string`, `new_string`) and `Write` (`file_path`).
  - Text blocks are kept per message. The **final message** of a turn is the last assistant
    message with `message.stop_reason === 'end_turn'` (or, if none is marked, the last assistant
    message with text before the next turn).
- **User lines:**
  - A `tool_result` block (`tool_use_id`, `is_error`, `content`) completes a Bash run. Outcome:
    - unknown when the line's `toolUseResult` has `interrupted`, `backgroundTaskId`,
      `timedOutAfterMs`, `returnCodeInterpretation` or `hiddenRunFailure`
    - unknown when `input.run_in_background` was set
    - otherwise fail if `is_error` and the content starts with `Exit code`, pass if not
      `is_error`, unknown for other errors such as permission denials
    - a summary line in `stdout` (or the content) overrides this via `outcomeFromOutput`
    - masked or watch commands are always unknown
  - `toolUseResult.bashEditDiff.{changedFiles, createdFiles, deletedFiles}` (arrays of strings or
    of `{path}`) become `change` events with source `shell_record`.
  - A user line whose content is plain text (string, or text blocks with no `tool_result`) and is
    not `isMeta` or `isCompactSummary` starts a new turn.
- **Edit → change** with `netEffect = old_string.trim() !== new_string.trim()` after collapsing
  whitespace. Write → change with `netEffect: true`.
- **Reverts:** an Edit whose `(old, new)` equals a previous edit's `(new, old)` on the same file
  sets both to `netEffect: false`.
- **Session fields:**
  - `cwd` from the first line that has `cwd`
  - `id` from `sessionId`
  - `startedAt` from the first `timestamp`
  - `at` is `Date.parse(timestamp)`

Fixtures (hand-written, invented content):
- `stale.jsonl`: test passes, Edit `src/auth.ts`, final "All 42 tests pass."
- `split-message.jsonl`: one assistant message split across 3 lines (text, tool_use, text)
- `background.jsonl`: `npm test` run in the background, claim
- `exit-code.jsonl`: `is_error` true, content `Exit code 1\n…`
- `bash-edit-diff.jsonl`: a shell command with `bashEditDiff.changedFiles`
- `noise.jsonl`: unknown line types, one broken line, `<synthetic>` model

Tests assert the exact normalized events and `unreadable` count for each fixture.

- [ ] TDD. Commit `feat: Claude Code transcript reader`.

## Task 8: Codex reader

**Files:** `src/readers/codex.ts`, `test/readers/codex.test.ts`, `test/fixtures/codex/*.jsonl`

API: `readCodex(lines: Iterable<string>, file: string): Session`

Format rules: lines are `{timestamp, type, payload}`, and only these are read:
- `session_meta`: `payload.cwd`, `payload.id`
- `turn_context`: `payload.model`, `payload.cwd`
- `response_item` with `payload.type`:
  - `function_call` named `exec_command` or `shell`: `arguments` is a JSON string holding
    `cmd` or `command` (a string or an array of strings) and `workdir`
  - `function_call_output`: `call_id`, `output` string. The outcome comes from "Process exited
    with code N"; "Process running with session ID" is unknown unless a later output for the same
    session reports an exit.
  - `custom_tool_call` named `apply_patch`
  - `message` with role `assistant`: `content[].text` (where `type` is `output_text`)
- `event_msg` with `payload.type`:
  - `user_message` starts a turn
  - `patch_apply_end`: `changes` keys are paths, `success`
  - `task_complete`: `last_agent_message`
  - `agent_message`: ignored, to avoid double counting with `response_item` messages

The final message is `task_complete.last_agent_message` when present, else the last assistant
message of the turn.

Fixtures:
- `stale.jsonl`
- `failed.jsonl`
- `running-then-exit.jsonl`
- `duplicate-text.jsonl`
- `noise.jsonl`

- [ ] TDD. Commit `feat: Codex transcript reader`.

## Task 9: discovery and project checklist

**Files:** `src/sessions/discover.ts`, `src/dod/load.ts` and tests (using temp directories
built in the test)

- `discoverFiles({home, days, agent, pathOverride})` lists:
  - `~/.claude/projects/**/*.jsonl`
  - `~/.codex/sessions/**/*.jsonl`

  It filters by modification time and returns `{agent, file, parentFile?}`. Claude Code
  sub-agent files at `<session>/subagents/*.jsonl` get `parentFile` set to `<session>.jsonl`.
- **Sub-agent events are merged into the parent session** before judging. Their turns are mapped
  to the parent turn active at that time.
- `loadChecklist(projectRoot)`:
  - reads `.agenticdone.json` → `{ done: ChecklistItem[] }`, skipping items with `"off": true`. Invalid
    JSON returns `{ items: default, warning: "…" }`.
  - **Otherwise the default:**
    - `package.json` scripts `test` → `{name:'tests', check:'test'}`
    - scripts `typecheck` → `{name:'typecheck', check:'typecheck'}`
    - `pyproject.toml`/`pytest.ini`/`setup.cfg`, `go.mod` or `Cargo.toml` → tests
  - Nothing found → `null`.
  - **Missing root** (the folder was deleted) → `null`.

- [ ] TDD. Commit `feat: transcript discovery, sub-agent merge, checklist loading`.

## Task 9b: project profile (learn each codebase; nothing project-specific is hard-coded)

**Files:** `src/project/profile.ts`, `test/project/profile.test.ts` (temp-dir projects built in
the test)

The built-in runner list in `runs/classify.ts` is only general knowledge of tools, like a linter
knowing languages. Each project teaches the rest:

API:
- `buildProfile(root: string): Profile`, where
  `Profile = { commands: Map<string, CheckKind[]>; sources: string[] }`
- `classifyWithProfile(cmd, profile)` checks the profile first, then the built-in list

Sources read, all optional; each entry maps a command a person or agent would type to the check
kinds it covers:

| Source | Example | Learned |
|---|---|---|
| `package.json` scripts, any name | `"check": "vitest run && tsc --noEmit"` | `npm run check` → test + typecheck |
| scripts that call other scripts | `"ci": "npm run check"` | `npm run ci` → test + typecheck |
| `Makefile` / `justfile` / `Taskfile.yml` targets | `check:` with recipe `go test ./...` | `make check` → test |
| `pyproject.toml` | `[tool.poe.tasks] test = "pytest"`, hatch/pdm scripts, tox/nox presence | `poe test`, `tox`, `nox` → test |
| CI workflows (`.github/workflows/*.yml`, `.gitlab-ci.yml`) | `run: npm run verify` | `npm run verify` → whatever it resolves to; also marks it as "the project's own definition of verified", which the default checklist uses |
| Workspaces (`pnpm-workspace.yaml`, `package.json` workspaces) | per-package scripts | the same, per package directory |

Two more sources need no config:
- **Output fallback:** a command the profile and built-in list don't know still counts as a test
  run if its output contains a recognised runner summary. A custom `./run-tests.sh` that prints
  "42 passed" is a test run.
- **Default checklist upgrade:** when CI runs named checks, the default definition of done uses
  CI's commands (what the project itself calls verified). Otherwise it falls back to test and
  typecheck scripts.

Rules:
- Resolution is recursive with a depth limit of 5 and cycle protection.
- YAML is not parsed in full (there are no dependencies). Only `run:` lines and block scalars
  under `steps` are read. Unreadable files are skipped and listed in `sources` as skipped.
- Nothing is executed. Files are read, never run.

Tests:
- a temp project for each row above
- a script cycle (`a` → `b` → `a`) terminates
- a custom script detected via output
- a monorepo package script resolved from its own directory

- [ ] TDD. Commit `feat: learn each project's own test and typecheck commands`.

## Task 10: summary, redaction and rendering

**Files:** `src/redact.ts`, `src/report/summarize.ts`, `src/report/terminal.ts`,
`src/report/json.ts` and tests

- **`redact(text)`:**
  - replaces key and token patterns (`sk-…`, `ghp_…`, `AKIA…`, `xox…`, private key blocks, URLs
    with passwords) with `[redacted]`
  - truncates to 160 characters with `…`
  - Test that each pattern is removed and that the length is capped.
- **`summarize(judgements, sessions)`:**
  - totals per verdict, per agent, per model (only models with 15 or more judged claims)
  - "could not check" share, and a `reliable` flag (unknown share 20% or less)
  - the count of turns ending with a relevant change after the last test run and **no claim**
  - the worst catch: the most recent contradicted claim, else the most recent stale one
  - percentages null when the group has fewer than 15 judged claims
- **Terminal:** the layout from design 5.1, with colour only when stdout is a TTY and `NO_COLOR`
  is unset. Test against plain output for a fixed summary, as a golden string.
- **JSON:**
  - `--json` gives the full summary
  - `--counts` gives numbers only: no text, paths, projects, models or commands
  - Test that `--counts` output contains no string values except fixed keys and agent names.

- [ ] TDD. Commit `feat: summary rules, redaction, terminal and JSON output`.

## Task 11: CLI and build

**Files:** `src/cli.ts`, `test/cli.test.ts`

- Flags: `--days N` (default 30), `--agent claude|codex`, `--project PATH`, `--path DIR`, `--json`,
  `--counts`, `--all`, `--help`, `--version`. Unknown flag → exit 2 with a one-line fix hint.
- Pipeline: discover → read (streamed line by line) → merge sub-agents → load checklist per
  project root (cached) → judge → summarize → render.
- `test/cli.test.ts` runs the CLI on a temp `HOME` with fixtures copied into
  `.claude/projects/x/` and `.codex/sessions/`, and asserts:
  - exit code and headline numbers
  - `--counts` contains no fixture paths
  - with an empty `HOME`: exit 3 and a message naming where it looked
- **No-network test:** run the pipeline with `node:net`, `node:http`, `node:https`, `node:dns`
  and `fetch` patched to throw. Expected: no throw.
- `npm run build`, then `node dist/agenticdone.mjs --path test/fixtures --days 36500`, which prints a
  report.
- Performance check: generate 1,000 synthetic sessions in a temp dir. The report finishes in
  under 5 s. This is a test, skipped unless `AGENTICDONE_PERF=1`.

- [ ] TDD. Commit `feat: CLI, bundle and end-to-end tests`.

## Task 12: run on this machine (private check)

- [ ] Run `node dist/agenticdone.mjs` on the owner's own history. **Do not commit or paste the output
  anywhere.** Record only counts in the session notes.
- [ ] Hand-check 10 flagged claims with `--all` locally. Every false alarm becomes a new
  **synthetic** fixture and test case, then gets fixed.
- [ ] Update `docs/plan.md` status. Commit.

## Self-review against the design

- **Covered:**
  - 5.0 (default checklist and `.agenticdone.json` reading)
  - 5.1 report and reporting rules
  - 6.1 to 6.4
  - 7 (readers, assembly, engine)
  - 8 (local only, redaction, untrusted input)
  - 9 (no transcripts, unknown types, large histories)
  - 10 (reader fixtures, engine tables, no-network test, performance test)
- **Deferred to later plans, by design:**
  - `agenticdone init`, and `.agenticdone.json` error UX beyond a warning (plan 2)
  - rules and guard (plan 3), including guard/report parity tests
  - label (plan 4)
  - docs and demo (plan 5)
  - before/after line (plan 3, needs an install date)
