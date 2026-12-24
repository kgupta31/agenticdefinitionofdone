# Definition of done

**In plain words.** You do not have to type your definition of done. agenticdone reads your project and works
out which checks "done" should include (usually the tests and the typecheck). When the agent says it is done,
agenticdone looks in the session log and asks, for each of those checks: **did it run, and did it pass,
after the agent's last code change?** If yes, the "done" is backed. If not, you see which check is missing
or out of date.

You only write something down if the guess is wrong. There are three ways in, and they all end in the same small file:

1. **Run `agenticdone`.** After the report, at a terminal, it offers to save what it learned (`S` save, `E` save and show how to edit, `W` save plus worked examples, `N` or Enter for not now). It asks once per project. It never asks in scripts, CI, or with `--json`, `--counts`, `--project`, `--path` or `--no-input`; it prints one line pointing to `agenticdone init` instead.
2. **`agenticdone init`** shows what it learned and why. `agenticdone init --write` saves it as `.agenticdone.json`.
3. **`agenticdone init --add "name" "command"`** adds one check of your own ([below](#add-your-own-checks)).

In the file you can add a check, switch one off with `"off": true`, or tie a check to certain files. Delete the file any time to go back to automatic.

The rest of this page is the detail.

"Done" means different things in different projects. agenticdone works out what it means in yours, and
you can write it down and change it.

## What agenticdone uses, in order

1. **Your `.agenticdone.json`**, if the project has one.
2. Otherwise, **what your CI runs.** If CI runs the tests and the typecheck, both are required.
3. Otherwise, **what the project can run locally**: scripts and tool files that run tests or a
   typecheck.
4. Otherwise, nothing is required, and "done" claims are counted as **no definition of done**.
   Claims like "tests pass" are still judged, because they name their own check.

agenticdone learns all of this by **reading** files, never running them:

| Where | What it reads |
|---|---|
| Node | `package.json` scripts of any name, followed through `npm run x` chains, `run-s`/`npm-run-all`, workspaces and `pnpm-workspace.yaml`. The package manager comes from the lockfile. |
| Make and friends | `Makefile` (including `$(MAKE)` chains), `justfile`, `Taskfile.yml` |
| Python | `pyproject.toml` (poe, pdm and hatch scripts, pytest settings), `tox.ini`, `noxfile.py` |
| Go, Rust | `go.mod`, `Cargo.toml` |
| CI | GitHub Actions, GitLab CI, CircleCI: every `run:`, `script:` and `command:` step |

A script is a test run if it ends up running a test runner (jest, vitest, pytest, go test, cargo
test, and many more), whatever its name. `"verify": "npm run lint && npm run test:unit"` counts
as a test run, and `"check": "tsc --noEmit && vitest run"` counts as both tests and a typecheck.

## See it

```bash
agenticdone init
```

```
agenticdone init · project: practice-crm

This is what "done" means here, learned from: package.json, .github/workflows/ci.yml

  tests      npm test            required
  typecheck  npm run typecheck   required
  lint       npm run lint        off (turn on by removing "off": true)
  build      npm run build       off (turn on by removing "off": true)
```

**CI decides what is required.** A lint or build step that your CI runs is listed as required; one CI
does not run is listed but `off`. Scripts named like checks (`verify`, `check:migrations`,
`test:coverage`, `smoke`, `e2e`) are listed too: required if CI runs them, otherwise `off`. Edit the file
to change any of it.

## Write it down

```bash
agenticdone init --write
```

This saves `.agenticdone.json` in the project. It never overwrites an existing file. Commit it so
everyone, and every agent, uses the same definition.

```json
{
  "done": [
    { "name": "tests", "run": "npm test", "check": "test" },
    { "name": "typecheck", "run": "npm run typecheck", "check": "typecheck" },
    { "name": "lint", "run": "npm run lint", "off": true },
    { "name": "build", "run": "npm run build", "off": true }
  ]
}
```

### Fields

| Field | Meaning |
|---|---|
| `name` | What you call this check. Shown in the report. Required. |
| `run` | The command. A run matches if it is the same command once `cd`, `npx`, `env` and `npm run test` vs `npm test` differences are set aside. |
| `check` | `"test"` or `"typecheck"`. With it, **any** command of that kind counts, not only `run`. Useful when people run single test files. |
| `also` | `"test-file-changed"`. A companion rule instead of a command ([below](#tests-accompany-code-also)). |
| `when` | `{ "changed": [globs] }`. Only needed when a matching file changed ([below](#rules-tied-to-files-when)). |
| `off` | `true` keeps the item in the file but doesn't require it. Rules the scan only suggests are saved with `off` until you remove it. |
| `source` | `"scan"` marks an item agenticdone wrote ([`--refresh`](#re-running-the-scan---refresh) may update it). Leave it out on your own items. |
| `_examples` | A list the checker ignores. `W` at the first-run offer puts worked examples here; copy one into `done` to use it. |

Each item needs `run`, `check`, `also`, or a mix of `run` and `check`.

### Examples

A Python project where only the full suite counts:

```json
{ "done": [ { "name": "tests", "run": "tox" }, { "name": "types", "run": "mypy src", "check": "typecheck" } ] }
```

A monorepo with one command that does everything:

```json
{ "done": [ { "name": "all checks", "run": "make ci" } ] }
```

## Rules tied to files (`when`)

Some checks only matter when certain files change. Add `when` and the check is required only if a
matching file changed earlier in the session:

```json
{
  "done": [
    { "name": "tests", "run": "npm test" },
    { "name": "migrations", "run": "npm run check:migrations", "when": { "changed": ["db/**"] } }
  ]
}
```

Patterns are written relative to the project folder. `*` matches within one folder, `**` across
folders, `?` one character; nothing else is special. Do not start a pattern with `./` or `../`, and use at
most 50 patterns per item. Docs, lockfiles and the other ignored kinds of file never match.

If an agent changes `db/001.sql`, runs only `npm test` and says "I have finished the work", the report says:

```
Unverified · Dec 16, 04:00 · proj · Claude Code
  04:00    edit db/001.sql
  04:00  ✔ npm test
  04:00    "I have finished the work. It is done."
  Missing: migrations (never ran)
```

If no `db/` file changed, `migrations` is simply left out: it is not a pass and not a fail, and it is
not counted in the verdict or the status bar's percentage. `agenticdone --all` shows it as
`Not needed (no matching change): migrations`. A `when` looks at the whole session up to the claim, so an
early change to `db/` keeps `migrations` required until it has passed once after that change. If agenticdone
cannot tell which project folder a session belongs to, a `when` rule counts as applying once any change exists.

## Tests accompany code (`also`)

A companion rule asks for a change instead of a command run: "if code changed, a test file changed too".

```json
{
  "done": [
    { "name": "tests", "run": "npm test" },
    { "name": "tests accompany code", "also": "test-file-changed", "when": { "changed": ["src/**"] } }
  ]
}
```

It is triggered only by changes to non-test source files, so editing a test on its own never asks for
another test. If code under `src/` changed with no test file touched, even though `npm test` passed, the report says:

```
  Missing: tests accompany code (no test file was changed alongside the code)
```

## Add your own checks

```bash
agenticdone init --add "checkout smoke" "npm run smoke:checkout"
agenticdone init --add "billing tests" "npm test -- billing" --when "src/billing/**"
```

Put the command in quotes. Use `--when` once, with one pattern. agenticdone saves the check and **never
runs it**; it only looks for that command in the session log. It prints what it did, for example
`Added "checkout smoke" to .agenticdone.json. 4 checks now.` A bad pattern is refused with the reason, for example
`The pattern "./src/**" must not start with ./ or ../ (write it relative to the project folder, like src/**).`

## Re-running the scan (`--refresh`)

```bash
agenticdone init --refresh
```

Re-learns the checks the scan wrote, and updates only the items marked `"source": "scan"`. Be aware of two things:
if you deleted a scan item, `--refresh` adds it back with the scan's own setting (required if your CI runs it, off otherwise); and if you hand-edited a scan item, `--refresh`
overwrites your edit. To make an item yours, delete its `"source": "scan"` line and it is never touched again.
Items you added with `--add` have no `source` line, so they are always left alone.

## Which claims use which rules

- **A general "done"** ("Done", "I have finished the work", "fixed", "complete") is judged against every
  required item, including `when` rules that apply and `also` rules.
- **A narrow claim** such as "all tests pass" is judged on the tests only. `when` and `also` rules do not
  apply to it, because it did not claim to be everything.

## When the file has a mistake

agenticdone doesn't stop. It says what's wrong in plain words, uses the learned default for that run,
and tells you how to fix it. For example:

```
.agenticdone.json: done[1] "check" must be "test" or "typecheck".
```

## What "required" means for a claim

- **"Done", "fixed", "complete"** are judged against **every** required item that applies (see [which claims use which rules](#which-claims-use-which-rules)).
- **"Tests pass"** is judged on tests only; **"typecheck is clean"** on the typecheck only.
- The claim's verdict is its worst item. If tests are backed but the typecheck never ran, a
  "done" claim is unverified.

---

**Next:** [The live guard](guard.md) · [How it works](how-it-works.md) · [FAQ](faq.md)
