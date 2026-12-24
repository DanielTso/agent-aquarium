// Throwaway probe: one line per hook event, in <temp dir>/aquarium-probe.jsonl.
// It records names, counts and numbers, never session content.
import { appendFileSync, closeSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Copies only identifier-like values: anything with spaces or punctuation could be session content.
function token(value) {
  if (value === undefined) return undefined;
  return typeof value === 'string' && /^[\w.:-]{1,80}$/.test(value) ? value : '(not copied)';
}

// The shape of a value: keys, numbers and booleans as they are, anything else as its type name.
function shape(value) {
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value !== 'object') return typeof value;
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)]));
}

// Enough of the id to tell parallel sessions apart, not the whole of it.
function sessionPrefix(id) {
  return typeof id === 'string' ? id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 8) || undefined : undefined;
}

// Transcripts grow large and SessionEnd hooks have little time, so only the end is read.
function readTail(path, bytes = 64 * 1024) {
  const file = openSync(path, 'r');
  try {
    const { size } = fstatSync(file);
    const buffer = Buffer.alloc(Math.min(size, bytes));
    const length = readSync(file, buffer, 0, buffer.length, size - buffer.length);
    return buffer.toString('utf8', 0, length);
  } finally {
    closeSync(file);
  }
}

function lastUsageKeys(path) {
  let lines;
  try {
    lines = readTail(path).split('\n');
  } catch {
    return undefined; // no transcript
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const usage = JSON.parse(lines[i]).message.usage;
      if (usage) return Object.keys(usage);
    } catch {
      // blank, half-written or unrelated line
    }
  }
  return undefined;
}

export function summarise(input, env) {
  return {
    time: new Date().toISOString(),
    session: sessionPrefix(input.session_id),
    event: token(input.hook_event_name),
    fields: Object.keys(input),
    tool: token(input.tool_name),
    hasAgentId: Boolean(input.agent_id),
    source: token(input.source),
    reason: token(input.reason),
    notification_type: token(input.notification_type),
    is_interrupt: typeof input.is_interrupt === 'boolean' ? input.is_interrupt : undefined,
    error: token(input.error),
    backgroundTasks: Array.isArray(input.background_tasks) ? input.background_tasks.length : undefined,
    context_window: input.context_window === undefined ? undefined : shape(input.context_window),
    usageKeys: lastUsageKeys(input.transcript_path),
    remote: Boolean(env.CLAUDE_CODE_REMOTE),
    remoteSessionId: Boolean(env.CLAUDE_CODE_REMOTE_SESSION_ID),
    platform: process.platform,
    promptMarker: typeof input.prompt === 'string'
      ? /^\s*(?:<([a-z-]{1,40})[\s>]|\[([A-Z][A-Z -]{2,40}))/.exec(input.prompt)?.slice(1).find(Boolean) ?? 'none'
      : undefined,
    entrypoint: env.CLAUDE_CODE_ENTRYPOINT,
  };
}

// A hook must never affect the session: no output, and exit 0 whatever happens.
async function main() {
  try {
    process.stdin.setEncoding('utf8');
    let raw = '';
    for await (const chunk of process.stdin) raw += chunk;
    const line = JSON.stringify(summarise(JSON.parse(raw), process.env));
    appendFileSync(join(tmpdir(), 'aquarium-probe.jsonl'), `${line}\n`);
  } catch {
    // ignored on purpose
  }
}

// Real paths on both sides: Node resolves links for import.meta.url but not for argv.
function runDirectly() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (runDirectly()) await main();
