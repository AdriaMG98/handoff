#!/usr/bin/env node
// Stop hook — before the session closes its turn, check that what THIS session edited at
// least holds up: JSON that parses, JS/Python/bash that compiles and, if the package has
// a `typecheck` script, a typecheck that passes.
//
// Why: asking for verification in the prompt does not guarantee it; whatever must run no
// matter what belongs in a hook. A handoff written on top of a broken file hands over a
// broken state.
//
// stdin = JSON {session_id, transcript_path, cwd, stop_hook_active, ...}
//
// Decisions:
//   Only files the session touched with Edit/Write/NotebookEdit (taken from the
//     transcript). `git status` does not work: a shared tree is often dirty because of
//     other processes or other sessions, and this one would be blamed for it.
//   Cheap checks by extension; never whole test suites (that is the CI's job).
//   A file already checked (same mtime and size) is not checked again in the session.
//   Failure → exit 2 with the list on stderr: that sends the agent back to fix it.
//     With exit 1 the turn would close anyway.
//   stop_hook_active → silent: we already sent it back once; the second time it may close,
//     so there is no loop (the failure is already in the transcript).
//   VERIFY_ON_STOP=off → silent. HANDOFF_LANG=en → message in English (default: Spanish).
//   Any internal error → silent. A guard that breaks never stops the work.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

const FILE_TIMEOUT = 15_000; // ms per file check
const TYPECHECK_TIMEOUT = 150_000; // ms per package
const MAX_FILES = 60; // above this the session is too big for a hook
const MAX_OUTPUT = 1500; // error characters returned per failure

const silent = () => process.exit(0);

function readInput() {
  try {
    return JSON.parse(fs.readFileSync(0, "utf8"));
  } catch {
    return null;
  }
}

// Files the session wrote, according to its own transcript.
function sessionFiles(transcript) {
  const seen = new Set();
  let text;
  try {
    text = fs.readFileSync(transcript, "utf8");
  } catch {
    return [];
  }
  for (const line of text.split("\n")) {
    if (!line.includes('"tool_use"')) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const content = obj?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const piece of content) {
      if (piece?.type !== "tool_use") continue;
      if (!["Edit", "Write", "NotebookEdit"].includes(piece.name)) continue;
      const f = piece.input?.file_path || piece.input?.notebook_path;
      if (typeof f === "string" && path.isAbsolute(f)) seen.add(f);
    }
  }
  return [...seen];
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: FILE_TIMEOUT, ...opts });
  if (r.error?.code === "ENOENT") return { ok: true, output: "" }; // no tool, no verdict
  if (r.error) return { ok: false, output: String(r.error.message || r.error) };
  return { ok: r.status === 0, output: `${r.stderr || ""}${r.stdout || ""}`.trim() };
}

function check(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".json") {
    try {
      JSON.parse(fs.readFileSync(file, "utf8"));
      return { ok: true };
    } catch (e) {
      return { ok: false, output: String(e.message) };
    }
  }
  if ([".js", ".mjs", ".cjs"].includes(ext)) return run("node", ["--check", file]);
  if (ext === ".py") {
    return run("python3", [
      "-I",
      "-c",
      "import ast,sys; ast.parse(open(sys.argv[1], encoding='utf-8').read(), sys.argv[1])",
      file,
    ]);
  }
  if (ext === ".sh") return run("bash", ["-n", file]);
  return null; // no cheap check for this extension
}

// The nearest package.json upwards that declares a `typecheck` script.
function typecheckPackage(file) {
  let dir = path.dirname(file);
  const root = path.parse(dir).root;
  while (dir !== root && dir !== os.homedir()) {
    const pj = path.join(dir, "package.json");
    if (fs.existsSync(pj)) {
      try {
        if (JSON.parse(fs.readFileSync(pj, "utf8")).scripts?.typecheck) return dir;
      } catch {
        /* broken package.json: the JSON check reports it if it was touched */
      }
    }
    dir = path.dirname(dir);
  }
  return null;
}

function fingerprint(file) {
  const s = fs.statSync(file);
  return `${s.mtimeMs}:${s.size}`;
}

try {
  const input = readInput();
  if (!input || input.stop_hook_active) silent();
  if (process.env.VERIFY_ON_STOP === "off") silent();

  const session = String(input.session_id || "no-session").replace(/[^\w-]/g, "");
  const files = sessionFiles(input.transcript_path).filter((f) => fs.existsSync(f));
  if (files.length === 0 || files.length > MAX_FILES) silent();

  const stateDir = path.join(os.tmpdir(), "verify-on-stop");
  fs.mkdirSync(stateDir, { recursive: true });
  const statePath = path.join(stateDir, `${session}.json`);
  let state = {};
  try {
    state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  } catch {
    /* first pass of the session */
  }

  const failures = [];
  const packages = new Map(); // dir → joint fingerprint of its touched .ts files

  for (const f of files) {
    const h = fingerprint(f);
    const ext = path.extname(f).toLowerCase();
    if ([".ts", ".tsx", ".mts", ".cts"].includes(ext)) {
      const pkg = typecheckPackage(f);
      if (pkg) packages.set(pkg, `${packages.get(pkg) || ""}|${f}:${h}`);
      continue;
    }
    if (state[f] === h) continue;
    const r = check(f);
    if (!r) continue;
    if (r.ok) state[f] = h;
    else failures.push(`✗ ${f}\n${(r.output || "").slice(0, MAX_OUTPUT)}`);
  }

  for (const [pkg, h] of packages) {
    const key = `typecheck:${pkg}`;
    if (state[key] === h) continue;
    const r = run("npm", ["run", "--silent", "typecheck"], { cwd: pkg, timeout: TYPECHECK_TIMEOUT });
    if (r.ok) {
      state[key] = h;
      continue;
    }
    // A typecheck already red because of other files is not this session's fault:
    // only error lines that name a file it touched count.
    const touched = files.filter((f) => f.startsWith(pkg + path.sep)).map((f) => path.relative(pkg, f));
    const own = (r.output || "").split("\n").filter((l) => touched.some((t) => l.includes(t)));
    if (own.length === 0) state[key] = h;
    else failures.push(`✗ npm run typecheck (${pkg})\n${own.join("\n").slice(0, MAX_OUTPUT)}`);
  }

  try {
    fs.writeFileSync(statePath, JSON.stringify(state));
  } catch {
    /* without state we only repeat work, nothing is lost */
  }

  if (failures.length === 0) silent();
  const head =
    process.env.HANDOFF_LANG === "en"
      ? `verify-on-stop: ${failures.length} check(s) fail in files this session edited. ` +
        `Fix them before closing, or say why they do not apply.`
      : `verify-on-stop: ${failures.length} comprobación(es) fallan en ficheros que esta sesión ha editado. ` +
        `Arréglalo antes de cerrar, o di por qué no aplica.`;
  process.stderr.write(`${head}\n\n${failures.join("\n\n")}\n`);
  process.exit(2);
} catch {
  silent();
}
