---
name: session-handoff
description: Session handoff that leaves the machine — rewrites the «Live state» section of the plan the session works on, commits and pushes it, and hands over a fixed start prompt so another session (on another machine or in another agent) continues without asking. Use it when the user says "handoff", "hand over", "wrap up the session", "summarise before clearing", when the context warning reaches the limit, or when after a compaction the «HANDOFF GUARD» order arrives.
---

# Session handoff

Close the session so that another agent, on another machine or in another harness,
continues **without asking**: the state lives in the plan, inside git, not only in the
chat.

Audience: a future instance of you, not a stakeholder. It is a continuity artifact, not a
status report.

**Convention:** plans live in `plans/` at the repo root (or the folder named by the
`HANDOFF_PLANS_DIR` variable), one Markdown file per initiative. The current state goes in
a single `## Live state (<date>)` section.

**`cd` may not persist between terminal calls.** Always use `git -C <repo>` and absolute
paths, where `<repo>` is the repo root (`git rev-parse --show-toplevel`).

## Steps

### 1. Find the plan (the first one that exists)

1. Environment variable `HANDOFF_PLAN`: `echo "$HANDOFF_PLAN"`.
2. The plan in `plans/` you read or edited in this session.
3. If none: ask the user **once** which plan it is. Do not guess.
   If there is none at all, create `plans/<short-name>.md` with a title and the section below.

### 2. Find the repo and the branch

```bash
git rev-parse --show-toplevel     # <repo>
git rev-parse --abbrev-ref HEAD   # <branch>
```

If your project forbids committing on the main branch, create a branch first
(`git -C <repo> switch -c <plan-name>`) and use it as `<branch>`.

### 3. Rewrite «## Live state (<date>)»

File: `<repo>/plans/<plan>.md` (absolute path).

- If `git -C <repo> status --short -- plans/<plan>.md` already shows changes that are
  **not yours**, do not commit them: stop and say so.
- **A single live state:** rewrite the existing section, do not add a sibling. If the old
  one is worth keeping, move it to `plans/archive/` and leave only what is current. If
  there is no section, create it under the title.
- Content, short and concrete:
  - What was done (paths relative to the repo root).
  - What was left half done: branches, processes, unfinished files.
  - **One concrete next step** (an action, not a list).
  - Open questions for the user.

### 4. Commit and push

```bash
git -C <repo> diff --cached --name-only        # must be EMPTY; if not, stop and say so
git -C <repo> commit -m "handoff: <plan> — <YYYY-MM-DD HH:MM>" -- plans/<plan>.md
git -C <repo> push -u origin <branch>
```

The `-- <paths>` keeps the commit to the plan: never drag in what someone else had staged.
If the plan is new, run `git -C <repo> add -- plans/<plan>.md` first.
If the push fails, say so in the chat: the handoff has not left the machine and the start
prompt will not work anywhere else.

### 5. ALWAYS end with this start prompt, verbatim, in a block to copy

```
cd <repo> && git checkout <branch> && git pull --ff-only
Read plans/<plan>.md § Live state and continue with: <next step>.
```

Replace `<repo>`, `<branch>`, `<plan>` and the next step (one sentence); change nothing
else. Below it, outside the block: «If any of those commands fails, stop and say so.»

The `git pull --ff-only` is needed: if the repo already exists on the target machine,
without it the agent would read a stale Live state.

### 6. Summary in the chat (short)

Only what the next agent will **not** find in the plan:

- Background processes: PID + what they are + how to stop them — or «none».
- Dev servers and ports — or «none».
- Unversioned state (uncommitted files that must not go into the plan, required
  environment variables).
- How to check everything still works: command + expected result.

## Hard rules

1. **Never invent state.** If something does not apply, «none».
2. **Unambiguous paths:** absolute in the chat; in the plan, relative to the repo root.
3. **Background processes:** their PID and how to stop them are critical.
4. **The handoff goes into git**, not into a private agent folder that does not travel.
5. **Do not stack handoffs** as sibling sections: a single «Live state».
6. **Scoped commit:** only the plan, with `-- <paths>`.
7. Go over the whole conversation, not only the last turns, but do not audit the disk:
   summarise what happened in THIS session (plus `git status` for branches and files).
8. No retrospective and no list of future tasks: a single next step.
