import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { layout, view } from '../public/model.js';
import { bodySize, glide, leavers, look, makeChimer, nameLines, place, roomiest, swim, textPlan, waitingWords, waitText } from '../public/scene.js';

const MIN = 60_000;
const NOW = 1_000_000_000;
const fish = (id, x = {}) => ({ v: 1, id, source: 'cloud', label: id, state: 'working', at: 1, since: NOW, seen: NOW, ...x });
const waiting = (id, x = {}) => fish(id, { state: 'needs_you', needs: 'Bash: git', ...x });
const shown = (...list) => view(list, NOW, {});
// Gives views to the page's own chimer, as they would arrive, and says which rang.
const chimes = (...views) => {
  let rang = 0;
  const chimer = makeChimer(() => rang++);
  return views.map((v) => {
    const before = rang;
    chimer.seen(v);
    return rang - before;
  });
};

test('a fish that starts waiting chimes once', () => {
  const wait = shown(waiting('a'));
  assert.deepEqual(chimes(shown(fish('a')), wait, wait), [0, 1, 0]);
});

test('a session that first appears already waiting chimes', () => {
  assert.deepEqual(chimes(shown(), shown(waiting('a'))), [0, 1]);
});

test('the first view after a page load never chimes', () => {
  assert.deepEqual(chimes(shown(waiting('a'), waiting('b'))), [0]);
});

test('two waits that begin together chime once', () => {
  assert.deepEqual(chimes(shown(), shown(waiting('a'), waiting('b'))), [0, 1]);
});

test('a second fish chimes while the first still waits, and answering is silent', () => {
  const a = waiting('a');
  assert.deepEqual(chimes(shown(a), shown(a, waiting('b')), shown(a, fish('b')), shown(a)), [0, 1, 0, 0]);
});

test('a new wait chimes even if the calm moment between was never seen', () => {
  assert.deepEqual(chimes(shown(waiting('a', { since: 1 })), shown(waiting('a', { since: 2 }))), [0, 1]);
});

test('news of a fish that is already waiting is silent', () => {
  assert.deepEqual(chimes(shown(waiting('a')), shown(waiting('a', { seen: NOW + 5, needs: 'Edit: b.ts' }))), [0, 0]);
});

test('a fish that only may be waiting does not chime, and does once it asks again', () => {
  const old = { since: NOW - 13 * 60 * MIN };
  const unsure = shown(waiting('a', { ...old, seen: NOW - 13 * 60 * MIN }));
  assert.equal(unsure[0].mood, 'unsure');
  assert.deepEqual(chimes(shown(), unsure, shown(waiting('a', old))), [0, 0, 1]);
});

const MOODS = ['swim', 'float', 'sick', 'quiet', 'tap', 'unsure'];

test('a fish gets fatter as context fills, and no shorter', () => {
  for (const mood of MOODS) {
    const box = { w: 300, h: 200 };
    const at = [undefined, 10, 50, 100].map((context) => bodySize(box, { mood, context }));
    for (let i = 1; i < at.length; i++) {
      assert.ok(at[i].fat > at[i - 1].fat, mood);
      assert.equal(at[i].length, at[0].length, mood);
    }
    if (mood === 'swim') assert.ok(at[3].halfHeight >= at[0].halfHeight * 1.5);
  }
});

test('context outside 0 to 100 cannot make a fish of impossible size', () => {
  const box = { w: 300, h: 200 };
  assert.equal(bodySize(box, { mood: 'swim', context: 400 }).fat, bodySize(box, { mood: 'swim', context: 100 }).fat);
  assert.equal(bodySize(box, { mood: 'swim', context: -5 }).fat, 0);
});

test('whatever its mood and girth, a fish stays inside its room', () => {
  for (const mood of MOODS) {
    for (const context of [0, 100]) {
      for (const [w, h] of [[1280, 600], [160, 45], [90, 200], [40, 14]]) {
        const { halfWidth, halfHeight, range } = bodySize({ w, h }, { mood, context });
        assert.ok(halfWidth + range <= w / 2 + 0.01, `${mood} ${context} ${w}x${h} across`);
        assert.ok(halfHeight <= h / 2 + 0.01, `${mood} ${context} ${w}x${h} down`);
      }
    }
  }
});

test('only a working fish swims about, and never fast', () => {
  for (const mood of MOODS) assert.equal(bodySize({ w: 600, h: 200 }, { mood }).range > 0, mood === 'swim', mood);
  for (const range of [5, 40, 500]) {
    let last = swim(0, 1.3, range).x;
    for (let t = 0.05; t < 60; t += 0.05) {
      const { x, facing } = swim(t, 1.3, range);
      assert.ok(Math.abs(x) <= range + 1e-9);
      assert.ok(Math.abs(x - last) / 0.05 <= 71, `${range}: ${Math.abs(x - last) / 0.05}`);
      if (Math.abs(facing) === 1 && Math.abs(x - last) > 0.01) assert.equal(Math.sign(x - last), facing);
      last = x;
    }
  }
});

test('a fish that stays put never turns', () => {
  for (const phase of [0, 1, 4, 6]) {
    const seen = new Set();
    for (let t = 0; t < 30; t += 0.1) seen.add(swim(t, phase, 0).facing);
    assert.equal(seen.size, 1);
    assert.ok(seen.has(1) || seen.has(-1));
  }
});

test('fish and words have separate room inside the cell', () => {
  for (const n of [1, 8, 40]) {
    for (const w of [0, 1, 3, n].filter((x) => x <= n)) {
      const list = view(Array.from({ length: n }, (_, i) => (i < w ? waiting(`w${i}`) : fish(`f${i}`))), NOW, {});
      for (const cell of layout(list, 1280, 736)) {
        const waits = cell.fish.state === 'needs_you';
        const plan = textPlan(cell, waits);
        assert.ok(plan.size >= 14 && plan.width > 40, JSON.stringify([n, w, plan]));
        // As many lines as the plan allows.
        const { body, words } = place(cell, plan, plan.most * plan.size * 1.2);
        for (const r of [body, words]) {
          assert.ok(r.w > 0 && r.h > 0, JSON.stringify([n, w, r]));
          assert.ok(r.x >= cell.x && r.y >= cell.y - 0.01, JSON.stringify([n, w, r]));
          assert.ok(r.x + r.w <= cell.x + cell.w + 0.01 && r.y + r.h <= cell.y + cell.h + 0.01, JSON.stringify([n, w, r, cell]));
        }
        assert.ok(body.x + body.w <= words.x + 0.01 || body.y + body.h <= words.y + 0.01, 'overlap');
      }
    }
  }
});

test('the longest-waiting fish and its words are the largest in the tank', () => {
  for (const [n, w] of [[8, 1], [8, 3], [40, 5]]) {
    const list = view(
      Array.from({ length: n }, (_, i) => (i < w ? waiting(`w${i}`, { since: NOW - i * MIN }) : fish(`f${i}`))),
      NOW,
      {},
    );
    const cells = layout(list, 1280, 736).map((cell) => {
      const plan = textPlan(cell, cell.fish.state === 'needs_you');
      const { body } = place(cell, plan, plan.most * plan.size * 1.2);
      return { size: plan.size, tall: bodySize(body, cell.fish).halfHeight };
    });
    const front = cells.pop();
    for (const c of cells) assert.ok(front.tall > c.tall && front.size > c.size, `${n}/${w}`);
  }
});

test('fish that left are the ones to swim off', () => {
  const before = [{ fish: fish('a') }, { fish: fish('b') }];
  assert.deepEqual(leavers(before, shown(fish('b'), fish('c'))).map((c) => c.fish.id), ['a']);
  assert.deepEqual(leavers([], shown(fish('b'))), []);
});

test('a glide starts where the fish was, ends at its new place and then stops', () => {
  const from = { x: 0, y: 100, length: 50 };
  const to = { x: 200, y: 0, length: 80 };
  assert.deepEqual(glide(from, to, 0), { ...from, done: false });
  assert.deepEqual(glide(from, to, 60_000), { ...to, done: true });
  const mid = glide(from, to, 400);
  assert.ok(mid.x > 0 && mid.x < 200 && !mid.done);
});

// One unit per character, at size 1.
const measure = (s) => [...s].length;

test('a name breaks after its punctuation, and mid-word only when it must', () => {
  assert.deepEqual(nameLines('payments-service-migration', 20, 2, measure), ['payments-service-', 'migration']);
  assert.deepEqual(nameLines('docs', 20, 2, measure), ['docs']);
  assert.deepEqual(nameLines('a-b-cccccccccc', 6, 2, measure), ['a-b-', 'ccccc…']);
  assert.deepEqual(nameLines('abcdefghij', 4, 2, measure), ['abcd', 'efg…']);
  assert.deepEqual(nameLines('one-two', 5, 1, measure), ['one-…']);
  assert.deepEqual(nameLines('two words', 5, 2, measure), ['two', 'words']);
  assert.deepEqual(nameLines('', 5, 2, measure), []);
});

test('short words are set larger, in the height the plan already allows', () => {
  const plan = { size: 20, most: 5, width: 300 };
  const fits = (limit) => (size) => size <= limit;
  assert.equal(roomiest(plan, fits(999)), 33); // three lines in the height of five
  assert.equal(roomiest(plan, fits(27)), 27);
  assert.equal(roomiest(plan, fits(5)), 20); // never smaller than planned
  assert.equal(roomiest({ size: 14, most: 3, width: 100 }, fits(999)), 14);
});

test('the waiting time is said in full, and alone when the phrase has no room', () => {
  const fits = (limit) => (size, text) => size * text.length <= limit;
  assert.deepEqual(waitText('tap', '1 h 39 min', 14, fits(9999)), { text: 'needs you for 1 h 39 min', size: 14 });
  assert.deepEqual(waitText('unsure', '14 h', 14, fits(9999)), { text: 'still waiting? 14 h', size: 14 });
  assert.deepEqual(waitText('tap', '1 h 39 min', 14, fits(24 * 12)), { text: 'needs you for 1 h 39 min', size: 12 });
  assert.deepEqual(waitText('tap', '1 h 39 min', 14, fits(24 * 12 - 1)), { text: '1 h 39 min', size: 14 });
  assert.deepEqual(waitText('tap', '1 h 39 min', 14, fits(50)), { text: '1 h 39 min', size: 5 }); // small, never cut
});

test('when a waiting cell is too low, the need goes first, then the name, and never the time', () => {
  const words = { mood: 'tap', name: 'docs', needs: 'Bash: git', time: '1 h 39 min' };
  const plan = { size: 14, most: 3, width: 300 };
  const said = (room, whole, x = {}) =>
    waitingWords({ ...plan, room, whole }, { ...words, ...x }, (size, _bold, text) => size * text.length * 0.5);
  const parts = (lines) => lines.map((l) => l.part);
  const tall = (lines) => lines.reduce((sum, l) => sum + l.size * 1.2, 0);
  assert.deepEqual(parts(said(60, 70)), ['name', 'needs', 'wait']);
  assert.deepEqual(parts(said(50, 60)), ['name', 'wait']);
  const small = said(30, 40);
  assert.deepEqual(parts(small), ['name', 'wait']);
  assert.ok(small[0].size < 14 && small[1].size === 14);
  assert.deepEqual(parts(said(20, 30)), ['wait']);
  assert.deepEqual(said(0, 12).map((l) => [l.part, l.size]), [['wait', 10]]);
  for (let whole = 4; whole < 90; whole++) {
    const lines = said(Math.max(0, whole - 14), whole);
    assert.equal(lines.at(-1).part, 'wait');
    assert.ok(tall(lines) <= whole, `${whole}: ${tall(lines)}`);
  }
  assert.deepEqual(parts(said(60, 70, { needs: '' })), ['name', 'wait']);
});

test('a session keeps its looks, and sessions differ', () => {
  assert.deepEqual(look('session-1'), look('session-1'));
  const seen = new Set(Array.from({ length: 60 }, (_, i) => JSON.stringify(look(`s${i}`))));
  assert.ok(seen.size > 12, String(seen.size));
  for (const part of ['tail', 'pattern', 'fin', 'shade']) {
    const count = {};
    for (let i = 0; i < 400; i++) count[look(`s${i}`)[part]] = (count[look(`s${i}`)[part]] ?? 0) + 1;
    assert.ok(Object.keys(count).length >= 3 && Math.max(...Object.values(count)) < 200, `${part} ${JSON.stringify(count)}`);
  }
  assert.ok(look('') && look('🐟'));
});

const file = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url));

test('the home screen launch opens the page full screen, with nothing secret in the address', () => {
  const manifest = JSON.parse(file('manifest.webmanifest'));
  assert.equal(manifest.display, 'fullscreen');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  for (const { src, sizes, type } of manifest.icons.filter((i) => i.type === 'image/png')) {
    const png = file(src);
    assert.equal(type, 'image/png');
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes);
  }
  assert.ok(['192x192', '512x512'].every((s) => manifest.icons.some((i) => i.sizes === s)));
});

test('the page allows its own files only', () => {
  const html = file('index.html').toString();
  const policy = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /manifest-src 'self'/);
  assert.doesNotMatch(policy, /https?:|\*|unsafe-eval|script-src[^;]*unsafe/);
  for (const name of ['index.html', 'tank.js', 'art.js', 'sound.js', 'scene.js']) {
    assert.doesNotMatch(file(name).toString(), /innerHTML|insertAdjacentHTML|document\.write/, name);
  }
});
