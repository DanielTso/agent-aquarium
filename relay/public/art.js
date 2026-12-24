// Everything drawn in the tank, all of it from code. A fish is drawn one unit
// long and scaled, facing right, with its middle at the origin.
import { SICK_TILT } from './scene.js';

const INK = '#1d1230';

// Warm colours belong to the fish that need the owner; no calm fish has one.
const PALETTES = {
  swim: [
    { body: '#2fd6b4', belly: '#a5f5de', fin: '#13a08c', mark: '#0f7f78' },
    { body: '#4cc3f2', belly: '#c0ecff', fin: '#1d8fcb', mark: '#1670ac' },
    { body: '#7fdc6d', belly: '#d9f8c4', fin: '#43a84c', mark: '#2f8a45' },
    { body: '#35b7c9', belly: '#b5f0ee', fin: '#157f9b', mark: '#d8fbff' },
  ],
  float: [
    { body: '#9a8cf0', belly: '#d9d2ff', fin: '#6a5ac9', mark: '#5747b3' },
    { body: '#b58be6', belly: '#ead3ff', fin: '#8559bd', mark: '#f0dcff' },
    { body: '#7f9cf5', belly: '#cfdcff', fin: '#5069cc', mark: '#4157b5' },
    { body: '#a79be0', belly: '#e0daff', fin: '#7567b8', mark: '#5d4fa3' },
  ],
  sick: [{ body: '#a3b04a', belly: '#d8dd96', fin: '#7a8735', mark: '#6c7a2d' }],
  quiet: [{ body: '#7f97a3', belly: '#a5b8c1', fin: '#647b87', mark: '#5a707c' }],
};
const CORAL = { body: '#f4562c', belly: '#ffb27a', fin: '#c93a17', mark: '#c93a17' };
const FADED = { body: '#b98a6a', belly: '#dcbd9c', fin: '#94694c', mark: '#94694c' };

const TAU = Math.PI * 2;

function oval(ctx, x, y, rx, ry, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
}

function tail(ctx, kind, r, wag) {
  ctx.save();
  ctx.translate(-0.27, 0);
  ctx.scale(0.8 + 0.2 * wag, 1);
  const y = 0.11 + r * 0.55;
  ctx.beginPath();
  ctx.moveTo(0.06, 0);
  if (kind === 0) {
    // forked
    ctx.quadraticCurveTo(-0.1, -0.02, -0.23, -y);
    ctx.quadraticCurveTo(-0.17, 0, -0.23, y);
    ctx.quadraticCurveTo(-0.1, 0.02, 0.06, 0);
  } else if (kind === 1) {
    // fan
    ctx.quadraticCurveTo(-0.08, -y, -0.19, -y * 0.95);
    ctx.quadraticCurveTo(-0.27, 0, -0.19, y * 0.95);
    ctx.quadraticCurveTo(-0.08, y, 0.06, 0);
  } else {
    // two round lobes
    ctx.bezierCurveTo(-0.05, -y * 1.3, -0.27, -y * 1.1, -0.2, -0.005);
    ctx.bezierCurveTo(-0.27, y * 1.1, -0.05, y * 1.3, 0.06, 0);
  }
  ctx.fill();
  ctx.restore();
}

function topFin(ctx, kind, r) {
  ctx.beginPath();
  if (kind === 0) {
    ctx.moveTo(0.2, -r * 0.8);
    ctx.quadraticCurveTo(0.08, -r * 1.5, -0.16, -r * 1.3);
    ctx.lineTo(-0.17, -r * 0.5);
  } else if (kind === 1) {
    ctx.moveTo(0.1, -r * 0.8);
    ctx.quadraticCurveTo(-0.02, -r * 1.4, -0.12, -r * 1.36);
    ctx.quadraticCurveTo(-0.05, -r, -0.1, -r * 0.6);
  } else {
    // three soft spines
    ctx.moveTo(0.2, -r * 0.8);
    ctx.quadraticCurveTo(0.15, -r * 1.4, 0.09, -r * 1.12);
    ctx.quadraticCurveTo(0.04, -r * 1.55, -0.03, -r * 1.12);
    ctx.quadraticCurveTo(-0.09, -r * 1.4, -0.16, -r * 0.6);
  }
  ctx.fill();
}

// Half the body's height at `x`, near enough for its markings.
const halfAt = (x, r) => r * Math.sqrt(Math.max(0, 1 - ((x - 0.08) / 0.43) ** 2));

function markings(ctx, pattern, r) {
  if (pattern === 0) {
    ctx.lineWidth = 0.045;
    ctx.lineCap = 'round';
    for (const x of [0.13, 0.01, -0.11]) {
      const y = halfAt(x, r) * 0.82;
      ctx.beginPath();
      ctx.moveTo(x, -y);
      ctx.quadraticCurveTo(x - 0.05, 0, x, y * 0.45);
      ctx.stroke();
    }
  } else if (pattern === 1) {
    for (const [x, y, size] of [[0.1, -0.55, 0.032], [-0.02, -0.35, 0.042], [-0.13, -0.5, 0.026], [-0.15, 0, 0.034], [0.06, 0.02, 0.024]]) {
      oval(ctx, x, y * r, size, size);
      ctx.fill();
    }
  } else if (pattern === 2) {
    ctx.lineWidth = 0.032;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0.17, -r * 0.1);
    ctx.quadraticCurveTo(-0.02, -r * 0.35, -0.26, 0);
    ctx.stroke();
  } else {
    // scales
    ctx.lineWidth = 0.016;
    ctx.lineCap = 'round';
    for (const [x, y] of [[0.1, -0.4], [0.02, -0.05], [-0.02, -0.55], [-0.08, -0.2], [-0.16, -0.35], [-0.18, 0.1]]) {
      ctx.beginPath();
      ctx.arc(x, y * r, 0.034, -1.3, 1.3);
      ctx.stroke();
    }
  }
}

function sideFace(ctx, mood, r, t) {
  const ex = 0.3;
  const ey = -r * 0.28;
  ctx.strokeStyle = INK;
  ctx.lineCap = 'round';
  ctx.lineWidth = 0.02;
  if (mood === 'quiet') {
    ctx.beginPath();
    ctx.arc(ex, ey, 0.045, 0.3, Math.PI - 0.3);
    ctx.stroke();
  } else {
    ctx.fillStyle = '#ffffff';
    oval(ctx, ex, ey, 0.072, 0.077);
    ctx.fill();
    if (mood === 'sick') {
      ctx.lineWidth = 0.014;
      ctx.beginPath();
      for (let a = 0; a < 11; a += 0.6) {
        const d = 0.005 + a * 0.0043;
        ctx.lineTo(ex + Math.cos(a) * d, ey + Math.sin(a) * d);
      }
      ctx.stroke();
      ctx.lineWidth = 0.02;
    } else {
      // A working fish looks where it is going; a resting one looks at you.
      const ahead = mood === 'swim' ? 0.02 : 0;
      ctx.fillStyle = INK;
      oval(ctx, ex + ahead, ey, 0.044, 0.05);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      oval(ctx, ex + ahead + 0.012, ey - 0.016, 0.013, 0.013);
      ctx.fill();
    }
  }
  ctx.beginPath();
  if (mood === 'float') {
    ctx.arc(0.38, r * 0.12, 0.05, 0.25, 2.2);
  } else if (mood === 'sick') {
    ctx.moveTo(0.34, r * 0.34);
    ctx.quadraticCurveTo(0.365, r * 0.2, 0.39, r * 0.32);
    ctx.quadraticCurveTo(0.41, r * 0.42, 0.435, r * 0.24);
  } else {
    ctx.moveTo(0.385, r * 0.3);
    ctx.quadraticCurveTo(0.43, r * 0.36, 0.45, r * 0.18);
  }
  ctx.stroke();
}

function thermometer(ctx, r) {
  ctx.save();
  ctx.translate(0.42, r * 0.3);
  ctx.rotate(-0.55);
  ctx.lineCap = 'round';
  for (const [colour, width, end] of [['#ffffff', 0.045, 0.17], ['#e0445c', 0.016, 0.12]]) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(end, 0);
    ctx.stroke();
  }
  ctx.restore();
}

function bubble(ctx, x, y, size, alpha) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.lineWidth = Math.max(1.5, size * 0.16);
  ctx.strokeStyle = '#dff6ff';
  ctx.fillStyle = 'rgba(223, 246, 255, 0.18)';
  oval(ctx, x, y, size, size);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  oval(ctx, x - size * 0.35, y - size * 0.35, size * 0.2, size * 0.2);
  ctx.fill();
  ctx.restore();
}

const paletteFor = (mood, shade) => PALETTES[mood][shade % PALETTES[mood].length];

// A fish seen from the side: every one that is not waiting. `at` is its middle, and
// `facing` runs from 1 (right) to -1 (left) as it turns.
export function sideFish(ctx, { mood, look, length, girth: r }, { x, y, facing, alpha = 1 }, t) {
  const c = paletteFor(mood, look.shade);
  const { phase } = look;
  const pace = mood === 'swim' ? 9 : mood === 'float' ? 2 : mood === 'sick' ? 1.2 : 0.5;
  const wag = Math.sin(t * pace + phase);
  let turn = facing;
  let tilt = 0;
  if (mood === 'swim') tilt = Math.sin(t * 1.1 + phase) * 0.05;
  else if (mood === 'float') y += Math.sin(t * 0.9 + phase) * length * 0.025;
  else if (mood === 'sick') tilt = -SICK_TILT + Math.sin(t * 0.7 + phase) * 0.04;
  if (Math.abs(turn) < 0.12) turn = turn < 0 ? -0.12 : 0.12; // never edge on
  ctx.save();
  ctx.globalAlpha = alpha * (mood === 'quiet' ? 0.5 : 1);
  ctx.translate(x, y);
  ctx.scale(length * turn, length);
  ctx.rotate(tilt);

  ctx.fillStyle = c.fin;
  tail(ctx, look.tail, r, wag);
  topFin(ctx, look.fin, r);
  ctx.beginPath(); // the fin underneath
  ctx.moveTo(-0.02, r * 0.8);
  ctx.quadraticCurveTo(-0.1, r * 1.4, -0.19, r * 1.2);
  ctx.quadraticCurveTo(-0.14, r * 0.8, -0.2, r * 0.4);
  ctx.fill();

  ctx.fillStyle = c.body;
  ctx.beginPath();
  ctx.moveTo(0.5, r * 0.1);
  ctx.bezierCurveTo(0.42, -r * 1.33, -0.08, -r * 1.33, -0.33, -0.03);
  ctx.lineTo(-0.33, 0.03);
  ctx.bezierCurveTo(-0.08, r * 1.33, 0.42, r * 1.33, 0.5, r * 0.1);
  ctx.fill();
  ctx.fillStyle = c.belly;
  ctx.beginPath();
  ctx.moveTo(0.485, r * 0.28);
  ctx.quadraticCurveTo(0.1, r * 0.5, -0.24, r * 0.32);
  ctx.bezierCurveTo(-0.04, r * 1.25, 0.41, r * 1.3, 0.485, r * 0.28);
  ctx.fill();
  ctx.fillStyle = ctx.strokeStyle = c.mark;
  markings(ctx, look.pattern, r);

  ctx.save(); // the near fin, rowing
  ctx.translate(0.12, r * 0.28);
  ctx.rotate(0.5 + wag * 0.35);
  ctx.fillStyle = c.fin;
  oval(ctx, -0.055, 0, 0.075, 0.035);
  ctx.fill();
  ctx.restore();

  sideFace(ctx, mood, r, t);
  if (mood === 'sick') thermometer(ctx, r);
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = alpha;
  const nose = x + Math.sign(turn) * length * 0.5;
  if (mood === 'float') {
    // One bubble, blown slowly and let go.
    const p = (t / 6 + phase) % 1;
    const size = length * 0.055 * Math.min(1, 0.35 + p * 1.6);
    bubble(ctx, nose + Math.sign(turn) * size * 1.2, y + length * r * 0.1 - Math.max(0, p - 0.4) * length * 0.4, size, p > 0.8 ? (1 - p) * 5 : 1);
  } else if (mood === 'quiet') {
    ctx.fillStyle = '#c9dbe3';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [dx, dy, size] of [[0.4, -0.2, 0.1], [0.49, -0.29, 0.14]]) {
      ctx.font = `700 ${Math.max(9, length * size)}px system-ui, sans-serif`;
      ctx.fillText('z', x + Math.sign(turn) * dx * length, y + dy * length);
    }
  }
  ctx.restore();
}

// Two quick knocks, then a pause. 1 is the fin flat on the glass.
export function knocking(t) {
  const p = t % 1.5;
  const hit = (start) => Math.max(0, 1 - Math.abs(p - start) / 0.12);
  return Math.max(hit(0.15), hit(0.45));
}

// A fish that turned round to look at you, nose to the glass. `still` holds the
// moment of the knock, for reduced motion.
export function facingFish(ctx, { mood, length, girth }, { x, y }, t, still) {
  const sure = mood === 'tap';
  const c = sure ? CORAL : FADED;
  const knock = sure ? (still ? 1 : knocking(t)) : 0;
  const a = girth; // half its width: what fills it shows as breadth
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(length, length);

  if (sure) {
    // Rings spread over the glass from each knock.
    const px = a + 0.1;
    const since = still ? 0.35 : (t % 1.5) - 0.15;
    ctx.strokeStyle = CORAL.fin;
    for (const start of still ? [0, 0.18] : [0, 0.3]) {
      const p = (since - start) / 0.7;
      if (p <= 0 || p >= 1) continue;
      ctx.globalAlpha = still ? 0.6 : 1 - p;
      ctx.lineWidth = 0.014;
      oval(ctx, px, -0.17, 0.09 + p * 0.22, 0.09 + p * 0.22);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  ctx.fillStyle = c.fin;
  ctx.beginPath(); // the back fin, end on, with its rays
  ctx.moveTo(-0.2, -0.2);
  ctx.quadraticCurveTo(-0.17, -0.4, -0.1, -0.41);
  ctx.quadraticCurveTo(-0.07, -0.37, -0.05, -0.47);
  ctx.quadraticCurveTo(0, -0.41, 0.05, -0.47);
  ctx.quadraticCurveTo(0.07, -0.37, 0.1, -0.41);
  ctx.quadraticCurveTo(0.17, -0.4, 0.2, -0.2);
  ctx.fill();
  ctx.strokeStyle = c.belly;
  ctx.lineWidth = 0.012;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const side of [-1, 1]) {
    ctx.moveTo(side * 0.035, -0.3);
    ctx.lineTo(side * 0.048, -0.42);
    ctx.moveTo(side * 0.085, -0.29);
    ctx.lineTo(side * 0.105, -0.37);
  }
  ctx.stroke();
  ctx.beginPath(); // the fin underneath
  ctx.moveTo(-0.1, 0.3);
  ctx.quadraticCurveTo(-0.07, 0.42, 0, 0.46);
  ctx.quadraticCurveTo(0.07, 0.42, 0.1, 0.3);
  ctx.fill();
  oval(ctx, -a - 0.055, 0.1, 0.1, 0.06, -0.55);
  ctx.fill();

  ctx.fillStyle = c.body;
  oval(ctx, 0, 0.02, a, 0.34);
  ctx.fill();
  ctx.fillStyle = c.belly;
  oval(ctx, 0, 0.19, a * 0.72, 0.16);
  ctx.fill();

  for (const side of [-1, 1]) {
    const ex = side * 0.125;
    ctx.fillStyle = '#ffffff';
    oval(ctx, ex, -0.08, 0.105, 0.12);
    ctx.fill();
    ctx.fillStyle = INK;
    oval(ctx, ex - side * 0.018, -0.07, 0.06, 0.07);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    oval(ctx, ex - side * 0.018 + 0.022, -0.098, 0.021, 0.021);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.022;
    ctx.lineCap = 'round';
    ctx.beginPath(); // brows, up and together
    ctx.moveTo(ex - side * 0.055, -0.245);
    ctx.lineTo(ex + side * 0.055, -0.215);
    ctx.stroke();
  }
  ctx.fillStyle = INK;
  if (sure) {
    oval(ctx, 0, 0.135, 0.075, 0.065 + 0.02 * knock);
    ctx.fillStyle = c.fin;
    ctx.fill();
    oval(ctx, 0, 0.135, 0.042, 0.034 + 0.02 * knock);
    ctx.fillStyle = INK;
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(-0.05, 0.13);
    ctx.lineTo(0.05, 0.13);
    ctx.stroke();
  }

  // The fin it knocks with: raised, then flat on the glass, where it looks bigger.
  ctx.save();
  ctx.translate(a - 0.03, 0.05);
  ctx.rotate(sure ? -1 - 0.12 * knock : 0.55);
  ctx.fillStyle = c.fin;
  oval(ctx, 0.12, 0, 0.13 + 0.02 * knock, 0.06 + 0.03 * knock);
  ctx.fill();
  ctx.fillStyle = c.belly;
  oval(ctx, 0.15, 0, 0.07 + 0.02 * knock, 0.028 + 0.025 * knock);
  ctx.fill();
  ctx.restore();
  ctx.restore();
}

// The lamp that goes on behind a fish that needs you, and is dimmed when that is
// no longer certain.
export function pane(ctx, { x, y, w, h }, body, sure, knock) {
  const inset = Math.min(8, Math.min(w, h) * 0.04);
  const edge = Math.max(2, Math.min(8, h * 0.02));
  const outline = () => {
    ctx.beginPath();
    ctx.roundRect(x + inset, y + inset, w - 2 * inset, h - 2 * inset, Math.min(28, h * 0.12));
  };
  outline();
  if (sure) {
    ctx.fillStyle = '#ffd98a';
    ctx.fill();
    ctx.fillStyle = '#fff0c4';
    const r = Math.min(body.w, body.h) * 0.5;
    oval(ctx, body.x + body.w / 2, body.y + body.h / 2, r, r);
    ctx.fill();
    outline();
    ctx.lineWidth = edge * (1 + 0.8 * knock);
    ctx.strokeStyle = '#ff6b35';
    ctx.stroke();
  } else {
    ctx.fillStyle = '#4a4238';
    ctx.fill();
    ctx.lineWidth = Math.max(2, edge * 0.6);
    ctx.setLineDash([edge * 3, edge * 2.5]);
    ctx.strokeStyle = '#d9b98c';
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

// The water, the weed and the gravel. Drawn once for each size of screen, onto a
// canvas of its own, so that a frame only has to draw fish. `bed` is the depth of
// gravel along the bottom.
export function scenery(ctx, w, h, bed) {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const water = ctx.createLinearGradient(0, 0, 0, h);
  water.addColorStop(0, '#17646b');
  water.addColorStop(0.45, '#0e4354');
  water.addColorStop(1, '#0a2438');
  ctx.fillStyle = water;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(190, 255, 240, 0.045)'; // light from above
  for (const [top, wide, lean] of [[0.12, 0.1, 0.1], [0.34, 0.05, 0.13], [0.55, 0.13, 0.17], [0.82, 0.06, 0.2]]) {
    ctx.beginPath();
    ctx.moveTo(w * top, 0);
    ctx.lineTo(w * (top + wide), 0);
    ctx.lineTo(w * (top + wide * 1.8 - lean), h);
    ctx.lineTo(w * (top - lean), h);
    ctx.fill();
  }

  const floor = h - bed;
  const weed = (x, height, colour) => {
    ctx.fillStyle = colour;
    const sway = (random() - 0.5) * 40;
    ctx.beginPath();
    ctx.moveTo(x - 9, floor + 20);
    ctx.bezierCurveTo(x - 30, floor - height * 0.4, x + 24 + sway, floor - height * 0.6, x + sway, floor - height);
    ctx.bezierCurveTo(x + 44 + sway, floor - height * 0.55, x - 4, floor - height * 0.35, x + 9, floor + 20);
    ctx.fill();
  };
  for (let i = 0; i < 9; i++) {
    const reach = random() * w * 0.09;
    const height = h * (0.18 + random() * 0.5) * (1 - reach / (w * 0.13));
    weed(i % 2 ? w - 8 - reach : 8 + reach, height, i % 3 ? '#0f4f52' : '#175f55');
  }

  // Aquarium gravel, in the colours nobody can resist at the shop.
  ctx.fillStyle = '#2b2140';
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, floor + 6);
  for (let x = 0; x <= w; x += w / 8) ctx.quadraticCurveTo(x + w / 16, floor - 6 + random() * 12, x + w / 8, floor + 6);
  ctx.lineTo(w, h);
  ctx.fill();
  const stones = ['#3a2e55', '#463763', '#31294e', '#57426f', '#2b3f5a', '#64507a'];
  for (let y = floor + 10; y < h + 10; y += 9) {
    for (let x = -10 + random() * 14; x < w + 10; x += 13 + random() * 8) {
      ctx.fillStyle = stones[Math.floor(random() * stones.length)];
      oval(ctx, x, y + random() * 5, 7 + random() * 4, 4.5 + random() * 2.5, (random() - 0.5) * 0.7);
      ctx.fill();
    }
  }
}
