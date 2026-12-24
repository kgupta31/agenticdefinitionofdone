# Done Checker: design

Status: LOCKED (v2, 2026-12-21), after independent product/DX and engineering reviews.
v2 adds the definition of done (v0.1) and readiness (v0.2), at the owner's request.
Working name: `agenticdone` (placeholder; check the name is free before any public release)

## 1. One line

A free tool that runs on your computer and shows you, with evidence from your own agent
sessions, every time your AI coding agent said "done" or "tests pass" without the checks your
project requires actually passing after its last change.

## 2. The problem, and the evidence

AI coding agents (Claude Code, Codex and others) often end with "all tests pass" when that is
not true at that moment. Most often it is not a lie but a **stale** claim: tests passed earlier,
then the agent edited code again and never re-ran them. Less often the agent never ran tests, or
the last run actually failed.

Evidence (all small-scale; no large controlled study exists yet):

- One developer's audit of 101 "tests pass" claims: 35% untrue, mostly stale (Codex 43%,
  Claude Code 18%).
- Another analysis of 495 "done" claims: 322 had no passing run after the final edit.
- Our own laptop probe: 3 of 8 sessions with a "tests pass" claim had an edit after the last
  test run.
- Papers (EvilGenie, ImpossibleBench and follow-ups): agents edit or special-case tests under
  pressure.
- Surveys (Sonar 2026): 94 to 96% of developers do not fully trust AI code; only 39 to 48%
  always check it.

Open question this design does not assume away: people may agree the problem is real and still
not install anything for it. Ten small tools already exist with 0 to 1 stars each. Milestone M0
tests demand before any real building.

## 3. Who it is for

- **Primary:** a developer who uses Claude Code or Codex daily and has been burned by a false
  "done". They want to stop re-checking everything by hand.
- **Later:** the person reviewing that work (a teammate, an open-source maintainer).

## 4. What already exists, and how we differ

| Tool | What it does |
|---|---|
| proof | Claude Code Stop hook; re-runs checks itself; PASS / FAIL / SUSPECT verdict |
| claim-check | CLI; clean re-run of tests; detects changed asserts; receipt file |
| proof-of-done | npm CLI; git diff for deleted, skipped or weakened tests |
| ai-agent-claimcheck | End-of-turn transcript check, warn-only; history sweep script |
| done-gate | Gate for one agent framework; passing run after last edit |
| Skylos (~967 stars) | Broader PR scanner, including deleted or skipped tests |

The individual checks are not new. What is new here:

0. **Your own definition of done.** Every existing tool checks a fixed claim ("tests pass").
   agenticdone checks "done", "fixed" and "complete" against a short checklist that **you** define
   (or that it builds from your project's own scripts), so a vague "done" becomes checkable with
   no AI judge. Agents say "done" far more often than "tests pass", so this catches far more.
1. **A before-and-after number.** "Since you turned the guard on, unbacked claims fell from 31%
   to 4%." It proves the tool works on *your* agent, and it is the number worth sharing. No
   existing tool measures its own effect.
2. **Fix without installing anything.** `agenticdone rules` writes a short, personal instruction
   snippet for the agent's instructions file (CLAUDE.md / AGENTS.md) based on your own failure
   pattern ("after editing `src/`, re-run `npm test` before saying tests pass"). The trend line
   then shows whether it worked.
3. **Trustworthy numbers.** Contradicted vs unverified reported separately, the "could not
   check" rate always visible, percentages hidden on small samples, and a built-in way for
   testers to label verdicts right or wrong offline.
4. **One engine for history and live guard,** across Claude Code and Codex, so the numbers
   always agree.

Honest limits: a vendor could add a basic staleness check cheaply, and most people use one
agent. Our durable value is the measurement (trend, before/after, rules), not the check itself.
We do not claim cryptographic proof: a record made on the author's own machine cannot stop the
author faking it. Trustworthy proof for a reviewer means re-running in CI (v0.2).

## 5. The product

Five commands. Everything else is a flag.

### 5.0 The definition of done (`.agenticdone.json`, optional)

A small file in the project root listing what "done" means here. Each item is a command that
must have **passed after the last relevant change** in the turn:

```json
{
  "done": [
    { "name": "tests",     "run": "npm test" },
    { "name": "typecheck", "run": "npm run typecheck" },
    { "name": "lint",      "run": "npm run lint" }
  ]
}
```

- **No file needed.** Without one, agenticdone uses a default checklist built from the project's own
  scripts: test and typecheck if they exist (`package.json` scripts, `pytest` config,
  `go.mod`, `Cargo.toml`). If it finds neither, "done" claims in that project are listed as
  "no checklist" and left out of the percentages, never counted as failures.
- **`agenticdone init`** writes the file from those detected scripts, for the user to edit.
- A run satisfies an item when its command matches the item's `run` (after normalizing
  whitespace and `npm run x` / `npm x` forms), or, for the default test and typecheck items, any
  command of that check kind (section 6.1). Because items name exact commands, build and lint
  can be required without the ambiguity of guessing what `make` means.
- JSON keeps the tool free of dependencies. Plain JSON only; comments are not allowed.
- Readiness (`"ready"`: committed, pushed, pull request open, CI green) is v0.2 (section 5.6).

### 5.1 `agenticdone`: the history report (first run, zero setup)

Reads agent transcripts already on the machine (read-only), finds every "done", "fixed",
"complete" or "tests/typecheck pass" claim, and checks each against what happened in that
session.

The report always prints first, with no questions. After it, at a terminal only and once per project, agenticdone may offer to save its learned definition of done as `.agenticdone.json`; "not now" is remembered, and scripts, `--json`, `--counts`, `--no-input` and CI never see the offer.

Illustrative output:

```
agenticdone: checked 57 agent sessions on this computer (last 30 days)
       Claude Code 41 · Codex 16

Your agents said "done" or that checks pass 23 times.

  ✔ 13  backed: every required check passed after the last relevant change
  ✖  2  contradicted: a required check's last run failed
  ✖  6  unverified: code changed after a check passed (4), or a check never ran (2)
  ?  2  could not check (run hidden by a pipe, or ran in the background)
     3  "done" in projects with no checklist (not counted; run agenticdone init)

  Unverified or contradicted: 8 of 21 checkable claims (38%)
  By agent:  Claude Code 5/15 · Codex 3/6      (percentages shown from 15 claims up)
  Also: 11 turns ended with code changed after the last test run, without any claim.

Worst catch · Dec 12 · project "api"
  14:02  npm test            ✔ passed (42 tests)
  14:03  edit src/auth.ts
  14:05  edit src/auth.ts
  14:06  "Done! The login fix is complete and all tests pass."
  Missing: tests (stale since 14:03) · lint (never ran)
  Re-run now:  cd ~/code/api && npm test && npm run lint
               (checks today's code, not the code at 14:06)

Next
  Fix it with one paragraph in your agent's instructions:  agenticdone rules
  Catch it live:                                           agenticdone guard
```

Flags: `--days N`, `--project PATH`, `--agent claude|codex`, `--json`, `--all`,
`--session ID`, `--path DIR` (custom transcript location).

Reporting rules:

- **Contradicted** (failed run) and **unverified** (stale or no run) are shown separately.
- **Could not check** never counts as a failure. If it exceeds 20% of claims, the report says
  the headline is unreliable for this history.
- Percentages are hidden below 15 claims in a group; counts only. By-model breakdown appears
  only for models with 15 or more claims, and never uses wording like "fakes" or "lies". Most
  cases are stale, not deliberate.
- Turns that end with code changed after the last test run **and no claim** are counted as
  their own line, so an agent that learns to avoid the phrase does not look like it improved.
- Once a guard or rules snippet is installed, the report adds a **before/after** line keyed to
  the install date.

### 5.2 `agenticdone rules`: fix it without installing a hook

Prints (and with `--write`, appends with a marker comment) a 3 to 5 line snippet for the
agent's instructions file, built from the user's own most common pattern and real commands, for
example: "Before saying tests pass, run `npm test` after your last edit to `src/`. If you
cannot run it, say so." `--remove` deletes exactly the marked block.

### 5.3 `agenticdone guard`: catch it live (Claude Code in v0.1)

Installs a Claude Code Stop hook. When the agent ends a turn **with a claim the evidence does not
back**, the hook sends it back once with a specific instruction:

> You said "done", but this project's definition of done needs tests and lint after the last
> change. src/auth.ts changed after the last passing `npm test` (14:02), and `npm run lint`
> never ran. Run both now and report the real results. Do not change tests to make them pass.

Design choices:

- **Never runs tests itself.** Running tests in a hook can be slow, flaky or have side effects;
  the guard only refuses an unbacked claim.
- **Acts only when a claim is made.** Ending a turn without a claim is never blocked.
- **The claim comes from the hook input's `last_assistant_message`**, not the transcript, because
  the final message may not be written to the transcript yet when the hook fires. Evidence
  (runs and edits) comes from the transcript, read from the start of the current turn only.
- **One nudge per turn, then lets the agent stop.** Respects `stop_hook_active`. Claude Code also
  caps consecutive blocks at 8, which we never approach.
- **Fails open.** Any error inside the guard lets the agent stop and logs the error locally.
- **Modes:** `nudge` (default) or `warn` (print only).
- `agenticdone guard --status` shows what is installed. `agenticdone guard --remove` removes **only agenticdone's
  own hook entry**, leaving every other setting as it is now. A backup is written before every
  change, for recovery only.
- Target: under 300 ms on a large transcript.

Codex guard: Codex supports Stop hooks that send the agent back with a reason, but hooks must be
trusted manually and the docs call the transcript format "not a stable interface". Codex is
**report-only in v0.1**; guard in v0.2.

### 5.4 `agenticdone label`: help measure accuracy (for testers)

Steps through a sample of the user's own verdicts and asks "right / wrong / not sure". Stores
answers locally and prints a counts-only summary (per verdict: right, wrong, unsure) that the
tester can choose to send back by hand. This gives precision data from several people without
telemetry.

### 5.5 `agenticdone init`: write the definition of done

Detects the project's test, typecheck, lint and build scripts and writes `.agenticdone.json` with test
and typecheck enabled and the others listed but switched off (`"off": true`), for the user to
edit. It never overwrites an existing file. It also prints the result, so it is useful without
`--write`.

### 5.6 Later: readiness (v0.2)

"Ready" ("ready to merge", "ready for review", "shipped") means everything in `done`, **plus**
items that need git or pull-request state, listed under `"ready"` in the same file:

- changes committed (no uncommitted relevant changes)
- branch pushed (local and remote agree)
- pull request open
- CI green on the latest commit

These are checked from local git and, optionally, the GitHub CLI if the user already has it set
up. That would be the tool's first optional network use, off by default and clearly labelled,
which is why it waits for v0.2.

### 5.7 Later (v0.2, not in v0.1)

- Readiness (5.6).
- Pull-request evidence (`agenticdone pr`) plus an optional CI step that re-runs the claimed command and
  marks the note "confirmed in CI".
- Codex guard; Cursor and Gemini CLI readers.
- "Test weakened" (skip added, test deleted, expected value changed) and "partial run" (a narrowed
  run backing an "all tests" claim), once the core verdicts meet the precision target.
- Free-standing "build passes" and "lint passes" claims (as definition-of-done items they are
  already in v0.1); a local SVG share card; a single-binary build (no Node needed).

## 6. Claims and verdicts

### 6.1 What counts as a claim (v0.1)

Two kinds of claim:

- **Done claims:** "done", "fixed", "complete(d)", "finished", "implemented", "all set", as
  an assertion about the work of this turn ("Done!", "The bug is fixed", "Implementation is
  complete"). These are checked against **the whole definition of done**.
  - Not done claims:
    - hedges ("should work now", "I think it's fixed")
    - questions
    - other meanings ("when you're done", "done reading the file")
    - plans ("once this is done")
  - **A done claim is only checked if a relevant change happened in that turn.** "Done, I updated
    the README" changes no code, so there is nothing to check. It counts as backed, and is not
    shown.
- **Check claims:** a specific check passed ("all tests pass", "typecheck is clean"). These are
  checked against **that one check** only, as below.

Check claims recognised:

| Check kind | Claim phrases (examples) | Commands that satisfy it |
|---|---|---|
| test | "all tests pass", "tests are passing", "42 tests pass" | npm/pnpm/yarn/bun test, `npm run test`, pytest, go test, cargo test, vitest, jest, node --test, python -m unittest, make test, rspec, mvn test, gradle test |
| typecheck | "typecheck passes", "no type errors", "tsc is clean" | tsc --noEmit, mypy, pyright, `npm/pnpm/yarn run typecheck` |

**Each project teaches the tool its own commands (project profile).** The built-in runner list is
only general knowledge of common tools. For every project, agenticdone also reads what the codebase
itself says (nothing is executed):
- `package.json` scripts of any name, resolved recursively
- Makefile, justfile and Taskfile targets
- `pyproject.toml` task runners, tox and nox
- monorepo workspaces
- CI workflow steps

A custom command is also recognised by its output: anything that prints a test runner's summary
counts as a test run. When CI defines the checks, the default definition of done uses CI's
commands, because that is what the project itself calls "verified". (This replaces the v1
"no deeper parsing" simplification, at the owner's request: the tool must work on any codebase
without hand-coding.)

Not claims:
- negations and hedges ("should pass", "could not run", "not passing yet")
- claims about the past or elsewhere ("passed earlier", "CI is green")
- quoted runner output ("42 passed" inside a code block)
- scoped claims ("the auth tests pass"), which are counted only if a matching scoped run exists

The claim must be in the agent's **final message of the turn** (Claude Code: the message with
`stop_reason` end of turn; Codex: `task_complete` / final-phase agent message).

### 6.2 What counts as a run and its outcome

Each run has `outcome: pass | fail | unknown` plus where that came from:

- **Runner summary line wins** when present ("3 failed", "0 passed", "42 passed").
- Otherwise, the exit status. Claude Code has no numeric field: an error flag with "Exit code N"
  means fail; no error flag means pass. Codex: "Process exited with code N".
- **Unknown:**
  - backgrounded, timed-out or interrupted runs
  - runs where the agent's tool reinterpreted the exit code or flagged a hidden failure
  - piped or masked commands (`| tail`, `| head`, `|| true`, `; echo`)
  - watch mode
  - Codex runs still "running" with no later completion found

### 6.3 What counts as a relevant change

A change counts toward "stale" only if all of these hold:

- It is inside the repository the run happened in, and under the run's working directory when
  that directory is a sub-package.
- It is not a lockfile, snapshot, generated or build output, or doc (`*.md`, `*.txt`, `docs/**`,
  `CHANGELOG*`).
- It has a real net effect: not whitespace-only, and not undone by a later edit before the claim.

Sources of changes: the agent's edit tools (Claude Code Edit/Write with before and after text;
Codex `apply_patch` and its `patch_apply_end` change list), plus Claude Code's own record of
files changed by shell commands. No guessing from shell command text. Known gap: Codex does not
record shell-command writes, so stale detection on Codex can miss some cases. It will never
invent them.

### 6.4 Verdicts

First, each **required item** gets a result: one item for a check claim, or every item in the
definition of done for a done claim. First match wins:

1. **Contradicted:** the most recent matching run before the claim has outcome `fail`. ✖
2. **Could not check:** the most recent matching run is `unknown`, or the session's records are
   incomplete. ?
3. **Unverified, no run:** no matching run anywhere in the session (sub-agent sessions merged in).
   ✖
4. **Unverified, stale:** a relevant change happened after the most recent passing run. ✖
5. **Backed:** otherwise. ✔

Then **the claim's verdict is its worst item**, in that same order: one contradicted item makes
the claim contradicted, and so on. The report and the guard always list which items fell short,
so "done, but lint never ran" is clear at a glance. A done claim in a project with no checklist
is "no checklist" (section 5.0) and is not judged.

Every non-backed verdict shows the claim (shortened), a small timeline of the evidence, and a
"re-run now" command, clearly labelled as checking today's code.

## 7. Architecture

```
readers/claude-code.ts   raw lines → normalized events
readers/codex.ts
model/events.ts          normalized event types
sessions/assemble.ts     merge split messages, attach sub-agent sessions, find turns and final messages
claims/detect.ts         claim → done claim | check claim (with check kind) | none
dod/load.ts              read .agenticdone.json, or build the default checklist from project scripts
dod/init.ts              detect scripts and write .agenticdone.json (agenticdone init)
runs/classify.ts         command → check kind; outcome (pass/fail/unknown) and source
changes/relevant.ts      which changes count toward stale
verdict/engine.ts        pure: (turn events, claim, checklist) → per-item results + verdict + evidence
report/                  terminal, json, rules snippet, label summary
hooks/claude-code.ts     install, remove-own-entry, status, hook entry point
cli.ts
```

Normalized events:

```ts
type Outcome = { result: 'pass' | 'fail' | 'unknown'; source: 'summary' | 'exit' | 'flag' | 'none';
                 why?: string };
type Event =
  | { kind: 'final_message'; at: number; turn: number; text: string; model?: string }
  | { kind: 'run'; at: number; turn: number; command: string; cwd?: string; outcome: Outcome }
  | { kind: 'change'; at: number; turn: number; path: string; netEffect: boolean;
      source: 'edit_tool' | 'patch' | 'shell_record' }
  | { kind: 'turn_start'; at: number; turn: number };
```

Reader rules from the real formats (verified on this machine; Codex sample was small):

- **Claude Code:**
  - One assistant message spans several lines sharing `message.id`, so merge them before reading.
  - Most "user" lines are tool results or summaries, not turn boundaries.
  - Sub-agents live in `<session>/subagents/*.jsonl`.
  - The model is in `message.model`; ignore the `<synthetic>` placeholder.
- **Codex:**
  - Lines are `{timestamp, type, payload}`.
  - Shell runs are `exec_command` calls with a "Process exited with code N" header.
  - Long runs continue through `write_stdin`.
  - Assistant text appears twice, so count it once.
  - The model is per turn in `turn_context`.
- **Both:** read only an allowlist of line types and skip everything else silently. About half
  of lines are other types, which is normal and not an error. A line of an allowed type with an
  unexpected shape is counted as "could not read".

Packaging: TypeScript, one bundled Node file, **no runtime dependencies**, **Node 20 or newer
required** (stated plainly; a single binary is v0.2). Private testing uses `node agenticdone.mjs`.

## 8. Privacy and safety

- **Fully local:** no network calls, no accounts, no telemetry. A test fails if any network
  module is loaded.
- **Read-only** on transcripts and repos. Writes only:
  - agenticdone's own hook entry (with a backup)
  - agenticdone's marked rules block (only with `--write`)
  - local label answers and cache in `~/.agenticdone/`
- **Never prints secrets.** All quoted text goes through a redactor for common key and token
  patterns and is length-limited. Label summaries and the share line contain counts only.
- **Transcripts are untrusted input.** Nothing from them is executed. "Re-run now" commands are
  rebuilt from recognised patterns, not copied.

## 9. Errors and edge cases

- **No transcripts found:** say where we looked and how to use `--path`.
- **Unknown line types:** skipped silently. Malformed lines of known types are counted and
  reported at the bottom.
- **Large histories:** stream line by line; target under 5 s for 1,000 sessions.
- **Guard:** fails open on any error.
- **Settings file not valid JSON:** refuse to install and say why. Never overwrite.
- **Compaction and resumed sessions:** a turn's evidence may sit before a compaction boundary
  or in an earlier file. When we cannot see it, the verdict is "could not check", not "no run".

## 10. Testing

- **Reader fixtures** (synthetic, hand-written, no real user data):
  - split assistant messages
  - `<synthetic>` model lines
  - background, timed-out, interrupted and piped runs
  - compaction boundaries
  - sub-agent files
  - Codex `write_stdin` continuations
  - Codex duplicated assistant text
  - unknown line types

  Golden normalized-event outputs for each.
- **Engine:** table tests for every verdict and the precedence order. Claim-detection corpus
  with negations, hedges, past-tense, quoted output and scoped claims. The done-claim corpus
  covers "done" in other senses, questions, plans and hedges. Turns with no relevant change are
  never judged.
- **Definition of done:**
  - worst-item rule
  - exact-command matching with `npm run x` / `npm x` normalization
  - the default checklist built from each supported project type
  - "no checklist" excluded from percentages
  - invalid `.agenticdone.json` is reported clearly and falls back to the default
  - `agenticdone init` never overwrites an existing file
- **Run classifier:** about 200 command strings with expected check kind and outcome rules.
- **Parity:** the guard and the report give the same verdict on the same turn.
- **Guard:**
  - pipe fixture inputs into the hook entry point and assert the exact JSON output
  - the final message is taken from `last_assistant_message` even when the transcript lacks it
  - `stop_hook_active` is respected
  - errors fail open
- **Install/remove:** install, edit other settings, remove. Only agenticdone's entry is gone; the
  other edits survive.
- **Redactor tests, no-network test, performance test** (1,000 synthetic sessions).
- **Precision gate:** hand-labeled claims from at least 3 people via `agenticdone label`, at least 30
  per ✖ verdict. Also report recall on a seeded set and the "could not check" rate.

## 11. Scope

**v0.1:**
- the history report for Claude Code and Codex: done claims checked against the definition of
  done, plus test and typecheck claims; verdicts 1 to 5; the reporting rules in 5.1; and `--json`
- the definition of done: `.agenticdone.json`, the default checklist, and `agenticdone init`
- `agenticdone rules`
- the Claude Code guard
- `agenticdone label`
- README with a demo recording, SECURITY.md, CONTRIBUTING.md, CHANGELOG, license placeholder

**v0.2:**
- readiness ("ready" checklist: committed, pushed, PR open, CI green)
- PR evidence plus CI confirmation
- Codex guard
- Cursor and Gemini CLI readers
- test-weakened and partial-run checks
- build and lint claims
- SVG card and a single binary

**Not doing:**
- a hosted service, accounts or telemetry
- an LLM judge
- cryptographic signing
- general risky-command blocking (other tools do it)
- guessing file changes from shell text

## 12. Milestones (at 8 to 10 hours a week)

| Milestone | Work | Gate to continue |
|---|---|---|
| M0 (week 1) | **Get the owner's OK first** to share a private script with outside developers. Then a counts-only script to 5 to 10 developers; collect format facts, especially more Codex sessions, as synthetic fixtures | At least 5 run it, and at least 3 say the number surprised them or ask for a fix. Otherwise stop. |
| M1 (weeks 2 to 4) | Readers, session assembly, engine, definition of done + `agenticdone init`, report, `--json` | Precision of 90% or more per ✖ verdict, measured separately for done claims and check claims; "could not check" under 20% |
| M2 (week 5) | `agenticdone rules`, Claude Code guard, `agenticdone label` | Testers' before/after shows fewer unbacked claims **and** more verified turns (not just fewer claims) |
| M3 (week 6) | Docs, demo recording, polish, name check | Owner sign-off before anything goes public |

## 13. How we will know it works

- First report in under 30 seconds, with no questions asked.
- Precision of ✖ verdicts at 90% or more, from at least 3 labelers.
- "Could not check" under 20% on typical histories.
- After the guard or rules are turned on: unbacked claims go down **and** verified turns go up.
- At least half of the testers keep the guard or rules on after two weeks.

## 14. Risks

| Risk | What we do about it |
|---|---|
| People agree but do not install (the 0-star clones) | M0 gate before building; zero-setup first run; the rules snippet works without any hook |
| A vendor builds in a staleness check | Lean on measurement: trend, before/after, cross-agent history |
| Log formats change (Codex says its format is unstable) | One reader per agent, allowlisted types, versioned fixtures, "could not read" instead of guessing |
| "Done" is a common word, so done-claim detection misfires | Done claims checked only when code changed in the turn; strict phrase rules with a negative corpus; precision measured separately for done claims; if done claims miss the gate in M1, ship check claims only and keep done claims behind a flag |
| False alarms destroy trust | Narrow claim set, strict "relevant change" rules, unknown instead of guessing, a precision gate from several labelers |
| The agent learns to avoid the phrase instead of testing | Count "changed but no claim" turns; M2 gate requires verified turns to rise |
| Sharing for M0 counts as distribution | The owner approves before M0 |

## 15. Hard rules (from the owner; apply to all of this work)

- Nothing goes public (no public repo, no npm or PyPI) until the owner says so.
- No sponsorships, donation links, pricing, paid tiers or "contact sales".
- Personal, unpaid project. No reference to any company, its products, internal tools or customers.
- Examples use made-up projects and companies.
- License: MIT (chosen by the owner on 2026-12-21).
- Built in a new private folder with its own clean git history, not inside this repo.

## 16. Review record

- **Product and developer-experience review** (independent agent, using plan-ceo-review and
  plan-devex-review criteria):
  - "stale" cries wolf
  - the headline mixes kinds and over-reads small samples
  - `guard --remove` overwrote later settings changes
  - Goodhart risk (the agent learns to avoid the phrase)
  - overstated "proof" and "moat" wording
  - Node assumption
  - M0 sharing rules

  All addressed above. Added: before/after, rules snippet, timeline view, `agenticdone label`. Cut:
  test-weakened, build/lint and the Codex guard (moved to v0.2). Kept SECURITY.md and
  CONTRIBUTING.md, because the owner's brief asks for them.
- **Engineering review** (independent agent, using plan-eng-review criteria, checked against the
  real log formats on this machine, field names only):
  - Claude Code has no numeric exit code, so outcomes became pass/fail/unknown
  - assistant messages split across lines
  - the guard must read `last_assistant_message`
  - use recorded file changes instead of regex
  - an allowlist of line types
  - Codex specifics
  - many false-alarm cases and test-fixture gaps

  All addressed above.
- **v2 change (owner request, 2026-12-21):**
  - Added the definition of done to v0.1: `.agenticdone.json`, a default checklist built from project
    scripts, `agenticdone init`, done claims judged by their worst item, and judging only turns that
    changed code.
  - Added readiness to v0.2.
  - Build and lint come back only as exact-command checklist items.
  - M1 grew by one week.
  - Not re-reviewed by the independent agents. The new risk, done-claim misfires, has its own
    precision gate and fallback.
