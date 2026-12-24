// What the tank shows, worked out from a snapshot. No DOM here: it is tested in Node.

const QUIET_MS = 15 * 60_000;
const UNSURE_MS = 12 * 60 * 60_000;
const LOST_MS = 30_000;
const MAX_RETRY_MS = 60_000;
// Width to height that suits a fish with its label under it.
const CELL_ASPECT = 1.5;

function mood({ state, seen }, now) {
  if (state === 'needs_you') return now - seen > UNSURE_MS ? 'unsure' : 'tap';
  if (state === 'working') return now - seen > QUIET_MS ? 'quiet' : 'swim';
  return state === 'sick' ? 'sick' : 'float';
}

const waits = (fish) => fish.state === 'needs_you';

// Back to front: waiting fish are in front, the longest-waiting last. `released`
// maps a fish id to the `seen` it had when the owner took it out of the tank.
export function view(fish, now, released) {
  return fish
    .filter((f) => f.state !== 'gone' && !(f.seen <= released[f.id]))
    .sort((a, b) => Number(waits(a)) - Number(waits(b)) || (waits(a) ? b.since - a.since : 0))
    .map((f) => ({ ...f, mood: mood(f, now) }));
}

// Equal cells filling `box`, as large as `n` of them allow.
function grid(n, { x, y, w, h }) {
  if (!n) return [];
  let best;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const score = Math.min(w / cols / CELL_ASPECT, h / rows);
    if (!best || score > best.score) best = { cols, rows, score };
  }
  const cw = w / best.cols;
  const ch = h / best.rows;
  return Array.from({ length: n }, (_, i) => ({
    x: x + (i % best.cols) * cw,
    y: y + Math.floor(i / best.cols) * ch,
    w: cw,
    h: ch,
  }));
}

// The longest-waiting fish gets a large cell of its own; the next longest sit
// nearest to it. Cells are returned in the order of `fish`.
function frontCells(fish, box) {
  if (fish.length < 2) return fish.map((f) => ({ fish: f, ...box }));
  const share = fish.length <= 2 ? 0.6 : fish.length <= 4 ? 0.5 : 0.4;
  const wide = box.w >= box.h;
  const hero = wide ? { ...box, w: box.w * share } : { ...box, h: box.h * share };
  const rest = wide
    ? { ...box, x: box.x + hero.w, w: box.w - hero.w }
    : { ...box, y: box.y + hero.h, h: box.h - hero.h };
  const slots = [...grid(fish.length - 1, rest).reverse(), hero];
  return fish.map((f, i) => ({ fish: f, ...slots[i] }));
}

// Gives every fish a cell of its own, so none can cover another: waiting fish
// along the bottom (nearest the glass), the rest above. `shown` is from view().
export function layout(shown, width, height) {
  const front = shown.filter(waits);
  const back = shown.filter((f) => !waits(f));
  const share = !front.length ? 0 : !back.length ? 1 : Math.max(0.45, Math.min(0.8, (3 * front.length) / (3 * front.length + back.length)));
  const split = height * (1 - share);
  const cells = frontCells(front, { x: 0, y: split, w: width, h: height - split });
  // A calm fish never gets more room than a waiting one.
  const maxW = Math.min(...cells.map((c) => c.w));
  const maxH = Math.min(...cells.map((c) => c.h));
  const behind = grid(back.length, { x: 0, y: 0, w: width, h: split }).map((slot, i) => {
    const w = Math.min(slot.w, maxW);
    const h = Math.min(slot.h, maxH);
    return { fish: back[i], x: slot.x + (slot.w - w) / 2, y: slot.y + (slot.h - h) / 2, w, h };
  });
  return [...behind, ...cells];
}

// The only link the page ever makes from what a session sent.
export function linkFor({ cloudRef }) {
  if (typeof cloudRef !== 'string' || !/^session_[A-Za-z0-9_-]+$/.test(cloudRef)) return null;
  return `https://claude.ai/code/${cloudRef}`;
}

export const retryDelay = (attempt) => Math.min(1000 * 2 ** attempt, MAX_RETRY_MS);

// What to say across the top, or null when the tank is current. A browser cannot
// tell a refused key from a network failure, so a key that never got in is doubted.
export function notice({ hasKey, connected, failed, quietMs }) {
  if (!hasKey) return 'No key on this tablet. Open the pairing link here.';
  if (connected) return quietMs > LOST_MS ? 'Lost the relay. These fish may be out of date.' : null;
  return failed || quietMs > LOST_MS ? 'Cannot reach the relay. The pairing link may be wrong.' : null;
}

export function duration(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'under a minute';
  const [big, small, bigUnit, smallUnit] =
    minutes < 24 * 60
      ? [Math.floor(minutes / 60), minutes % 60, 'h', 'min']
      : [Math.floor(minutes / (24 * 60)), Math.floor(minutes / 60) % 24, 'd', 'h'];
  return [big && `${big} ${bigUnit}`, small && `${small} ${smallUnit}`].filter(Boolean).join(' ');
}

// `text` as at most `maxLines` lines no wider than `maxWidth`, the last ending in
// an ellipsis if some did not fit. `measure` gives a string's width.
export function wrap(text, maxWidth, maxLines, measure) {
  const lines = [];
  let rest = Array.from(text.replace(/\s+/g, ' ').trim());
  while (rest.length && lines.length < maxLines) {
    let n = 0;
    while (n < rest.length && measure(rest.slice(0, n + 1).join('')) <= maxWidth) n++;
    n = Math.max(n, 1);
    if (n < rest.length) {
      if (lines.length === maxLines - 1) {
        while (n > 1 && measure(`${rest.slice(0, n).join('').trimEnd()}…`) > maxWidth) n--;
        lines.push(`${rest.slice(0, n).join('').trimEnd()}…`);
        break;
      }
      const space = rest.lastIndexOf(' ', n);
      if (space > 0) n = space;
    }
    lines.push(rest.slice(0, n).join('').trimEnd());
    rest = rest.slice(n);
    if (rest[0] === ' ') rest = rest.slice(1);
  }
  return lines;
}
