// One hook input becomes one report, or nothing. Only the fields built here leave
// a session: nothing else from the input is copied.
import { needsLine } from './needs.mjs';

const ASKS = new Set(['AskUserQuestion', 'ExitPlanMode']);
// Turns the harness starts itself, such as a subagent reporting back.
const HARNESS_TAGS = [
  '<task-notification>',
  '<agent-message',
  '[SYSTEM NOTIFICATION',
  '<wake',
  '<webhook-payload',
  '<child-session-event',
  '<cross-session-message',
];

const text = (value) => (typeof value === 'string' && value !== '' ? value : undefined);

// A connector asking the person for input, and the answer. Nothing of either is
// read: the relay pairs them on this tool and line.
const elicitation = (state) => ({ state, tool: 'Elicitation', needs: 'needs input' });

// What the event says about the session, or null if nothing.
function change(input) {
  const tool = text(input.tool_name);
  const call = (state) => ({ state, tool, needs: text(needsLine(tool, input.tool_input)) });
  switch (input.hook_event_name) {
    case 'SessionStart':
      // Compaction restarts a session in the middle of its turn.
      return input.source === 'compact' ? null : { state: 'your_turn' };
    case 'UserPromptSubmit': {
      // A working report with no tool and no agent tells the relay that the
      // person has moved on, which ends waits. A harness turn must not.
      const { prompt } = input;
      const harness = typeof prompt === 'string' && HARNESS_TAGS.some((tag) => prompt.startsWith(tag));
      return harness ? { state: 'working', tool: 'notification' } : { state: 'working' };
    }
    case 'PreToolUse':
      return ASKS.has(tool) ? call('needs_you') : null;
    case 'PermissionRequest':
      return call('needs_you');
    case 'PostToolUse':
    case 'PostToolUseFailure':
      // With no tool it would read as a new prompt.
      return tool ? call('working') : null;
    case 'Elicitation':
      return elicitation('needs_you');
    case 'ElicitationResult':
      return elicitation('working'); // also after a decline or cancel
    case 'Stop': {
      const { background_tasks: tasks } = input;
      return { state: Array.isArray(tasks) && tasks.length > 0 ? 'working' : 'your_turn' };
    }
    case 'StopFailure':
      return { state: 'sick' };
    case 'Interrupt':
      return { state: 'your_turn' };
    case 'SessionEnd':
      return { state: 'gone' };
    default:
      return null;
  }
}

// The link reference, if it is one the relay accepts: a bad one would have the
// whole report refused.
function linkRef(remoteId) {
  const ref = `session_${remoteId.replace(/^(cse|session)_/, '')}`;
  return /^session_[A-Za-z0-9_-]{1,120}$/.test(ref) ? ref : undefined;
}

export function mapEvent(input, env, now, label) {
  const cloud = Boolean(env?.CLAUDE_CODE_REMOTE);
  const remoteId = text(env?.CLAUDE_CODE_REMOTE_SESSION_ID);
  // A cloud container runs a short warm-up session with no id: it is not a fish.
  if (cloud && !remoteId) return null;
  const id = text(input?.session_id);
  const found = id && change(input);
  if (!found) return null;
  const report = {
    v: 1,
    id,
    source: cloud ? 'cloud' : 'pc',
    label,
    title: text(input.session_title),
    state: found.state,
    at: now,
    needs: found.needs,
    tool: found.tool,
    agent: text(input.agent_id),
    cloudRef: cloud ? linkRef(remoteId) : undefined,
  };
  return Object.fromEntries(Object.entries(report).filter(([, value]) => value !== undefined));
}
