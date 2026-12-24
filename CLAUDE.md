# CLAUDE.md

Guidance for Claude Code (and humans) working in this repository.

## What this is

`agenticdone` (working name) is a free, local command-line tool. It reads AI coding agents' session
logs (Claude Code, Codex) and shows every time the agent said "done" or "tests pass" without the
checks the project requires actually passing after its last change. It can also guard live
sessions.

The locked design is in `docs/design.md`. Read it before changing behaviour. If code and design
disagree, raise it; don't silently pick one.

## Hard rules (non-negotiable)

- **Nothing goes public without the owner.** Do not make this repo public, push to any public remote, or
  publish to npm or PyPI unless the owner says so explicitly. (`npm publish` is locked by
  `scripts/prepublish-guard.mjs`; do not work around it.)
- **No money.** No sponsorships, donation links, pricing, paid tiers or "contact sales".
- **Personal, unpaid project.** No references to any company, its products, internal tools or customers
  anywhere: code, docs, comments, examples, tests or commit messages.
- **Made-up examples only:** "example-corp", "a practice CRM", `~/code/api`.
- **License: MIT.** The owner chose MIT.
- **Fully local.** No network calls, accounts or telemetry. The only planned exception (v0.2
  readiness checks via the GitHub CLI) must be opt-in and clearly labelled.
- **Privacy.** Never commit real transcripts or anything derived from them. Test fixtures are
  synthetic and hand-written. Never print secret values.

## Engineering standards

- TypeScript, Node 20+, **no runtime dependencies**. Dev dependencies are fine.
- Small units with one job (see the design's Architecture section). The verdict engine is
  pure: no file or process I/O.
- One engine for the report and the guard. Never add a second code path that decides verdicts.
- Precision over coverage: when evidence is missing, the answer is "could not check", never a
  guess.
- Every feature ships with tests that assert real behaviour, and tests run before anything is
  called done. Yes, this tool's own definition of done applies to work on it.

## Documentation and first-run standards

Learned from well-loved developer tools (ccusage, OpenHack, ripgrep, gh). These are
requirements, not nice-to-haves:

- **Install and first result in one line, under 30 seconds.** `npx agenticdone` once published; until
  then `npm link` or `node dist/agenticdone.mjs`. No config and no questions *before the first result*: the report always prints first. An optional, skippable offer to save a definition of done may follow it, once per project, at a terminal only. `agenticdone demo`
  shows the real report on made-up data before anyone points it at their own logs.
- **README order:**
  1. one-sentence promise
  2. demo recording: animated SVGs rendered from the **real** CLI output on made-up data by
     `npm run demos` (scripts/render-demos.mjs), so they are re-made after every output change and
     can never drift. `docs/assets/agenticdone.tape` makes a GIF with `vhs` where SVG won't do.
  3. one-line install and run
  4. what you'll see (real-looking output)
  5. the next step (`agenticdone rules`, `agenticdone guard`)
  6. how it works
  7. privacy ("nothing leaves your machine")
  8. FAQ / limits
  9. contributing
- **Plain language.** Short sentences, no jargon, every error message says what happened and what
  to do next.
- **Output is designed, not dumped.** Aligned columns, a clear headline number, colour that
  degrades cleanly (`NO_COLOR`, non-TTY), and `--json` for scripts.
- **Exit codes are documented and stable.**
- **Honest claims only.** README numbers come from real runs, never invented. Limits are stated
  up front.
- Before going public (M3): SECURITY.md, CONTRIBUTING.md, CHANGELOG.md, issue templates, and a
  CI workflow running tests on Linux, macOS and Windows.

## Git

- Commits use the GitHub noreply address configured in this repo.
- Conventional, descriptive commit messages. Never force-push `main`.
