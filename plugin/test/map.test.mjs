import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapEvent } from '../hooks/lib/map.mjs';

const ev = (e, extra = {}) => mapEvent({ hook_event_name: e, session_id: 's1', ...extra }, {}, 1000, 'repo');
const cloud = { CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_AB' };
const stop = { hook_event_name: 'Stop', session_id: 's1' };

test('states', () => {
  assert.equal(ev('UserPromptSubmit').state, 'working');
  assert.equal(ev('PostToolUse', { tool_name: 'Read' }).state, 'working');
  assert.equal(ev('PostToolUseFailure', { tool_name: 'Read' }).state, 'working');
  assert.equal(ev('Stop').state, 'your_turn');
  assert.equal(ev('Stop', { background_tasks: [] }).state, 'your_turn');
  assert.equal(ev('Stop', { background_tasks: [{}] }).state, 'working');
  assert.equal(ev('StopFailure').state, 'sick');
  assert.equal(ev('Interrupt').state, 'your_turn');
  assert.equal(ev('SessionEnd').state, 'gone');
  for (const source of ['startup', 'resume', 'clear'])
    assert.equal(ev('SessionStart', { source }).state, 'your_turn');
});
test('compaction does not reset state', () => assert.equal(ev('SessionStart', { source: 'compact' }), null));
test('the whole report', () => {
  assert.deepEqual(ev('Stop'), { v: 1, id: 's1', source: 'pc', label: 'repo', state: 'your_turn', at: 1000 });
  assert.deepEqual(
    mapEvent(
      {
        hook_event_name: 'PermissionRequest', session_id: 's1', session_title: 'Fix the tank',
        tool_name: 'Bash', tool_input: { command: 'git push hunter2' }, agent_id: 'a1',
      },
      cloud, 5, 'repo',
    ),
    {
      v: 1, id: 's1', source: 'cloud', label: 'repo', title: 'Fix the tank', state: 'needs_you', at: 5,
      needs: 'Bash: git', tool: 'Bash', agent: 'a1', cloudRef: 'session_AB',
    },
  );
});

test('a permission prompt for an ordinary tool needs you', () => {
  const r = ev('PermissionRequest', { tool_name: 'Edit', tool_input: { file_path: '/a/app.ts' } });
  assert.equal(r.state, 'needs_you');
  assert.equal(r.needs, 'Edit: app.ts');
  assert.equal(r.tool, 'Edit');
});
test('tool_name becomes tool and agent_id becomes agent', () => {
  for (const e of ['PermissionRequest', 'PostToolUse', 'PostToolUseFailure']) {
    const r = ev(e, { tool_name: 'Read', agent_id: 'a1' });
    assert.equal(r.tool, 'Read');
    assert.equal(r.agent, 'a1');
  }
});
test('a completion carries the same line as its prompt', () => {
  for (const [tool, input] of [
    ['Bash', { command: 'git push' }],
    ['Read', { file_path: '/a/b' }],
    ['mcp__github__create_issue', {}],
  ]) {
    const extra = { tool_name: tool, tool_input: input };
    for (const e of ['PostToolUse', 'PostToolUseFailure'])
      assert.equal(ev(e, extra).needs, ev('PermissionRequest', extra).needs);
  }
});
// Answering changes the input, so these two lines must not depend on it (R20).
test('an answered question or plan carries the same line, though its input differs', () => {
  for (const [tool, line, asked, answered] of [
    ['AskUserQuestion', 'has a question', { questions: ['a'] }, { questions: ['a'], answers: { a: 'hunter2' } }],
    ['ExitPlanMode', 'plan to approve', { plan: 'a' }, { plan: 'hunter2', filePath: '/a/hunter2.md' }],
  ]) {
    assert.equal(ev('PermissionRequest', { tool_name: tool, tool_input: asked }).needs, line);
    for (const e of ['PostToolUse', 'PostToolUseFailure'])
      assert.equal(ev(e, { tool_name: tool, tool_input: answered }).needs, line);
  }
});
test('questions and plans carry no text', () => {
  for (const [tool, line] of [['AskUserQuestion', 'has a question'], ['ExitPlanMode', 'plan to approve']])
    for (const e of ['PreToolUse', 'PermissionRequest']) {
      const r = ev(e, { tool_name: tool, tool_input: { plan: 'hunter2' } });
      assert.equal(r.state, 'needs_you');
      assert.equal(r.needs, line);
      assert.ok(!JSON.stringify(r).includes('hunter2'));
    }
});
test('other PreToolUse is ignored', () => assert.equal(ev('PreToolUse', { tool_name: 'Read' }), null));

// The relay reads `working` with no tool and no agent as a new prompt, which ends waits.
test('a completion with no usable tool name is dropped', () => {
  for (const tool_name of [undefined, null, '', 7, {}])
    for (const e of ['PostToolUse', 'PostToolUseFailure']) assert.equal(ev(e, { tool_name }), null);
});
test('a prompt with no usable tool name still needs you', () => {
  const r = ev('PermissionRequest', { tool_name: 7 });
  assert.equal(r.state, 'needs_you');
  assert.ok(!('tool' in r) && !('needs' in r));
});

test('a harness prompt is not the person', () => {
  for (const prompt of [
    '<task-notification>\nhunter2',
    '<agent-message from="x">hunter2',
    '[SYSTEM NOTIFICATION - hunter2',
    '<wake reason="external-event">hunter2',
    '<webhook-payload>hunter2',
    '<child-session-event>hunter2',
    '<cross-session-message from="x">hunter2',
  ]) {
    const r = ev('UserPromptSubmit', { prompt });
    assert.equal(r.state, 'working');
    assert.equal(r.tool, 'notification');
    assert.ok(!JSON.stringify(r).includes('hunter2'));
  }
});
test('a typed prompt has no tool', () => {
  for (const prompt of ['hunter2', 'see <task-notification>', '', undefined, 7, {}]) {
    const r = ev('UserPromptSubmit', { prompt });
    assert.equal(r.state, 'working');
    assert.ok(!('tool' in r));
  }
});

test('cloud link ref', () => assert.equal(mapEvent(stop, cloud, 1, 'r').cloudRef, 'session_AB'));
test('a session id that already has the link prefix is kept', () =>
  assert.equal(mapEvent(stop, { ...cloud, CLAUDE_CODE_REMOTE_SESSION_ID: 'session_AB' }, 1, 'r').cloudRef, 'session_AB'));
test('a ref the relay would reject is left out, not the report', () => {
  for (const id of ['cse_a b', 'cse_' + 'x'.repeat(200), 'cse_']) {
    const r = mapEvent(stop, { ...cloud, CLAUDE_CODE_REMOTE_SESSION_ID: id }, 1, 'r');
    assert.equal(r.state, 'your_turn');
    assert.ok(!('cloudRef' in r));
  }
});
test('a cloud session with no remote id is the warm-up and is ignored', () => {
  for (const e of ['SessionStart', 'SessionEnd', 'PermissionRequest']) {
    const input = { hook_event_name: e, session_id: 's1', tool_name: 'Bash' };
    assert.equal(mapEvent(input, { CLAUDE_CODE_REMOTE: 'true' }, 1, 'r'), null);
  }
});
test('a PC session has no link, whatever the remote id says', () => {
  const r = mapEvent(stop, { CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_AB' }, 1, 'r');
  assert.equal(r.source, 'pc');
  assert.ok(!('cloudRef' in r));
});

test('no content leaves', () => {
  const content = {
    prompt: 'hunter2', cwd: '/home/hunter2', transcript_path: '/home/hunter2/t.jsonl',
    last_assistant_message: 'hunter2', error: 'hunter2', tool_response: 'hunter2', message: 'hunter2',
    background_tasks: [{ description: 'hunter2' }],
    tool_name: 'Bash', tool_input: { command: 'TOKEN=hunter2 curl hunter2', description: 'hunter2' },
  };
  for (const e of [
    'SessionStart', 'UserPromptSubmit', 'PermissionRequest', 'PostToolUse', 'PostToolUseFailure',
    'Stop', 'StopFailure', 'Interrupt', 'SessionEnd',
  ])
    assert.ok(!JSON.stringify(ev(e, content)).includes('hunter2'), e);
});
test('events that say nothing about the state are ignored', () => {
  for (const e of ['Notification', 'SubagentStart', 'SubagentStop', 'PreCompact', 'constructor', undefined, 7])
    assert.equal(ev(e), null);
});
test('never throws on bad input', () => {
  for (const input of [undefined, null, 7, 'x', [], {}, { hook_event_name: 'Stop' }, { hook_event_name: 'Stop', session_id: 7 }])
    assert.equal(mapEvent(input, {}, 1, 'r'), null);
  assert.equal(mapEvent(stop, undefined, 1, 'r').source, 'pc');
  const r = ev('PermissionRequest', { tool_name: 'Bash', tool_input: null, agent_id: 7, session_title: {} });
  assert.equal(r.needs, 'Bash');
  assert.ok(!('agent' in r) && !('title' in r));
});

// The relay removes a wait only when tool, agent and needs all match.
test('a connector asking for input needs you until it is answered', () => {
  for (const extra of [{}, { agent_id: 'a1' }]) {
    const asked = ev('Elicitation', extra);
    const answered = ev('ElicitationResult', extra);
    assert.equal(asked.state, 'needs_you');
    assert.equal(answered.state, 'working');
    for (const r of [asked, answered]) {
      assert.equal(r.tool, 'Elicitation');
      assert.equal(r.needs, 'needs input');
      assert.equal(r.agent, extra.agent_id);
    }
  }
});
test('nothing from a connector request or its answer leaves', () => {
  const content = {
    message: 'hunter2', url: 'https://hunter2', mcp_server_name: 'hunter2', requested_schema: { hunter2: 1 },
    content: { password: 'hunter2' }, action: 'hunter2', elicitation_id: 'hunter2', mode: 'hunter2',
    tool_name: 'hunter2',
  };
  for (const e of ['Elicitation', 'ElicitationResult'])
    assert.deepEqual(ev(e, content), {
      v: 1, id: 's1', source: 'pc', label: 'repo', state: e === 'Elicitation' ? 'needs_you' : 'working', at: 1000,
      needs: 'needs input', tool: 'Elicitation',
    });
});
