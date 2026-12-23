# Security

agenticdone reads agent logs, which can contain code, file paths and secrets. Its promise is that nothing
leaves your computer and nothing is written except what you ask for. If you find a way to break
that promise, we want to know.

## What counts

- Any network access, or a way to cause it.
- A secret that should have been masked showing up in the output, especially in `--counts`.
- agenticdone writing, changing or deleting a file it shouldn't (anything besides `.agenticdone.json`, the
  rules block, its own `~/.claude/settings.json` entry and `~/.agenticdone/`).
- The guard blocking Claude Code in a way you can't turn off, or looping.
- A crafted log or project file that makes agenticdone run a command. (It must never run anything.)

## How to report

Please **don't open a public issue.** Use GitHub's private vulnerability reporting on this
repository (Security tab → "Report a vulnerability"). Include steps to reproduce with **made-up**
data, never a real log.

You'll get an answer within a week. Fixes for confirmed problems ship as soon as they're ready,
with credit if you'd like it.

## Supported versions

Only the latest release is supported. agenticdone is pre-1.0.
