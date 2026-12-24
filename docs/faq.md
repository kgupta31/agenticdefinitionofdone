# FAQ and limits

## Using it

**Does agenticdone run my tests?**
No, never. It reads what already happened in the logs. The report suggests a command to re-run, and
says plainly that this checks today's code, not the code at the time of the claim.

**Which agents does it support?**
Claude Code and Codex for the report. The live guard is installed for Claude Code; the Codex handler is experimental and not yet verified in a live session.

**Why did it ask me to save a definition?**
After your first report in a project, at a terminal only, agenticdone offers to save what it learned as
`.agenticdone.json`, so you can see and edit what "done" means. The report always prints first, so you
never have to answer to get a result. Answer `N` (or press Enter) and it will not ask again for that project;
you can set it up any time with `agenticdone init`. It never asks in scripts, in CI, or with `--json`,
`--counts`, `--project`, `--path` or `--no-input`; in those cases it prints one line pointing to `agenticdone init`.

**Why is a check listed but not counted?**
Its `when` did not match: no file it names changed in that session, so the check was not needed. It is left
out of the verdict and the status bar's percentage. `agenticdone --all` lists it as
"Not needed (no matching change)". See [rules tied to files](definition-of-done.md#rules-tied-to-files-when).

**Where does it look?**
`~/.claude/projects/` and `~/.codex/sessions/`, the last 30 days by default. Use `--days N` to look
further back and `--path DIR` for logs kept somewhere else.

**It says "no agent sessions found".**
It prints where it looked. Check that the agent has written logs there, try `--days 90`, or point
`--path` at the folder. Exit code `3` means exactly this, so scripts can tell it apart from an error.

**Does it work for any language or project?**
Yes. It learns each project's own commands from its files (see the
[definition of done guide](definition-of-done.md)). Test runners it recognises: jest, vitest, mocha,
ava, node --test, bun test, deno test, pytest, unittest, tox, nox, go test, cargo test and nextest,
rspec, rake and rails test, phpunit, pest, dotnet test, swift test, mix test, maven, gradle and
ctest, plus `make test` and any project script that runs one of them. Typecheckers: tsc, vue-tsc,
mypy and pyright.

## Trusting the numbers

**Can it be wrong?**
Yes. Two kinds of mistake are possible:

- **A false alarm.** It flags a claim that was fine, for example when the check ran somewhere the
  log can't show. agenticdone leans away from these: when evidence is missing or ambiguous the verdict is
  "could not check", never "contradicted".
- **A miss.** It counts a claim as backed when it wasn't, for example when a test was edited to
  pass. agenticdone judges whether checks ran and passed, not whether the tests are good.

**How do I measure it on my own history?**
`agenticdone label` shows your verdicts one at a time; you answer right, wrong or skip (flagged ones come
first). `agenticdone label --summary` prints how often agenticdone was right per verdict, and whether the flagged
verdicts meet the 90% target once you've marked at least 10. Add `--json` for scripts. Answers stay in `~/.agenticdone/labels.jsonl` (ids and verdicts only, no
text).

**Why so many "could not check"?**
Usually because output was piped (`npm test | tail -5` can hide the result), a run went to the
background, or output was cut off. agenticdone reads a test runner's own summary line when it's visible,
so `npm test 2>&1 | tail -20` is often fine. If more than a fifth of claims can't be checked, the
report says its numbers are less reliable.

**Why no percentage?**
Percentages appear from 15 claims up. Below that, a single claim moves the number too much to mean
anything.

**What counts as a "code change"?**
Any file in the project that changed and stayed changed. Docs (`*.md`, `docs/`), lockfiles,
snapshots, build output, `node_modules` and files outside the project don't count. An edit that
was later undone doesn't count either.

## Limits

- It judges the **order of events**, not the quality of tests or code.
- It only sees what the log shows. Checks run in another terminal, or by CI, are invisible to it.
- Claims are found in English.
- Codex logs carry less detail than Claude Code logs about file changes made by shell commands.
- The guard can't catch a claim the agent makes mid-turn and then walks back before stopping. It
  only judges the final message.

## Fixing it

**Rules or guard: which first?**
Start with `agenticdone rules --write`: it's one paragraph, it works for any agent that reads
`CLAUDE.md` or `AGENTS.md`, and you can see in a week whether it helped. Add `agenticdone guard` if
claims keep slipping through.

**How do I undo everything?**
`agenticdone rules --remove`, `agenticdone guard --remove`, and delete `~/.agenticdone/` if you like. That's all
agenticdone ever writes.

---

**Next:** [Privacy](privacy.md) · [Getting started](getting-started.md)
