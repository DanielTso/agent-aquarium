// How full the context is, from the transcript's last usage figures. The hook input
// gives only the window's size.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

// Transcripts grow large, so only the end is read.
const TAIL = 64 * 1024;

function tail(path) {
  const file = openSync(path, 'r');
  try {
    const { size } = fstatSync(file);
    const buffer = Buffer.alloc(Math.min(size, TAIL));
    const length = readSync(file, buffer, 0, buffer.length, size - buffer.length);
    return buffer.toString('utf8', 0, length);
  } finally {
    closeSync(file);
  }
}

// Tokens in the context after the line's message, or 0 if it does not say.
function tokens(entry) {
  if (entry?.type !== 'assistant' || entry.isSidechain) return 0;
  const usage = entry.message?.usage;
  return ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']
    .map((key) => usage?.[key])
    .reduce((sum, n) => (Number.isFinite(n) && n > 0 ? sum + n : sum), 0);
}

// A whole percentage, or undefined if it cannot be told.
export function contextFill(transcriptPath, windowSize) {
  if (typeof transcriptPath !== 'string' || !Number.isFinite(windowSize) || windowSize <= 0) return undefined;
  let lines;
  try {
    lines = tail(transcriptPath).split('\n').filter((line) => line.trim() !== '');
  } catch {
    return undefined;
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    let used;
    try {
      used = tokens(JSON.parse(lines[i]));
    } catch {
      // A garbled last line is one still being written: the figures may be old.
      if (i === lines.length - 1) return undefined;
      continue;
    }
    if (used > 0) return Math.min(100, Math.round((used / windowSize) * 100));
  }
  return undefined;
}
