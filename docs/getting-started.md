# Getting started

Five minutes from nothing to your first report, then one optional step to make it better.

## 1. Install

You need [Node.js](https://nodejs.org) 20 or newer (`node --version` to check).

```bash
git clone <this repo> agenticdefinitionofdone && cd agenticdefinitionofdone
npm install          # dev tools only; agenticdone itself has no dependencies
npm run build        # makes one file: dist/agenticdone.mjs
npm link             # puts `agenticdone` on your PATH
```

Prefer not to link? Every command below also works as `node /path/to/agenticdone/dist/agenticdone.mjs`.

## 2. See it on made-up data

```bash
agenticdone demo
```

This builds a throwaway folder with a month of invented sessions in three practice projects, runs
the normal report on it, and deletes the folder. Your own logs are not read. It's the quickest way
to learn what the report means.

## 3. Check your own agents

```bash
agenticdone
```

agenticdone looks in the usual places:

| Agent | Where its logs live |
|---|---|
| Claude Code | `~/.claude/projects/` |
| Codex | `~/.codex/sessions/` |

If your logs are somewhere else, point at them with `agenticdone --path DIR`. If nothing is found, agenticdone
says where it looked and exits with code `3`.

### Reading the report

```
Your agents said "done" or that checks pass 19 times.

  ✔ 11  backed           every required check passed after the last change
  ✖  2  contradicted     a required check's last run failed
  ✖  4  unverified       code changed after a check passed (3) · a check never ran (1)
  ?  2  could not check  the run's result was not visible (piped, backgrounded, cut off)
```

- **backed**: fine. The checks passed after the last change.
- **contradicted**: the agent said it passed, and the last run failed. Look at these first.
- **unverified**: there's no passing run after the last change, or the check never ran.
- **could not check**: agenticdone could not see the result. It won't guess.

Below that is the **worst catch**: a timeline of one bad claim and the command to re-run it now.

Useful options:

```bash
agenticdone --all                 # every claim, newest first
agenticdone --days 7              # just this week
agenticdone --project .           # just this project
agenticdone --agent codex         # just one agent
agenticdone --json                # everything, for scripts
agenticdone --counts              # numbers only: safe to paste anywhere
```

## 4. Make it happen less (optional)

Pick one, or both:

```bash
agenticdone rules --write     # adds a short "before you say done" paragraph to CLAUDE.md / AGENTS.md
agenticdone guard             # Claude Code only: sends the agent back once when it claims too early
agenticdone start             # Claude Code only: a live progress line at the bottom, so you can follow along
agenticdone remove            # turn off everything agenticdone put into Claude Code, any time
```

Both are one command to undo (`agenticdone rules --remove`, `agenticdone guard --remove`). Once one is on,
`agenticdone` shows a **before/after** line so you can see whether it helped.

## 5. Check what "done" means (optional)

```bash
agenticdone init              # shows what agenticdone learned from your project's files
agenticdone init --write      # saves it as .agenticdone.json so you can change it
```

See the [definition of done guide](definition-of-done.md).

---

**Next:** [How it works](how-it-works.md) · [The live guard](guard.md) · [FAQ](faq.md)
