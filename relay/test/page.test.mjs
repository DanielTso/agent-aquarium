// Runs the real tank.js against a stand-in for the browser, to test its wiring.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const MIN = 60_000;
const nothing = () => {};
const element = (extra = {}) => ({
  hidden: false,
  textContent: '',
  listeners: {},
  classList: { toggle: nothing },
  setAttribute: nothing,
  removeAttribute: nothing,
  addEventListener(name, fn) {
    this.listeners[name] = fn;
  },
  ...extra,
});

let drawn = []; // every text drawn, and whether it is inside its cell
let clip = null;
// Letters as wide as a bold system font's, or a little wider.
const widthOf = (text, font) => [...text].length * Number(/(\d+)px/.exec(font)[1]) * 0.58;
function context() {
  const known = {
    font: '10px x',
    measureText: (text) => ({ width: widthOf(text, known.font) }),
    createLinearGradient: () => ({ addColorStop: nothing }),
    rect: (x, y, w, h) => (clip = { x, y, w, h }),
    fillText: (text, x, y) => {
      const width = widthOf(text, known.font);
      const half = Number(/(\d+)px/.exec(known.font)[1]) * 0.6; // of a line
      const left = known.textAlign === 'left' ? x : x - width / 2;
      // Inside the pane, whose border takes a little of the cell.
      const edge = clip && Math.min(clip.w, clip.h) * 0.04;
      const across = clip && left >= clip.x + edge && left + width <= clip.x + clip.w - edge;
      const down = clip && y - half >= clip.y + edge && y + half <= clip.y + clip.h - edge;
      drawn.push({ text, inside: Boolean(across && down), clip });
    },
  };
  return new Proxy(known, { get: (o, k) => (k in o ? o[k] : nothing), set: (o, k, v) => ((o[k] = v), true) });
}

const elements = new Map();
const canvas = () => {
  const ctx = context();
  return element({ width: 0, height: 0, getContext: () => ctx });
};
const stage = element({ clientWidth: 1280, clientHeight: 732 });
elements.set('tank', canvas()).set('scenery', canvas()).set('stage', stage).set('bed', element({ offsetHeight: 68 }));
const body = element({ clientWidth: 1280, clientHeight: 800 });

const sockets = [];
class Socket {
  static OPEN = 1;
  constructor() {
    sockets.push(this);
  }
  send() {}
  close() {}
}
let notes = 0;
class Audio {
  state = 'running';
  currentTime = 0;
  createOscillator() {
    notes++;
    return this.node();
  }
  createGain() {
    return this.node();
  }
  node() {
    const param = { setValueAtTime: nothing, exponentialRampToValueAtTime: nothing };
    return { frequency: param, gain: param, connect: (to) => to, start: nothing, stop: nothing };
  }
}
const timers = [];
const stand = {
  document: element({
    hidden: false,
    body,
    getElementById: (id) => elements.get(id) ?? elements.set(id, element()).get(id),
  }),
  window: element({ devicePixelRatio: 1 }),
  location: { hash: '#key', pathname: '/', search: '', protocol: 'https:', host: 'tank.test' },
  history: { replaceState: nothing },
  localStorage: { getItem: () => null, setItem: nothing },
  matchMedia: () => element({ matches: false }),
  navigator: { wakeLock: { request: async () => ({ released: false }) } },
  WebSocket: Socket,
  AudioContext: Audio,
  ResizeObserver: class {
    observe() {}
  },
  requestAnimationFrame: nothing,
  setInterval: nothing,
  setTimeout: (fn, ms) => timers.push({ fn, ms }),
  clearTimeout: nothing,
};
for (const [name, value] of Object.entries(stand)) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const fish = (id, x = {}) => ({ v: 1, id, source: 'cloud', label: id, state: 'working', at: 1, since: Date.now(), seen: Date.now(), ...x });
const waiting = (id, since, x = {}) => fish(id, { state: 'needs_you', needs: 'Bash: git', since, ...x });
async function snapshot(...list) {
  sockets.at(-1).onmessage({ data: JSON.stringify({ type: 'tank', now: Date.now(), fish: list }) });
  await settle();
}
// The notes a chime is made of are not the point: whether it rang is.
async function rings(act) {
  const before = notes;
  await act();
  return notes > before;
}
async function reconnect() {
  const count = sockets.length;
  sockets.at(-1).onclose();
  timers.findLast(({ ms }) => ms >= 1000 && ms <= 60_000).fn();
  assert.equal(sockets.length, count + 1);
}

let load = 0;
beforeEach(async () => {
  await import(`../public/tank.js?load=${++load}`);
});
const soundOn = async () => {
  elements.get('sound').listeners.click();
  await settle();
};

test('the page chimes for a new wait, and not again for the same one', async () => {
  await soundOn();
  assert.equal(await rings(() => snapshot(waiting('a', 1))), false); // the first after a load
  assert.equal(await rings(() => snapshot(waiting('a', 1), waiting('b', 2))), true);
  assert.equal(await rings(() => snapshot(waiting('a', 1), waiting('b', 2))), false);
});

test('after a reconnection only a wait the page did not know chimes, once', async () => {
  await soundOn();
  await snapshot(waiting('a', 1));
  await reconnect();
  assert.equal(await rings(() => snapshot(waiting('a', 1))), false);
  await reconnect();
  assert.equal(await rings(() => snapshot(waiting('a', 1), waiting('b', 2))), true);
  assert.equal(await rings(() => snapshot(waiting('a', 1), waiting('b', 2))), false);
});

test('with the sound off nothing rings', async () => {
  await snapshot();
  assert.equal(await rings(() => snapshot(waiting('a', 1))), false);
});

for (const [w, h, all, waits] of [
  [1280, 720, 20, 8],
  [1138, 600, 20, 12],
  [1138, 600, 12, 12],
  [1280, 800, 40, 30],
  [1138, 600, 60, 60],
  [960, 600, 50, 50],
  [600, 960, 50, 50],
  [780, 360, 30, 30],
  [640, 360, 60, 60],
  [360, 640, 100, 100], // as many as the relay keeps
]) {
  test(`at ${w}x${h}, ${waits} of ${all} waiting, every waiting time is whole`, async () => {
    Object.assign(stage, { clientWidth: w, clientHeight: h - 68 });
    Object.assign(body, { clientWidth: w, clientHeight: h });
    // Nearly the longest there are, and the longest.
    const ages = [99, 59, 0.5, 23 * 60 + 59, 27 * 60, 10 * 1440 + 1439];
    const said = ['1 h 39 min', '59 min', 'under a minute', '23 h 59 min', '1 d 3 h', '10 d 23 h'];
    const list = Array.from({ length: all }, (_, i) =>
      i < waits ? waiting(`a-long-session-name-${i}`, Date.now() - ages[i % 6] * MIN) : fish(`f${i}`),
    );
    drawn = [];
    await snapshot(...list);
    const lines = drawn.filter(({ text }) => said.some((s) => text === s || text === `needs you for ${s}`));
    assert.equal(lines.length, waits, JSON.stringify(drawn.map((d) => d.text)));
    for (const line of lines) assert.ok(line.inside, JSON.stringify(line));
  });
}
