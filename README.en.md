# handoff — session handoff for coding agents

[Castellano](README.md) · **English**

## The problem

A long session with a coding agent always ends the same way: the context fills up, the
harness compacts the conversation into a summary and the agent keeps working on that
summary as if it were the truth. Whatever was left out (a decision, a process you left
running, the reason for a change) is gone without a warning. And if tomorrow you carry
on from another computer, or with another agent, you start by explaining everything
again.

The context percentage the harness shows does not help either: on a one-million-token
window, "15 %" is already 150,000 tokens, and quality drops long before compaction kicks
in.

## The solution

Four hooks and a skill, with no dependencies (only Node and git):

| Piece | Event | What it does |
|---|---|---|
| `hooks/context-warning.mjs` | `UserPromptSubmit` | Reads the **real** tokens of the last turn from the transcript. Above the warning (150k) it tells the agent; above the limit (170k) it orders it to finish the current step and hand over. |
| `hooks/precompact-handoff.mjs` | `PreCompact` | Before compacting, archives the whole transcript with secrets masked (API keys, tokens, private keys, JWTs) and leaves a pending note. |
| | `SessionStart` (`compact`) | When the session comes back from the compaction, injects once the order to hand over and the path of the archived transcript, so the agent does not rebuild from memory. |
| `hooks/verify-on-stop.mjs` | `Stop` | Before closing the turn, checks that what **this** session edited holds up (JSON that parses, JS, Python and bash that compile, `typecheck` if the package has one). If something fails, it sends the agent back to fix it. |
| `skills/<es\|en>/session-handoff/SKILL.md` | — | The handoff skill: rewrites the plan's «Live state» section, commits and pushes it, and ends with a fixed start prompt for the next session. |
| `hooks/handoff-text.mjs` | — | Single source of thresholds and texts. Harnesses that do not run Node ask for the texts on the command line. |

The core idea: **the session state lives in git, not in the chat.** Each initiative has a
plan in `plans/<name>.md` with a single `## Live state` section; the handoff rewrites and
pushes it, and the next session starts with:

```
cd <repo> && git checkout <branch> && git pull --ff-only
Read plans/<plan>.md § Live state and continue with: <next step>.
```

## How it works

- The hooks follow Claude Code's hook contract: they get a JSON on standard input, and
  what `UserPromptSubmit` and `SessionStart` write to standard output reaches the model.
  A broken hook never blocks: any internal error ends silently with code 0 (except
  `verify-on-stop`, which exits with 2 on purpose when it finds a failure).
- `context-warning` only reads the last 400 KB of the transcript and adds `input_tokens`
  + `cache_read_input_tokens` of the last turn that has them.
- `precompact-handoff` stores the archive in `~/.handoff/archive/` with `600`
  permissions, deletes it after 30 days and masks secrets in the user's text, the
  agent's text and tool outputs. The transcript's structure (tool calls, metadata) is
  kept as it is.
- `verify-on-stop` takes the files the session wrote with `Edit`/`Write`/`NotebookEdit`
  from the transcript, not from `git status`: that way it does not blame this session for
  what another one left half done. A file already checked and unchanged is not checked
  again. If the agent tries to close again right after the warning
  (`stop_hook_active`), it lets it close so there is no loop. It keeps that state in the
  system's temporary folder (`verify-on-stop/`).
- The skill is Markdown: any agent that can read a skill (or an instructions file) can
  follow it.

## Install

You need Node 18 or later and git. Tested on Linux and WSL; it uses nothing
Linux-specific.

```bash
git clone https://github.com/AdriaMG98/handoff.git
bash handoff/install.sh --lang en      # without --lang, the skill is in Spanish
```

`install.sh` copies the hooks to `~/.handoff/hooks/` and the skill to
`~/.claude/skills/session-handoff/`, and prints the `hooks` block for your
`~/.claude/settings.json`. **It does not touch any settings file:** you paste the block
yourself, next to the hooks you already have. With `--lang en` the printed commands carry
`HANDOFF_LANG=en`. `--dest` and `--skills-dir` choose other folders.

## Usage

1. In your repo, create `plans/<initiative>.md` with a title and a `## Live state`
   section.
2. Work as usual. When the context passes the warning, the agent will know; at the
   limit, it hands over on its own. You can also ask for it whenever you want: "hand
   over".
3. The agent ends with the start prompt. Paste it into the new session, on this machine
   or another one, and carry on where you left off.

### Configuration

All optional, through environment variables:

| Variable | Default | What for |
|---|---|---|
| `HANDOFF_LANG` | `es` | Language of the texts (`es` or `en`). |
| `HANDOFF_WARN_TOKENS` | `150000` | Real tokens from which it warns. |
| `HANDOFF_LIMIT_TOKENS` | `170000` | Real tokens from which it asks for the handoff. |
| `HANDOFF_PLANS_DIR` | `plans` | Folder of the plans, relative to the repo root. |
| `HANDOFF_PLAN` | — | The session's plan, if you do not want the agent to work it out. |
| `HANDOFF_ARCHIVE_DIR` | `~/.handoff/archive` | Where transcripts are archived. |
| `HANDOFF_KEEP_DAYS` | `30` | Days they are kept. |
| `VERIFY_ON_STOP` | — | `off` disables the check on stop. |

On a 200,000-token window, Claude Code may compact on its own before reaching the limit:
lower both thresholds (for example, 110,000 and 130,000) so the handoff comes first.

### Other harnesses

The skill works as is for any agent that reads skills. If your harness has its own hooks
that are not Node, ask for the texts on the command line:

```bash
HANDOFF_LANG=en node ~/.handoff/hooks/handoff-text.mjs --text warn 160
HANDOFF_LANG=en node ~/.handoff/hooks/handoff-text.mjs --text limit 175
HANDOFF_LANG=en node ~/.handoff/hooks/handoff-text.mjs --text compact /path/to/archive.jsonl
```

## Demo

`demo/demo.sh` builds, in a temporary folder, a toy repo with its remote and two clones
("machine A" and "machine B"), and feeds the hooks the same JSON the harness sends them.
Step 3 is done by the agent with the skill; the demo simulates it with git.
`$FAKE_SECRET` is a made-up key shaped like a real one. Real output, as is (dates change
on every run and are shown as `<date>`):

```text
$ HANDOFF_LANG=en bash demo/demo.sh
## 1. Context warning (UserPromptSubmit)

$ echo '{"transcript_path":"t.jsonl"}' | node hooks/context-warning.mjs   # 120k
(no output: below the warning)

$ echo '{"transcript_path":"t.jsonl"}' | node hooks/context-warning.mjs   # 158k
[CONTEXT GUARD] ~158k real context tokens (limit: 170k). This is only a data point: it is NOT a reason to refuse anything or to cut short what you were asked to do. Keep working normally (big reads go to subagents if that helps). The handoff happens at the limit: run the session-handoff skill: rewrite the plan's «Live state» section, commit and push the branch, and end with the start prompt `cd <repo> && git checkout <branch> && git pull --ff-only` + "Read plans/<plan>.md § Live state and continue with …".

$ echo '{"transcript_path":"t.jsonl"}' | node hooks/context-warning.mjs   # 176k
[CONTEXT GUARD] You are at ~176k real tokens: past the 170k limit. Finish the current step without opening new fronts, and now: run the session-handoff skill: rewrite the plan's «Live state» section, commit and push the branch, and end with the start prompt `cd <repo> && git checkout <branch> && git pull --ff-only` + "Read plans/<plan>.md § Live state and continue with …". Then say it is time for /clear; whatever is left continues in the new session from the handoff.

## 2. Compaction (PreCompact + SessionStart)

$ echo '{"hook_event_name":"PreCompact","session_id":"s1","transcript_path":"t.jsonl","trigger":"auto"}' | node hooks/precompact-handoff.mjs

$ ls ~/.handoff/archive
<date>-s1.jsonl
s1.pending

$ grep -c "$FAKE_SECRET" ~/.handoff/archive/*.jsonl
0

$ grep -oE '(API_KEY|TOKEN)=[^ "]+' ~/.handoff/archive/*.jsonl
API_KEY=[REDACTED]
TOKEN=[REDACTED]

$ echo '{"hook_event_name":"SessionStart","session_id":"s1","source":"compact"}' | node hooks/precompact-handoff.mjs
[HANDOFF GUARD] This session comes from an automatic compaction (<date>). The full transcript from before is archived at ~/.handoff/archive/<date>-s1.jsonl.
Before you keep working, run the session-handoff skill: rewrite the plan's «Live state» section, commit and push the branch, and end with the start prompt `cd <repo> && git checkout <branch> && git pull --ff-only` + "Read plans/<plan>.md § Live state and continue with …". If something in the summary does not add up, the archived transcript is the source; do not rebuild from memory. And do not take for granted anything not confirmed in this session.

$ echo '{"hook_event_name":"SessionStart","session_id":"s1","source":"compact"}' | node hooks/precompact-handoff.mjs
(no output: the order is given only once)

## 3. The handoff (written by the agent with the skill; simulated here with git)

$ git commit -m "handoff: shop — Tuesday 18:40" -- plans/shop.md && git push
handoff: shop — Tuesday 18:40

# Machine B, with the start prompt the skill printed:

$ cd machine-b && git checkout main && git pull --ff-only
handoff: shop — Tuesday 18:40

$ sed -n '/^## Live state/,$p' plans/shop.md
## Live state (Tuesday, 18:40)

- Done: cart total with VAT in src/cart.js, tests green (npm test, 12/12).
- Half done: nothing; no background processes.
- Next step: wire the "Pay" button to the payment form in src/checkout.js.
- Open question: card only, or card and bank transfer?

## 4. Verify on stop (Stop)

$ echo '{"session_id":"s2","transcript_path":"t.jsonl"}' | node hooks/verify-on-stop.mjs
verify-on-stop: 1 check(s) fail in files this session edited. Fix them before closing, or say why they do not apply.

✗ machine-b/config.json
Expected double-quoted property name in JSON at position 15
(exit code: 2)
```

Tests: `npm test` (8 tests, no dependencies).

## Uninstall

Remove the hooks block from `~/.claude/settings.json` and delete `~/.handoff/` and
`~/.claude/skills/session-handoff/`.

## Check the installation

```bash
cd handoff && node --test test/handoff.test.mjs 2>&1 | grep '^# pass'
# # pass 8
cd ..
H="$HOME/.handoff/hooks"
echo '{"message":{"usage":{"input_tokens":2000,"cache_read_input_tokens":158000}}}' > t.jsonl
echo '{"transcript_path":"t.jsonl"}' | node "$H/context-warning.mjs" | cut -d' ' -f1-8
# [GUARDIA DE CONTEXTO] ~160k tokens reales de contexto
```

The hook messages are in Spanish unless you set `HANDOFF_LANG=en`.

Rather have your agent install it? A step-by-step guide for Claude Code, Codex and other agents is coming soon at [adriamartinez.es](https://adriamartinez.es).

## License

MIT © 2026 Adrià Martínez. See [LICENSE](LICENSE).
