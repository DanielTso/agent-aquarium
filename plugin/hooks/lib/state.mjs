// The memory between hooks, which run in parallel as separate processes:
//   <dir>/aquarium-<id>.json     what was last sent
//   <dir>/aquarium-<id>.waits/   one file per awaited call
// A wait is its own file because a list rewritten by two hooks at once could bring
// back one just answered. A file is made whole (write, then rename) and only one
// hook can remove it. Anything that fails here costs a `needs` line at most, which
// leaves a fish tapping.
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMPLETIONS, decide } from './throttle.mjs';

const attempt = (action, otherwise) => {
  try {
    return action();
  } catch {
    return otherwise;
  }
};

// Sorted keys, so that one input hashes one way.
const sorted = (value) => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
};
export const inputHash = (input) =>
  createHash('sha256').update(JSON.stringify(sorted(input ?? null))).digest('hex');

const stateFile = (dir, id) => join(dir, `aquarium-${id}.json`);
const waitsDir = (dir, id) => join(dir, `aquarium-${id}.waits`);
const readJson = (path) => attempt(() => JSON.parse(readFileSync(path, 'utf8')));

function writeJson(path, value) {
  const partial = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(partial, JSON.stringify(value), { mode: 0o600 });
    renameSync(partial, path);
  } catch {
    attempt(() => unlinkSync(partial));
  }
}

export function loadMem(dir, id) {
  const waits = waitsDir(dir, id);
  const waiting = attempt(() => readdirSync(waits), [])
    .filter((name) => name.endsWith('.json'))
    .map((name) => {
      const file = join(waits, name);
      const wait = readJson(file);
      return typeof wait?.hash === 'string' ? { ...wait, file } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.at - b.at); // oldest first, as the relay answers them
  const last = readJson(stateFile(dir, id));
  return { state: last?.state, sentAt: last?.sentAt, waiting };
}

// Writes the waits that differ between the two. Returns those that were to go and
// could not be removed: another hook has them.
export function saveWaits(dir, id, prev, next) {
  const gone = prev.waiting.filter((w) => !next.waiting.includes(w));
  const lost = gone.filter((w) => !attempt(() => (unlinkSync(w.file), true), false));
  for (const { file, ...wait } of next.waiting) {
    if (file) continue;
    const waits = waitsDir(dir, id);
    attempt(() => mkdirSync(waits, { mode: 0o700 }));
    writeJson(join(waits, `${randomUUID()}.json`), wait);
  }
  return lost;
}

// `decide` on the stored memory, which it brings up to date. `load` is for tests.
export function remember(dir, report, event, now, hash, load = loadMem) {
  // Nothing from the session id may steer the path.
  const id = String(report.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 128);
  if (!id) return decide(null, report, event, now, hash);
  let prev = load(dir, id);
  for (;;) {
    const result = decide(prev, report, event, now, hash);
    const lost = saveWaits(dir, id, prev, result.next);
    // A completion may carry the line only of a wait it removed itself.
    if (lost.length && COMPLETIONS.has(event)) {
      prev = { ...prev, waiting: prev.waiting.filter((w) => !lost.includes(w)) };
      continue;
    }
    const { state, sentAt } = result.next;
    if (report.state === 'gone') {
      attempt(() => unlinkSync(stateFile(dir, id)));
      attempt(() => rmdirSync(waitsDir(dir, id)));
    } else if (result.send) {
      writeJson(stateFile(dir, id), { state, sentAt });
    }
    return result;
  }
}
