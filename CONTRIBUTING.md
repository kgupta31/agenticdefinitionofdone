# Contributing

Thanks for helping. agenticdone is small on purpose: one dependency-free file, plain-language output,
honest numbers. Changes that keep it that way are the easiest to accept.

## Setup

```bash
npm install          # dev tools only
npm test             # all tests (node:test via tsx)
npm run typecheck
npm run build        # dist/agenticdone.mjs
node dist/agenticdone.mjs demo
```

Run one test file: `node --import tsx --test test/claims/detect.test.ts`

## The one hard rule: no real logs

**Never commit a real agent log, or any part of one**: not in tests, fixtures, issues or pull
requests. Real logs contain code, paths and secrets. Every fixture in `test/fixtures/` is made up
by hand, with invented projects under `/home/dev/code/...`. Copy that style.

## Where things live

| Folder | What |
|---|---|
| `src/readers/` | One file per agent log format → the shared event timeline |
| `src/runs/classify.ts` | Is a command a test run, a typecheck, hidden, narrowed? Reads runner output. |
| `src/claims/detect.ts` | Finds "done" / "tests pass" claims, skips hedges and plans |
| `src/project/profile.ts` | Learns a project's commands from its files (never runs them) |
| `src/verdict/engine.ts` | Pure: timeline + definition of done → verdicts |
| `src/report/` | Summary rules, terminal and JSON output |
| `src/commands/` | One file per CLI command |
| `src/demo/data.ts` | The made-up sessions behind `agenticdone demo` and the README pictures |

See [docs/how-it-works.md](docs/how-it-works.md) for the full picture.

## Common changes

**A claim agenticdone misses, or wrongly counts.** Add the sentence to `test/claims/detect.test.ts`
first, watch it fail, then change `src/claims/detect.ts`. Add a negative case too: most claim bugs
are about what should *not* count.

**A test runner or task tool agenticdone doesn't know.** Add cases to `test/runs/classify.test.ts`
(including a "narrowed" one, like a single test file), then teach `classifyTokens`. If the runner
prints a summary line, add it to the output patterns with a pass and a fail example.

**A project file agenticdone doesn't read.** Add a test to `test/project/profile.test.ts` that builds a
tiny made-up project in a temp folder.

**A new agent.** Add a reader in `src/readers/`, made-up fixtures in `test/fixtures/<agent>/`
(including a noisy one with odd lines), and discovery in `src/sessions/discover.ts`.

## Output changes

The README pictures are rendered from real output. If you change what agenticdone prints:

```bash
npm run demos        # re-renders docs/assets/demo-*.svg
```

Check the new SVGs in a browser, and keep text contrast at WCAG AA or better (the palette in
`scripts/render-demos.mjs` is checked at 6.3:1 or more).

## Style

- Plain words in everything people read: output, errors, docs. Every error says what happened and
  what to do next.
- No runtime dependencies. No network access, ever: a test enforces it.
- When unsure, say "could not check" rather than accuse.
- Commit messages: `feat:`, `fix:`, `docs:`, `test:`, `chore:`.

Releases: see [docs/releasing.md](docs/releasing.md). Dependency updates arrive as Dependabot pull requests; run the CI workflow by hand on them before merging.
