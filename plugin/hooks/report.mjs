// The hook: stdin -> map -> throttle -> send. It must never affect the session, so
// it prints nothing and exits 0 whatever happens: exit 2 would deny a permission
// or decline a connector's request.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { contextFill } from './lib/context.mjs';
import { mapEvent } from './lib/map.mjs';
import { send } from './lib/send.mjs';
import { inputHash, remember } from './lib/state.mjs';

const relayAddress = () =>
  process.env.AQUARIUM_RELAY_URL ||
  JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8')).relayUrl;

// The file holding the PC's key header, or undefined if there is none to send.
function keyFile() {
  const path = join(homedir(), '.claude', 'aquarium-key');
  try {
    return /^X-Aquarium-Key:[ \t]*\S/im.test(readFileSync(path, 'utf8')) ? path : undefined;
  } catch {
    return undefined;
  }
}

// The name in a remote's address. Only its path is used: the rest can hold a
// password or token.
function repoName(url) {
  const bare = url.trim().replace(/[?#].*$/, '');
  const path = bare.includes('://') ? bare.replace(/^[^:]*:\/\/[^/]*/, '') : bare.replace(/^[^/\\]*:/, '');
  const name = path.split(/[\\/]/).filter(Boolean).pop()?.replace(/\.git$/, '');
  return name && !name.includes('@') ? name : undefined;
}

function originName(dir) {
  try {
    const url = execFileSync('git', ['-C', dir, 'config', '--get', 'remote.origin.url'], {
      cwd: homedir(), // as for curl: not a git.exe the project brought
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 500,
      windowsHide: true,
    });
    return repoName(url);
  } catch {
    return undefined; // no repository, no origin or no git
  }
}

function labelFor(dir, askGit) {
  if (typeof dir !== 'string' || dir === '') return '';
  return (askGit && originName(dir)) || (dir.split(/[\\/]/).filter(Boolean).pop() ?? '');
}

async function main() {
  const now = Date.now(); // as near to the event as can be told
  process.stdin.setEncoding('utf8');
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  const input = JSON.parse(raw);

  const relayUrl = relayAddress();
  if (!/^https?:\/\//i.test(relayUrl)) return;
  // In the cloud the network proxy adds the key.
  const headerFile = process.env.CLAUDE_CODE_REMOTE ? null : keyFile();
  if (headerFile === undefined) return;

  const report = mapEvent(input, process.env, now, '');
  if (!report) return;
  const event = input.hook_event_name;
  const result = remember(tmpdir(), report, event, now, inputHash(input.tool_input));
  if (!result.send) return;

  // SessionEnd hooks have 1.5 s between them: nothing slow for those.
  const ending = event === 'SessionEnd';
  const label = labelFor(process.env.CLAUDE_PROJECT_DIR || input.cwd, !ending);
  // A subagent's window is its own, not that of the session's transcript.
  const context =
    ending || report.agent !== undefined
      ? undefined
      : contextFill(input.transcript_path, input.context_window?.context_window_size);
  send(relayUrl, { ...result.report, label, context }, headerFile);
}

// Claude Code sets no time limit on a background hook.
setTimeout(() => process.exit(0), 5000).unref();
process.on('uncaughtException', () => process.exit(0));
try {
  await main();
} catch {
  // ignored on purpose
}
