# Definition of done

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
| `off` | `true` keeps the item in the file but doesn't require it. |

Each item needs `run`, `check`, or both.

### Examples

A Python project where only the full suite counts:

```json
{ "done": [ { "name": "tests", "run": "tox" }, { "name": "types", "run": "mypy src", "check": "typecheck" } ] }
```

A monorepo with one command that does everything:

```json
{ "done": [ { "name": "all checks", "run": "make ci" } ] }
```

## When the file has a mistake

agenticdone doesn't stop. It says what's wrong in plain words, uses the learned default for that run,
and tells you how to fix it. For example:

```
.agenticdone.json: done[1] "check" must be "test" or "typecheck".
```

## What "required" means for a claim

- **"Done", "fixed", "complete"** are judged against **every** required item.
- **"Tests pass"** is judged on tests only; **"typecheck is clean"** on the typecheck only.
- The claim's verdict is its worst item. If tests are backed but the typecheck never ran, a
  "done" claim is unverified.

---

**Next:** [The live guard](guard.md) · [How it works](how-it-works.md) · [FAQ](faq.md)
