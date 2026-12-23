# agenticdone v0.1: build roadmap

Source of truth for *what* to build: [design.md](design.md) (locked v2).
This file says *in what order*. Each plan below produces working, tested software on its own.

| # | Plan | Design milestone | Produces | Status |
|---|---|---|---|---|
| 1 | [Core engine + history report](plans/01-core-and-report.md) | M0 + M1 | `node dist/agenticdone.mjs` prints the history report, `--json`, and `--counts` (counts-only output for the M0 test) | done |
| 2 | Definition-of-done polish + `agenticdone init` | M1 | `.agenticdone.json` loading with clear errors, `agenticdone init` | done |
| 3 | `agenticdone rules` + Claude Code guard | M2 | rules snippet, Stop hook install/remove/status | done (Claude Code); Codex handler built and fixture-tested, installer and live check deferred to v0.2 |
| 4 | `agenticdone label` + precision harness | M1/M2 gates | offline labelling, counts-only summary | tool done; labelling your own history is the M1 step |
| 5 | Docs, demo recording, release prep | M3 | README with demos rendered from real output (plus a `.tape` for a GIF), guides, SECURITY, CONTRIBUTING, CHANGELOG, CI on 3 OSes | done; CI passes on all 6 OS/Node combinations, and stays manual-only until the repo is public |

Gates (from the design, unchanged):

- **M0:** do not share anything outside this machine until the owner says OK. Then
  `--counts` goes to 5 to 10 developers. Fewer than 3 interested means stop.
- **M1:** precision of 90% or more per ✖ verdict (done claims and check claims measured
  separately); "could not check" under 20%.
- **M2:** after rules or guard, unbacked claims fall **and** verified turns rise.
- **M3:** the owner signs off before anything is public.

Plans 2 to 5 were built directly on what Plan 1 taught, rather than written out in full first.

## Where things stand

- 335 tests (including a ground-truth accuracy test: all 20 made-up sessions get the right verdict, no false alarms, no misses), passing on Linux, macOS and Windows with Node 20 and 22 (CI run by hand); the guard also verified in a real headless Claude Code session (plus an opt-in performance test: 12,000 claims in about half a second), clean
  typecheck, one dependency-free file of about 100 KB.
- `agenticdone demo` and the README pictures run on made-up data only.
- A private, structure-only check against real logs on the author's machine (counts and tool
  names, never content) drove a round of fixes: output-summary rules, break-and-restore checks,
  relayed claims, resumed sessions. Its numbers are not recorded here.

## Next

1. **M1:** run `agenticdone label` on real history and measure precision per verdict.
2. Lower "could not check" where the evidence is really there (the main remaining gap).
3. Codex live guard (v0.2).
4. **M0/M3:** nothing leaves this machine until the owner says yes.
