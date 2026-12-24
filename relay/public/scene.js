// How the tank is staged: sizes, places, movement and when to chime. No DOM or
// canvas here: it is tested in Node.
import { wrap } from './model.js';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

// Tells the page when to chime: `ring` is called once for each view in which a wait
// began since the one before. What it knew outlasts a lost connection, so on return
// only new waits ring. The first view of all has nothing to compare with.
export function makeChimer(ring) {
  let known = null; // the fish surely waiting, and since when
  return {
    seen(shown) {
      const waits = new Map(shown.filter((f) => f.mood === 'tap').map((f) => [f.id, f.since]));
      const before = known;
      known = waits;
      if (before && [...waits].some(([id, since]) => before.get(id) !== since)) ring();
    },
  };
}

const facesUs = (mood) => mood === 'tap' || mood === 'unsure';

// Shares of a fish's length: half its girth when empty, and what filling adds.
const SLIM = 0.15;
const FILL = 0.13;
const MAX_SIDE = 420;
const MAX_FACE = 460;
export const SICK_TILT = 0.35;

// The size of a fish in a `w` by `h` room. Its length comes from the room alone, so
// that only girth tells how full its context is. `range` is how far it swims from
// the middle; the halves include fins, tilt and bobbing.
export function bodySize({ w, h }, { mood, context }) {
  const fat = clamp(context ?? 0, 0, 100) / 100;
  if (facesUs(mood)) {
    const length = Math.min(MAX_FACE, w / 1.16, h);
    return { length, fat, girth: 0.28 + 0.1 * fat, halfWidth: length * 0.58, halfHeight: length * 0.5, range: 0 };
  }
  const tilt = mood === 'sick' ? SICK_TILT : 0;
  const tall = (girth) => 1.35 * girth * Math.cos(tilt) + 0.5 * Math.sin(tilt) + 0.03;
  const long = 0.5 * Math.cos(tilt) + 1.35 * (SLIM + FILL) * Math.sin(tilt);
  const length = Math.min(MAX_SIDE, (w * 0.66) / (2 * long), h / (2 * tall(SLIM + FILL)));
  const girth = SLIM + FILL * fat;
  const halfWidth = length * long;
  const range = mood === 'swim' ? Math.max(0, w * 0.48 - halfWidth) : 0;
  return { length, fat, girth, halfWidth, halfHeight: length * tall(girth), range };
}

const CRUISE = 70; // px a second at most, however wide the tank

// Where a working fish is, from the middle of its room, and which way it faces:
// between 1 and -1 while it turns.
export function swim(t, phase, range) {
  if (!range) return { x: 0, facing: phase < Math.PI ? 1 : -1 };
  const angle = t * Math.min(0.6, CRUISE / Math.max(range, 1)) + phase;
  return { x: Math.sin(angle) * range, facing: clamp(Math.cos(angle) * 12, -1, 1) };
}

const LEAST_FISH = 12;

// How a cell's words are set: their size, the width they may take and the most
// lines. In a wide cell a waiting fish has them beside it, which leaves both larger.
// A waiting fish's words may be `room` high, and its time alone may take the `whole`
// height, over the fish if need be.
export function textPlan({ w, h }, waits) {
  if (!waits) {
    const most = h > 150 ? 3 : h > 105 ? 2 : 1;
    return { beside: false, pad: 4, most, size: Math.round(clamp(Math.min(h * 0.12, w * 0.09), 14, 34)), width: w - 12 };
  }
  const least = Math.min(w, h);
  const pad = clamp(least * 0.07, Math.min(6, least * 0.1), 30);
  const whole = h - 2 * pad;
  if (w > h * 1.7) {
    const most = h > 150 ? 5 : 3;
    const bodyWidth = Math.min((h - 2 * pad) * 1.16, w * 0.42);
    const width = w - bodyWidth - 3.6 * pad;
    const size = Math.round(clamp(Math.min(h * (most === 5 ? 0.135 : 0.2), width * 0.075), 14, 64));
    return { beside: true, pad, most, size, width, bodyWidth, room: whole, whole };
  }
  const most = h > 150 ? 4 : 3;
  const size = Math.round(clamp(Math.min(h * 0.08, w * 0.075), 14, 54));
  return { beside: false, pad, most, size, width: w - 2 * pad, room: whole - pad * 0.6 - LEAST_FISH, whole };
}

// The largest size, within the height of the plan's lines, at which three lines
// still `fit(size)`; else the planned one.
export function roomiest({ size, most }, fit) {
  for (let larger = Math.floor((size * most) / 3); larger > size; larger--) if (fit(larger)) return larger;
  return size;
}

// How long a fish has waited, as words that `fits(size, text)`. A time cut short would
// mislead, so the phrase around it goes first, and then the time is made smaller.
export function waitText(mood, time, size, fits) {
  const phrase = `${mood === 'tap' ? 'needs you for' : 'still waiting?'} ${time}`;
  for (let s = size; s >= Math.max(12, size * 0.8); s--) if (fits(s, phrase)) return { text: phrase, size: s };
  let s = size;
  while (s > 1 && !fits(s, time)) s--;
  return { text: time, size: s };
}

// A session's name as lines, like wrap() but broken after its own punctuation:
// most names are repositories, with no spaces.
export function nameLines(text, maxWidth, maxLines, measure) {
  if (maxLines < 2 || measure(text) <= maxWidth) return wrap(text, maxWidth, maxLines, measure);
  let first = '';
  for (const part of text.split(/(?<=[-_./\s])/)) {
    if (measure((first + part).trimEnd()) > maxWidth) break;
    first += part;
  }
  if (!first) return wrap(text, maxWidth, maxLines, measure);
  return [first.trimEnd(), ...nameLines(text.slice(first.length), maxWidth, maxLines - 1, measure)];
}

const LINE = 1.2; // the height of a line, in letter sizes
const LEAST_NAME = 9;
export const linesHeight = (lines) => lines.reduce((sum, line) => sum + line.size * LINE, 0);

// The words of a waiting fish, from the top: its name, what it needs and how long it
// has waited. Where the cell is too low for all of it the need goes first, then the
// name shrinks and goes. The time is always there, whole. `width(size, bold, text)`
// measures.
export function waitingWords(plan, { mood, name, needs, time }, width) {
  const fits = (size, bold, text) => width(size, bold, text) <= plan.width;
  const size = roomiest(plan, (s) => fits(s, true, name) && fits(s, false, needs) && fits(s, true, `needs you for ${time}`));
  const set = (part, text, s, bold, most, breaks) =>
    breaks(text, plan.width, most, (t) => width(s, bold, t)).map((line) => ({ part, text: line, size: s, bold }));
  const inHeight = (s, text) => s * LINE <= plan.whole && fits(s, true, text);
  const wait = { part: 'wait', ...waitText(mood, time, size, inHeight), bold: true };

  const names = set('name', name, size, true, Math.min(2, plan.most - 2), nameLines);
  const need = set('needs', needs, size, false, Math.min(2, plan.most - 1 - names.length), wrap);
  for (const lines of [[...names, ...need, wait], [...names, wait]]) if (linesHeight(lines) <= plan.room) return lines;
  for (let s = size; s >= LEAST_NAME; s--) {
    const lines = [...set('name', name, s, true, 1, wrap), wait];
    if (linesHeight(lines) <= plan.room) return lines;
  }
  return [wait];
}

// The room for the fish and for its words, apart from each other inside the cell.
export function place({ x, y, w, h }, { beside, pad, width, bodyWidth }, textHeight) {
  if (beside) {
    return {
      body: { x: x + pad, y: y + pad, w: bodyWidth, h: h - 2 * pad },
      words: { x: x + 2 * pad + bodyWidth, y: y + (h - textHeight) / 2, w: width, h: textHeight },
    };
  }
  const gap = pad * 0.6;
  const free = h - 2 * pad - gap - textHeight;
  // In a tall cell the words stay close under the fish.
  const tall = clamp(free, 4, Math.min(MAX_SIDE * 0.85, w * 0.7));
  const top = y + pad + Math.max(0, (free - tall) / 2);
  return {
    body: { x: x + pad, y: top, w: w - 2 * pad, h: tall },
    // In a very low cell over the fish, rather than out of the cell.
    words: { x: x + (w - width) / 2, y: Math.min(top + tall + gap, y + h - pad - textHeight), w: width, h: textHeight },
  };
}

// The cells whose fish is no longer in the tank.
export function leavers(cells, shown) {
  const here = new Set(shown.map((f) => f.id));
  return cells.filter((c) => !here.has(c.fish.id));
}

const GLIDE_MS = 900;

// A fish on its way from one place to another.
export function glide(from, to, elapsed) {
  const p = clamp(elapsed / GLIDE_MS, 0, 1);
  if (p === 1) return { ...to, done: true };
  const e = p * p * (3 - 2 * p);
  const mix = (a, b) => a + (b - a) * e;
  return { x: mix(from.x, to.x), y: mix(from.y, to.y), length: mix(from.length, to.length), done: false };
}

// What sets one session's fish apart from another's, the same at every visit.
export function look(id) {
  let hash = 2166136261;
  for (const c of id) hash = Math.imul(hash ^ c.codePointAt(0), 16777619) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  hash = (hash ^ (hash >>> 16)) >>> 0;
  const pick = (shift, n) => ((hash >>> shift) & 63) % n;
  return { tail: pick(0, 3), pattern: pick(6, 4), fin: pick(12, 3), shade: pick(18, 4), phase: ((hash >>> 8) % 628) / 100 };
}
