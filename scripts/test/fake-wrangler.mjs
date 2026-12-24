// Stands in for wrangler's command line: nothing here reaches Cloudflare. It keeps
// its state in $FAKE_WRANGLER_DIR/state.json and logs every call it gets.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.env.FAKE_WRANGLER_DIR;
const statePath = join(dir, 'state.json');
const state = JSON.parse(readFileSync(statePath, 'utf8'));
const args = process.argv.slice(2);
const command = args.join(' ');

let stdin = '';
if (command.startsWith('secret put')) {
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) stdin += chunk;
}
appendFileSync(join(dir, 'calls.jsonl'), `${JSON.stringify({ args, stdin, cwd: process.cwd() })}\n`);

const save = () => writeFileSync(statePath, JSON.stringify(state));
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

if (state.fails === command) fail(`fake wrangler: ${command} failed`);

// What an owner at the terminal would see from it, and be able to type to it.
if (state.speaks && (command === 'login' || command === 'deploy')) {
  let heard = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) heard += chunk;
  console.log(`fake wrangler: ${command} heard "${heard.trim()}"`);
}

if (command === 'whoami --json') {
  if (!state.signedIn) process.exit(1);
  console.log(JSON.stringify({ loggedIn: true }));
} else if (command === 'login') {
  state.signedIn = true;
  save();
} else if (command === 'deploy') {
  if (state.targets !== null) {
    const entries = [
      { type: 'wrangler-session', version: 1 },
      { type: 'deploy', version: 1, targets: state.targets ?? ['https://agent-aquarium.example.workers.dev'] },
    ];
    writeFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  }
} else if (command === 'secret list') {
  console.log(JSON.stringify(Object.keys(state.secrets).map((name) => ({ name, type: 'secret_text' })), null, '  '));
} else if (args[0] === 'secret' && args[1] === 'put') {
  state.secrets[args[2]] = stdin;
  save();
} else {
  fail(`fake wrangler: unexpected ${command}`);
}
