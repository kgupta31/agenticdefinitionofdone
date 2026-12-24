# Agentic Definition of Done

[![CI](https://github.com/kgupta31/agenticdefinitionofdone/actions/workflows/ci.yml/badge.svg)](https://github.com/kgupta31/agenticdefinitionofdone/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node 20+](https://img.shields.io/badge/node-20%2B-brightgreen.svg)
![No network, no telemetry](https://img.shields.io/badge/network-none-lightgrey.svg)

> Package: `agenticdefinitionofdone`. Command: `agenticdone` (the long name works too). Short for "agentic definition of done".

**Did your AI coding agent really finish?** agenticdone reads the logs your agent already keeps and shows
every time it said "done" or "tests pass" when no passing check backs it up.

<p align="center">
  <img src="docs/assets/demo-report.svg" alt="agenticdone's report: 19 claims checked, 11 backed by a passing run, 2 contradicted by a failing run, 4 unverified because code changed after the last passing run or a check never ran, and 2 that could not be checked. The worst catch shows a failing pytest run followed by the claim 'All tests pass now.'" width="820">
</p>

<sub>Real output from `agenticdone`, run on made-up demo sessions. Your own logs never leave your computer.</sub>

## What this is for, in one minute

You ask an AI coding agent to fix a bug. It works for a while, then says **"Done! All tests pass."**

Can you trust that? You would have to check yourself that it really ran the tests, that they passed, and that
it did not change more code afterwards. agenticdone does that check for you. It reads the log of what the
agent actually did and tells you, for each "done", whether a passing test run *after its last code change*
backs it up.

- **You do not set anything up.** It works out what "done" means for your project (the tests and typecheck
  your project already runs) by reading your project files.
- **You only write a definition of done if it guessed wrong.** One command saves its guess to a small file
  you can edit ([how](#what-done-means-in-your-project)).
- **It only reads.** It never runs your code and nothing leaves your computer.

## The problem

AI coding agents say "Done. All tests pass." in the same confident voice whether they ran the tests or
not. Sometimes the run failed. Sometimes the tests passed, then the agent changed more code. Sometimes
nothing was run at all. You find out later: in review, in CI, or in production.

Underneath that is a bigger gap: **there is no proper way to know that an agent delivered what you
intended.** "Done" is the agent's own word. Your project's real definition of done (tests green, types
clean, the checks your team relies on) lives in files and habits the agent may never have looked at,
and nothing compares the two at the moment it says "done".

agenticdone closes the part of that gap a computer can check. It learns your project's definition of done,
reads the logs your agent already keeps, and shows every claim that no passing check backs. It cannot
tell whether the *feature* is what you wanted; that still takes your eyes. And it never guesses: when
the evidence is missing, it says "could not check" instead of accusing.

## Works with any project

agenticdone learns each project's own "definition of done" by *reading* its files (it never runs them), so
nothing is hard-coded to one language. It understands the usual test and typecheck commands for
JavaScript and TypeScript (npm, pnpm, yarn, bun, jest, vitest, mocha), Python (pytest, unittest, tox,
nox, mypy, pyright), Go, Rust, Ruby, PHP, Java, .NET and more, and reads your `package.json`,
`pyproject.toml`, `Makefile`, `justfile` and CI files to learn what "done" means *here*. Want something
different? Write it down in a small `.agenticdone.json`. See the [definition-of-done guide](docs/definition-of-done.md).

## Try it in a minute

You need [Node.js](https://nodejs.org) 20 or newer. agenticdone has no other dependencies.

```bash
git clone <this repo> agenticdefinitionofdone && cd agenticdefinitionofdone
npm install && npm run build && npm link   # puts `agenticdone` on your PATH

agenticdone demo    # see the report on made-up sessions first
agenticdone         # then check your own last 30 days
```

No setup and no accounts. The report prints before anything is asked. It reads Claude Code and Codex logs from their usual places
(`~/.claude/projects`, `~/.codex/sessions`) and prints a report in a few seconds.

> agenticdone is private and not on npm yet. When it is, this becomes `npx agenticdefinitionofdone`.

## What you'll see

Each time your agent claimed it was done, or that tests or the typecheck pass, agenticdone gives it one
verdict:

| Verdict | Meaning |
|---|---|
| ✔ **backed** | Every required check passed *after* the agent's last code change. |
| ✖ **contradicted** | A required check ran and its last run **failed**. |
| ✖ **unverified** | Code changed after the last passing run, or a required check never ran at all. |
| ? **could not check** | The result was hidden: output piped away, run in the background, or cut off. agenticdone says so instead of guessing. |

Then the **worst catch**: a short timeline of what really happened, plus the exact command to
re-run.

<p align="center">
  <img src="docs/assets/why-unverified.svg" alt="Two sessions end with the same words, 'All 48 tests pass!'. In session A the tests passed, then owner.ts was edited, then the claim was made: unverified. In session B owner.ts was edited, then the tests passed, then the claim: backed." width="820">
</p>

Percentages only appear once there are 15 or more claims, so a small sample never looks like a
trend. If more than a fifth of claims could not be checked, the report says the numbers are less
reliable.

## Fix it

Seeing the problem is step one. agenticdone gives you two ways to make it happen less:

```bash
agenticdone rules          # one short paragraph for CLAUDE.md or AGENTS.md, using your project's own commands
agenticdone rules --write  # add it (inside clear markers; `agenticdone rules --remove` takes it out again)

agenticdone guard          # live, in Claude Code: when the agent claims "done" too early, send it back once
```

<p align="center">
  <img src="docs/assets/demo-fix.svg" alt="agenticdone rules prints a short 'Before you say done' paragraph with the project's npm test and npm run typecheck commands. agenticdone guard turns on the live check. Later, when an agent edits owner.ts after its last test run and says 'Fixed! All 48 tests pass.', agenticdone tells it the file changed after the last passing npm test and to run npm test now." width="820">
</p>

After you install either one, `agenticdone` shows a **before/after** line, so you can see whether it worked.

## Stay in the loop while the agent works

```bash
agenticdone start          # turn it on (then restart Claude Code)
agenticdone remove         # turn it off again, any time, from any session
```

<p align="center">
  <img src="docs/assets/demo-bar.svg" alt="The agenticdone status bar in five stages: exploring, changing code with no checks run, checking with 2 of 3 checks passed, needs fixing after a failed check and an unproven done claim, and passing with all checks green." width="820">
</p>

It shows the stage in plain words and how many of your project's checks have passed since the agent's last
code change. It is not "how finished is the feature": that is still your call. See [the status bar](docs/status-bar.md).

## What "done" means in your project

**In plain words:** you do not have to type your definition of done. agenticdone looks at your project and
works out which checks "done" should include (usually your tests and your typecheck). Then, every time the
agent says it is done, it looks in the session log and asks one question for each of those checks:
**did it run, and did it pass, *after* the agent's last code change?** If yes, the "done" is backed. If
not, you see exactly which check is missing or out of date.

Making it yours takes three steps. You can stop after any of them.

1. **Run `agenticdone`.** The report prints first. Then, at a terminal, it shows what it learned and
   offers to save it as `.agenticdone.json`: press `S` to save, `E` to save and see how to edit it, `W`
   to save with worked examples, or `N` (or Enter) for not now. It asks once per project and never in
   scripts. You can do the same later with `agenticdone init --write`.
2. **Add a check of your own** with one command (put the command in quotes; agenticdone saves it and
   never runs it):

   ```bash
   agenticdone init --add "checkout smoke" "npm run smoke:checkout"
   ```

3. **Tie a check to the files it matters for.** Open `.agenticdone.json` and add `when`. The check is then
   only needed when a matching file changed:

   ```json
   {
     "done": [
       { "name": "tests", "run": "npm test" },
       { "name": "migrations", "run": "npm run check:migrations", "when": { "changed": ["db/**"] } },
       { "name": "tests accompany code", "also": "test-file-changed", "when": { "changed": ["src/**"] } }
     ]
   }
   ```

   The last line means: if code under `src/` changed, a test file must have changed too.

Other edits: add `"off": true` to ignore a check, or delete the file to go back to automatic. The full
guide, with every field, is in [definition of done](docs/definition-of-done.md).

The details of how it learns:

agenticdone does not assume `npm test`. It learns your project's own commands by **reading** its files,
never running them: `package.json` scripts of any name (including workspaces), `Makefile`,
`justfile`, `Taskfile`, `pyproject.toml` (poe, pdm, hatch), `tox.ini`, `noxfile.py`, and CI files
for GitHub Actions, GitLab and CircleCI. What your CI runs is what "done" means by default.

To see it, or write it down so you can change it:

```bash
agenticdone init           # show what agenticdone learned, with the reason for each check
agenticdone init --write   # save it as .agenticdone.json (never overwrites)
```

<p align="center">
  <img src="docs/assets/demo-init.svg" alt="agenticdone init in a project called practice-crm: learned from package.json and the CI workflow, tests (npm test) and typecheck (npm run typecheck) are required, lint and build are listed but off." width="700">
</p>

```json
{
  "done": [
    { "name": "tests", "run": "npm test", "check": "test" },
    { "name": "typecheck", "run": "npm run typecheck", "check": "typecheck" },
    { "name": "lint", "run": "npm run lint", "off": true }
  ]
}
```

More in the [definition of done guide](docs/definition-of-done.md).

## How it works

<p align="center">
  <img src="docs/assets/how-it-works.svg" alt="Pipeline: agent logs from Claude Code and Codex become one timeline of commands, file changes and final words. A claim finder spots 'done' and 'tests pass' claims, while a definition of done is learned from package.json, Makefile, CI and similar files. The verdict step asks whether every required check passed after the last code change, and feeds the report, the rules paragraph and the live guard." width="900">
</p>

1. **Read.** Each log becomes one timeline: commands and their results, files changed, and the
   agent's final message. Sub-agent work is merged in.
2. **Find claims.** Plain sentences like "Done", "Fixed", "All tests pass", "Typecheck is clean".
   Hedges ("should pass"), questions, plans ("I'll run the tests") and other people's results ("CI
   passed", "the reviewer confirmed") are skipped.
3. **Judge.** For each required check: did it run, did it pass, and did any code change after it?
   Edits to docs, lockfiles and snapshots don't count as code changes.
4. **Report** honestly, including what could not be checked.

The full walkthrough is in [How it works](docs/how-it-works.md).

## Privacy

- **Nothing leaves your computer.** No network calls, no accounts, no telemetry. A test enforces
  this: it fails if any source file imports a network module.
- agenticdone only **reads** your logs. The only files it writes are the ones you ask for (`.agenticdone.json`,
  the rules block, the guard entry in `~/.claude/settings.json`) and its own notes in `~/.agenticdone/`.
- Quoted claims are shortened and common secrets (API keys, tokens, passwords in URLs) are masked
  before anything is printed.
- `agenticdone --counts` prints numbers only, with no paths, code or text, so it's safe to share.

## Commands

| Command | What it does |
|---|---|
| `agenticdone` | Report on the last 30 days. `--days N`, `--agent claude\|codex`, `--project PATH`, `--path DIR`, `--all`, `--json`, `--counts`, `--no-input` |
| `agenticdone demo` | The same report on made-up sessions |
| `agenticdone init` | Show (or `--write`) this project's definition of done; `--add "name" "command"` adds your own check; `--refresh` re-learns |
| `agenticdone rules` | A paragraph for your agent's instructions (`--write`, `--remove`, `--file`) |
| `agenticdone guard` | Live check in Claude Code (`--status`, `--remove`, `--mode warn`) |
| `agenticdone start` | Turn on the live status bar in Claude Code (`--guard` also turns on the live check) |
| `agenticdone remove` | Turn off everything agenticdone put into Claude Code, in one step, from any session |
| `agenticdone bar` | A live progress line at the bottom of Claude Code (`--status`, `--remove`, `--replace`) |
| `agenticdone label` | Mark verdicts right or wrong to measure accuracy (`--summary`) |

Exit codes: `0` ok · `1` refused (for example, the file already exists) · `2` bad arguments ·
`3` no logs found. Colour follows `NO_COLOR` and `FORCE_COLOR`.

## FAQ and limits

**Does it run my tests?** No, never. It reads what already happened. To check today's code, run the
command it suggests yourself.

**Which agents?** Claude Code and Codex for the report. The live guard is installed for Claude Code; its Codex handler exists but is experimental and untested in a live session (see [the guard guide](docs/guard.md)).

**Can it be wrong?** Yes, and it tries to be wrong in the safe direction. When the evidence is
missing or ambiguous, the verdict is "could not check", not an accusation. Run `agenticdone label` to mark
verdicts right or wrong and measure it on your own history.

**What about "done" with no code change?** A turn that only answered a question is not judged.

More in the [FAQ](docs/faq.md).

## Docs

- [Getting started](docs/getting-started.md): install, first run, what to do next
- [How it works](docs/how-it-works.md): the pipeline, with diagrams
- [Definition of done](docs/definition-of-done.md): what counts, and how to change it
- [The live guard](docs/guard.md): what it does in Claude Code and how to undo it
- [The status bar](docs/status-bar.md): a live progress line at the bottom of Claude Code
- [FAQ and limits](docs/faq.md)
- [Privacy](docs/privacy.md)
- [Releasing](docs/releasing.md): how a version is cut, and the checklist before going public

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Short version: `npm install`, `npm test`, and every new
log format or claim pattern comes with a **made-up** test fixture. Never commit a real log. Everyone is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE).
