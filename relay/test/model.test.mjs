import assert from 'node:assert/strict';
import { test } from 'node:test';
import { duration, layout, linkFor, notice, retryDelay, view, wrap } from '../public/model.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = 1_000_000_000;

const fish = (id, x = {}) => ({ v: 1, id, source: 'cloud', label: id, state: 'working', at: 1, since: NOW, seen: NOW, ...x });
const waiting = (id, x = {}) => fish(id, { state: 'needs_you', needs: 'Bash: git', ...x });
const moods = (list, now = NOW) => view(list, now, {}).map((f) => f.mood);
const ids = (list) => list.map((f) => f.id);

test('a working fish swims until it has had no news for more than 15 minutes', () => {
  assert.deepEqual(moods([fish('a', { seen: NOW - 900_000 })]), ['swim']);
  assert.deepEqual(moods([fish('a', { seen: NOW - 900_001 })]), ['quiet']);
});

test('only working fish go quiet', () => {
  const old = { seen: NOW - HOUR, since: NOW - HOUR };
  assert.deepEqual(moods([fish('a', { state: 'your_turn', ...old })]), ['float']);
  assert.deepEqual(moods([fish('a', { state: 'sick', ...old })]), ['sick']);
});

test('a waiting fish taps, and after 12 hours without news is unsure but still drawn', () => {
  assert.deepEqual(moods([waiting('a', { seen: NOW - 12 * HOUR })]), ['tap']);
  assert.deepEqual(moods([waiting('a', { seen: NOW - 12 * HOUR - 1 })]), ['unsure']);
});

test('a long wait with recent news still taps', () => {
  assert.deepEqual(moods([waiting('a', { since: NOW - 20 * HOUR })]), ['tap']);
});

test('waiting fish are in front, the longest-waiting last', () => {
  const list = [
    waiting('new', { since: NOW - MIN, seen: NOW - 10 * MIN }),
    fish('w'),
    waiting('oldest', { since: NOW - HOUR }),
    fish('t', { state: 'your_turn' }),
    waiting('middle', { since: NOW - 5 * MIN }),
  ];
  assert.deepEqual(ids(view(list, NOW, {})), ['w', 't', 'new', 'middle', 'oldest']);
});

test('a released fish is hidden until there is newer news of it', () => {
  const list = [waiting('a', { seen: 500 }), fish('b', { seen: 500 })];
  assert.deepEqual(ids(view(list, NOW, { a: 500 })), ['b']);
  assert.deepEqual(ids(view([waiting('a', { seen: 501 })], NOW, { a: 500 })), ['a']);
});

test('a fish that has left is not drawn', () => {
  assert.deepEqual(view([fish('a', { state: 'gone' })], NOW, {}), []);
});

test('the view keeps every field of the fish', () => {
  const given = waiting('a', { context: 40 });
  assert.deepEqual(view([given], NOW, {}), [{ ...given, mood: 'tap' }]);
});

test('the session link is built only from a well formed cloudRef', () => {
  assert.equal(linkFor({ cloudRef: 'session_01Ab-c_9' }), 'https://claude.ai/code/session_01Ab-c_9');
  for (const cloudRef of [
    undefined,
    '',
    'session_',
    'javascript:alert(1)',
    'session_a/../../settings',
    'session_a?x=1',
    'session_a#b',
    'session_a\n',
    'xsession_a',
    ['session_a'],
  ]) {
    assert.equal(linkFor({ cloudRef }), null, String(cloudRef));
  }
});

test('reconnecting backs off, up to a minute', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(retryDelay), [1000, 2000, 4000, 8000, 16000, 32000]);
  assert.equal(retryDelay(6), 60_000);
  assert.equal(retryDelay(5000), 60_000);
});

test('the notice tells a missing key, a bad link and a lost relay apart', () => {
  const ok = { hasKey: true, connected: true, failed: false, quietMs: 30_000 };
  assert.equal(notice(ok), null);
  assert.match(notice({ ...ok, quietMs: 30_001 }), /lost the relay/i);
  assert.doesNotMatch(notice({ ...ok, quietMs: 30_001 }), /pairing/i);
  assert.match(notice({ ...ok, hasKey: false }), /no key.*pairing link/i);
  const never = { ...ok, connected: false, quietMs: 0 };
  assert.equal(notice(never), null); // still trying for the first time
  assert.match(notice({ ...never, failed: true }), /pairing link may be wrong/i);
  assert.match(notice({ ...never, quietMs: 30_001 }), /pairing link may be wrong/i);
});

test('a dropped connection is not announced before 30 seconds of silence', () => {
  assert.equal(notice({ hasKey: true, connected: true, failed: true, quietMs: 12_000 }), null);
});

test('durations are short enough to read at a distance', () => {
  assert.equal(duration(-5000), 'under a minute');
  assert.equal(duration(59_999), 'under a minute');
  assert.equal(duration(MIN), '1 min');
  assert.equal(duration(59 * MIN), '59 min');
  assert.equal(duration(HOUR), '1 h');
  assert.equal(duration(2 * HOUR + 5 * MIN), '2 h 5 min');
  assert.equal(duration(24 * HOUR), '1 d');
  assert.equal(duration(51 * HOUR), '2 d 3 h');
});

const overlap = (a, b) =>
  a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;
const area = (c) => c.w * c.h;

// `n` fish of which `w` wait, as view() would order them.
const school = (n, w) =>
  view(
    Array.from({ length: n }, (_, i) => (i < w ? waiting(`w${i}`, { since: NOW - (i + 1) * MIN }) : fish(`f${i}`))),
    NOW,
    {},
  );

test('an empty tank has no cells', () => {
  assert.deepEqual(layout([], 1280, 800), []);
});

for (const [width, height] of [
  [1280, 800],
  [800, 1280],
  [920, 700],
]) {
  test(`at ${width}x${height} no fish overlaps another or leaves the tank`, () => {
    for (const n of [1, 2, 3, 8, 40, 100]) {
      for (const w of new Set([0, 1, 2, Math.ceil(n / 2), n].filter((w) => w <= n))) {
        const shown = school(n, w);
        const cells = layout(shown, width, height);
        const at = `${n} fish, ${w} waiting`;
        assert.deepEqual(
          cells.map((c) => c.fish),
          shown,
          at,
        );
        for (const [i, c] of cells.entries()) {
          assert.ok(c.w > 0 && c.h > 0, at);
          assert.ok(c.x >= -0.01 && c.y >= -0.01, at);
          assert.ok(c.x + c.w <= width + 0.01 && c.y + c.h <= height + 0.01, at);
          for (const other of cells.slice(i + 1)) assert.ok(!overlap(c, other), `${at}: overlap`);
        }
      }
    }
  });
}

test('the longest-waiting fish has the largest cell, and waiting fish more room than the rest', () => {
  for (const [n, w] of [
    [2, 2],
    [8, 1],
    [8, 3],
    [40, 1],
    [40, 5],
    [40, 30],
  ]) {
    const cells = layout(school(n, w), 1280, 800);
    assert.equal(cells.length, n);
    const front = cells.at(-1);
    for (const c of cells.slice(0, -1)) assert.ok(area(front) > area(c), `${n}/${w}: front`);
    const calm = cells.filter((c) => c.fish.state !== 'needs_you');
    for (const c of cells.filter((c) => c.fish.state === 'needs_you')) {
      for (const other of calm) assert.ok(area(c) > area(other), `${n}/${w}: waiting`);
    }
  }
});

test('one waiting fish among forty gets a large part of the tank', () => {
  const front = layout(school(40, 1), 1280, 800).at(-1);
  assert.ok(front.w >= 640 && front.h >= 320, JSON.stringify([front.w, front.h]));
});

// One unit per character.
const measure = (s) => [...s].length;

test('text wraps at spaces and is cut with an ellipsis', () => {
  assert.deepEqual(wrap('short', 10, 2, measure), ['short']);
  assert.deepEqual(wrap('one two three', 7, 2, measure), ['one two', 'three']);
  assert.deepEqual(wrap('one two three four', 7, 2, measure), ['one two', 'three…']);
  assert.deepEqual(wrap('one two three', 7, 1, measure), ['one tw…']);
});

test('a long word is broken without splitting a character', () => {
  assert.deepEqual(wrap('abcdefghij', 4, 3, measure), ['abcd', 'efgh', 'ij']);
  assert.deepEqual(wrap('abcdefghij', 4, 2, measure), ['abcd', 'efg…']);
  assert.deepEqual(wrap('🐟🐠🐡🐙🦑', 2, 2, measure), ['🐟🐠', '🐡…']);
});

test('empty text takes no lines, and line breaks count as spaces', () => {
  assert.deepEqual(wrap('', 10, 2, measure), []);
  assert.deepEqual(wrap('a\nb\t c', 10, 2, measure), ['a b c']);
});
