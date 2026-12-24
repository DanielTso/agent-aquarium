// The tank page: the socket, the canvas and the touches. Everything a session
// sent is shown with textContent or drawn as canvas text, never as markup.
import { duration, layout, linkFor, notice, retryDelay, view, wrap } from './model.js';

const PING_MS = 10_000;
const DEAD_MS = 30_000;
const FRAME_MS = 50; // the tablet is on all day: about 15 frames a second is enough
const HOLD_MS = 700;
const KEY = 'aquarium.key';
const RELEASED = 'aquarium.released';

const COLOURS = { swim: '#3fc7b5', float: '#6ea8fe', tap: '#ffb02e', sick: '#9aab3f', quiet: '#7d8da1', unsure: '#c9a96a' };
const WORDS = { swim: 'working', float: 'your turn', tap: 'needs you', sick: 'sick', quiet: 'gone quiet', unsure: 'still waiting?' };

const $ = (id) => document.getElementById(id);
const canvas = $('tank');
const stage = $('stage');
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
let cells = [];
let selected = null; // id of the fish in the panel
let press = null;
let held = false; // this touch released a fish, so its click is not a tap
let wakeLock;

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
    connected = true;
    attempt = 0;
    refresh();
  };
  socket.onclose = () => {
    socket = null;
    failed = true;
    retry();
    refresh();
  };
}

const font = (size, bold) => `${bold ? 700 : 400} ${size}px system-ui, sans-serif`;

// Where each line of a fish's label goes, worked out once a second, not every frame.
function prepare({ fish: f, x, y, w, h }, now) {
  const waiting = f.state === 'needs_you';
  const size = Math.round(Math.max(14, Math.min(42, h * 0.13, w * 0.09)));
  const most = h > 150 ? 2 : 1;
  const lines = [];
  const add = (text, colour, textSize, bold, maxLines) => {
    ctx.font = font(textSize, bold);
    for (const line of wrap(text, w - 16, maxLines, (s) => ctx.measureText(s).width)) {
      lines.push({ text: line, colour, size: textSize, bold });
    }
  };
  add(f.label || 'session', '#ffffff', size, true, most);
  if (waiting) {
    add(f.needs ?? '', '#ffd9a0', size, false, most);
    // How long it has waited is made smaller rather than cut short.
    const wait = `${WORDS[f.mood]} · ${duration(now - f.since)}`;
    let fitted = size;
    ctx.font = font(fitted, true);
    while (fitted > 11 && ctx.measureText(wait).width > w - 24) ctx.font = font(--fitted, true);
    add(wait, COLOURS[f.mood], fitted, true, 1);
  } else {
    add(WORDS[f.mood], '#a9c4da', Math.max(13, Math.round(size * 0.8)), false, 1);
  }
  const textHeight = lines.reduce((sum, line) => sum + line.size * 1.2, 0);
  const phase = [...f.id].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  return { fish: f, x, y, w, h, waiting, lines, textHeight, phase };
}

function drawFish(cell, t) {
  const { fish: f, x, y, w, h, phase } = cell;
  const { mood } = f;
  const room = Math.max(12, h - cell.textHeight - 24);
  const girth = 0.42 * (1 + (0.7 * (f.context ?? 0)) / 100); // fatter as context fills
  // Short enough to stay inside its room while pulsing or tilted.
  const length = Math.min(w * 0.5, room * 1.2, (room * 0.8) / girth) * (mood === 'sick' ? 0.75 : 1);
  let cx = x + w / 2;
  let cy = y + 8 + room / 2;
  let facing = 1;
  let tilt = 0;
  let scale = 1;
  if (mood === 'swim') {
    const range = Math.max(0, w / 2 - length * 0.75);
    cx += Math.sin(t * 0.6 + phase) * range;
    facing = Math.cos(t * 0.6 + phase) < 0 ? -1 : 1;
  } else if (mood === 'float' || mood === 'unsure') {
    cy += Math.sin(t * 0.8 + phase) * room * 0.05;
  } else if (mood === 'tap') {
    scale = 1 + 0.18 * Math.max(0, Math.sin(t * 6));
  } else if (mood === 'sick') {
    tilt = 0.4 + Math.sin(t * 0.5) * 0.1;
  }

  ctx.save();
  ctx.globalAlpha = mood === 'quiet' ? 0.45 : mood === 'unsure' ? 0.6 : 1;
  ctx.translate(cx, cy);
  ctx.rotate(tilt);
  ctx.scale(facing * scale, scale);
  const rx = length / 2;
  const ry = (length * girth) / 2;
  ctx.fillStyle = COLOURS[mood];
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath(); // the tail, filled apart so the overlap leaves no hole
  ctx.moveTo(-rx * 0.8, 0);
  ctx.lineTo(-rx * 1.4, -ry * 0.8);
  ctx.lineTo(-rx * 1.4, ry * 0.8);
  ctx.fill();
  ctx.fillStyle = '#04121f';
  ctx.beginPath();
  ctx.arc(rx * 0.55, -ry * 0.2, Math.max(1.5, length * 0.035), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = '#d8efff';
  ctx.lineWidth = 2;
  if (mood === 'float') {
    ctx.beginPath();
    ctx.arc(cx + length * 0.6, cy - length * 0.2, Math.max(3, length * 0.07), 0, Math.PI * 2);
    ctx.stroke();
  } else if (mood === 'tap') {
    // Rings where its nose meets the glass.
    const ring = (t * 1.5) % 1;
    ctx.globalAlpha = 1 - ring;
    ctx.beginPath();
    ctx.arc(cx + length * 0.55, cy, 4 + ring * room * 0.4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  } else if (mood === 'unsure') {
    ctx.fillStyle = '#ffffff';
    ctx.font = font(Math.max(16, room * 0.35), true);
    ctx.fillText('?', cx + length * 0.7, cy);
  }
}

function draw() {
  const dpr = canvas.width / (stage.clientWidth || 1);
  const t = $('banner').hidden ? performance.now() / 1000 : 0; // stale fish do not move
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, stage.clientWidth, stage.clientHeight);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const cell of cells) {
    const { x, y, w, h } = cell;
    ctx.save();
    // Nothing a fish or its label does can reach into another's cell.
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    if (cell.waiting) {
      const sure = cell.fish.mood === 'tap';
      ctx.fillStyle = sure ? 'rgba(255, 90, 60, 0.22)' : 'rgba(201, 169, 106, 0.1)';
      ctx.strokeStyle = sure ? '#ff6a4d' : '#8d7a55';
      ctx.lineWidth = sure ? 4 + 2 * Math.sin(t * 6) : 2;
      ctx.beginPath();
      ctx.roundRect(x + 5, y + 5, w - 10, h - 10, 16);
      ctx.fill();
      ctx.stroke();
    }
    drawFish(cell, t);
    let ty = y + h - cell.textHeight - 14;
    for (const line of cell.lines) {
      ctx.font = font(line.size, line.bold);
      ctx.fillStyle = line.colour;
      ctx.fillText(line.text, x + w / 2, ty + line.size * 0.6);
      ty += line.size * 1.2;
    }
    ctx.restore();
  }
  if (!cells.length && connected) {
    ctx.fillStyle = '#a9c4da';
    ctx.font = font(32, false);
    ctx.fillText('No sessions right now', stage.clientWidth / 2, stage.clientHeight / 2);
  }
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
function refresh() {
  const now = Date.now() + offset;
  const text = notice({ hasKey: Boolean(key), connected, failed, quietMs: Date.now() - lastHeard });
  // Written only on a change, so a screen reader is not told every second.
  if ($('banner').textContent !== (text ?? '')) $('banner').textContent = text ?? '';
  $('banner').hidden = !text;
  canvas.classList.toggle('lost', Boolean(text));
  const shown = view(fish, now, released);
  showPanel(shown, now);
  // The banner and panel take their room from the tank, so measure after them.
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(stage.clientWidth * dpr);
  const height = Math.round(stage.clientHeight * dpr);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  cells = layout(shown, stage.clientWidth, stage.clientHeight).map((cell) => prepare(cell, now));
  draw();
}

function frame() {
  draw();
  setTimeout(() => requestAnimationFrame(frame), FRAME_MS);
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

window.addEventListener('hashchange', () => {
  const linked = takeKey();
  if (!linked) return;
  key = linked;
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

new ResizeObserver(refresh).observe(stage);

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
keepAwake();
frame();
