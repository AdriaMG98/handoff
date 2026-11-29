#!/usr/bin/env node
// Two events, one mechanism: a compaction must never wipe out the handoff.
//
//  - PreCompact  : archives the transcript BEFORE it gets summarised (redacting secrets,
//                  see SECRET_PATTERNS) and leaves a pending note. The stdout of PreCompact
//                  is NOT injected into the model, so here we can only act from outside:
//                  keep the evidence.
//  - SessionStart: if the session starts because of `compact` and there is a pending note,
//                  it injects the order to write the handoff — that stdout DOES reach the
//                  model.
//
// Archives live in $HANDOFF_ARCHIVE_DIR (default ~/.handoff/archive) and are kept
// $HANDOFF_KEEP_DAYS days (default 30). stdin = JSON {hook_event_name, session_id,
// transcript_path, trigger, source, cwd}. Never blocks.

import { mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { compactText } from "./handoff-text.mjs";

const DIR = process.env.HANDOFF_ARCHIVE_DIR || join(homedir(), ".handoff", "archive");
const KEEP_DAYS = (() => {
  const n = Number.parseInt(process.env.HANDOFF_KEEP_DAYS ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 30;
})();

const readStdin = async () => {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data;
};

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

// Secrets that can slip into a transcript (Bash output, an API response, a key pasted in
// the prompt) and that should not be kept in clear text for 30 days.
// Order matters: the generic KEY=VALUE pattern goes first because it eats the whole value;
// if a specific one ran first and left a partial rest, the generic one would redact the
// `[TOKEN REDACTED]` marker a second time.
const SECRET_PATTERNS = [
  [
    // Not anchored to the start of the line: in a prompt the secret usually sits in the
    // middle of a sentence ("my API_KEY=... is").
    /(\b[\w.]*(?:SECRET|TOKEN|API[_-]?KEY|PASSWORD|PASSWD|PWD|PRIVATE[_-]?KEY)[\w.]*\s*[:=]\s*)\S+/gim,
    "$1[REDACTED]",
  ],
  [/-----BEGIN[ A-Z]*PRIVATE KEY-----[\s\S]*?-----END[ A-Z]*PRIVATE KEY-----/g, "[PRIVATE KEY REDACTED]"],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}\b/g, "[TOKEN REDACTED]"],
  [/\bsk-[A-Za-z0-9]{20,}\b/g, "[TOKEN REDACTED]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "[TOKEN REDACTED]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[TOKEN REDACTED]"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "[TOKEN REDACTED]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[AWS KEY REDACTED]"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, "[GOOGLE KEY REDACTED]"],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/gi, "Bearer [TOKEN REDACTED]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[JWT REDACTED]"],
];

const redactText = (text) => {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
  return out;
};

/** `tool_result.content` can be a string or a list of `{type, text}` blocks. */
const redactContent = (content) => {
  if (typeof content === "string") return redactText(content);
  if (Array.isArray(content)) {
    return content.map((b) =>
      b && typeof b === "object" && typeof b.text === "string" ? { ...b, text: redactText(b.text) } : b,
    );
  }
  return content;
};

/**
 * Copies the transcript line by line (JSONL), redacting `tool_result` blocks AND every
 * plain text — including what the user typed (a credential pasted in the prompt is as
 * secret as one in a command output) and what the agent repeated. The structure
 * (tool_use, metadata) is kept as it is. A line that does not parse as JSON is redacted
 * as plain text instead of being dropped.
 */
const archiveRedacted = (from, to) => {
  const lines = readFileSync(from, "utf8").split("\n");
  const out = lines.map((line) => {
    if (!line.trim()) return line;
    let data;
    try {
      data = JSON.parse(line);
    } catch {
      return redactText(line);
    }
    const content = data?.message?.content;
    if (typeof content === "string") {
      data.message.content = redactText(content);
    } else if (Array.isArray(content)) {
      for (const block of content) {
        if (!block) continue;
        if (block.type === "tool_result" && "content" in block) block.content = redactContent(block.content);
        else if (block.type === "text" && typeof block.text === "string") block.text = redactText(block.text);
      }
    }
    return JSON.stringify(data);
  });
  writeFileSync(to, out.join("\n"), { mode: 0o600 });
};

const pruneOld = () => {
  const cutoff = Date.now() - KEEP_DAYS * 86400_000;
  for (const f of readdirSync(DIR)) {
    const path = join(DIR, f);
    try {
      if (statSync(path).mtimeMs < cutoff) unlinkSync(path);
    } catch {
      /* never mind */
    }
  }
};

try {
  const input = JSON.parse((await readStdin()) || "{}");
  const event = input.hook_event_name;
  // The session id becomes part of a file name: keep only safe characters.
  const session = String(input.session_id || "no-session").replace(/[^\w-]/g, "") || "no-session";
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const pending = join(DIR, `${session}.pending`);

  if (event === "PreCompact") {
    let archive = "";
    if (input.transcript_path && existsSync(input.transcript_path)) {
      archive = join(DIR, `${stamp()}-${session}.jsonl`);
      archiveRedacted(input.transcript_path, archive);
    }
    writeFileSync(
      pending,
      JSON.stringify({ when: new Date().toISOString(), reason: input.trigger || "unknown", archive, cwd: input.cwd || "" }),
    );
    pruneOld();
    process.exit(0);
  }

  if (event === "SessionStart") {
    if (input.source !== "compact" || !existsSync(pending)) process.exit(0);
    const note = JSON.parse(readFileSync(pending, "utf8"));
    unlinkSync(pending);
    process.stdout.write(compactText(note.archive, note));
    process.exit(0);
  }
} catch {
  /* a broken guard must not get in the way */
}
process.exit(0);
