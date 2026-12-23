# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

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
