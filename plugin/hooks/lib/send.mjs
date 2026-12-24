// Posts one report with curl, which follows the session's proxy and certificates.
// It runs on its own, so the hook does not wait for the relay.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';

// The relay's limits: it refuses a whole report over any one of them (R14).
const LIMITS = { id: 128, label: 100, title: 200, needs: 80, tool: 200, agent: 128 };
const MAX_BYTES = 2048;

const cut = (value, max) => value.slice(0, max).replace(/[\ud800-\udbff]$/, ''); // no half character

function body(report) {
  const fitted = { ...report };
  for (const [field, max] of Object.entries(LIMITS)) {
    if (typeof fitted[field] !== 'string') continue;
    // Control characters take up to six bytes each in JSON.
    fitted[field] = cut(fitted[field].replace(/[\u0000-\u001f]/g, ' '), max);
  }
  const json = JSON.stringify(fitted);
  if (Buffer.byteLength(json) <= MAX_BYTES) return json;
  // The longest field, and one the relay already has from an earlier report.
  delete fitted.title;
  return JSON.stringify(fitted);
}

export function send(relayUrl, report, headerFile) {
  const child = spawn(
    'curl',
    [
      '--silent',
      '--globoff',
      '--max-time', '3',
      '-H', 'content-type: application/json',
      ...(headerFile ? ['-H', `@${headerFile}`] : []),
      '--data-binary', '@-',
      '--url', `${relayUrl.replace(/\/+$/, '')}/report`,
    ],
    // Windows looks for a program in the working folder first, and a project may
    // hold its own curl.exe.
    { cwd: homedir(), detached: true, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] },
  );
  child.on('error', () => {}); // no curl
  child.stdin.on('error', () => {});
  child.stdin.end(body(report));
  child.unref();
}
