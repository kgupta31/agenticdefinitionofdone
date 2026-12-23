# The live guard

`agenticdone guard` catches an unbacked "done" **while it happens**, in Claude Code, and sends the agent
back once to run the checks. It's one command to turn on and one to turn off.

```bash
agenticdone guard              # turn it on (nudge mode)
agenticdone guard --status     # is it on? since when? which mode?
agenticdone guard --remove     # turn it off
```

## What happens

When Claude Code is about to end its turn, it runs its **Stop hooks**. agenticdone's hook reads the log of
that session and judges the last turn, exactly like the report does.

```mermaid
sequenceDiagram
  participant A as Claude Code
  participant G as agenticdone guard-hook
  A->>G: about to stop (log path + last message)
  G->>G: judge the last turn
  alt backed, no claim, or could not check
    G-->>A: (nothing) agent stops normally
  else contradicted, changed after, or never ran
    G-->>A: "go back": with the exact command to run
    A->>A: runs the checks, reports the real result
    A->>G: about to stop again
    G-->>A: always allowed: never a loop
  end
```

What the agent is told looks like this:

> agenticdone: you said that the tests pass, but src/owner.ts changed after the last passing `npm test`.
> Run `npm test` now and report the real result. If you cannot run it, say so instead of claiming
> success. Do not change or skip tests to make them pass.

It only steps in for the clear cases: **contradicted**, **code changed after the last pass**, and
**never ran**. It stays quiet when it **could not check**, because sending an agent back on a guess
wastes your time.

## Checked in a real session

This was run against a real Claude Code session (headless, with only the agenticdone hook loaded, in a
throwaway project): the agent edited a file, replied "Done." without running anything, and was sent
back with the message above. It then ran `npm test` and reported the real result. When the agent
was honest ("I didn't re-run the tests after the edit"), the guard stayed quiet.

## Modes

| Mode | What it does |
|---|---|
| `nudge` (default) | Sends the agent back once with the reason. |
| `warn` | Lets the agent stop and shows you a message instead. |

```bash
agenticdone guard --mode warn
```

## Safety

- **It never loops.** Claude Code tells the hook when the agent is already continuing because of a
  Stop hook. In that case agenticdone always lets it stop.
- **It fails open.** If anything goes wrong inside the guard (an unreadable log, a bug), the agent
  stops as normal and the error is noted in `~/.agenticdone/guard-errors.jsonl`.
- **It never runs your tests.** It only reads the log.
- **It edits one file carefully.** It adds a single entry to the `Stop` hooks in
  `~/.claude/settings.json`, keeps everything else exactly as it was, and saves a backup next to it
  (`settings.json.agenticdone-backup`) first. If the file isn't valid JSON, it refuses and changes
  nothing.
- **Removing it removes only agenticdone's entry.** Your other hooks and settings stay as they are, even
  ones you added after turning the guard on.

## What it records

- When it steps in, the guard adds one line to `~/.agenticdone/guard.jsonl`: the time, the verdict and
  the mode. No text, no paths, no code.
- When you turn it on, the date goes into `~/.agenticdone/state.json`. That's what lets `agenticdone` show a
  **before/after** line, comparing claims before and after that day.

## Codex (experimental, not verified in a real session)

The hook handler itself understands Codex logs: give it a Codex session and a last message, and it
answers in the same format as for Claude Code. That part is covered by tests on made-up Codex logs.

What is **not** done: `agenticdone guard` only installs into Claude Code. Codex has Stop hooks too, but
they must be turned on and trusted by hand (in Codex, via `/hooks`), and this has never been run
against a live Codex session. If you want to try it, point a Codex Stop hook at:

```
agenticdone guard-hook --mode nudge
```

and tell us what happens. Until then, treat it as unproven.

---

**Next:** [Definition of done](definition-of-done.md) · [FAQ](faq.md) · [Privacy](privacy.md)
