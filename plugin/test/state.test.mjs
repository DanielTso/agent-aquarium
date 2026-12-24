import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { inputHash, loadMem, remember, saveWaits } from '../hooks/lib/state.mjs';

const root = mkdtempSync(join(tmpdir(), 'aquarium-state-'));
after(() => rmSync(root, { recursive: true, force: true }));
const fresh = () => mkdtempSync(join(root, 't-'));

const report = (state, tool, extra = {}) => ({ id: 's1', state, tool, needs: tool && `${tool}: x`, ...extra });
const ask = (dir, hash = 'h', tool = 'Bash') => remember(dir, report('needs_you', tool), 'PermissionRequest', 0, hash);
const complete = (dir, hash = 'h', now = 1) => remember(dir, report('working', 'Bash'), 'PostToolUse', now, hash);

test('a wait is kept from one hook to the next', () => {
  const dir = fresh();
  assert.equal(ask(dir).send, true);
  assert.equal(complete(dir, 'h').report.needs, 'Bash: x');
  assert.ok(!('needs' in complete(dir, 'h').report));
});
test('the throttle state is in aquarium-<id>.json, and holds no input', () => {
  const dir = fresh();
  ask(dir, inputHash({ command: 'hunter2' }));
  assert.equal(JSON.parse(readFileSync(join(dir, 'aquarium-s1.json'), 'utf8')).state, 'needs_you');
  const all = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => readFileSync(join(e.parentPath ?? e.path, e.name), 'utf8'));
  assert.ok(all.length >= 2);
  assert.ok(!all.join('').includes('hunter2'));
});
test('only safe characters of the session id reach the file name', () => {
  const dir = fresh();
  remember(dir, report('working', undefined, { id: '../a b/..\\c:1' }), 'UserPromptSubmit', 0);
  assert.deepEqual(readdirSync(dir), ['aquarium-abc1.json']);
});
test('an id with no safe character is not remembered', () => {
  const dir = fresh();
  const at = (state, event) => remember(dir, report(state, 'Bash', { id: '../..' }), event, 0, 'h');
  assert.equal(at('needs_you', 'PermissionRequest').send, true);
  assert.ok(!('needs' in at('working', 'PostToolUse').report));
  assert.deepEqual(readdirSync(dir), []);
});

// Hooks run in parallel, so one can hold memory another has since changed.
test('a stale save does not bring back an answered wait', () => {
  const dir = fresh();
  ask(dir);
  const stale = loadMem(dir, 's1');
  complete(dir);
  saveWaits(dir, 's1', stale, stale);
  assert.deepEqual(loadMem(dir, 's1').waiting, []);
});
test('a stale save does not lose a new wait', () => {
  const dir = fresh();
  complete(dir);
  const stale = loadMem(dir, 's1');
  ask(dir);
  saveWaits(dir, 's1', stale, stale);
  assert.equal(loadMem(dir, 's1').waiting.length, 1);
});
test('a wait two hooks both found is taken by one only', () => {
  const dir = fresh();
  ask(dir);
  const [first, second] = [loadMem(dir, 's1'), loadMem(dir, 's1')];
  const without = (mem) => ({ ...mem, waiting: [] });
  assert.deepEqual(saveWaits(dir, 's1', first, without(first)), []);
  assert.equal(saveWaits(dir, 's1', second, without(second)).length, 1);
});

test('a completion that loses the race for its wait carries no line', () => {
  const dir = fresh();
  ask(dir);
  remember(dir, report('working', 'Read'), 'PostToolUse', 1, 'r'); // last sent: working, at 1
  const stale = loadMem(dir, 's1');
  complete(dir, 'h', 2);
  const sent = readFileSync(join(dir, 'aquarium-s1.json'), 'utf8');
  let loads = 0;
  const loadStale = () => (loads++, stale);
  const late = remember(dir, report('working', 'Bash'), 'PostToolUse', 3, 'h', loadStale);
  assert.equal(loads, 1);
  assert.ok(!('needs' in late.report));
  assert.equal(late.send, false);
  // Nothing was sent, so nothing is recorded as sent.
  assert.equal(readFileSync(join(dir, 'aquarium-s1.json'), 'utf8'), sent);
});

test('lost or damaged memory gives no line, and sends', () => {
  for (const damage of [
    (dir) => rmSync(join(dir, 'aquarium-s1.waits'), { recursive: true }),
    (dir) => {
      for (const file of readdirSync(join(dir, 'aquarium-s1.waits')))
        writeFileSync(join(dir, 'aquarium-s1.waits', file), '{"tool":');
    },
  ]) {
    const dir = fresh();
    ask(dir);
    damage(dir);
    writeFileSync(join(dir, 'aquarium-s1.json'), 'not json');
    const done = complete(dir);
    assert.ok(!('needs' in done.report));
    assert.equal(done.send, true);
  }
});
test('a temp folder that cannot be written still sends, with no line', () => {
  const dir = join(fresh(), 'a-file');
  writeFileSync(dir, '');
  assert.equal(ask(dir).send, true);
  const done = complete(dir);
  assert.ok(!('needs' in done.report));
  assert.equal(done.send, true);
});
test('the end of a session leaves no files', () => {
  const dir = fresh();
  ask(dir);
  remember(dir, report('gone'), 'SessionEnd', 1);
  assert.deepEqual(readdirSync(dir), []);
  assert.ok(!existsSync(join(dir, 'aquarium-s1.json')));
});

test('the same input hashes the same whatever the order of its keys', () => {
  assert.equal(inputHash({ a: 1, b: { c: 2, d: [3] } }), inputHash({ b: { d: [3], c: 2 }, a: 1 }));
  assert.notEqual(inputHash({ command: 'git push' }), inputHash({ command: 'git status' }));
  assert.notEqual(inputHash({ a: [1, 2] }), inputHash({ a: [2, 1] }));
  assert.equal(typeof inputHash(undefined), 'string');
});
