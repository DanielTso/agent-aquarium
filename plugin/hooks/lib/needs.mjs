// The one line a waiting fish shows. It is built from the tool name and at most a
// program or file name: never arguments, directories, URLs or text.

const FIXED = new Map([
  ['AskUserQuestion', 'has a question'],
  ['ExitPlanMode', 'plan to approve'],
]);
const SHELLS = new Set(['Bash', 'PowerShell']);
const FILE_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookRead', 'NotebookEdit']);
const MAX = 80;

// Only what a shell itself splits on. `\s` would also cut a value in two at a
// no-break space or a lone carriage return.
const BLANKS = /(?:[ \t\n]|\r\n)+/;
// An assignment that certainly ends at the next blank. One that could run past it
// (quote, escape, bracket, operator) does not match, and then does not pass as a
// program either. Nor does `X= value`, which is likely a stray space.
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=[\w.,:/@%+=$~-]+$/;
const PROGRAM_PATH = /^[\w.+~:/@-]+$/;
const PROGRAM = /^[\w.+-]{1,32}$/;

function programName(toolName, command) {
  if (typeof command !== 'string') return undefined;
  // PowerShell has no `NAME=value program` form, so there is nothing to skip.
  const skip = (word) => word === '' || (toolName === 'Bash' && ASSIGNMENT.test(word));
  const word = command.split(BLANKS).find((w) => !skip(w));
  // A URL's last segment is not a program name, and can be a token.
  if (word === undefined || word.includes('://') || !PROGRAM_PATH.test(word)) return undefined;
  const name = word.slice(word.lastIndexOf('/') + 1);
  return PROGRAM.test(name) ? name : undefined;
}

function detail(toolName, input) {
  if (SHELLS.has(toolName)) return programName(toolName, input?.command);
  if (!FILE_TOOLS.has(toolName)) return undefined;
  const path = input?.file_path ?? input?.notebook_path;
  // Either separator: the path may be a Windows one.
  return typeof path === 'string' ? path.split(/[\\/]/).pop() : undefined;
}

function line(toolName, input) {
  if (FIXED.has(toolName)) return FIXED.get(toolName);
  const mcp = /^mcp__(.+?)__(.+)$/.exec(toolName);
  if (mcp) return `${mcp[1]}: ${mcp[2]}`;
  const what = detail(toolName, input);
  return what ? `${toolName}: ${what}` : toolName;
}

// '' when there is no tool name. Both arguments are untrusted.
export function needsLine(toolName, toolInput) {
  if (typeof toolName !== 'string') return '';
  return line(toolName, toolInput)
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .slice(0, MAX)
    .replace(/[\ud800-\udbff]$/, ''); // half a character left by the cut
}
