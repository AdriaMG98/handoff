#!/usr/bin/env node
// UserPromptSubmit hook — context warning measured in REAL tokens.
//
// The percentage a harness shows can be misleading (on a 1M window, "15 %" is already
// 150k tokens). This hook measures the only thing that matters: input_tokens +
// cache_read_input_tokens of the last turn recorded in the transcript.
//
// The stdout of UserPromptSubmit is injected into the model's context, so the agent
// reads the warning and can act on it (handoff, subagents, /clear).
// stdin = JSON {transcript_path, ...}. Never blocks: a broken guard must not get in the way.

import { createReadStream, statSync } from "node:fs";
import { WARN, LIMIT, warnText, limitText } from "./handoff-text.mjs";

const readStdin = async () => {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data;
};

// Read only the tail of the file (transcripts are big: never load them whole).
const tail = async (path, bytes = 400_000) => {
  const size = statSync(path).size;
  const chunks = [];
  for await (const c of createReadStream(path, { start: Math.max(0, size - bytes) })) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
};

try {
  const input = JSON.parse((await readStdin()) || "{}");
  if (!input.transcript_path) process.exit(0);

  const lines = (await tail(input.transcript_path)).split("\n");
  let usage = null;
  for (let i = lines.length - 1; i >= 0 && !usage; i--) {
    const line = lines[i].trim();
    if (!line.startsWith("{")) continue;
    try {
      const ev = JSON.parse(line);
      const u = ev.usage ?? ev.message?.usage;
      if (u && (u.input_tokens != null || u.cache_read_input_tokens != null)) usage = u;
    } catch {
      /* line cut in half by the tail: ignore it */
    }
  }
  if (!usage) process.exit(0);

  const total = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  const thousands = Math.round(total / 1000);
  if (total >= LIMIT) process.stdout.write(limitText(thousands));
  else if (total >= WARN) process.stdout.write(warnText(thousands));
} catch {
  /* a broken guard must not get in the way */
}
process.exit(0);
