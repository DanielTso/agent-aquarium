import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsLine } from '../hooks/lib/needs.mjs';

const sh = (command) => needsLine('Bash', { command });

test('shell: program only', () => assert.equal(sh('npm test -- --grep hunter2'), 'Bash: npm'));
test('shell: assignment skipped', () => assert.equal(sh('TOKEN=hunter2 curl https://x'), 'Bash: curl'));
test('shell: several assignments and a program path', () =>
  assert.equal(sh('  A=1 PATH=$PATH:/opt/x B+=hunter2==\n/usr/local/bin/node x.js'), 'Bash: node'));
test('shell: quotes before the program give the tool only', () => {
  assert.equal(sh('TOKEN="a hunter2 b" curl x'), 'Bash');
  assert.equal(sh('"C:\\Program Files\\x.exe" hunter2'), 'Bash');
  assert.equal(sh("TOKEN='a hunter2 b' curl x"), 'Bash');
});
test('shell: a backslash before the program gives the tool only', () => {
  assert.equal(sh('TOKEN=a\\ hunter2 curl'), 'Bash');
  assert.equal(sh('C:\\tools\\x.exe hunter2'), 'Bash');
});

// Each of these would name part of a value as the program if it were split on blanks.
test('shell: a value that runs past a blank or an operator is never read as a program', () => {
  for (const command of [
    'TOKEN=$(cat hunter2 x) curl',
    'TOKEN=`cat hunter2 x` curl',
    'TOKEN=${X:-a hunter2 b} curl',
    'TOKEN=$[ hunter2 + 1 ] curl',
    'LIST=(a hunter2 b) curl',
    'TOKEN=x;curl hunter2',
    'TOKEN=x&&curl hunter2',
    'TOKEN=x|curl hunter2',
    'TOKEN=x<<<y hunter2',
    'TOKEN=abc\u00a0hunter2 curl',
    'TOKEN=abc\rhunter2 curl',
    'TOKEN= hunter2 curl',
    'TOKEN[0]=/a/hunter2 curl',
    'TOKEN-X=/a/hunter2 curl',
    '--password=/hunter2',
    '$(cat /a/hunter2)',
    '(hunter2)',
  ])
    assert.equal(sh(command), 'Bash', command);
});
test('shell: a program name that is not plain gives the tool only', () => {
  assert.equal(sh('x'.repeat(33) + ' hunter2'), 'Bash');
  assert.equal(sh('x'.repeat(32) + ' hunter2'), 'Bash: ' + 'x'.repeat(32));
  assert.equal(sh('https://user:hunter2@example.com'), 'Bash');
  assert.equal(sh('https://example.com/reset/hunter2'), 'Bash');
  assert.equal(sh('TOKEN=x file:///a/hunter2'), 'Bash');
  assert.equal(sh('# hunter2\ncurl'), 'Bash');
  assert.equal(sh('/usr/bin/ hunter2'), 'Bash');
});
test('shell: PowerShell is a shell', () => {
  const ps = (command) => needsLine('PowerShell', { command });
  assert.equal(ps('Get-Content C:/hunter2/x'), 'PowerShell: Get-Content');
  assert.equal(ps('git\r\npush hunter2'), 'PowerShell: git');
  assert.equal(ps('$env:TOKEN="hunter2"; curl'), 'PowerShell');
  // It has no `NAME=value program` form, so nothing is skipped.
  assert.equal(ps('TOKEN=x hunter2'), 'PowerShell');
});
test('shell: no usable command gives the tool only', () => {
  for (const input of [undefined, null, 'hunter2', 7, {}, { command: 7 }, { command: ['hunter2'] }, { command: '  ' }])
    assert.equal(needsLine('Bash', input), 'Bash');
});

test('file tools: file name only', () => {
  assert.equal(needsLine('Edit', { file_path: 'C:\\Users\\me\\src\\app.ts' }), 'Edit: app.ts');
  assert.equal(needsLine('Read', { file_path: '/home/me/notes.md' }), 'Read: notes.md');
  assert.equal(needsLine('Write', { file_path: 'a.txt', content: 'hunter2' }), 'Write: a.txt');
  assert.equal(needsLine('NotebookEdit', { notebook_path: '/a/b.ipynb' }), 'NotebookEdit: b.ipynb');
});
test('file tools: no usable path gives the tool only', () => {
  for (const input of [undefined, null, {}, { file_path: 7 }, { file_path: '/hunter2/' }])
    assert.equal(needsLine('Edit', input), 'Edit');
});
test('control characters do not reach the line', () =>
  assert.equal(needsLine('Read', { file_path: '/a/b\nc\u0000d' }), 'Read: b c d'));

test('mcp tools', () => {
  assert.equal(needsLine('mcp__github__create_issue', {}), 'github: create_issue');
  assert.equal(needsLine('mcp__plugin_x_y__do__it', {}), 'plugin_x_y: do__it');
  assert.equal(needsLine('mcp__odd', {}), 'mcp__odd');
});
test('other tools: name only, nothing from the input', () =>
  assert.equal(needsLine('WebFetch', { url: 'https://hunter2', prompt: 'hunter2', command: 'hunter2' }), 'WebFetch'));
test('questions and plans are fixed lines', () => {
  assert.equal(needsLine('AskUserQuestion', { questions: ['hunter2'] }), 'has a question');
  assert.equal(needsLine('ExitPlanMode', { plan: 'hunter2' }), 'plan to approve');
});
test('a tool name that is also an object property is just a name', () => {
  assert.equal(needsLine('constructor', {}), 'constructor');
  assert.equal(needsLine('__proto__', {}), '__proto__');
});
test('capped', () => {
  assert.ok(needsLine('x'.repeat(200), {}).length <= 80);
  assert.ok(needsLine('Read', { file_path: 'y'.repeat(200) }).length <= 80);
  assert.ok(needsLine('x'.repeat(79) + '\u{1F41F}', {}).isWellFormed());
});
test('a missing or non-text tool name gives an empty line', () => {
  for (const name of [undefined, null, 7, {}, ['Bash'], '']) assert.equal(needsLine(name, {}), '');
});
