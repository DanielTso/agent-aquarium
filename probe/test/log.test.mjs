import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, existsSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarise } from '../hooks/log.mjs';

const HOOKS_DIR = fileURLToPath(new URL('../hooks', import.meta.url));
const SCRIPT = join(HOOKS_DIR, 'log.mjs');

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'probe-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Runs the hook as Claude Code does, with the temp directory redirected.
function runHook(stdin, dir, script = SCRIPT) {
  return spawnSync(process.execPath, [script], {
    input: stdin,
    encoding: 'utf8',
    env: { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir },
  });
}

function assertSilent(result) {
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
}

const logPath = (dir) => join(dir, 'aquarium-probe.jsonl');

test('summary names fields and never copies content', () => {
  const out = summarise({ hook_event_name: 'PermissionRequest', tool_name: 'Bash',
    tool_input: { command: 'echo hunter2' }, prompt: 'hunter2', session_id: 's1' }, {});
  assert.equal(out.event, 'PermissionRequest');
  assert.equal(out.tool, 'Bash');
  assert.ok(out.fields.includes('tool_input'));
  assert.ok(!JSON.stringify(out).includes('hunter2'));
});

test('summary records the facts the findings need', () => {
  const out = summarise({ hook_event_name: 'Stop', agent_id: 'a1', source: 'resume', reason: 'other',
    notification_type: 'permission_prompt', background_tasks: [{ id: 'b1' }, { id: 'b2' }],
    context_window: { context_window_size: 200000, used_percentage: 12.5, current_usage: { input_tokens: 3 } } },
  { CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_secret', CLAUDE_CODE_ENTRYPOINT: 'cli' });
  assert.ok(!Number.isNaN(Date.parse(out.time)));
  assert.equal(out.hasAgentId, true);
  assert.equal(out.source, 'resume');
  assert.equal(out.reason, 'other');
  assert.equal(out.notification_type, 'permission_prompt');
  assert.equal(out.backgroundTasks, 2);
  assert.deepEqual(out.context_window,
    { context_window_size: 200000, used_percentage: 12.5, current_usage: { input_tokens: 3 } });
  assert.equal(out.remote, true);
  assert.equal(out.remoteSessionId, true);
  assert.equal(out.entrypoint, 'cli');
  assert.equal(out.platform, process.platform);
  assert.ok(!JSON.stringify(out).includes('cse_secret'));
});

test('summary of a bare event leaves absent facts out', () => {
  const out = JSON.parse(JSON.stringify(summarise({ hook_event_name: 'Interrupt' }, {})));
  assert.deepEqual(Object.keys(out).sort(),
    ['event', 'fields', 'hasAgentId', 'platform', 'remote', 'remoteSessionId', 'time']);
  assert.equal(out.hasAgentId, false);
  assert.equal(out.remote, false);
  assert.equal(out.remoteSessionId, false);
});

test('free text in a normally short field is not copied', () => {
  const out = summarise({ hook_event_name: 'PermissionDenied', reason: 'it would print hunter2',
    source: 'say hunter2', context_window: { note: 'hunter2' } }, {});
  assert.ok(!JSON.stringify(out).includes('hunter2'));
  assert.equal(out.reason, '(not copied)');
});

test('summary tells sessions apart by a short safe prefix of the id', () => {
  assert.equal(summarise({ session_id: '0f8c2a91-77aa-4c1e-9d2b-000000000000' }, {}).session, '0f8c2a91');
  assert.equal(summarise({ session_id: 's 1/../2' }, {}).session, 's12');
  for (const session_id of [undefined, 42, '', '../..']) {
    assert.equal(summarise({ session_id }, {}).session, undefined);
  }
});

test('summary records whether a failure was an interrupt, and a named error only', () => {
  const api = summarise({ hook_event_name: 'StopFailure', error: 'rate_limit' }, {});
  assert.equal(api.error, 'rate_limit');
  assert.equal(api.is_interrupt, undefined);
  const tool = summarise({ hook_event_name: 'PostToolUseFailure', is_interrupt: true,
    error: 'command said hunter2' }, {});
  assert.equal(tool.is_interrupt, true);
  assert.equal(tool.error, '(not copied)');
  assert.ok(!JSON.stringify(tool).includes('hunter2'));
  assert.equal(summarise({ is_interrupt: false }, {}).is_interrupt, false);
  assert.equal(summarise({ is_interrupt: 'hunter2' }, {}).is_interrupt, undefined);
});

test('usage key names come from the last transcript entry that has them', (t) => {
  const dir = scratch(t);
  const transcript = join(dir, 't.jsonl');
  writeFileSync(transcript, [
    JSON.stringify({ message: { usage: { old_key: 1 } } }),
    JSON.stringify({ message: { content: 'hunter2', usage: { input_tokens: 7, output_tokens: 9 } } }),
    JSON.stringify({ message: { content: 'hunter2' } }),
    '{"half written',
    '',
  ].join('\n'));
  const out = summarise({ transcript_path: transcript }, {});
  assert.deepEqual(out.usageKeys, ['input_tokens', 'output_tokens']);
  assert.ok(!JSON.stringify(out).includes('hunter2'));
  assert.equal(summarise({ transcript_path: join(dir, 'missing') }, {}).usageKeys, undefined);
});

test('only the last 64 KB of the transcript is read', (t) => {
  const transcript = join(scratch(t), 't.jsonl');
  const entry = (key) => `${JSON.stringify({ message: { usage: { [key]: 1 } } })}\n`;
  const filler = `${JSON.stringify({ message: { content: 'x'.repeat(70 * 1024) } })}\n`;
  writeFileSync(transcript, entry('old_key') + filler);
  assert.equal(summarise({ transcript_path: transcript }, {}).usageKeys, undefined);
  writeFileSync(transcript, filler + entry('new_key'));
  assert.deepEqual(summarise({ transcript_path: transcript }, {}).usageKeys, ['new_key']);
});

test('the hook appends one line per event and says nothing', (t) => {
  const dir = scratch(t);
  assertSilent(runHook(JSON.stringify({ hook_event_name: 'SessionStart', prompt: 'hunter2' }), dir));
  assertSilent(runHook(JSON.stringify({ hook_event_name: 'Stop' }), dir));
  const text = readFileSync(logPath(dir), 'utf8');
  assert.ok(!text.includes('hunter2'));
  assert.deepEqual(text.trimEnd().split('\n').map((line) => JSON.parse(line).event), ['SessionStart', 'Stop']);
});

test('input that is not a JSON object is ignored silently', (t) => {
  const dir = scratch(t);
  for (const input of ['not json', '', '{"cut off', 'null']) {
    assertSilent(runHook(input, dir));
  }
  assert.ok(!existsSync(logPath(dir)));
});

test('a log that cannot be written is ignored silently', (t) => {
  const dir = scratch(t);
  mkdirSync(logPath(dir));
  assertSilent(runHook('{"hook_event_name":"Stop"}', dir));
});

test('the hook still runs when reached through a linked folder', { skip: process.platform === 'win32' }, (t) => {
  const dir = scratch(t);
  symlinkSync(HOOKS_DIR, join(dir, 'linked'));
  assertSilent(runHook('{"hook_event_name":"Stop"}', dir, join(dir, 'linked', 'log.mjs')));
  assert.ok(existsSync(logPath(dir)));
});

test('hooks.json registers every probed event', () => {
  const { hooks } = JSON.parse(readFileSync(join(HOOKS_DIR, 'hooks.json'), 'utf8'));
  assert.deepEqual(Object.keys(hooks).sort(), [
    'Elicitation', 'Interrupt', 'Notification', 'PermissionDenied', 'PermissionRequest', 'PostToolUse',
    'PostToolUseFailure', 'PreToolUse', 'SessionEnd', 'SessionStart', 'Stop', 'StopFailure',
    'SubagentStart', 'SubagentStop', 'UserPromptSubmit',
  ]);
  for (const [event, groups] of Object.entries(hooks)) {
    const expected = { type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/log.mjs"', timeout: 10 };
    if (event !== 'SessionEnd') expected.async = true;
    assert.deepEqual(groups, [{ hooks: [expected] }], event);
  }
});
