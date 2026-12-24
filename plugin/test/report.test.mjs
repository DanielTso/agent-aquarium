import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { mapEvent } from '../hooks/lib/map.mjs';

const plugin = fileURLToPath(new URL('..', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'aquarium-report-'));
const servers = [];
after(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
  rmSync(root, { recursive: true, force: true });
});

const KEY = 'not-a-real-key';

// A relay stand-in: `answer` is a status, or null to never answer.
async function relay(answer = 204) {
  const requests = [];
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requests.push({ method: req.method, path: req.url, headers: req.headers, body });
      if (answer !== null) res.writeHead(answer).end();
    });
  });
  servers.push(server);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  // curl runs on its own, so a request can arrive after the hook has exited.
  const next = async (count = 1) => {
    for (let waited = 0; requests.length < count && waited < 5000; waited += 10) await sleep(10);
    assert.ok(requests.length >= count, `expected ${count} requests, got ${requests.length}`);
    return JSON.parse(requests[count - 1].body);
  };
  return { url, requests, next };
}

// A home, temp folder and project of its own, with or without a key file.
function machine({ key = true } = {}) {
  const home = mkdtempSync(join(root, 'home-'));
  const temp = join(home, 'tmp');
  const project = join(home, 'my-project');
  for (const dir of [temp, project, join(home, '.claude')]) mkdirSync(dir);
  if (key) writeFileSync(join(home, '.claude', 'aquarium-key'), `X-Aquarium-Key: ${KEY}\n`);
  return { home, temp, project };
}

// Nothing is inherited but the PATH: no proxy, and no sign of a cloud session.
const envFor = ({ home, temp }, url, extra) => ({
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: home,
  USERPROFILE: home,
  TMPDIR: temp,
  TEMP: temp,
  TMP: temp,
  ...(url === undefined ? {} : { AQUARIUM_RELAY_URL: url }),
  ...extra,
});

// Runs the hook and checks what every run must do: exit 0, print nothing, be quick.
async function hook(at, url, input, { env, script = join(plugin, 'hooks', 'report.mjs'), limit = 1000 } = {}) {
  const started = performance.now();
  const child = spawn(process.execPath, [script], { env: envFor(at, url, env) });
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  child.stderr.on('data', (chunk) => (err += chunk));
  child.stdin.on('error', () => {});
  child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
  const code = await new Promise((done) => child.on('close', done));
  assert.deepEqual({ code, out, err }, { code: 0, out: '', err: '' });
  const took = performance.now() - started;
  assert.ok(took < limit, `took ${Math.round(took)} ms`);
}

const event = (at, name, extra = {}) => ({ hook_event_name: name, session_id: 's1', cwd: at.project, ...extra });
const bash = (at, name, command, extra) => event(at, name, { tool_name: 'Bash', tool_input: { command }, ...extra });

test('one report: its fields, path and key header, and nothing else from the input', async () => {
  const at = machine();
  const server = await relay();
  await hook(at, server.url, bash(at, 'PermissionRequest', 'git push hunter2', {
    session_title: 'Fix the tank', agent_id: 'a1', prompt: 'hunter2', permission_mode: 'default',
  }));
  const report = await server.next();
  assert.deepEqual(Object.keys(report).sort(), [
    'agent', 'at', 'id', 'label', 'needs', 'source', 'state', 'title', 'tool', 'v',
  ]);
  assert.ok(Math.abs(report.at - Date.now()) < 10_000);
  assert.deepEqual({ ...report, at: 0 }, {
    v: 1, id: 's1', source: 'pc', label: 'my-project', title: 'Fix the tank', state: 'needs_you', at: 0,
    needs: 'Bash: git', tool: 'Bash', agent: 'a1',
  });
  const [request] = server.requests;
  assert.equal(request.method, 'POST');
  assert.equal(request.path, '/report');
  assert.equal(request.headers['content-type'], 'application/json');
  assert.equal(request.headers['x-aquarium-key'], KEY);
});

test('a cloud session sends no key of its own, and gives its link', async () => {
  const at = machine(); // the key file is there, and must not be used
  const server = await relay();
  const env = { CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_AB' };
  await hook(at, server.url, event(at, 'Stop'), { env });
  const report = await server.next();
  assert.equal(report.source, 'cloud');
  assert.equal(report.cloudRef, 'session_AB');
  assert.equal(server.requests[0].headers['x-aquarium-key'], undefined);
});

test('input that is not JSON, or not an event, does nothing', async () => {
  const at = machine();
  const server = await relay();
  for (const input of ['not json', '', 'null', '[]', '{"hook_event_name":"Stop"}'])
    await hook(at, server.url, input);
  await sleep(300);
  assert.equal(server.requests.length, 0);
});
test('with no relay address nothing happens', async () => {
  const at = machine();
  assert.equal(JSON.parse(readFileSync(join(plugin, 'config.json'), 'utf8')).relayUrl, '');
  await hook(at, undefined, event(at, 'Stop'));
  await hook(at, '', event(at, 'Stop'));
});
test('an address that is not http is not handed to curl', async () => {
  const at = machine();
  await hook(at, '--version', event(at, 'Stop'));
  await hook(at, 'file:///etc/hostname', event(at, 'Stop'));
});
test('a PC with no usable key makes no request', async () => {
  const server = await relay();
  const at = machine({ key: false });
  await hook(at, server.url, event(at, 'Stop'));
  writeFileSync(join(at.home, '.claude', 'aquarium-key'), '\n');
  await hook(at, server.url, event(at, 'Stop'));
  await sleep(700);
  assert.equal(server.requests.length, 0);
});
test('a relay that is down, silent or failing is not noticed', async () => {
  const at = machine();
  const gone = createServer();
  await new Promise((done) => gone.listen(0, '127.0.0.1', done));
  const { port } = gone.address();
  await new Promise((done) => gone.close(done));
  await hook(at, `http://127.0.0.1:${port}`, event(at, 'Stop'));
  for (const answer of [null, 500]) {
    const server = await relay(answer);
    await hook(at, server.url, event(at, 'Stop'));
    await server.next(); // it was sent
  }
});
test('a missing curl is not noticed', async () => {
  const at = machine();
  const server = await relay();
  await hook(at, server.url, event(at, 'Stop'), { env: { PATH: at.project } });
});
test('a temp folder that is not there is not noticed', async () => {
  const at = machine();
  const server = await relay();
  await hook({ ...at, temp: join(at.home, 'no', 'such') }, server.url, event(at, 'Stop'));
  assert.equal((await server.next()).state, 'your_turn');
});

test('the address comes from config.json, which may end in a slash', async () => {
  const at = machine();
  const server = await relay();
  const copy = join(at.home, 'plugin');
  cpSync(join(plugin, 'hooks'), join(copy, 'hooks'), { recursive: true });
  writeFileSync(join(copy, 'config.json'), JSON.stringify({ relayUrl: `${server.url}/` }));
  await hook(at, undefined, event(at, 'Stop'), { script: join(copy, 'hooks', 'report.mjs') });
  await server.next();
  assert.equal(server.requests[0].path, '/report');
});

test('the awaited call is answered by the same input only', async () => {
  const at = machine();
  const server = await relay();
  const run = (name, command) => hook(at, server.url, bash(at, name, command));
  await run('PermissionRequest', 'git push');
  await server.next(1);
  await run('PostToolUse', 'git status'); // sent, as it changes the state sent last
  assert.ok(!('needs' in (await server.next(2))));
  await run('PostToolUse', 'git status'); // a heartbeat within the minute
  await run('PostToolUse', 'git push');
  const done = await server.next(3);
  assert.equal(done.needs, 'Bash: git');
  assert.equal(done.state, 'working');
  await sleep(300);
  assert.equal(server.requests.length, 3);
});
test('of parallel completions of one awaited call, one carries its line', async () => {
  const at = machine();
  const server = await relay();
  await hook(at, server.url, bash(at, 'PermissionRequest', 'git push'));
  await server.next(1);
  await Promise.all(
    Array.from({ length: 8 }, () => hook(at, server.url, bash(at, 'PostToolUse', 'git push'), { limit: 5000 })),
  );
  await sleep(1000);
  const lines = server.requests.slice(1).map((r) => JSON.parse(r.body).needs).filter(Boolean);
  assert.deepEqual(lines, ['Bash: git']);
});
test('a connector asking for input is reported, and printing nothing declines nothing', async () => {
  const at = machine();
  const server = await relay();
  await hook(at, server.url, event(at, 'Elicitation', { message: 'hunter2' }));
  await server.next(1);
  await hook(at, server.url, event(at, 'ElicitationResult', { action: 'accept', content: { a: 'hunter2' } }));
  await server.next(2);
  assert.deepEqual(server.requests.map((r) => JSON.parse(r.body).state), ['needs_you', 'working']);
  for (const { body } of server.requests) {
    assert.equal(JSON.parse(body).needs, 'needs input');
    assert.ok(!body.includes('hunter2'));
  }
});

test('the label is the origin repository, and never anything else from its address', async () => {
  const server = await relay();
  let count = 0;
  for (const [origin, label] of [
    ['https://example.com/owner/the-repo.git', 'the-repo'],
    ['https://user:hunter2@example.com/owner/the-repo', 'the-repo'],
    ['git@example.com:owner/the-repo.git', 'the-repo'],
    ['ssh://git@example.com:22/owner/the-repo/', 'the-repo'],
    ['https://example.com/owner/the-repo.git?token=hunter2', 'the-repo'],
    ['https://hunter2@example.com', 'my-project'],
    ['https://user:hunter2/more@example.com', 'my-project'],
  ]) {
    const at = machine();
    const git = (...args) => execFileSync('git', ['-C', at.project, ...args], { env: envFor(at), stdio: 'ignore' });
    git('init');
    git('remote', 'add', 'origin', origin);
    await hook(at, server.url, event(at, 'Stop'));
    assert.equal((await server.next(++count)).label, label, origin);
  }
});
test('the label follows the folder the session started in', async () => {
  const at = machine();
  const server = await relay();
  const env = { CLAUDE_PROJECT_DIR: join(at.home, 'started-here') };
  mkdirSync(env.CLAUDE_PROJECT_DIR);
  await hook(at, server.url, event(at, 'Stop'), { env });
  assert.equal((await server.next(1)).label, 'started-here');
  // SessionEnd has little time, so git is not asked.
  await hook(at, server.url, event(at, 'SessionEnd', { cwd: 'C:\\work\\win-folder' }));
  assert.equal((await server.next(2)).label, 'win-folder');
});
test('context fill comes from the transcript, for the main agent only', async () => {
  const at = machine();
  const server = await relay();
  const transcript_path = join(at.home, 't.jsonl');
  const usage = { input_tokens: 50_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  writeFileSync(transcript_path, `${JSON.stringify({ type: 'assistant', message: { usage } })}\n`);
  const extra = { transcript_path, context_window: { context_window_size: 200_000 } };
  await hook(at, server.url, event(at, 'Stop', extra));
  assert.equal((await server.next(1)).context, 25);
  await hook(at, server.url, event(at, 'Stop', { ...extra, agent_id: 'a1' }));
  assert.ok(!('context' in (await server.next(2))));
});
test('every field is cut to what the relay accepts', async () => {
  const at = machine();
  const server = await relay();
  const long = 'x'.repeat(5000);
  await hook(at, server.url, {
    ...event(at, 'PermissionRequest', { session_title: long, tool_name: long, agent_id: long }),
    session_id: long,
    cwd: `/${long}`,
  });
  const report = await server.next();
  for (const [field, limit] of [['id', 128], ['label', 100], ['title', 200], ['needs', 80], ['tool', 200], ['agent', 128]])
    assert.equal(report[field].length, limit, field);
  assert.ok(Buffer.byteLength(server.requests[0].body) <= 2048);
});
test('a title that would make the report too big is left out', async () => {
  const at = machine();
  const server = await relay();
  const wide = '\u6c34'.repeat(300); // three bytes each
  const extra = { session_title: wide, tool_name: wide, agent_id: wide, cwd: `/${wide}` };
  await hook(at, server.url, event(at, 'PermissionRequest', extra));
  const report = await server.next();
  assert.equal(report.state, 'needs_you');
  assert.ok(!('title' in report));
  assert.ok(Buffer.byteLength(server.requests[0].body) <= 2048);
});
test('a title is cut between characters, and loses control characters', async () => {
  const at = machine();
  const server = await relay();
  await hook(at, server.url, event(at, 'Stop', { session_title: `a\n\u0000${'\ud83d\udc1f'.repeat(150)}` }));
  const { title } = await server.next();
  assert.ok(title.startsWith('a  \ud83d\udc1f'));
  assert.equal(title.length, 199); // 200 would leave half a fish
  assert.ok(title.isWellFormed());
});

test('hooks.json registers every event the mapping handles', () => {
  const { hooks } = JSON.parse(readFileSync(join(plugin, 'hooks', 'hooks.json'), 'utf8'));
  assert.deepEqual(Object.keys(hooks).sort(), [
    'Elicitation', 'ElicitationResult', 'Interrupt', 'PermissionRequest', 'PostToolUse', 'PostToolUseFailure',
    'PreToolUse', 'SessionEnd', 'SessionStart', 'Stop', 'StopFailure', 'UserPromptSubmit',
  ]);
  for (const [name, groups] of Object.entries(hooks)) {
    assert.equal(groups.length, 1);
    const [{ matcher, hooks: handlers }] = groups;
    assert.equal(matcher, name === 'PreToolUse' ? 'AskUserQuestion|ExitPlanMode' : undefined, name);
    assert.equal(handlers.length, 1);
    const [handler] = handlers;
    assert.equal(handler.type, 'command');
    assert.equal(handler.command, 'node "${CLAUDE_PLUGIN_ROOT}/hooks/report.mjs"');
    assert.ok(handler.timeout > 0 && handler.timeout <= 10, name);
    // SessionEnd would be cut off; Interrupt ignores it.
    assert.equal(handler.async, name === 'SessionEnd' || name === 'Interrupt' ? undefined : true, name);
    const input = { hook_event_name: name, session_id: 's1', tool_name: 'AskUserQuestion' };
    assert.ok(mapEvent(input, {}, 1, 'r'), name);
  }
});
test('the plugin has a manifest', () => {
  const manifest = JSON.parse(readFileSync(join(plugin, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.match(manifest.name, /^[a-z0-9-]+$/);
  assert.ok(manifest.version && manifest.description);
});
