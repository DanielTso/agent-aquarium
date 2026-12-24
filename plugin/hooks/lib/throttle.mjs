// What is worth sending, and which calls are still awaited. Pure: state.mjs keeps
// the memory between hooks.
//
// Mem = { state, sentAt, waiting: [{ tool, agent, hash, at }] }, where `state` and
// `sentAt` are those of the last report sent, and each wait is one permission
// prompt, with a hash of the call's input (R17).

const HEARTBEAT_MS = 60_000;
// As in the relay: a time further ahead than this is from before the clock went back.
const MAX_LATE_MS = 60_000;

export const COMPLETIONS = new Set(['PostToolUse', 'PostToolUseFailure']);
// Their input changes once answered, so they are not matched on it (R20).
const ASKS = new Set(['AskUserQuestion', 'ExitPlanMode']);

export function decide(prev, report, event, now, hash) {
  const { state, tool, agent } = report;
  // An event cannot end a wait raised after it.
  const answerable = (w) => w.at <= now || w.at - now > MAX_LATE_MS;
  let waiting = prev?.waiting ?? [];
  let out = report;
  let send = true;

  if (event === 'PermissionRequest') {
    if (tool !== undefined && !ASKS.has(tool)) waiting = [...waiting, { tool, agent, hash, at: now }];
  } else if (COMPLETIONS.has(event)) {
    if (!ASKS.has(tool)) {
      const done = waiting.find((w) => w.tool === tool && w.agent === agent && w.hash === hash && answerable(w));
      if (done) {
        waiting = waiting.filter((w) => w !== done);
      } else {
        // Not the awaited call: without its line the relay clears nothing. This
        // is also the only kind of report that is a mere heartbeat.
        const { needs, ...rest } = report;
        out = rest;
        // Neither an unreadable time nor a clock that went back counts as recent.
        const age = now - prev?.sentAt;
        send = prev?.state !== state || !(age >= 0 && age < HEARTBEAT_MS);
      }
    }
    // Waits are forgotten when the relay forgets them: one kept longer could
    // answer a later prompt on behalf of a call that did not wait.
  } else if (state === 'your_turn' || state === 'gone') {
    waiting = waiting.filter((w) => !answerable(w));
  } else if (state === 'sick' || (state === 'working' && tool === undefined && agent === undefined)) {
    waiting = waiting.filter((w) => w.agent !== undefined || !answerable(w));
  }

  const last = send ? { state, sentAt: now } : { state: prev.state, sentAt: prev.sentAt };
  return { send, report: out, next: { ...last, waiting } };
}
