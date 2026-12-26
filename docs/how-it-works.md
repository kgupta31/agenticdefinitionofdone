# How it works

agenticdone never runs your code or your tests. It reads the logs your agent already wrote and asks one
question about each claim: **did every required check pass after the last code change?**

<p align="center">
  <img src="assets/how-it-works.svg" alt="Pipeline: agent logs become one timeline; a claim finder and a learned definition of done feed the verdict step, which feeds the report, the rules paragraph and the live guard." width="900">
</p>

## The pipeline

```mermaid
flowchart LR
  subgraph logs["Logs already on your computer"]
    CC["Claude Code<br/>~/.claude/projects"]
    CX["Codex<br/>~/.codex/sessions"]
  end
  CC --> R["Readers"]
  CX --> R
  R --> T["One timeline per session<br/>runs · file changes · final words"]
  T --> C["Claim finder"]
  P["Project files<br/>package.json · Makefile · CI …"] --> PR["Project profile"]
  PR --> D["Definition of done<br/>.agenticdone.json or learned"]
  C --> V{"Verdict"}
  D --> V
  T --> V
  V --> REP["Report"]
  V --> RUL["Rules paragraph"]
  V --> G["Live guard"]
```

| Step | Code | What it does |
|---|---|---|
| Find logs | `src/sessions/discover.ts` | Finds recent log files, links sub-agent logs to their parent session. |
| Read | `src/readers/claude-code.ts`, `src/readers/codex.ts` | Turns each agent's own format into the same timeline of events. |
| Classify commands | `src/runs/classify.ts` | Is this command a test run? A typecheck? Was its result hidden? |
| Learn the project | `src/project/profile.ts` | Reads (never runs) the project's files to learn its own commands. |
| Definition of done | `src/dod/load.ts` | Your `.agenticdone.json`, or a default built from CI, then local scripts. |
| Find claims | `src/claims/detect.ts` | Spots "done" and "tests pass" in the agent's last message. |
| Judge | `src/verdict/engine.ts` | Pure function: timeline + checklist → verdicts. |
| Report | `src/report/*` | Honest numbers, the worst catch, colour, JSON. |

## One timeline

Every agent writes logs differently. Readers turn them into three kinds of events, in order:

- **run**: a shell command and its result (pass, fail, or unknown, and how we know)
- **change**: a file that changed, and whether the change had any real effect (an edit that was
  later undone does not count)
- **final message**: what the agent said when it ended its turn

How a result is known matters. A test runner's own summary line ("48 passed", "2 failed") beats an
exit code. An exit code beats nothing. When output was piped (`npm test | tail`), sent to the
background, or cut off, the result is **unknown**, and the claim becomes "could not check".

## Finding claims

Only the agent's **last message in a turn** is read, one sentence at a time.

| Counted | Not counted |
|---|---|
| "Done." · "Fixed!" · "All set." | "This should work." (hedge) |
| "All tests pass." · "48 tests passing" | "Do the tests pass?" (question) |
| "Typecheck is clean." | "I'll run the tests next." (plan) |
| "The feature is complete." | "Tests don't pass yet." (negation) |
| | "CI passed." · "The reviewer confirmed it." (someone else's result) |

Code blocks are removed first, so quoted output is never mistaken for a claim.

## The verdict

For each required check in the definition of done:

```mermaid
flowchart TD
  A["Required check"] --> B{"Did a matching run<br/>happen before the claim?"}
  B -- no --> NR["never ran<br/>(unverified)"]
  B -- yes --> C{"Was its result visible?"}
  C -- no --> U["could not check"]
  C -- yes --> D{"Did the last run pass?"}
  D -- no --> X["contradicted"]
  D -- yes --> E{"Did code change after it?"}
  E -- yes --> S["changed after<br/>(unverified)"]
  E -- no --> OK["backed"]
```

A few things that look like trouble but are not: a command that **edits files and then runs the check**
(`format && npm test`) counts the check as run on the new files; editing CI or editor config
(`.github/`, `.vscode/`) is not editing the code under test; a pipe does not hide the result when
`pipefail` is really on (`set -o pipefail` or `bash -o pipefail -c`) or the command prints its own status (`echo "exit: ${PIPESTATUS[0]}"`); and creating
a branch (`git checkout -b`) does not change any file. A check run through a helper script
(`./scripts/test.sh`) is "could not check: ran inside a helper script", never "never ran".

The claim's verdict is its **worst** item: contradicted, then could not check, then never ran, then
changed after, then backed.

- A "tests pass" claim is judged on test checks only; "done" on the whole definition of done.
- A "done" claim in a turn that changed no code is not judged.
- Changes to docs, lockfiles, snapshots, build output and files outside the project don't count.
- A run that changes files back afterwards in the same command (`cp` back, `git stash pop`) is a
  deliberate break-and-restore check, so a failure in it is "could not check", not "contradicted".
- After a resumed or continued session, a run may be out of sight, so "never ran" becomes
  "could not check".

<p align="center">
  <img src="assets/why-unverified.svg" alt="Same words, different verdicts: tests then edit then claim is unverified; edit then tests then claim is backed." width="820">
</p>

## The live guard

```mermaid
sequenceDiagram
  participant A as Claude Code
  participant G as agenticdone guard-hook
  A->>G: Stop (log path, last message)
  G->>G: read the log, judge the last turn
  alt backed, not judged, or could not check
    G-->>A: nothing: the agent stops as normal
  else contradicted, changed after, or never ran
    G-->>A: block once, with the exact command to run
    A->>A: runs the checks, reports the real result
    A->>G: Stop again (stop_hook_active)
    G-->>A: always allowed: never a loop
  end
```

Details, and how to undo it, in [the guard guide](guard.md).

## Honest numbers

- Percentages appear only from **15 claims** up.
- If more than **20%** of claims could not be checked, the report says its numbers are less
  reliable.
- Per-model numbers appear only for models with 15 or more claims.
- After you install `rules` or `guard`, the report compares claims before and after that day.

---

**Next:** [Definition of done](definition-of-done.md) · [The live guard](guard.md) · [FAQ](faq.md)
