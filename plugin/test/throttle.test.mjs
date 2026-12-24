import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../hooks/lib/throttle.mjs';

const r = (state, tool, agent) => ({ state, tool, agent });
// A report that carries a needs line, as map.mjs builds it.
const n = (state, tool, agent, needs = `${tool}: x`) => ({ state, tool, agent, needs });

// Runs events in order, each with its own time and input hash.
const after = (...events) =>
  events.reduce((mem, [report, event, now = 0, hash]) => decide(mem, report, event, now, hash).next, null);
const asked = (tool, hash, agent, now = 0) => [n('needs_you', tool, agent), 'PermissionRequest', now, hash];

test('heartbeat throttled, change sent at once', () => {
  let m = decide(null, r('working'), 'UserPromptSubmit', 0).next;
  assert.equal(decide(m, r('working', 'Read'), 'PostToolUse', 59_000).send, false);
  assert.equal(decide(m, r('working', 'Read'), 'PostToolUse', 61_000).send, true);
  assert.equal(decide(m, r('your_turn'), 'Stop', 1_000).send, true);
});
test('finishing the awaited tool is never throttled', () => {
  let m = decide(null, r('needs_you', 'Bash'), 'PermissionRequest', 0).next;
  m = decide(m, r('working', 'Read'), 'PostToolUse', 1_000).next;       // parallel tool
  assert.equal(decide(m, r('working', 'Bash'), 'PostToolUse', 2_000).send, true);
});

test('a throttled heartbeat does not push the next one back', () => {
  let m = after([r('working'), 'UserPromptSubmit', 0]);
  m = decide(m, r('working', 'Read'), 'PostToolUse', 50_000).next;
  assert.equal(decide(m, r('working', 'Read'), 'PostToolUse', 60_000).send, true);
});
test('a clock that went back does not silence heartbeats', () => {
  const m = after([r('working'), 'UserPromptSubmit', 600_000]);
  assert.equal(decide(m, r('working', 'Read'), 'PostToolUse', 1_000).send, true);
});
test('only tool completions are heartbeats', () => {
  const m = after([r('working'), 'UserPromptSubmit', 0]);
  for (const [report, event] of [
    [r('working'), 'UserPromptSubmit'],
    [r('working'), 'Stop'],
    [r('working', 'notification'), 'UserPromptSubmit'],
    [n('needs_you', 'Bash'), 'PermissionRequest'],
    [n('working', 'Elicitation'), 'ElicitationResult'],
  ])
    assert.equal(decide(m, report, event, 1_000).send, true, event);
});

test('the awaited call keeps its line; another call of the tool loses it', () => {
  const m = after(asked('Bash', 'push'), [r('working', 'Read'), 'PostToolUse', 1, 'r']);
  for (const event of ['PostToolUse', 'PostToolUseFailure']) {
    const other = decide(m, n('working', 'Bash'), event, 2_000, 'status');
    assert.ok(!('needs' in other.report), event);
    assert.equal(other.send, false);
    assert.equal(other.next.waiting.length, 1);
    const done = decide(m, n('working', 'Bash'), event, 2_000, 'push');
    assert.equal(done.report.needs, 'Bash: x');
    assert.equal(done.send, true);
    assert.equal(done.next.waiting.length, 0);
  }
});
test('a call is answered by its own tool and agent only, and once', () => {
  const m = after(asked('Bash', 'h', 'a1'));
  for (const [tool, agent] of [['Bash', undefined], ['Bash', 'a2'], ['Read', 'a1']])
    assert.ok(!('needs' in decide(m, n('working', tool, agent), 'PostToolUse', 1, 'h').report));
  const once = decide(m, n('working', 'Bash', 'a1'), 'PostToolUse', 1, 'h');
  assert.ok('needs' in once.report);
  assert.ok(!('needs' in decide(once.next, n('working', 'Bash', 'a1'), 'PostToolUse', 2, 'h').report));
});
test('two waits on the same call are answered one each', () => {
  let m = after(asked('Bash', 'h'), asked('Bash', 'h'));
  for (const left of [1, 0]) {
    const done = decide(m, n('working', 'Bash'), 'PostToolUse', 1, 'h');
    assert.ok('needs' in done.report);
    assert.equal(done.next.waiting.length, left);
    m = done.next;
  }
});
test('with no memory a completion carries no line', () => {
  const done = decide(null, n('working', 'Bash'), 'PostToolUse', 0, 'h');
  assert.ok(!('needs' in done.report));
  assert.equal(done.send, true);
});
// Their input changes once answered, so it is not compared (R20).
test('an answered question or plan is always sent with its line', () => {
  for (const tool of ['AskUserQuestion', 'ExitPlanMode']) {
    const m = after(asked(tool, 'asked'), [r('working', 'Read'), 'PostToolUse', 1, 'r']);
    assert.equal(m.waiting.length, 0);
    for (const prev of [null, m]) {
      const done = decide(prev, n('working', tool), 'PostToolUse', 2, 'answered');
      assert.equal(done.report.needs, `${tool}: x`);
      assert.equal(done.send, true);
    }
  }
});
test('a connector answer is passed through, and records no call', () => {
  const m = after([n('needs_you', 'Elicitation'), 'Elicitation', 0, 'h']);
  assert.equal(m.waiting.length, 0);
  const done = decide(m, n('working', 'Elicitation'), 'ElicitationResult', 1, 'other');
  assert.equal(done.report.needs, 'Elicitation: x');
  assert.equal(done.send, true);
});

// Waits are forgotten exactly when the relay forgets them: one kept longer could
// answer a later prompt on behalf of a call that did not wait.
test('the end of the turn or session forgets every wait', () => {
  for (const [report, event] of [[r('your_turn'), 'Stop'], [r('your_turn'), 'Interrupt'], [r('gone'), 'SessionEnd']]) {
    const m = after(asked('Bash', 'h'), asked('Read', 'h', 'a1'));
    assert.equal(decide(m, report, event, 1).next.waiting.length, 0, event);
  }
});
test('a new prompt or an API error forgets main-agent waits only', () => {
  for (const [report, event] of [
    [r('working'), 'UserPromptSubmit'],
    [r('working'), 'Stop'], // background tasks still running
    [r('sick'), 'StopFailure'],
  ]) {
    const m = after(asked('Bash', 'h'), asked('Read', 'h', 'a1'));
    assert.deepEqual(decide(m, report, event, 1).next.waiting.map((w) => w.agent), ['a1'], event);
  }
});
test('a harness prompt, a heartbeat and a subagent report forget nothing', () => {
  const m = after(asked('Bash', 'h'));
  for (const [report, event] of [
    [r('working', 'notification'), 'UserPromptSubmit'],
    [r('working', 'Read'), 'PostToolUse'],
    [r('working', undefined, 'a1'), 'UserPromptSubmit'],
  ])
    assert.equal(decide(m, report, event, 100_000, 'x').next.waiting.length, 1, event);
});
test('an ending that was sent before the prompt leaves it, unless the clock stepped', () => {
  const m = after(asked('Bash', 'h', undefined, 5_000));
  assert.equal(decide(m, r('your_turn'), 'Stop', 4_000).next.waiting.length, 1);
  assert.ok(!('needs' in decide(m, n('working', 'Bash'), 'PostToolUse', 4_000, 'h').report));
  const later = after(asked('Bash', 'h', undefined, 600_000));
  assert.equal(decide(later, r('your_turn'), 'Stop', 1_000).next.waiting.length, 0);
});
test('the arguments are left as they were', () => {
  const m = after(asked('Bash', 'h'));
  const before = structuredClone(m);
  const report = n('working', 'Bash');
  decide(m, report, 'PostToolUse', 1, 'other');
  decide(m, report, 'PostToolUse', 1, 'h');
  decide(m, r('your_turn'), 'Stop', 1);
  assert.deepEqual(m, before);
  assert.equal(report.needs, 'Bash: x');
});
