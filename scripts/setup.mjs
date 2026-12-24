// Run this on your own computer, from the project folder:  node scripts/setup.mjs
import { fileURLToPath } from 'node:url';
import { nodeProblem } from './lib/version.mjs';

const USAGE = `Usage: node scripts/setup.mjs [--new-keys]
  (no option)   set up, or update the relay and the plugin file; keys stay as they are
  --new-keys    also replace both keys (then redo the claude.ai secret and pair the tablet again)`;

function fail(text) {
  console.error(`\n${text}`);
  process.exit(1);
}

const problem = nodeProblem(process.versions.node);
if (problem) fail(problem);

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log(USAGE);
  process.exit(0);
}
const unknown = args.find((arg) => arg !== '--new-keys');
if (unknown) fail(`I do not know the option ${unknown}. Nothing was changed.\n\n${USAGE}`);

// Loaded only now: an old Node could not read it.
const { setup, SetupError } = await import('./lib/setup.mjs');
console.log('Agent Aquarium setup. It is safe to stop it and run it again.');
try {
  await setup({ repoDir: fileURLToPath(new URL('..', import.meta.url)), newKeys: args.includes('--new-keys') });
} catch (error) {
  if (error instanceof SetupError) {
    fail(`Setup stopped at step ${error.step}: ${error.message}\nWhat to do: ${error.hint}`);
  }
  fail(`Setup stopped: ${error.message}\nWhat to do: run node scripts/setup.mjs again. If it stops the same way, keep the message above.`);
}
