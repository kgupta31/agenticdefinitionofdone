# Privacy

Agent logs can hold anything: code, file paths, secrets that were pasted in, private
conversations. agenticdone is built so that none of it goes anywhere.

## The short version

- **Nothing leaves your computer.** No network calls, no accounts, no telemetry, no update checks.
- **agenticdone reads; it doesn't copy.** Logs are read in place and never stored somewhere else.
- **It writes only what you ask for**, plus a few small notes in `~/.agenticdone/`.

## How that's enforced

Two tests fail the build if this ever changes:

1. A **static check** scans every source file and fails on any import of a network module (`net`,
   `http`, `https`, `http2`, `dns`, `tls`, `dgram`) or any `fetch(` call.
2. A **runtime check** replaces all of those with functions that throw, then runs full reports. If
   anything tried to connect, the test fails.

agenticdone has **no runtime dependencies**, so there is no third-party code that could do it instead.

## What gets read

| What | When |
|---|---|
| `~/.claude/projects/**/*.jsonl` and `~/.codex/sessions/**/*.jsonl` | Every report, last 30 days by default |
| Your project's files (`package.json`, `Makefile`, CI files, …) | To learn its commands. Read, never run. |
| `~/.claude/settings.json` | Only by `agenticdone guard` and `agenticdone bar`, to add or remove their own entry |

## What gets written

| File | By | Contents |
|---|---|---|
| `.agenticdone.json` | `agenticdone init --write` | Your definition of done |
| `CLAUDE.md` / `AGENTS.md` | `agenticdone rules --write` | One paragraph between clear markers |
| `~/.claude/settings.json` | `agenticdone guard` | One Stop hook entry (backup saved first) |
| `~/.claude/settings.json` | `agenticdone bar` | One `statusLine` entry (backup saved first; a status line you already had is kept and put back on `--remove`) |
| `~/.agenticdone/state.json` | `rules --write`, `guard`, `bar` | When each was turned on |
| `~/.agenticdone/guard.jsonl` | the guard | Time, verdict and mode when it steps in. No text. |
| `~/.agenticdone/guard-errors.jsonl` | the guard | Short error messages if the guard fails |
| `~/.agenticdone/bar-errors.jsonl` | the status bar | Short error messages if the bar fails |
| `~/.agenticdone/labels.jsonl` | `agenticdone label` | Claim ids and your answers. No text. |

To remove everything: `agenticdone rules --remove`, `agenticdone guard --remove`, then delete `~/.agenticdone/`.

## What gets printed

The report quotes short pieces of your agent's messages and commands, so you can recognise them.
Before printing, agenticdone:

- shortens each quote, and
- masks common secrets: private keys, API keys and tokens (several well-known formats), JSON web
  tokens, passwords inside URLs, and `key=value` pairs whose name looks secret.

That masking is a safety net, not a guarantee. Read a report before pasting it somewhere public.

## Sharing numbers safely

```bash
agenticdone --counts
```

prints only numbers: how many sessions, claims and verdicts. No paths, no project names, no code, no
text. Use it when you want to share results.

## Reporting a problem

If you find a way agenticdone could leak something, please follow [SECURITY.md](../SECURITY.md).
