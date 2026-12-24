import assert from 'node:assert/strict';
import { test } from 'node:test';
import { zip } from '../lib/zip.mjs';
import { unzip } from './unzip.mjs';

test('a zip gives back each file under its name', () => {
  const files = [
    { name: '.claude-plugin/plugin.json', data: Buffer.from('{"name":"x"}') },
    { name: 'hooks/lib/a.mjs', data: Buffer.from('// é\n'.repeat(500)) },
    { name: 'empty', data: Buffer.alloc(0) },
  ];
  const out = unzip(zip(files));
  assert.deepEqual([...out.keys()], files.map((f) => f.name));
  for (const { name, data } of files) assert.deepEqual(Buffer.from(out.get(name)), data, name);
});
