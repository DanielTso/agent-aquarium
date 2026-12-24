import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { contextFill } from '../hooks/lib/context.mjs';

const dir = mkdtempSync(join(tmpdir(), 'aquarium-context-'));
after(() => rmSync(dir, { recursive: true, force: true }));

let files = 0;
function transcript(...lines) {
  const path = join(dir, `${++files}.jsonl`);
  writeFileSync(path, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
  return path;
}
const usage = (input, read, creation) => ({
  input_tokens: input,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: creation,
  output_tokens: 999_999,
});
const assistant = (u, extra = {}) => ({ type: 'assistant', message: { role: 'assistant', usage: u }, ...extra });
const user = { type: 'user', message: { role: 'user', content: 'hi' } };

test('the last assistant usage, as a percentage of the window', () => {
  const path = transcript(assistant(usage(1, 2, 3)), assistant(usage(10_000, 30_000, 10_000)), user);
  assert.equal(contextFill(path, 200_000), 25);
});
test('never more than 100, and a whole number', () => {
  assert.equal(contextFill(transcript(assistant(usage(300_000, 0, 0))), 200_000), 100);
  assert.equal(contextFill(transcript(assistant(usage(1234, 0, 0))), 10_000), 12);
});
test('subagent and empty usage lines are passed over', () => {
  const path = transcript(
    assistant(usage(50_000, 0, 0)),
    assistant(usage(180_000, 0, 0), { isSidechain: true }),
    assistant(usage(0, 0, 0)), // an API error message
  );
  assert.equal(contextFill(path, 200_000), 25);
});
test('nothing usable gives undefined', () => {
  const good = transcript(assistant(usage(50_000, 0, 0)));
  assert.equal(contextFill(join(dir, 'missing.jsonl'), 200_000), undefined);
  assert.equal(contextFill(transcript(assistant(usage(50_000, 0, 0)), '{"type":"assi'), 200_000), undefined);
  assert.equal(contextFill(transcript(user), 200_000), undefined);
  assert.equal(contextFill(transcript(''), 200_000), undefined);
  assert.equal(contextFill(transcript('null', 'null'), 200_000), undefined);
  assert.equal(contextFill(dir, 200_000), undefined);
  assert.equal(contextFill(undefined, 200_000), undefined);
  for (const size of [undefined, 0, -1, NaN, '200000']) assert.equal(contextFill(good, size), undefined);
});
test('only the last 64 KB is read', () => {
  const filler = { type: 'user', message: { content: 'x'.repeat(1000) } };
  const early = assistant(usage(50_000, 0, 0));
  assert.equal(contextFill(transcript(early, ...Array(70).fill(filler)), 200_000), undefined);
  assert.equal(contextFill(transcript(...Array(70).fill(filler), early, filler), 200_000), 25);
});
