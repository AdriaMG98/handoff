#!/usr/bin/env node
// Single source of the context thresholds and of every handoff text.
// The hooks import it; harnesses that do not run Node ask for the text by CLI:
//   node handoff-text.mjs --text warn 160 | limit 175 | compact [archivePath]
// Every text asks for the same thing: run the session-handoff skill and end with the
// start prompt for the next session.
//
// Configuration (environment variables, all optional):
//   HANDOFF_LANG          es | en                       (default: es)
//   HANDOFF_WARN_TOKENS   real context tokens to warn   (default: 150000)
//   HANDOFF_LIMIT_TOKENS  real context tokens to stop   (default: 170000)
//   HANDOFF_PLANS_DIR     folder of the plans, relative to the repo root (default: plans)

import { fileURLToPath } from "node:url";

const integer = (v, fallback) => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const WARN = integer(process.env.HANDOFF_WARN_TOKENS, 150000);
export const LIMIT = integer(process.env.HANDOFF_LIMIT_TOKENS, 170000);
export const LANG = process.env.HANDOFF_LANG === "en" ? "en" : "es";
export const PLANS_DIR = (process.env.HANDOFF_PLANS_DIR || "plans").replace(/\/+$/, "");

const k = (n) => `${Math.round(n / 1000)}k`;

const TEXTS = {
  es: {
    order: () =>
      "ejecuta la skill session-handoff: reescribe la sección «Estado vivo» del plan, commitea y sube " +
      "la rama, y acaba con el prompt de arranque " +
      "`cd <repo> && git checkout <rama> && git pull --ff-only` + " +
      `"Lee ${PLANS_DIR}/<plan>.md § Estado vivo y continúa con …".`,
    warn: (thousands, order) =>
      `[GUARDIA DE CONTEXTO] ~${thousands}k tokens reales de contexto (tope: ${k(LIMIT)}). Es solo un dato: ` +
      `NO es motivo para negarte a nada ni para recortar o dejar a medias lo que te piden. Sigue trabajando ` +
      `con normalidad (las lecturas grandes, a subagentes si conviene). El relevo se hace al llegar al ` +
      `tope: ${order}`,
    limit: (thousands, order) =>
      `[GUARDIA DE CONTEXTO] Vas por ~${thousands}k tokens reales: has rebasado el tope de ${k(LIMIT)}. ` +
      `Termina el paso en curso sin abrir frentes nuevos y ahora: ${order} ` +
      `Después di que toca /clear; lo que quede por hacer sigue en la sesión nueva con el relevo.`,
    compact: (archive, note, order) =>
      `[GUARDIA DE RELEVO] Esta sesión viene de una compactación ` +
      `${note.reason === "auto" ? "automática" : "manual"}${note.when ? ` (${note.when})` : ""}. ` +
      `El transcript completo de antes está archivado en ${archive || "(no se pudo archivar)"}.\n` +
      `Antes de seguir trabajando, ${order} ` +
      `Si algo del resumen no te cuadra, el transcript archivado es la fuente; no reconstruyas de memoria. ` +
      `Y no des por hecho nada que no se haya confirmado en esta sesión.`,
  },
  en: {
    order: () =>
      "run the session-handoff skill: rewrite the plan's «Live state» section, commit and push the " +
      "branch, and end with the start prompt " +
      "`cd <repo> && git checkout <branch> && git pull --ff-only` + " +
      `"Read ${PLANS_DIR}/<plan>.md § Live state and continue with …".`,
    warn: (thousands, order) =>
      `[CONTEXT GUARD] ~${thousands}k real context tokens (limit: ${k(LIMIT)}). This is only a data point: ` +
      `it is NOT a reason to refuse anything or to cut short what you were asked to do. Keep working ` +
      `normally (big reads go to subagents if that helps). The handoff happens at the limit: ${order}`,
    limit: (thousands, order) =>
      `[CONTEXT GUARD] You are at ~${thousands}k real tokens: past the ${k(LIMIT)} limit. ` +
      `Finish the current step without opening new fronts, and now: ${order} ` +
      `Then say it is time for /clear; whatever is left continues in the new session from the handoff.`,
    compact: (archive, note, order) =>
      `[HANDOFF GUARD] This session comes from ${note.reason === "auto" ? "an automatic" : "a manual"} ` +
      `compaction${note.when ? ` (${note.when})` : ""}. ` +
      `The full transcript from before is archived at ${archive || "(it could not be archived)"}.\n` +
      `Before you keep working, ${order} ` +
      `If something in the summary does not add up, the archived transcript is the source; do not ` +
      `rebuild from memory. And do not take for granted anything not confirmed in this session.`,
  },
};

export const handoffOrder = () => TEXTS[LANG].order();
export const warnText = (thousands) => TEXTS[LANG].warn(thousands, handoffOrder());
export const limitText = (thousands) => TEXTS[LANG].limit(thousands, handoffOrder());
export const compactText = (archivePath, note = {}) => TEXTS[LANG].compact(archivePath, note, handoffOrder());

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [flag, kind, arg] = process.argv.slice(2);
  if (flag !== "--text" || !["warn", "limit", "compact"].includes(kind)) {
    process.stderr.write("usage: handoff-text.mjs --text warn|limit <thousands> | compact [archivePath]\n");
    process.exit(2);
  }
  const thousands = integer(arg, Math.round((kind === "warn" ? WARN : LIMIT) / 1000));
  process.stdout.write(
    kind === "warn" ? warnText(thousands) : kind === "limit" ? limitText(thousands) : compactText(arg),
  );
}
