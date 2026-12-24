// The tank page: the socket, the canvas and the touches. Everything a session
// sent is shown with textContent or drawn as canvas text, never as markup.
import { facingFish, knocking, pane, scenery, sideFish } from './art.js';
import { duration, layout, linkFor, notice, retryDelay, view, wrap } from './model.js';
import { bodySize, glide, leavers, look, makeChimer, nameLines, place, roomiest, swim, textPlan, waitText } from './scene.js';
import { makeSound } from './sound.js';

const PING_MS = 10_000;
const DEAD_MS = 30_000;
const FRAME_MS = 33; // the tablet is on all day: about 20 frames a second is enough
const HOLD_MS = 700;
const KEY = 'aquarium.key';
const RELEASED = 'aquarium.released';

const WORDS = { swim: 'working', float: 'your turn', tap: 'needs you', sick: 'sick', quiet: 'gone quiet', unsure: 'still waiting?' };

const $ = (id) => document.getElementById(id);
const canvas = $('tank');
const stage = $('stage');
const backdrop = $('scenery');
const ctx = canvas.getContext('2d');

// Storage can be refused (private browsing): the page then lasts until reload.
const store = {
  get(name) {
    try {
      return localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  set(name, value) {
    try {
      localStorage.setItem(name, value);
    } catch {}
  },
};

// The key from a pairing link, stored and then removed from the address bar.
function takeKey() {
  const linked = location.hash.slice(1);
  if (!linked) return null;
  store.set(KEY, linked);
  history.replaceState(null, '', location.pathname + location.search);
  return linked;
}

function loadReleased() {
  try {
    return JSON.parse(store.get(RELEASED)) ?? {};
  } catch {
    return {};
  }
}

let key = takeKey() ?? store.get(KEY);
const released = loadReleased();
let fish = [];
let offset = 0; // relay clock minus the tablet's
let socket = null;
let socketHeard = 0;
let lastHeard = Date.now();
let connected = false; // this key has been let in
let failed = false;
let attempt = 0;
let retryTimer;
let current = false; // this connection has sent a snapshot
let cells = [];
let spots = new Map(); // where each fish is drawn, by id
let ghosts = []; // fish swimming off
let lost = false; // the banner is up: nothing drawn may look live
let looping = false;
let stopped = 0; // the moment held while nothing moves
let selected = null; // id of the fish in the panel
let press = null;
let held = false; // this touch released a fish, so its click is not a tap
let wakeLock;
const calmly = matchMedia('(prefers-reduced-motion: reduce)');
const sound = makeSound((on) => {
  $('sound').setAttribute('aria-pressed', String(on));
  $('sound-text').textContent = on ? 'Sound is on' : 'Sound is off';
});
const newChimer = () => makeChimer(() => sound.chime());
let chimer = newChimer();

function drop() {
  if (!socket) return;
  socket.onopen = socket.onmessage = socket.onclose = null;
  socket.close();
  socket = null;
}

function retry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(connect, retryDelay(attempt++));
}

function connect() {
  clearTimeout(retryTimer);
  drop();
  current = false;
  if (!key) return;
  const url = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`;
  try {
    socket = new WebSocket(url, ['aquarium', key]);
  } catch {
    failed = true; // a key a browser will not even send
    return;
  }
  socketHeard = Date.now();
  socket.onopen = () => socket.send('ping');
  socket.onmessage = ({ data }) => {
    socketHeard = lastHeard = Date.now();
    if (data === 'pong') return;
    const message = JSON.parse(data);
    if (message.type !== 'tank') return;
    offset = message.now - Date.now();
    fish = message.fish;
    const shown = view(fish, message.now, released);
    chimer.seen(shown);
    // Only what is seen to happen is shown happening: fish coming and going.
    const settled = current;
    if (settled) sendOff(leavers(cells, shown));
    current = true;
    connected = true;
    attempt = 0;
    refresh(settled);
  };
  socket.onclose = () => {
    socket = null;
    failed = true;
    retry();
    refresh();
  };
}

// Condensed letters where the tablet has them: session names are long.
const FACE = '"sans-serif-condensed", "Roboto Condensed", "Arial Narrow", system-ui, sans-serif';
const font = (size, bold) => `${bold ? 700 : 400} ${size}px ${FACE}`;

const mayMove = () => !document.hidden && !lost && !calmly.matches;
const moves = () => mayMove() && cells.length + ghosts.length > 0;

function sendOff(gone) {
  if (!moves()) return;
  for (const { fish: f, look: looks } of gone) {
    const spot = spots.get(f.id);
    // Out by the nearer side, and in calm colours: it is not asking for anything.
    const facing = spot.now.x < stage.clientWidth / 2 ? -1 : 1;
    const size = bodySize({ w: spot.now.length * 2, h: spot.now.length }, { ...f, mood: 'swim' });
    ghosts.push({ size: { ...size, mood: 'swim', look: looks }, from: spot.now, facing, start: performance.now() });
  }
}

// Where a fish and each line of its words go, worked out once a second, not every
// frame. With `settled`, a fish not seen before swims in from the side.
function prepare({ fish: f, x, y, w, h }, now, settled) {
  const waiting = f.state === 'needs_you';
  const plan = textPlan({ w, h }, waiting);
  const lines = [];
  const width = (text) => ctx.measureText(text).width;
  const add = (text, colour, size, bold, maxLines, breaks = wrap) => {
    ctx.font = font(size, bold);
    for (const line of breaks(text, plan.width, maxLines, width)) lines.push({ text: line, colour, size, bold });
  };
  const name = f.label || 'session';
  if (waiting) {
    const sure = f.mood === 'tap';
    const needs = f.needs ?? '';
    const time = duration(now - f.since);
    const fits = (size, bold, text) => {
      ctx.font = font(size, bold);
      return width(text) <= plan.width;
    };
    const size = roomiest(plan, (s) => fits(s, true, name) && fits(s, false, needs) && fits(s, true, `needs you for ${time}`));
    add(name, sure ? '#2b1304' : '#fff3dc', size, true, Math.min(2, plan.most - 2), nameLines);
    add(needs, sure ? '#5a2a10' : '#e6cfa8', size, false, Math.min(2, plan.most - 1 - lines.length));
    const wait = waitText(f.mood, time, size, (s, text) => fits(s, true, text));
    lines.push({ ...wait, colour: sure ? '#a82a08' : '#ffcf8a', bold: true });
  } else {
    add(name, '#ffffff', plan.size, true, Math.max(1, plan.most - 1), nameLines);
    if (plan.most > 1) add(WORDS[f.mood], '#b9dbe0', Math.max(13, Math.round(plan.size * 0.8)), false, 1);
  }
  const textHeight = lines.reduce((sum, line) => sum + line.size * 1.2, 0);
  const { body, words } = place({ x, y, w, h }, plan, textHeight);
  const size = { ...bodySize(body, f), mood: f.mood };
  const looks = look(f.id);

  // A fish whose place changed glides there from wherever it is.
  const home = { x: body.x + body.w / 2, y: body.y + body.h / 2, length: size.length };
  const old = spots.get(f.id);
  let spot = old;
  if (!old || Math.abs(old.home.x - home.x) + Math.abs(old.home.y - home.y) + Math.abs(old.home.length - home.length) > 1) {
    const from = old?.now ?? (settled ? { ...home, x: home.x < stage.clientWidth / 2 ? -size.length : stage.clientWidth + size.length } : null);
    spot = { home, from: mayMove() ? from : null, start: performance.now(), now: home };
  }
  spots.set(f.id, spot);
  return { fish: f, x, y, w, h, waiting, lines, beside: plan.beside, body, words, size: { ...size, look: looks }, look: looks, spot };
}

function drawWords({ lines, words, beside }) {
  ctx.textAlign = beside ? 'left' : 'center';
  ctx.textBaseline = 'middle';
  let y = words.y;
  for (const line of lines) {
    ctx.font = font(line.size, line.bold);
    ctx.fillStyle = line.colour;
    ctx.fillText(line.text, beside ? words.x : words.x + words.w / 2, y + line.size * 0.6);
    y += line.size * 1.2;
  }
}

function drawCalm({ size, spot }, t, ms) {
  const path = swim(t, size.look.phase, size.range);
  let at = { ...spot.home, x: spot.home.x + path.x };
  let { facing } = path;
  if (spot.from) {
    const target = at.x;
    at = glide(spot.from, at, ms - spot.start);
    if (at.done) spot.from = null;
    else if (Math.abs(target - spot.from.x) > 20) facing = Math.sign(target - spot.from.x);
  }
  spot.now = { x: at.x, y: at.y, length: at.length };
  sideFish(ctx, { ...size, length: at.length }, { x: at.x, y: at.y, facing }, t);
}

function drawWaiting(cell, t, still) {
  const { x, y, w, h, body, size, spot } = cell;
  const sure = size.mood === 'tap';
  // Calm fish on their way elsewhere pass behind this cell, never in front.
  ctx.clearRect(x, y, w, h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  pane(ctx, cell, body, sure, still ? 1 : knocking(t));
  facingFish(ctx, size, spot.home, t, still);
  drawWords(cell);
  ctx.restore();
  spot.from = null; // in place at once: a wait is not kept for an entrance
  spot.now = spot.home;
}

const LEAVE_MS = 2600;

function drawGhosts(t, ms) {
  ghosts = ghosts.filter((g) => ms - g.start < LEAVE_MS);
  for (const { size, from, facing, start } of ghosts) {
    const p = (ms - start) / LEAVE_MS;
    const x = from.x + facing * p * p * (stage.clientWidth / 2 + from.length);
    sideFish(ctx, size, { x, y: from.y - p * 30, facing, alpha: 1 - p }, t);
  }
}

function draw() {
  if (document.hidden) return;
  const still = !moves();
  const ms = performance.now();
  if (!still) stopped = ms;
  const t = stopped / 1000;
  const dpr = canvas.width / (stage.clientWidth || 1);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, stage.clientWidth, stage.clientHeight);
  drawGhosts(t, ms);
  const calm = cells.filter((c) => !c.waiting);
  for (const cell of calm) drawCalm(cell, t, ms);
  for (const cell of calm) drawWords(cell);
  for (const cell of cells) if (cell.waiting) drawWaiting(cell, t, still); // the longest-waiting last
  if (!cells.length && !ghosts.length && connected) {
    ctx.fillStyle = '#b9dbe0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = font(36, false);
    ctx.fillText('No sessions right now', stage.clientWidth / 2, stage.clientHeight / 2);
  }
}

// Draws while something moves; otherwise the once-a-second refresh is enough.
function animate() {
  if (looping || !moves()) return;
  looping = true;
  const step = () => {
    draw();
    if (moves()) setTimeout(() => requestAnimationFrame(step), FRAME_MS);
    else looping = false;
  };
  requestAnimationFrame(step);
}

function fit(target, element) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(element.clientWidth * dpr);
  const height = Math.round(element.clientHeight * dpr);
  if (target.width === width && target.height === height) return false;
  target.width = width;
  target.height = height;
  return true;
}

function drawBackdrop() {
  if (!fit(backdrop, document.body)) return;
  const water = backdrop.getContext('2d');
  const { clientWidth: w, clientHeight: h } = document.body;
  water.setTransform(backdrop.width / (w || 1), 0, 0, backdrop.height / (h || 1), 0, 0);
  scenery(water, w, h, $('bed').offsetHeight);
}

function showPanel(shown, now) {
  const f = shown.find((x) => x.id === selected);
  $('panel').hidden = !f;
  if (!f) {
    selected = null;
    return;
  }
  const waiting = f.state === 'needs_you';
  $('p-label').textContent = f.label || 'session';
  $('p-title').textContent = f.title ?? '';
  $('p-state').textContent = `${WORDS[f.mood]} for ${duration(now - f.since)}`;
  $('p-needs').textContent = waiting ? (f.needs ?? '') : '';
  $('p-context').textContent = f.context === undefined ? 'context unknown' : `context ${Math.round(f.context)}% full`;
  $('p-news').textContent = `${f.source === 'pc' ? 'on the PC' : 'in the cloud'}, last news ${duration(now - f.seen)} ago`;
  $('p-hint').hidden = f.mood !== 'unsure';
  const link = linkFor(f);
  $('p-link').hidden = !link;
  if (link) $('p-link').href = link;
  else $('p-link').removeAttribute('href');
}

// Brings everything but the movement up to date.
function refresh(settled = false) {
  const now = Date.now() + offset;
  const text = notice({ hasKey: Boolean(key), connected, failed, quietMs: Date.now() - lastHeard });
  // Written only on a change, so a screen reader is not told every second.
  if ($('banner').textContent !== (text ?? '')) $('banner').textContent = text ?? '';
  $('banner').hidden = !text;
  lost = Boolean(text);
  document.body.classList.toggle('lost', lost);
  const shown = view(fish, now, released);
  showPanel(shown, now);
  // The banner and panel take their room from the tank, so measure after them.
  fit(canvas, stage);
  drawBackdrop();
  cells = layout(shown, stage.clientWidth, stage.clientHeight).map((cell) => prepare(cell, now, settled));
  const here = new Set(cells.map((c) => c.fish.id));
  spots = new Map([...spots].filter(([id]) => here.has(id)));
  if (!mayMove()) ghosts = [];
  draw();
  animate();
}

async function keepAwake() {
  if (document.hidden || (wakeLock && !wakeLock.released)) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
  } catch {} // unsupported, or refused (low battery): tried again at the next touch
}

function endPress() {
  clearTimeout(press?.timer);
  press = null;
}

// A long press releases a fish that is no longer surely waiting. It changes
// nothing but this tablet, and newer news brings the fish back.
function hold(id) {
  const f = cells.find((cell) => cell.fish.id === id)?.fish;
  if (f?.mood !== 'unsure') return;
  endPress();
  held = true;
  sendOff(cells.filter((cell) => cell.fish.id === id));
  released[id] = f.seen;
  store.set(RELEASED, JSON.stringify(released));
  refresh();
}

const fishAt = (x, y) => cells.find((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h)?.fish.id ?? null;

canvas.addEventListener('pointerdown', (event) => {
  keepAwake();
  endPress();
  held = false;
  const id = fishAt(event.offsetX, event.offsetY);
  if (id !== null) press = { x: event.clientX, y: event.clientY, timer: setTimeout(() => hold(id), HOLD_MS) };
});
canvas.addEventListener('pointermove', (event) => {
  if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 20) endPress();
});
canvas.addEventListener('pointercancel', endPress);
canvas.addEventListener('pointerup', endPress);
// Opened on the click, not the lifted finger: the panel would appear under the
// finger in time to receive that click itself, on its button or its link.
canvas.addEventListener('click', (event) => {
  if (held) return;
  selected = fishAt(event.offsetX, event.offsetY);
  refresh();
});
canvas.addEventListener('contextmenu', (event) => event.preventDefault());
$('close').addEventListener('click', () => {
  selected = null;
  refresh();
});

$('sound').addEventListener('click', () => {
  keepAwake();
  sound.toggle();
});

// Opened from the home screen the page already fills the screen, by its manifest.
const filled = matchMedia('(display-mode: fullscreen)');
function showFullscreen() {
  const on = Boolean(document.fullscreenElement);
  $('full').hidden = !document.fullscreenEnabled || (filled.matches && !on);
  $('full').textContent = on ? 'Leave full screen' : 'Full screen';
}
$('full').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch {} // refused: the button still says what it would do
  keepAwake();
});
document.addEventListener('fullscreenchange', showFullscreen);
filled.addEventListener('change', showFullscreen);
calmly.addEventListener('change', () => refresh());

window.addEventListener('hashchange', () => {
  const linked = takeKey();
  if (!linked) return;
  key = linked;
  chimer = newChimer(); // another tank, perhaps: as after a page load
  connected = failed = false;
  attempt = 0;
  lastHeard = Date.now();
  fish = [];
  connect();
  refresh();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  keepAwake();
  attempt = 0;
  connect(); // whatever happened while hidden, start from a fresh snapshot
  refresh();
});

const resized = new ResizeObserver(() => refresh());
resized.observe(stage);
resized.observe(document.body);

setInterval(() => {
  if (socket?.readyState === WebSocket.OPEN) socket.send('ping');
}, PING_MS);

setInterval(() => {
  // A connection can die without closing.
  if (socket && !document.hidden && Date.now() - socketHeard > DEAD_MS) {
    drop();
    failed = true;
    retry();
  }
  refresh();
}, 1000);

connect();
refresh();
showFullscreen();
keepAwake();
