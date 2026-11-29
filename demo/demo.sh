#!/usr/bin/env bash
# Reproducible demo of handoff: a toy repo with its remote in a temporary folder, two
# "machines" (two clones) and the hooks fed with the same JSON a harness sends them.
#
#   1. context-warning: silent, warning and limit, measured on a fake transcript.
#   2. precompact-handoff: archives the transcript with secrets redacted and, when the
#      session restarts after the compaction, injects the handoff order once.
#   3. The handoff the agent writes with the skill (simulated here with git, because it
#      is an agent who writes it), and machine B continuing from the start prompt.
#   4. verify-on-stop: a broken JSON written by the session sends it back.
#
# Usage:  bash demo/demo.sh [demo-folder]      (default: /tmp/handoff-demo, rebuilt)
#         HANDOFF_LANG=en bash demo/demo.sh    (the same demo in English)
# Runs with an empty HOME and git config, so your global git hooks stay out of it.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
HOOKS="$HERE/../hooks"
D=${1:-/tmp/handoff-demo}
L=${HANDOFF_LANG:-es}; [ "$L" = en ] || L=es
# Only a folder that does not exist or that comes from an earlier demo gets deleted.
if [ -e "$D" ] && [ ! -d "$D/origin.git" ]; then
  echo "$D exists and is not from an earlier handoff demo: pick another folder." >&2; exit 1
fi
rm -rf "$D"; mkdir -p "$D/home"; cd "$D" || exit 1
export HOME="$D/home" GIT_CONFIG_GLOBAL="$D/home/.gitconfig" GIT_CONFIG_NOSYSTEM=1 HANDOFF_LANG=$L
unset HANDOFF_WARN_TOKENS HANDOFF_LIMIT_TOKENS HANDOFF_PLANS_DIR HANDOFF_ARCHIVE_DIR VERIFY_ON_STOP
touch "$GIT_CONFIG_GLOBAL"
git config --global user.name demo; git config --global user.email demo@example.com
git config --global init.defaultBranch main; git config --global advice.detachedHead false

# Texts of the demo in both languages.
if [ "$L" = es ]; then
  SEC="Estado vivo"; T1="1. Aviso de contexto (UserPromptSubmit)"; T2="2. Compactación (PreCompact + SessionStart)"
  T3="3. El relevo (lo escribe el agente con la skill; aquí se simula con git)"; T4="4. Comprobación al cerrar (Stop)"
  QUIET="(sin salida: por debajo del aviso)"; ONCE="(sin salida: la orden se da una sola vez)"
  MACHB="# Máquina B, con el prompt de arranque que imprimió la skill:"; EXIT="código de salida"
  MSG="relevo: tienda — martes 18:40"
  OLD=$'# Plan: pago nuevo de la tienda\n\n## Estado vivo (lunes)\n\n- Sin empezar.'
  NEW=$'# Plan: pago nuevo de la tienda\n\n## Estado vivo (martes, 18:40)\n\n- Hecho: total del carrito con IVA en src/carrito.js, tests en verde (npm test, 12/12).\n- A medias: nada; ningún proceso en segundo plano.\n- Siguiente paso: conectar el botón «Pagar» con el formulario de pago en src/pago.js.\n- Pregunta abierta: ¿solo tarjeta, o tarjeta y transferencia?'
else
  SEC="Live state"; T1="1. Context warning (UserPromptSubmit)"; T2="2. Compaction (PreCompact + SessionStart)"
  T3="3. The handoff (written by the agent with the skill; simulated here with git)"; T4="4. Verify on stop (Stop)"
  QUIET="(no output: below the warning)"; ONCE="(no output: the order is given only once)"
  MACHB="# Machine B, with the start prompt the skill printed:"; EXIT="exit code"
  MSG="handoff: shop — Tuesday 18:40"
  OLD=$'# Plan: new checkout for the shop\n\n## Live state (Monday)\n\n- Not started.'
  NEW=$'# Plan: new checkout for the shop\n\n## Live state (Tuesday, 18:40)\n\n- Done: cart total with VAT in src/cart.js, tests green (npm test, 12/12).\n- Half done: nothing; no background processes.\n- Next step: wire the "Pay" button to the payment form in src/checkout.js.\n- Open question: card only, or card and bank transfer?'
fi

git init -q --bare -b main origin.git
git clone -q origin.git machine-a 2>/dev/null
mkdir -p machine-a/plans
printf '%s\n' "$OLD" > machine-a/plans/shop.md
git -C machine-a add . && git -C machine-a commit -qm "plan: shop" && git -C machine-a push -q -u origin main 2>/dev/null

p(){ echo; echo "\$ $*"; }
# A fake transcript whose last turn used <tokens> of context (what Claude Code records).
transcript(){ printf '{"message":{"usage":{"input_tokens":2000,"cache_read_input_tokens":%s}}}\n' $(( $1 - 2000 )) > t.jsonl; }
hook(){ echo "$2" | node "$HOOKS/$1"; }

echo "## $T1"
for k in 120 158 176; do
  transcript ${k}000
  p "echo '{\"transcript_path\":\"t.jsonl\"}' | node hooks/context-warning.mjs   # ${k}k"
  hook context-warning.mjs '{"transcript_path":"t.jsonl"}'; [ $k = 120 ] && echo "$QUIET" || echo
done

echo; echo "## $T2"
FAKE="sk-ant-$(printf 'demo%.0s' 1 2 3 4 5 6)"
printf '%s\n' \
  "{\"message\":{\"content\":\"deploy with API_KEY=$FAKE please\"}}" \
  "{\"message\":{\"content\":[{\"type\":\"tool_result\",\"content\":\"export TOKEN=$FAKE\"}]}}" > t.jsonl
p "echo '{\"hook_event_name\":\"PreCompact\",\"session_id\":\"s1\",\"transcript_path\":\"t.jsonl\",\"trigger\":\"auto\"}' | node hooks/precompact-handoff.mjs"
hook precompact-handoff.mjs '{"hook_event_name":"PreCompact","session_id":"s1","transcript_path":"t.jsonl","trigger":"auto"}'
p 'ls ~/.handoff/archive';               ls "$HOME/.handoff/archive" | sed 's/^[0-9T-]*-s1/<date>-s1/'
p 'grep -c "$FAKE_SECRET" ~/.handoff/archive/*.jsonl'; grep -c "$FAKE" "$HOME"/.handoff/archive/*.jsonl
p "grep -oE '(API_KEY|TOKEN)=[^ \"]+' ~/.handoff/archive/*.jsonl"; grep -hoE '(API_KEY|TOKEN)=[^ "]+' "$HOME"/.handoff/archive/*.jsonl
p "echo '{\"hook_event_name\":\"SessionStart\",\"session_id\":\"s1\",\"source\":\"compact\"}' | node hooks/precompact-handoff.mjs"
hook precompact-handoff.mjs '{"hook_event_name":"SessionStart","session_id":"s1","source":"compact"}' \
  | sed "s#$HOME#~#; s/([0-9T:.-]*Z)/(<date>)/; s/[0-9T-]*-s1\.jsonl/<date>-s1.jsonl/"; echo
p "echo '{\"hook_event_name\":\"SessionStart\",\"session_id\":\"s1\",\"source\":\"compact\"}' | node hooks/precompact-handoff.mjs"
hook precompact-handoff.mjs '{"hook_event_name":"SessionStart","session_id":"s1","source":"compact"}'; echo "$ONCE"

echo; echo "## $T3"
git clone -q origin.git machine-b 2>/dev/null   # machine B has the repo from before the handoff
printf '%s\n' "$NEW" > machine-a/plans/shop.md
p "git commit -m \"$MSG\" -- plans/shop.md && git push"
git -C machine-a commit -q -m "$MSG" -- plans/shop.md && git -C machine-a push -q 2>/dev/null && git -C machine-a log --format=%s -1
echo; echo "$MACHB"
p 'cd machine-b && git checkout main && git pull --ff-only'
( cd machine-b && git checkout -q main && git pull -q --ff-only 2>/dev/null && git log --format=%s -1 )
p "sed -n '/^## $SEC/,\$p' plans/shop.md"
sed -n "/^## $SEC/,\$p" machine-b/plans/shop.md

echo; echo "## $T4"
echo '{"port": 8080,' > machine-b/config.json
printf '{"message":{"content":[{"type":"tool_use","name":"Write","input":{"file_path":"%s"}}]}}\n' "$D/machine-b/config.json" > t.jsonl
p "echo '{\"session_id\":\"s2\",\"transcript_path\":\"t.jsonl\"}' | node hooks/verify-on-stop.mjs"
hook verify-on-stop.mjs '{"session_id":"s2","transcript_path":"t.jsonl"}' 2>&1 | sed "s#$D/##"; echo "($EXIT: ${PIPESTATUS[0]})"
