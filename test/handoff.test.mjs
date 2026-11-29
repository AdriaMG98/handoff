// node --test test/handoff.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HOOKS = join(dirname(fileURLToPath(import.meta.url)), "..", "hooks");
const TEXT = join(HOOKS, "handoff-text.mjs");
const WARN_HOOK = join(HOOKS, "context-warning.mjs");
const PRECOMPACT_HOOK = join(HOOKS, "precompact-handoff.mjs");
const STOP_HOOK = join(HOOKS, "verify-on-stop.mjs");

// Every run gets a clean environment: no HANDOFF_* leaking from the caller's shell.
const cleanEnv = (extra = {}) => {
  const env = { PATH: process.env.PATH, HOME: mkdtempSync(join(tmpdir(), "home-")) };
  return { ...env, ...extra };
};
const run = (script, input, env = {}, args = []) =>
  spawnSync("node", [script, ...args], { input: JSON.stringify(input), encoding: "utf8", env: cleanEnv(env) });
const text = (kind, arg, env = {}) =>
  spawnSync("node", [TEXT, "--text", kind, ...(arg ? [String(arg)] : [])], { encoding: "utf8", env: cleanEnv(env) })
    .stdout;

const transcript = (dir, tokens) => {
  const path = join(dir, "t.jsonl");
  writeFileSync(
    path,
    JSON.stringify({ type: "user", message: { content: "hola" } }) + "\n" +
      JSON.stringify({ message: { usage: { input_tokens: 1000, cache_read_input_tokens: tokens - 1000 } } }) + "\n",
  );
  return path;
};

test("CLI: default thresholds and language", () => {
  assert.match(text("limit", 180), /^\[GUARDIA DE CONTEXTO\] Vas por ~180k .* tope de 170k/);
  assert.match(text("warn"), /~150k tokens reales de contexto \(tope: 170k\)/);
  assert.equal(spawnSync("node", [TEXT], { encoding: "utf8" }).status, 2);
});

test("every text asks for the session-handoff skill and the start prompt", () => {
  for (const kind of ["warn", "limit", "compact"]) {
    for (const lang of ["es", "en"]) {
      const t = text(kind, kind === "compact" ? "/x/y.jsonl" : 160, { HANDOFF_LANG: lang });
      assert.match(t, /session-handoff/);
      assert.match(t, lang === "es" ? /Estado vivo/ : /Live state/);
      assert.match(t, /git pull --ff-only/);
      assert.match(t, /plans\/<plan>\.md/);
    }
  }
  assert.match(text("warn", 160), /NO es motivo para negarte/);
  assert.match(text("warn", 160, { HANDOFF_LANG: "en" }), /NOT a reason to refuse/);
  assert.match(text("compact", "/x/y.jsonl"), /\/x\/y\.jsonl/);
});

test("HANDOFF_PLANS_DIR changes the path in the start prompt", () => {
  assert.match(text("warn", 160, { HANDOFF_PLANS_DIR: "docs/plans/" }), /Lee docs\/plans\/<plan>\.md/);
});

test("context-warning: silent below, warns between, stops above", () => {
  const dir = mkdtempSync(join(tmpdir(), "warn-"));
  assert.equal(run(WARN_HOOK, { transcript_path: transcript(dir, 100000) }).stdout, "");
  assert.equal(run(WARN_HOOK, { transcript_path: transcript(dir, 160000) }).stdout, text("warn", 160));
  assert.equal(run(WARN_HOOK, { transcript_path: transcript(dir, 180000) }).stdout, text("limit", 180));
});

test("context-warning: thresholds by environment, and silent with bad input", () => {
  const dir = mkdtempSync(join(tmpdir(), "warn-"));
  const env = { HANDOFF_WARN_TOKENS: "50000", HANDOFF_LIMIT_TOKENS: "90000" };
  assert.match(run(WARN_HOOK, { transcript_path: transcript(dir, 100000) }, env).stdout, /tope de 90k/);
  const r = run(WARN_HOOK, { transcript_path: "/does/not/exist.jsonl" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

test("precompact-handoff: archives with secrets redacted; SessionStart(compact) injects the order once", () => {
  const dir = mkdtempSync(join(tmpdir(), "pre-"));
  const archiveDir = join(dir, "archive");
  const path = join(dir, "t.jsonl");
  const fake = "sk-ant-" + "a1B2c3D4e5F6g7H8i9J0k1L2";
  writeFileSync(
    path,
    JSON.stringify({ message: { content: [{ type: "tool_result", content: `key ${fake} end` }] } }) + "\n" +
      JSON.stringify({ message: { content: `my API_KEY=${fake} is this` } }) + "\n" +
      `not json ${fake}\n`,
  );
  const env = { HANDOFF_ARCHIVE_DIR: archiveDir };
  const pre = run(PRECOMPACT_HOOK, { hook_event_name: "PreCompact", session_id: "s1", transcript_path: path, trigger: "auto" }, env);
  assert.equal(pre.status, 0);
  const archive = readdirSync(archiveDir).find((f) => f.endsWith(".jsonl"));
  assert.ok(archive, "transcript archived");
  const copy = readFileSync(join(archiveDir, archive), "utf8");
  assert.ok(!copy.includes(fake), "secret redacted");
  assert.match(copy, /REDACTED/);
  assert.equal(statSync(join(archiveDir, archive)).mode & 0o777, 0o600);

  const start = run(PRECOMPACT_HOOK, { hook_event_name: "SessionStart", session_id: "s1", source: "compact" }, env);
  assert.match(start.stdout, /GUARDIA DE RELEVO/);
  assert.match(start.stdout, /automática/);
  assert.ok(start.stdout.includes(archive));
  // the note is consumed: a second time injects nothing
  assert.equal(run(PRECOMPACT_HOOK, { hook_event_name: "SessionStart", session_id: "s1", source: "compact" }, env).stdout, "");
  // and a normal start injects nothing either
  assert.equal(run(PRECOMPACT_HOOK, { hook_event_name: "SessionStart", session_id: "s1", source: "startup" }, env).stdout, "");
});

test("precompact-handoff: a hostile session id cannot escape the archive folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "pre-"));
  const archiveDir = join(dir, "archive");
  run(PRECOMPACT_HOOK, { hook_event_name: "PreCompact", session_id: "../../evil", trigger: "manual" }, { HANDOFF_ARCHIVE_DIR: archiveDir });
  assert.deepEqual(readdirSync(dir), ["archive"]);
  assert.deepEqual(readdirSync(archiveDir), ["evil.pending"]);
});

test("verify-on-stop: a broken file the session wrote sends it back (exit 2); fixed, it lets it close", () => {
  const dir = mkdtempSync(join(tmpdir(), "stop-"));
  const file = join(dir, "config.json");
  writeFileSync(file, "{broken");
  const t = join(dir, "t.jsonl");
  writeFileSync(
    t,
    JSON.stringify({ message: { content: [{ type: "tool_use", name: "Write", input: { file_path: file } }] } }) + "\n",
  );
  const session = "stop" + Date.now();
  const bad = run(STOP_HOOK, { session_id: session, transcript_path: t });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /verify-on-stop: 1 comprobación\(es\) fallan/);
  assert.match(run(STOP_HOOK, { session_id: session + "en", transcript_path: t }, { HANDOFF_LANG: "en" }).stderr, /1 check\(s\) fail/);
  assert.ok(bad.stderr.includes(file));
  // second stop in a row: stop_hook_active → let it close, no loop
  assert.equal(run(STOP_HOOK, { session_id: session, transcript_path: t, stop_hook_active: true }).status, 0);
  writeFileSync(file, '{"ok": true}');
  assert.equal(run(STOP_HOOK, { session_id: session, transcript_path: t }).status, 0);
  // switched off by environment
  writeFileSync(file, "{broken again");
  assert.equal(run(STOP_HOOK, { session_id: session, transcript_path: t }, { VERIFY_ON_STOP: "off" }).status, 0);
});
