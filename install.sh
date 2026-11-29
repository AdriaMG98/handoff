#!/usr/bin/env bash
# Installs handoff: copies the hooks and the session-handoff skill, and prints the hooks
# block for Claude Code's settings.json. It does NOT edit any settings file: you paste the
# block yourself.
#
# Usage: bash install.sh [--lang es|en] [--dest DIR] [--skills-dir DIR]
#   --lang        language of the skill (default: es)
#   --dest        where the hooks go         (default: ~/.handoff/hooks)
#   --skills-dir  where the skill folder goes (default: ~/.claude/skills)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
LANG_SKILL=es
DEST="$HOME/.handoff/hooks"
SKILLS="$HOME/.claude/skills"
while [ $# -gt 0 ]; do
  case "$1" in
    --lang) LANG_SKILL=$2; shift 2 ;;
    --dest) DEST=$2; shift 2 ;;
    --skills-dir) SKILLS=$2; shift 2 ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
case "$LANG_SKILL" in es|en) ;; *) echo "--lang must be es or en" >&2; exit 2 ;; esac
command -v node >/dev/null || { echo "node not found (Node 18+ is required)" >&2; exit 1; }

mkdir -p "$DEST" "$SKILLS/session-handoff"
install -m 755 "$HERE"/hooks/*.mjs "$DEST/"
install -m 644 "$HERE/skills/$LANG_SKILL/session-handoff/SKILL.md" "$SKILLS/session-handoff/SKILL.md"
DEST=$(cd "$DEST" && pwd)
# The hooks speak the language of the skill: Spanish by default, English with HANDOFF_LANG=en.
RUN="node"; [ "$LANG_SKILL" = en ] && RUN="HANDOFF_LANG=en node"

echo "hooks  -> $DEST"
echo "skill  -> $SKILLS/session-handoff/SKILL.md ($LANG_SKILL)"
echo
echo "Add this to the \"hooks\" key of ~/.claude/settings.json (merge it with the hooks you already have):"
echo
# Built with node so that a path with spaces or quotes stays one shell word (single-quoted)
# and the JSON stays valid (JSON.stringify escapes it).
DEST="$DEST" RUN="$RUN" node -e '
const q = (s) => "\x27" + s.replace(/\x27/g, "\x27\\\x27\x27") + "\x27";
const cmd = (f) => ({ type: "command", command: process.env.RUN + " " + q(process.env.DEST + "/" + f) });
const block = { hooks: {
  UserPromptSubmit: [{ hooks: [cmd("context-warning.mjs")] }],
  PreCompact: [{ hooks: [cmd("precompact-handoff.mjs")] }],
  SessionStart: [{ matcher: "compact", hooks: [cmd("precompact-handoff.mjs")] }],
  Stop: [{ hooks: [cmd("verify-on-stop.mjs")] }],
} };
console.log(JSON.stringify(block, null, 2));
'
