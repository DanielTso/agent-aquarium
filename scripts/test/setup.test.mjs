import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findNpm, setup, SetupError } from '../lib/setup.mjs';
import { nodeProblem } from '../lib/version.mjs';
import { unzip } from './unzip.mjs';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const here = fileURLToPath(new URL('.', import.meta.url));
const fakeWrangler = join(here, 'fake-wrangler.mjs');
const fakeNpm = join(here, 'fake-npm-cli.mjs');
const root = mkdtempSync(join(tmpdir(), 'aquarium-setup-'));
after(() => rmSync(root, { recursive: true, force: true }));

const HOST = 'agent-aquarium.example.workers.dev';
const KEY = /^[A-Za-z0-9_-]{43}$/;

// A PC of its own: a home with a space in its name, and a Cloudflare of its own.
function machine(state = {}) {
  const dir = mkdtempSync(join(root, 'pc-'));
  const home = join(dir, 'Ann Owner');
  const cloud = join(dir, 'cloud');
  mkdirSync(home);
  mkdirSync(cloud);
  writeFileSync(join(cloud, 'state.json'), JSON.stringify({ signedIn: true, secrets: {}, ...state }));
  const npmLog = join(cloud, 'npm.jsonl');
  const npmCli = join(cloud, 'npm-cli.mjs');
  writeFileSync(
    npmCli,
    `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(npmLog)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }) + '\\n');
process.exit(Number(process.env.FAKE_NPM_EXIT ?? 0));
`,
  );
  const lines = (path) => (existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').map(JSON.parse) : []);
  const pc = {
    home,
    keyFile: join(home, '.claude', 'aquarium-key'),
    zip: join(home, 'Downloads', 'agent-aquarium-plugin.zip'),
    state: () => JSON.parse(readFileSync(join(cloud, 'state.json'), 'utf8')),
    change: (more) => writeFileSync(join(cloud, 'state.json'), JSON.stringify({ ...pc.state(), ...more })),
    calls: () => lines(join(cloud, 'calls.jsonl')),
    commands: () => pc.calls().map((c) => c.args.join(' ')),
    npmCalls: () => lines(npmLog),
    // Runs setup, returning what the owner would read and what went wrong.
    async run({ answers = [], env = {}, ...options } = {}) {
      const printed = [];
      const asked = [];
      const links = [];
      let error;
      try {
        await setup({
          repoDir: repo,
          home,
          npmCli,
          wranglerBin: fakeWrangler,
          env: { ...process.env, FAKE_WRANGLER_DIR: cloud, ...env },
          log: (line = '') => printed.push(line),
          ask: async (question) => (asked.push(question), answers.shift() ?? ''),
          renderQr: async (link) => (links.push(link), '[QR]'),
          ...options,
        });
      } catch (e) {
        if (!(e instanceof SetupError)) throw e;
        error = e;
      }
      return { out: printed.join('\n'), error, asked, links };
    },
  };
  return pc;
}

const count = (text, part) => text.split(part).length - 1;

test('a first run installs, deploys, stores two keys and packs the plugin', async () => {
  const pc = machine();
  const { out, error, links } = await pc.run();
  assert.equal(error, undefined);

  assert.deepEqual(pc.npmCalls().map((c) => c.args[0]), ['ci']);
  assert.equal(pc.npmCalls()[0].cwd, join(repo, 'relay'));
  assert.ok(pc.calls().every((c) => c.cwd === join(repo, 'relay')));
  assert.ok(!pc.commands().includes('login'));

  const { REPORT_KEY: report, VIEW_KEY: view } = pc.state().secrets;
  assert.match(report, KEY);
  assert.match(view, KEY);
  assert.notEqual(report, view);
  for (const call of pc.calls()) {
    assert.ok(!call.args.some((a) => a.includes(report) || a.includes(view)), 'a key on a command line');
  }

  assert.equal(readFileSync(pc.keyFile, 'utf8'), `X-Aquarium-Key: ${report}\n`);
  if (process.platform !== 'win32') assert.equal(statSync(pc.keyFile).mode & 0o777, 0o600);

  assert.equal(count(out, report), 1);
  assert.equal(count(out, view), 1);
  assert.ok(out.includes(`https://${HOST}/#${view}`));
  assert.deepEqual(links, [`https://${HOST}/#${view}`]);
  assert.ok(out.includes('[QR]'));
  assert.ok(out.includes(`Host:    ${HOST}`));
  assert.match(out, /Header:\s+X-Aquarium-Key/);
  assert.match(out, /Prefix:\s+.*empty/);
  assert.ok(out.includes(pc.zip));
  assert.match(out, /Plugins.*Add.*Upload plugin/);
});

test('the zip is the plugin with the address filled in and without its tests', async () => {
  const pc = machine();
  await pc.run();
  const files = unzip(readFileSync(pc.zip));
  const tracked = execFileSync('git', ['-C', repo, 'ls-files', 'plugin'], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((path) => path.slice('plugin/'.length))
    .filter((path) => !path.startsWith('test/'));
  assert.deepEqual([...files.keys()].sort(), tracked.sort());
  assert.ok(files.has('.claude-plugin/plugin.json'));
  assert.deepEqual(JSON.parse(files.get('config.json')), { relayUrl: `https://${HOST}` });
  assert.equal(JSON.parse(readFileSync(join(repo, 'plugin', 'config.json'), 'utf8')).relayUrl, '');
});

test('each packed plugin has a higher version than the one before; the repository keeps its own', async () => {
  const manifest = () => readFileSync(join(repo, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8');
  const before = manifest();
  const pc = machine();
  const packed = async (at) => {
    await pc.run({ now: () => at });
    return JSON.parse(unzip(readFileSync(pc.zip)).get('.claude-plugin/plugin.json'));
  };
  const first = await packed(1_800_000_000_000);
  const second = await packed(1_800_000_060_000);
  assert.deepEqual({ ...first, version: undefined }, { ...JSON.parse(before), version: undefined });
  assert.equal(JSON.parse(before).version, '0.1.0');
  assert.equal(first.version, '0.1.1800000000');
  assert.equal(second.version, '0.1.1800000060');
  assert.equal(manifest(), before);
});

test('signs in first when wrangler is not signed in', async () => {
  const pc = machine({ signedIn: false });
  const { error } = await pc.run();
  assert.equal(error, undefined);
  assert.deepEqual(pc.commands().slice(0, 3), ['whoami --json', 'login', 'deploy']);
});

test('a second run redeploys and repacks but keeps the keys', async () => {
  const pc = machine();
  await pc.run();
  const keys = pc.state().secrets;
  const file = readFileSync(pc.keyFile, 'utf8');
  rmSync(pc.zip);
  pc.change({ targets: ['https://moved.example.workers.dev'] });
  const { out, error, links } = await pc.run();
  assert.equal(error, undefined);
  assert.equal(pc.commands().filter((c) => c === 'deploy').length, 2);
  assert.equal(pc.commands().filter((c) => c.startsWith('secret put')).length, 2);
  assert.deepEqual(pc.state().secrets, keys);
  assert.equal(readFileSync(pc.keyFile, 'utf8'), file);
  assert.equal(JSON.parse(unzip(readFileSync(pc.zip)).get('config.json')).relayUrl, 'https://moved.example.workers.dev');
  assert.ok(!out.includes(keys.REPORT_KEY) && !out.includes(keys.VIEW_KEY));
  assert.deepEqual(links, []);
  assert.match(out, /keys are unchanged/);
  assert.match(out, /--new-keys/);
});

test('--new-keys replaces both keys', async () => {
  const pc = machine();
  await pc.run();
  const old = pc.state().secrets;
  const { out, error } = await pc.run({ newKeys: true });
  assert.equal(error, undefined);
  const now = pc.state().secrets;
  assert.notEqual(now.REPORT_KEY, old.REPORT_KEY);
  assert.notEqual(now.VIEW_KEY, old.VIEW_KEY);
  assert.equal(readFileSync(pc.keyFile, 'utf8'), `X-Aquarium-Key: ${now.REPORT_KEY}\n`);
  assert.equal(count(out, now.REPORT_KEY), 1);
});

for (const command of ['secret put REPORT_KEY', 'secret put VIEW_KEY']) {
  test(`no key file is left when "${command}" fails, and running again finishes`, async () => {
    const pc = machine({ fails: command });
    const first = await pc.run();
    assert.match(first.error.message, /key/i);
    assert.ok(!existsSync(pc.keyFile));
    pc.change({ fails: undefined });
    const again = await pc.run();
    assert.equal(again.error, undefined);
    assert.equal(readFileSync(pc.keyFile, 'utf8'), `X-Aquarium-Key: ${pc.state().secrets.REPORT_KEY}\n`);
  });

  test(`a half-done --new-keys ("${command}" failing) is finished by a plain run`, async () => {
    const pc = machine();
    await pc.run();
    const old = pc.state().secrets;
    pc.change({ fails: command });
    await pc.run({ newKeys: true });
    assert.ok(!existsSync(pc.keyFile), 'the old key file may no longer match the relay');
    pc.change({ fails: undefined });
    const { error, links } = await pc.run();
    assert.equal(error, undefined);
    assert.notEqual(pc.state().secrets.REPORT_KEY, old.REPORT_KEY);
    assert.equal(readFileSync(pc.keyFile, 'utf8'), `X-Aquarium-Key: ${pc.state().secrets.REPORT_KEY}\n`);
    assert.equal(links.length, 1);
  });
}

test('a relay with keys and a PC without the key file stops and changes nothing', async () => {
  const secrets = { REPORT_KEY: 'from-another-pc', VIEW_KEY: 'from-another-pc-too' };
  const pc = machine({ secrets });
  const { out, error } = await pc.run();
  assert.match(error.hint, /--new-keys/);
  assert.deepEqual(pc.state().secrets, secrets);
  assert.ok(!existsSync(pc.keyFile));
  assert.ok(existsSync(pc.zip));
  assert.ok(out.includes(pc.zip));
});

test('a key file for a relay without keys stops and changes nothing', async () => {
  const pc = machine();
  mkdirSync(join(pc.home, '.claude'));
  writeFileSync(pc.keyFile, 'X-Aquarium-Key: left-over\n');
  const { error } = await pc.run();
  assert.match(error.hint, /--new-keys/);
  assert.deepEqual(pc.state().secrets, {});
  assert.equal(readFileSync(pc.keyFile, 'utf8'), 'X-Aquarium-Key: left-over\n');
});

test('a failed install stops before Cloudflare and says what to do', async () => {
  const pc = machine();
  const { error } = await pc.run({ env: { FAKE_NPM_EXIT: '1' } });
  assert.equal(error.step, 1);
  assert.match(error.hint, /again/);
  assert.deepEqual(pc.calls(), []);
});

for (const [command, state, step] of [
  ['login', { signedIn: false }, 2],
  ['deploy', {}, 3],
  ['secret list', {}, 5],
]) {
  test(`a failed "${command}" stops at step ${step} with no keys made`, async () => {
    const pc = machine({ ...state, fails: command });
    const { error } = await pc.run();
    assert.equal(error.step, step);
    assert.ok(error.hint);
    assert.ok(!existsSync(pc.keyFile));
    assert.deepEqual(pc.state().secrets, {});
  });
}

for (const [name, targets] of [['no result file', null], ['no address', []], ['an unusable one', ['*.example.com/*']]]) {
  test(`asks for the address when wrangler gives ${name}, and takes only https`, async () => {
    const pc = machine({ targets });
    const { error, asked, links } = await pc.run({
      answers: ['http://plain.example.com', 'nonsense', `  https://${HOST}/some/page  `],
    });
    assert.equal(error, undefined);
    assert.equal(asked.length, 3);
    assert.ok(links[0].startsWith(`https://${HOST}/#`));
    assert.equal(JSON.parse(unzip(readFileSync(pc.zip)).get('config.json')).relayUrl, `https://${HOST}`);
  });
}

test('a pasted address must be the workers.dev one, not a dashboard or other page', async () => {
  const pc = machine({ targets: [] });
  const { error, asked, links, out } = await pc.run({
    answers: [
      'https://dash.cloudflare.com/0123/workers/services/view/agent-aquarium',
      `https://${HOST}.example.com`,
      `https://${HOST}`,
    ],
  });
  assert.equal(error, undefined);
  assert.equal(asked.length, 3);
  assert.match(out, /ends in \.workers\.dev/);
  assert.ok(links[0].startsWith(`https://${HOST}/#`));
});

test('stops when no address is pasted', async () => {
  const pc = machine({ targets: [] });
  const { error } = await pc.run();
  assert.equal(error.step, 3);
  assert.ok(!existsSync(pc.zip));
  assert.deepEqual(pc.state().secrets, {});
});

test('an old Node is named along with the one needed', () => {
  assert.match(nodeProblem('20.11.0'), /20\.11\.0.*22\.19.*nodejs\.org/s);
  assert.match(nodeProblem('22.18.0'), /22\.19/);
  assert.equal(nodeProblem('22.19.0'), undefined);
  assert.equal(nodeProblem('24.0.0'), undefined);
});

test('npm is found as JavaScript, never as npm.cmd', () => {
  const at = mkdtempSync(join(root, 'npm-'));
  const make = (path) => {
    mkdirSync(join(at, path, '..'), { recursive: true });
    writeFileSync(join(at, path), '');
    return join(at, path);
  };
  const windows = make('win/node_modules/npm/bin/npm-cli.js');
  const unix = make('unix/lib/node_modules/npm/bin/npm-cli.js');
  const given = make('given/npm-cli.js');
  const npx = make('given/npx-cli.js');
  assert.equal(findNpm({ env: {}, execPath: join(at, 'win', 'node.exe') }), windows);
  assert.equal(findNpm({ env: {}, execPath: join(at, 'unix', 'bin', 'node') }), unix);
  assert.equal(findNpm({ env: { npm_execpath: given }, execPath: join(at, 'win', 'node.exe') }), given);
  assert.equal(findNpm({ env: { npm_execpath: npx }, execPath: join(at, 'win', 'node.exe') }), windows);
  // Node from one place and npm from another, found along the PATH.
  assert.equal(findNpm({ env: { Path: join(at, 'win') }, execPath: join(at, 'bare', 'node.exe') }), windows);
  assert.equal(findNpm({ env: {}, execPath: join(at, 'bare', 'node.exe') }), undefined);
});

// The command the owner types, in a copy of the project with a stand-in npm and wrangler.
function command(args, state, input = '', extra = {}) {
  const pc = machine(state);
  const copy = join(pc.home, 'agent-aquarium');
  for (const path of ['scripts', 'plugin', 'relay/package.json', 'relay/wrangler.jsonc']) {
    cpSync(join(repo, path), join(copy, path), { recursive: true });
  }
  const cloud = join(pc.home, '..', 'cloud');
  const npmCli = join(cloud, 'bin', 'npm-cli.js');
  mkdirSync(join(cloud, 'bin'));
  writeFileSync(npmCli, `import(${JSON.stringify(new URL('fake-npm-cli.mjs', import.meta.url).href)});\n`);
  // Nothing else is inherited, so the suite behaves the same when Claude Code runs it.
  const run = (args) =>
    spawnSync(process.execPath, ['scripts/setup.mjs', ...args], {
      cwd: copy,
      encoding: 'utf8',
      input,
      timeout: 30_000,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot, // Windows cannot start Node without it
        HOME: pc.home,
        USERPROFILE: pc.home,
        npm_execpath: npmCli,
        FAKE_WRANGLER: fakeWrangler,
        FAKE_WRANGLER_DIR: cloud,
        REAL_QRCODE: join(repo, 'relay', 'node_modules', 'qrcode'),
        ...extra,
      },
    });
  return { pc, copy, run, ...run(args) };
}

test('node scripts/setup.mjs runs from a clean clone to the QR code', () => {
  const { pc, status, stdout, stderr } = command([]);
  assert.equal(status, 0, stderr);
  assert.ok(stdout.includes(`https://${HOST}/#${pc.state().secrets.VIEW_KEY}`));
  assert.match(stdout, /[▀▄█]{10}/);
  assert.ok(existsSync(pc.zip));
});

test('the command exits 1 with the step, the reason and what to do', () => {
  const { status, stderr } = command([], { fails: 'deploy' });
  assert.equal(status, 1);
  assert.match(stderr, /stopped at step 3/i);
  assert.match(stderr, /What to do:/);
  assert.doesNotMatch(stderr, /\n\s+at /);
});

test('the command reads a pasted address from the terminal', () => {
  const { pc, status, stderr } = command([], { targets: [] }, `https://${HOST}\n`);
  assert.equal(status, 0, stderr);
  assert.ok(existsSync(pc.zip));
});

test('the command stops plainly when the terminal closes at the question', () => {
  const { status, stderr } = command([], { targets: [] });
  assert.equal(status, 1);
  assert.match(stderr, /stopped at step 3/i);
});

test('node scripts/setup.mjs --new-keys replaces both keys', () => {
  const first = command([]);
  const old = first.pc.state().secrets;
  assert.equal(first.run([]).status, 0);
  assert.deepEqual(first.pc.state().secrets, old);
  const { status, stderr } = first.run(['--new-keys']);
  assert.equal(status, 0, stderr);
  const now = first.pc.state().secrets;
  assert.notEqual(now.REPORT_KEY, old.REPORT_KEY);
  assert.notEqual(now.VIEW_KEY, old.VIEW_KEY);
});

for (const [step, signedIn] of [['login', false], ['deploy', true]]) {
  test(`the owner sees what "${step}" prints and can type to it`, () => {
    const { status, stdout, stderr } = command([], { speaks: true, signedIn }, 'typed by the owner\n');
    assert.equal(status, 0, stderr);
    assert.ok(stdout.includes(`fake wrangler: ${step} heard "typed by the owner"`), stdout);
  });
}

test('inside Claude Code the command stops before doing anything', () => {
  const { pc, copy, status, stdout, stderr } = command([], {}, '', { CLAUDECODE: '1' });
  assert.equal(status, 1);
  assert.match(stderr, /your own PowerShell or terminal window/);
  assert.match(stderr, /Nothing was changed/);
  assert.equal(stdout, '');
  assert.deepEqual(pc.calls(), []);
  assert.ok(!existsSync(join(copy, 'relay', 'node_modules')));
  assert.ok(!existsSync(pc.zip) && !existsSync(pc.keyFile));
});

test('a mistyped option changes nothing', () => {
  const { pc, status, stderr } = command(['--newkeys']);
  assert.equal(status, 1);
  assert.match(stderr, /--newkeys/);
  assert.match(stderr, /--new-keys/);
  assert.deepEqual(pc.calls(), []);
});
