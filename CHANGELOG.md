# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

- **Fix: some hidden test results were counted as Backed.** A pipe was trusted whenever the word `pipefail` appeared anywhere in the command, including `set +o pipefail`, which turns it off. Now it counts only when a `set` or a shell flag really turns it on, and `; echo done`, `|| true` or `&` after the pipeline still hide the result.
- **Fix: a `&&` chain could hide a failure too.** `npm test && echo ok; echo done` and `npm test && echo ok || true` end with the last command's status, so they are no longer trusted on the exit status alone.
- **Commands inside `bash -c "..."` are now read**, including `bash -o pipefail -c "..."`. Before, they were not seen as test runs at all.

- **Easy first run and an easy way to define "done".**
  - **First-run offer.** After the report (so the first result needs no input), at a terminal, once per project, agenticdone offers to save what it learned: `S` save, `E` save and show how to edit, `W` save with worked examples under `_examples`, `N`/Enter/Ctrl-D not now (remembered). It never asks with `--json`, `--counts`, `--project`, `--path`, `--no-input`, in CI or when not at a terminal; one line on stderr points to `agenticdone init`. It also runs after the "no sessions found" message, which now ends with `Or set up your definition of done now:  agenticdone init`.
  - **`when`.** A check can be tied to files: `"when": { "changed": ["db/**"] }`. Items whose `when` did not match are left out of the verdict and the status bar percentage; `--all` shows them as "Not needed (no matching change)".
  - **`also`.** `"also": "test-file-changed"` asks that a test file changes whenever non-test source code does.
  - **`agenticdone init --add "name" "command" [--when GLOB]`** adds your own check without running it. **`agenticdone init --refresh`** re-learns the items marked `"source": "scan"` and leaves yours alone.
  - **`--no-input`** turns the offer off for one run.
  - **A four-layer scan** behind `init` and the offer, with a reason for each suggestion; suggested rules are saved `off` until you remove it.
  - **Fix: the answer prompt always returned "q" in a real terminal.** It affected the first-run offer and `agenticdone label`; both now read the key you press.
  - The JSON from `--all --json` gains an additive `skipped` list on a claim, present only when the project uses `when`.

- **Accuracy, from a real-usage report.**
  - An edit and a check in one shell command no longer reads as "changed after" (all three false "stale" verdicts in the report).
  - A pipe no longer hides the result when the command uses `set -o pipefail`, or prints its own exit status (`echo "exit: ${PIPESTATUS[0]}"`).
  - Editing CI or editor config (`.github/`, `.vscode/`, `.husky/`) no longer counts as changing the code under test; `git checkout -b` / `git switch -c` no longer make a run unreadable.
  - A check run through a helper script (`./scripts/test.sh`) is now "could not check: ran inside a helper script", not "never ran".
- **`init` learns more.** Lint and build are required when CI runs them (off otherwise); composite and check-like scripts (`verify`, `check:migrations`, `test:coverage`, `smoke`) are listed, required when CI runs them.
- **Honest scope and wording.** `--days` filters by when a claim was made, not by file time; "1 day" not "1 days"; `--project` with a folder that does not exist is an error; the report says when it covers several projects and how to narrow it; one set of verdict words everywhere (Contradicted, Unverified, Could not check, Backed). The JSON report gains one additive field, `projects`.

- **`agenticdone start` and `agenticdone remove`.** `start` turns on the live status bar (`--guard` also turns on the live check). `remove` turns off everything agenticdone put into Claude Code in one step, from any session: the bar and the guard, with one backup, putting back any status line you had before, and reminding you about a note added by `rules --write`. `bar` and `guard` keep working as before.

- **Status bar follows the work.** When the agent edits a different project than the folder the session was opened in, the bar switches to that project (shown as `in <project>`) instead of staying on "Exploring". Found by a real test session.
- **Safer "re-run" suggestions.** The report and the live guard now only suggest recognised check commands (tests, typecheck) and never a step copied from an earlier command chain such as `rm -rf node_modules && npm ci && npm test`. Found by a real test report.
- Docs: a plain-words "what this is for" section and a plain explanation of the definition of done.

- **Status bar.** `agenticdone bar` adds a one-line, colour progress bar to the bottom of Claude Code: stage in plain words (Exploring, Changing code, Checking, Needs fixing, Passing), `% (n/total)` of the project's checks passed since the agent's last code change, and a warning when the latest "done" had no proof. Read-only, local, fails safe, plain text under `NO_COLOR`. Never overwrites an existing status line without `--replace`, and `--remove` restores it. Stage labels have at least 7:1 contrast. Docs: `docs/status-bar.md`.

- Docs: removed wording about approval processes and the maintainer's circumstances from the contributor notes and planning docs; the license is simply MIT.

- CI now runs on pushes to `main` and on every pull request. `"private": true` is removed from `package.json`, with a publish lock (`AGENTICDONE_ALLOW_PUBLISH=yes` is required) so nothing can be published by accident. Added package metadata (repository, bugs, homepage, keywords). Nothing is published.

- **Renamed to Agentic Definition of Done.** Package `agenticdefinitionofdone`; commands `agenticdone` and
  `agenticdefinitionofdone`. Config file `.agenticdone.json`, state folder `~/.agenticdone`, environment
  variables `AGENTICDONE_HOME` / `AGENTICDONE_NOW`. The short command is `agenticdone` (not `agenticdod`, which could be mistaken for the US Department of Defense). Nothing was published under the old names, so there is no migration.

- Public-readiness groundwork (nothing published, repo stays private): Dependabot config for npm and GitHub
  Actions, `CODEOWNERS`, README badges, `docs/releasing.md` (release steps and a before-going-public checklist),
  `scripts/public-snapshot.mjs` (a one-commit, no-history copy for going public), a repo-hygiene test, and the code of conduct is now the standard Contributor Covenant 2.1.
- Added a code of conduct.
- Added an MIT `LICENSE`.

- Fewer false alarms, found by reading flagged verdicts from the maintainer's own history (8 flagged, 1 right):
  a phrase in quotes ("tests pass") is no longer a claim; a sentence that points to CI results is skipped
  (agenticdone cannot see CI); an honest "not finished / partly built" report is not a "done" claim; a "done"
  inside a bullet list is a detail, not the headline; test runs inside `for ... do ... done` loops are now seen.
  Trade-off: skipping bullets can miss a real claim. Detected claims on that history went from 99 to 91.

### Added

- `agenticdone`: report on the last 30 days of Claude Code and Codex sessions. Every "done" or
  "tests pass" claim gets a verdict: backed, contradicted, unverified (changed after, or never
  ran), or could not check. Includes the worst catch with a timeline and a re-run command, trend,
  per-agent and per-model numbers (from 15 claims), and a reliability warning.
- `agenticdone demo`: the same report on made-up sessions.
- `agenticdone init`: learns a project's definition of done from its own files (package.json scripts,
  workspaces, Makefile, justfile, Taskfile, pyproject, tox, nox, GitHub Actions, GitLab CI,
  CircleCI) and can save it as `.agenticdone.json`.
- `agenticdone rules`: a short paragraph for `CLAUDE.md` / `AGENTS.md` using the project's own commands,
  added and removed between markers.
- `agenticdone guard`: a Claude Code Stop hook that sends the agent back once when a claim is
  contradicted, made after a change, or never checked. Fails open, never loops, `warn` mode.
- `agenticdone label`: mark verdicts right or wrong to measure accuracy on your own history; `--summary` says in plain words how often agenticdone was right and whether it meets the 90% target.
- Before/after line once `rules` or `guard` is installed.
- `--json`, `--counts` (numbers only), `--all`, `--days`, `--agent`, `--project`, `--path`.
- A claim like "tests and typecheck pass" is judged on both checks.
- `guard-hook` can read Codex logs (experimental: tested on made-up logs, not in a live Codex session).
- Tested on Linux, macOS and Windows with Node 20 and 22.
- `--path` accepts a single log file as well as a folder.
- Secret masking for anything quoted. No network access, enforced by tests.
