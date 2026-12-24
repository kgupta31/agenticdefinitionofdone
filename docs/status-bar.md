# The status bar

`agenticdone bar` puts one line at the bottom of Claude Code that shows **where the session stands right
now**, in plain words, so you stay in the loop while the agent works.

<p align="center">
  <img src="assets/demo-bar.svg" alt="The agenticdone status bar in five stages: exploring, changing code with no checks run, checking with 2 of 3 checks passed, needs fixing after a failed check and an unproven done claim, and passing with all checks green." width="820">
</p>

<sub>Drawn from the bar's real output. The colours fade from red to green as more checks pass.</sub>

```bash
agenticdone start           # turn it on (then restart Claude Code)
agenticdone bar --status    # is it on?
agenticdone remove          # turn it off (also removes the live guard if you turned that on)
```

`agenticdone start` and `agenticdone bar` are the same thing; `agenticdone bar --remove` removes only the bar.

## How to read it

`agenticdone · ███████░░░ 67% (2/3) · Checking  lint still to run`

| Part | Meaning |
|---|---|
| The bar and `67% (2/3)` | **2 of your project's 3 checks** (tests, typecheck, ...) have passed *since the agent's last code change* |
| The stage | What is going on right now (below) |
| The words after it | The one thing to look at: what failed, what is still to run |
| `⚠ "done" had no proof` | The agent's latest "done" or "tests pass" was not backed by a passing run, and nothing has fixed that yet |

| Stage | It means |
|---|---|
| **Exploring** | No code has changed yet in this session |
| **Changing code** | Code changed since the last check. Nothing has proved the new code yet |
| **Checking** | Checks have run since the last change, but some are still to run or their result could not be read |
| **Needs fixing** | A check failed |
| **Passing** | Every check passed after the last code change |

Checks whose `when` rule did not match (none of their files changed) are left out of the percentage.

**The percentage is not "how finished is the feature".** It only counts the checks your project already has.
Whether the work is what you wanted is still your call. When the agent edits code, the percentage drops
back, because the earlier passes no longer prove the new code. That is the bar working, not a glitch.

## Good to know

- **Read-only and local.** It reads the session log Claude Code already keeps. It never runs your tests and
  nothing leaves your computer.
- **Same judgement as the report and the guard.** All three use the same code, so they cannot disagree.
- **It follows the work.** If the agent edits files in a different project than the folder you opened Claude Code in (a sibling repo, say), the bar switches to that project and says `in <project>` right after the name, so it never sits on "Exploring" while real work is happening.
- **Fast.** Even a 100 MB session log takes about half a second, and Claude Code only redraws after a short pause.
- **If something goes wrong** the bar says `status unavailable`, writes a short note to
  `~/.agenticdone/bar-errors.jsonl`, and Claude Code carries on as normal.
- **No colour?** Set `NO_COLOR=1` and you get the same line as plain text. Every stage has a word, never colour alone.
- **No definition of done found?** The bar says so and points at `agenticdone init`.

## Already have a status line?

Claude Code can show only one. `agenticdone bar` will not overwrite yours: it tells you, and changes nothing.

- `agenticdone bar --replace` switches to ours. Yours is saved, and `agenticdone bar --remove` puts it back exactly.
- Or keep yours and call `agenticdone bar-line` from your own script. It reads the same JSON on stdin and prints one line.

## Limits

- Claude Code only. Codex has no status line.
- It shows the state at the last redraw. It does not tell you a test is running right now, because the log
  only records a run once it finishes.
