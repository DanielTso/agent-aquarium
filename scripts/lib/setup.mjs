// The owner's setup: put the relay online, make the keys, pack the plugin.
// Everything it runs is a JavaScript file started with this Node, never a shell,
// so it behaves the same on Windows and Linux.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { zip } from './zip.mjs';

const AGAIN = 'node scripts/setup.mjs';
const STEPS = 5;
const SECRETS = ['REPORT_KEY', 'VIEW_KEY'];
const MANIFEST = '.claude-plugin/plugin.json';

export class SetupError extends Error {
  constructor(message, hint, step) {
    super(message);
    Object.assign(this, { hint, step });
  }
}

// npm is npm.cmd on Windows, which needs a shell. Its JavaScript does not.
export function findNpm({ env = process.env, execPath = process.execPath } = {}) {
  const cli = join('node_modules', 'npm', 'bin', 'npm-cli.js');
  const beside = (dir) => [
    join(dir, cli), // Windows
    join(dir, '..', 'lib', cli), // Linux, WSL, macOS
    join(dir, '..', 'share', 'nodejs', 'npm', 'bin', 'npm-cli.js'), // Debian
  ];
  const path = (env.PATH ?? env.Path ?? '').split(delimiter).filter((dir) => isAbsolute(dir));
  return [
    basename(env.npm_execpath ?? '') === 'npm-cli.js' ? env.npm_execpath : undefined,
    ...[dirname(execPath), ...path].flatMap(beside),
  ].find((candidate) => candidate && existsSync(candidate));
}

// Runs a JavaScript file. The child shares this terminal, so it can ask the owner
// things, unless it is given `input` or its output is to be captured.
function runNode(script, args, { cwd, env, input, capture = false }) {
  return new Promise((resolve) => {
    const out = capture ? 'pipe' : 'inherit';
    const stdin = input !== undefined ? 'pipe' : capture ? 'ignore' : 'inherit';
    const child = spawn(process.execPath, [script, ...args], { cwd, env, stdio: [stdin, out, out] });
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
    child.stderr?.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
    child.stdin?.on('error', () => {}); // it left early: its exit code says so
    child.stdin?.end(input);
    child.on('error', (error) => resolve({ code: 1, stdout, stderr: error.message }));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

function askOwner(question) {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    lines.once('close', () => resolve(''));
    lines.question(question, (answer) => {
      resolve(answer);
      lines.close();
    });
  });
}

// The origin of an https address, or undefined for anything else.
function httpsOrigin(text) {
  try {
    const url = new URL(text.trim());
    return url.protocol === 'https:' && url.hostname.includes('.') && !url.hostname.includes('*')
      ? url.origin
      : undefined;
  } catch {
    return undefined;
  }
}

// A pasted address is taken only if it is a relay's: the dashboard is https too,
// and would be given the plugin's reports and the report key.
function relayOrigin(text) {
  const origin = httpsOrigin(text);
  return origin && new URL(origin).hostname.endsWith('.workers.dev') ? origin : undefined;
}

// The address in what `wrangler deploy` wrote to its output file.
function deployedAddress(path) {
  try {
    return readFileSync(path, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((entry) => entry.type === 'deploy')
      .flatMap((entry) => entry.targets ?? [])
      .map(httpsOrigin)
      .find(Boolean);
  } catch {
    return undefined;
  }
}

// Claude Code takes a plugin as updated only when its version changes, so every
// packed copy gets a higher one: the time, in place of the last number.
function stamped(version, time) {
  const [major, minor] = version.split('.');
  return `${major}.${minor}.${Math.floor(time / 1000)}`;
}

// The plugin as it goes to the account: what it is made of, without its tests,
// with the relay's address and a new version filled in.
function pluginFiles(plugin, relayUrl, time) {
  const files = [];
  const add = (name) => files.push({ name, data: readFileSync(join(plugin, name)) });
  const addJson = (name, change) => {
    const value = JSON.parse(readFileSync(join(plugin, name), 'utf8'));
    files.push({ name, data: Buffer.from(`${JSON.stringify({ ...value, ...change(value) }, null, 2)}\n`) });
  };
  const walk = (folder) => {
    for (const entry of readdirSync(join(plugin, folder), { withFileTypes: true })) {
      if (entry.name.startsWith('.') || /^(thumbs\.db|desktop\.ini)$/i.test(entry.name)) continue;
      const name = `${folder}/${entry.name}`;
      if (entry.isDirectory()) walk(name);
      else if (name !== MANIFEST) add(name);
    }
  };
  walk('.claude-plugin');
  walk('hooks');
  addJson(MANIFEST, ({ version }) => ({ version: stamped(version, time) }));
  addJson('config.json', () => ({ relayUrl }));
  return files;
}

// The same test as the hook's: is there a key in this file?
function hasKey(path) {
  try {
    return /^X-Aquarium-Key:[ \t]*\S/im.test(readFileSync(path, 'utf8'));
  } catch {
    return false;
  }
}

const newKey = () => randomBytes(32).toString('base64url');

export async function setup({
  repoDir,
  home = homedir(),
  newKeys = false,
  env = process.env,
  npmCli = findNpm({ env }),
  wranglerBin = join(repoDir, 'relay', 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
  log = console.log,
  ask = askOwner,
  now = Date.now,
  renderQr = (link) =>
    createRequire(join(repoDir, 'relay', 'package.json'))('qrcode').toString(link, { type: 'terminal', small: true }),
}) {
  const relay = join(repoDir, 'relay');
  let step = 0;
  const begin = (title) => log(`\nStep ${++step} of ${STEPS}: ${title}`);
  const stop = (message, hint) => {
    throw new SetupError(message, hint, step);
  };
  const wrangler = (args, options = {}) =>
    runNode(wranglerBin, args, {
      cwd: relay,
      ...options,
      env: { ...env, WRANGLER_NO_SKILLS_UPDATE_PROMPTS: 'true', ...options.env },
    });

  begin('downloading the tools the relay needs. This can take a few minutes; there is nothing for you to do.');
  if (!npmCli) {
    stop(
      'npm, which comes with Node.js, was not found.',
      `Install Node.js again from https://nodejs.org, open a new terminal window, and run: ${AGAIN}`,
    );
  }
  const install = await runNode(npmCli, ['ci', '--no-audit', '--no-fund'], { cwd: relay, env });
  if (install.code !== 0) {
    stop(
      "The relay's tools could not be downloaded.",
      `Check your internet connection, close other windows that are using this folder, and run it again: ${AGAIN}`,
    );
  }

  begin('signing in to Cloudflare.');
  if ((await wrangler(['whoami', '--json'], { capture: true })).code === 0) {
    log('You are already signed in.');
  } else {
    log('A browser window will open. Sign in (a free account is enough), press Allow, then come back here.');
    if ((await wrangler(['login'])).code !== 0) {
      stop('Signing in to Cloudflare did not finish.', `Run it again and press Allow in the browser: ${AGAIN}`);
    }
  }

  begin('putting your relay online.');
  log('The first time, Cloudflare may ask you to choose a workers.dev name. Answer y, type a short name');
  log('(small letters, numbers and dashes), press Enter, and answer y again.\n');
  const scratch = mkdtempSync(join(tmpdir(), 'aquarium-setup-'));
  let address;
  try {
    const output = join(scratch, 'deploy.json');
    if ((await wrangler(['deploy'], { env: { WRANGLER_OUTPUT_FILE_PATH: output } })).code !== 0) {
      stop(
        'The relay could not be put online.',
        `The lines above say why. A new Cloudflare account may first need its email address confirmed (look for Cloudflare's email). Then run: ${AGAIN}`,
      );
    }
    address = deployedAddress(output);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  if (!address) {
    log("\nThe relay's address could not be read. It is in the lines above and ends in workers.dev.");
    log('You can also find it at dash.cloudflare.com, under Workers & Pages, agent-aquarium.');
    for (let tries = 0; !address && tries < 3; tries++) {
      const answer = (await ask('Paste the address here and press Enter: ')).trim();
      if (!answer) break;
      address = relayOrigin(answer);
      if (!address) log("That is not your relay's address: it starts with https:// and ends in .workers.dev");
    }
    if (!address) {
      stop(
        "Setup needs the relay's address, ending in .workers.dev.",
        `Run it again, and paste the address if asked: ${AGAIN}`,
      );
    }
  }
  const host = new URL(address).host;

  begin('packing the plugin.');
  const zipPath = join(home, 'Downloads', 'agent-aquarium-plugin.zip');
  const packed = zip(pluginFiles(join(repoDir, 'plugin'), address, now()));
  try {
    mkdirSync(dirname(zipPath), { recursive: true });
    writeFileSync(zipPath, packed);
  } catch (error) {
    stop(
      `The plugin file could not be written to ${zipPath} (${error.code}).`,
      `Close anything that has that file open, then run: ${AGAIN}`,
    );
  }
  log(`The plugin file is ready: ${zipPath}`);

  begin('your two keys.');
  const listed = await wrangler(['secret', 'list'], { capture: true });
  let stored;
  try {
    // The list is JSON, possibly after a warning or two.
    stored = JSON.parse(/^\[(?:\]|$[\s\S]*?^\])/m.exec(listed.stdout)[0]).map((secret) => secret.name);
  } catch {
    stored = undefined;
  }
  if (listed.code !== 0 || !stored) {
    log(listed.stderr.trim());
    stop('Setup could not check which keys the relay already has.', `Wait a minute and run it again: ${AGAIN}`);
  }
  const relayHasKeys = SECRETS.every((name) => stored.includes(name));
  const keyFile = join(home, '.claude', 'aquarium-key');
  // Present from before the first key is changed until the key file matches again.
  const unfinished = `${keyFile}.unfinished`;
  const fileHasKey = hasKey(keyFile);
  const fresh = newKeys || existsSync(unfinished) || (!fileHasKey && !relayHasKeys);

  if (!fresh && !fileHasKey) {
    stop(
      'The relay already has keys, but this computer has no key file, so they were left alone.',
      `If you set up from another computer (or from WSL), copy its .claude/aquarium-key file to ${keyFile}. Or make new keys: ${AGAIN} --new-keys`,
    );
  }
  if (!fresh && !relayHasKeys) {
    stop(
      'This computer has a key file, but the relay has no keys (it is new, or on another Cloudflare account).',
      `Make new keys: ${AGAIN} --new-keys`,
    );
  }

  if (!fresh) {
    log('\nSetup is finished. Your keys are unchanged, so claude.ai and your tablet stay set up.');
    log(`Your relay: ${address}`);
    log(`\nPlugin file: ${zipPath}`);
    log('Upload it again (on claude.ai: Customize, Plugins, Add, Upload plugin) if you have not yet,');
    log('if the relay address changed, or if you updated this project.');
    log(`\nThe report key, if claude.ai needs it again, is in ${keyFile}`);
    log('The pairing link cannot be shown again. If you lost it, make new keys and set up again:');
    log(`  ${AGAIN} --new-keys`);
    return;
  }

  mkdirSync(dirname(keyFile), { recursive: true });
  writeFileSync(unfinished, '');
  rmSync(keyFile, { force: true }); // it is about to stop matching the relay
  const keys = { REPORT_KEY: newKey(), VIEW_KEY: newKey() };
  for (const name of SECRETS) {
    // On stdin: a command line can be read by other programs.
    if ((await wrangler(['secret', 'put', name], { input: keys[name] })).code !== 0) {
      stop('Cloudflare did not take the new key.', `Run it again; it will make a fresh pair of keys: ${AGAIN}`);
    }
  }
  writeFileSync(keyFile, `X-Aquarium-Key: ${keys.REPORT_KEY}\n`, { mode: 0o600 });
  chmodSync(keyFile, 0o600);
  rmSync(unfinished);

  const link = `${address}/#${keys.VIEW_KEY}`;
  const qr = await Promise.resolve()
    .then(() => renderQr(link))
    .catch(() => '(The QR code could not be drawn. Open the link on the tablet instead.)');

  log('\n=== Setup is finished. Three things are left for you to do. ===');
  log('\n1. Give claude.ai your report key. This is the only time it is shown; do not paste it into a chat.');
  log('   On claude.ai/code, open the environment menu, edit your Default environment,');
  log('   and under "Network secrets" (older apps say "API credentials") add:');
  log(`     Host:    ${host}`);
  log('     Header:  X-Aquarium-Key');
  log('     Prefix:  leave it empty');
  log(`     Value:   ${keys.REPORT_KEY}`);
  log(`   This computer already has it, in ${keyFile}`);
  log('   If you also use Claude Code inside WSL, copy that file there too (README.md says how).');
  log('\n2. Add the plugin to your account.');
  log(`   The file is here: ${zipPath}`);
  log('   On claude.ai: Customize, Plugins, Add, Upload plugin, and choose that file.');
  log('\n3. Pair the tablet: scan this code with its camera, or open the link on it.');
  log(`   ${link}\n`);
  log(qr);
  log('Anyone with that link can watch your tank, so keep it to yourself.');
  log('A new address can take a few minutes to start working.');
}
