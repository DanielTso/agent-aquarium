# Agent Aquarium Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tablet fish tank that shows every Claude Code session, cloud and PC, and makes "needs you" obvious.

**Architecture:** An account-level plugin reports small state events from hooks to a Cloudflare Worker with one Durable Object. The same Worker serves the tank page and pushes snapshots to it over a WebSocket.

**Tech Stack:** Node (plain ES modules, `node --test`) and `curl` for the hook; TypeScript, Wrangler and Vitest with `@cloudflare/vitest-plugin` (the renamed successor of vitest-pool-workers) for the relay; plain Canvas 2D for the page. Use current package versions and commit the lockfile.

**Spec:** `docs/superpowers/specs/2026-12-24-agent-aquarium-design.md`

## Global Constraints

- Hooks never block or slow a session, always exit 0, and print nothing.
- With no relay address or key configured, the hook does nothing.
- Runs on Linux (cloud) and on Windows terminal, desktop app, IDE extension and WSL.
- Sends through the session's HTTPS proxy and trusts its certificate bundle (use `curl`).
- Only the fields in `Report` leave a session. No command arguments, question text or output.
- `needs` is at most 80 characters.
- Heartbeats at most one a minute per session; a change of state is always sent at once.
- Workers Free plan. One SQLite-backed Durable Object with hibernating WebSockets.
- Report key can only post; view key can only read. Neither is committed or shown to an agent.
- "Gone quiet" after 15 minutes (working only). Removal after 12 hours, never for `needs_you`.
- Sound off until turned on. All art original.
- Deploying, saving the plugin to the account and saving the network secret each need the owner's yes.

## Review Focus

1. A parallel tool or a subagent finishes while a permission prompt is open: the fish stays `needs_you` (Tasks 3, 4).
2. A shell command carries a secret in an assignment or quotes: `needs` never contains it (Task 2).
3. Context compaction restarts the session mid-turn: a working fish stays working (Task 2).
4. The PC clock is wrong: quiet and expiry use the relay's clock, not the sender's (Task 4).
5. Relay down, slow or erroring, or hook input is not JSON: the session notices nothing (Task 3).

## Pre-flight Rulings

These refine the tasks below and win over them where they differ. Include the ones for a task in its dispatch.

- R1 (Task 1): also register PermissionDenied, Elicitation, SubagentStart and SubagentStop. `hooks.json` needs the
  top-level `"hooks"` wrapper. SessionEnd is registered without `async` (its hooks share 1.5 s). `log.mjs` exports
  `summarise` and only runs as a hook when executed directly. Add `probe/README.md`: exact steps for the owner, and
  how to print the log in each setup.
- R2 (Task 2): test that `tool_name` becomes `tool` and `agent_id` becomes `agent`, and that PermissionRequest for
  an ordinary tool gives `needs_you` with its needs line.
- R3 (Task 2): PowerShell counts as a shell. If a quote or backslash appears before the program name, or the program
  name is not `^[A-Za-z0-9_.+-]{1,32}$` after taking the basename, send the tool name only.
  Test: `TOKEN=a\\ hunter2 curl` gives `Bash`.
- R4 (Task 3): SessionEnd is registered without `async`; `Interrupt` ignores `async`. Every handler has a short
  `timeout`. The state file name keeps only `[A-Za-z0-9_-]` from the session id.
- R5 (Task 4): ordering compares a report's `at` with the `at` of the last state *change*, so a parallel tool's
  heartbeat cannot cause an earlier permission prompt to be ignored. Test: working at 0, working (Read) at 2,
  needs_you at 1 gives `needs_you`.
- R6 (Task 4): a wait raised by a subagent is cleared only by the same tool from the same subagent, `your_turn` or
  `gone`, never by main-agent activity. After a denial a fish may keep tapping until the turn ends.
- R7 (Task 4): only bad-key requests are slowed, counted per client address. A valid key is never refused.
- R8 (Task 6): the page pings every 10 s and measures ages with the relay's clock (`now` in the message).
- R9 (all tasks): Node 22 does not accept a test folder; run `node --test "<folder>/*.test.mjs"`.
- R10 (Task 1): cloud sessions offer only Accept edits, Plan and Auto, so Step 6 cannot assume a prompt appears there.
  The probe README says how to try to force one, and "no prompt appeared" is recorded as its own result.
- R11 (Task 7): the repository is public. Do not commit the deployed relay address: `plugin/config.json` keeps
  `"relayUrl": ""` in git, and the address is filled in only in the copy saved to the owner's account.
- R12 (Tasks 3, 4): a session can have several prompts open. The relay keeps a list of open waits: each `needs_you`
  report adds one (`AskUserQuestion` and `ExitPlanMode` at most one per tool and agent, as two hooks report them),
  and each matching completion removes one. The fish stays `needs_you` while any remain, showing the oldest's line.
  In the plugin every `needs_you` report and every completion of an awaited tool is sent, never throttled.

- R13 (Task 4): a `needs_you` report is ignored as stale only if something that ends its wait was sent after it:
  `your_turn` or `gone`, or, for a main-agent wait, a new prompt or an API error. Another tool finishing never does.
  This narrows R5. A late prompt report may then tap until the turn ends.
- R14 (Task 3): the plugin cuts fields to the relay's limits before sending (id 128, label 100, title 200, needs 80,
  tool 200, agent 128); a report over a limit is rejected whole.

- R15 (Tasks 2, 3, 4): two calls to one tool must not clear each other. Completion reports (PostToolUse,
  PostToolUseFailure) carry the same `needs` line as the prompt would (`has a question` and `plan to approve` for
  those two tools), and a wait is removed only when tool, agent and `needs` all match. A working fish shows no line.
  The plugin's throttle matches on all three.
- R16 (Task 4): a report counts as late only if it is older than what it is compared with by 60 s or less. Older
  than that means the sender's clock moved, and it is applied as new.

- R17 (Tasks 2, 3): the plugin keeps a hash of each awaited call's `tool_input` in its local state file only, and
  puts `needs` on a completion report only when the completed call's input matches one. So `git status` cannot
  clear a waiting `git push`, and nothing new leaves the session. If the state cannot be read, send no `needs`.

- R18 (Task 2): a `UserPromptSubmit` whose `prompt` starts with `<task-notification>`, `<agent-message` or
  `[SYSTEM NOTIFICATION` is not the person. Report `working` with `tool: 'notification'`, which ends no wait.
- R19 (Task 2): with `CLAUDE_CODE_REMOTE` set and no `CLAUDE_CODE_REMOTE_SESSION_ID`, return `null`.
- R20 (Tasks 2, 3): R17's input matching does not apply to `AskUserQuestion` and `ExitPlanMode`. Their completions
  always carry their fixed line, because their input can change once answered and they have one wait per agent.

- R21 (Tasks 2, 3): a connector asking for input also waits for the owner. `Elicitation` reports `needs_you` and
  `ElicitationResult` reports `working`, both with `tool: 'Elicitation'` and the line `needs input`, and no message
  text. R17's matching does not apply. Task 3 registers both; their hooks must print nothing and exit 0, as exit 2
  declines the request.

- R22 (Task 2): R18's harness prefixes also include `<wake`, `<webhook-payload`, `<child-session-event` and
  `<cross-session-message`. Taking a typed prompt for a harness one only leaves a fish tapping until the turn ends;
  the opposite mistake calms a waiting fish.

- R23 (Task 7): instead of `keys.mjs` alone, the owner runs one script, `scripts/setup.mjs`, on their PC. It installs
  the relay's packages, signs in to Cloudflare if needed, deploys, makes and stores the two keys, writes
  `~/.claude/aquarium-key`, and writes a plugin `.zip` with the relay address filled in to their Downloads folder. It
  prints the report key once and the pairing link with a QR code. Keys and the address never enter git or a chat.
  Running it again redeploys and rebuilds the zip; keys change only with `--new-keys`. Running it is the owner's yes
  to deploy.

- R24 (Task 8): "no chime on reconnect" means waits the page already knew stay silent. A wait that began while the
  socket was down chimes once when it arrives. The first snapshot after a page load stays silent.

## Build Order

Tasks 4-6 may be built before the probe results, on the owner's "continue". Tasks 2, 3 and 7 wait for them.

## File Structure

```
probe/                      throwaway plugin (Task 1)
plugin/
  .claude-plugin/plugin.json
  config.json               {"relayUrl": ""}
  hooks/hooks.json
  hooks/report.mjs          entry: stdin -> map -> throttle -> send
  hooks/lib/needs.mjs       safe "needs" line
  hooks/lib/map.mjs         hook event -> Report
  hooks/lib/throttle.mjs    what is worth sending
  hooks/lib/context.mjs     context fill from transcript
  hooks/lib/send.mjs        detached curl
  test/*.test.mjs
relay/
  wrangler.jsonc
  src/index.ts              routes and auth
  src/tank.ts               Durable Object: state, sockets, sweep
  src/types.ts
  public/index.html, tank.js, model.js
  test/*.test.ts, test/model.test.mjs
scripts/keys.mjs            owner-run key setup and pairing QR
```

---

### Task 1: Probe (gate)

**Files:** Create `probe/.claude-plugin/plugin.json`, `probe/hooks/hooks.json`, `probe/hooks/log.mjs`, `probe/test/log.test.mjs`, `docs/probe-findings.md`

**Interfaces:**
- Produces: `summarise(input: object, env: object): object`, one JSON line per event in `<os.tmpdir()>/aquarium-probe.jsonl`; `docs/probe-findings.md`, which Tasks 2 and 3 read.

- [ ] **Step 1: Write the failing test**

```js
test('summary names fields and never copies content', () => {
  const out = summarise({ hook_event_name: 'PermissionRequest', tool_name: 'Bash',
    tool_input: { command: 'echo hunter2' }, prompt: 'hunter2', session_id: 's1' }, {});
  assert.equal(out.event, 'PermissionRequest');
  assert.equal(out.tool, 'Bash');
  assert.ok(out.fields.includes('tool_input'));
  assert.ok(!JSON.stringify(out).includes('hunter2'));
});
```

- [ ] **Step 2: Run `node --test "probe/test/*.test.mjs"`.** Expected: FAIL, `summarise` not found.
- [ ] **Step 3: Implement `log.mjs`.** Record: time, event, field names, `tool`, `hasAgentId`, `source`, `reason`, `notification_type`, background task count, `context_window`, the key names of the transcript's last `usage`, whether `CLAUDE_CODE_REMOTE` and `CLAUDE_CODE_REMOTE_SESSION_ID` are set.
- [ ] **Step 4: Register** `log.mjs` in `hooks.json` for SessionStart, UserPromptSubmit, PermissionRequest, PreToolUse, PostToolUse, PostToolUseFailure, Stop, StopFailure, Interrupt, Notification, SessionEnd, each `"async": true`. Command: `node "${CLAUDE_PLUGIN_ROOT}/hooks/log.mjs"`.
- [ ] **Step 5: Run `node --test "probe/test/*.test.mjs"`.** Expected: PASS. Commit.
- [ ] **Step 6: With the owner's yes, save the probe to their account.** In a new cloud session and in each PC setup, do in order: ask for a question (AskUserQuestion); trigger a permission prompt and approve a command that runs 30 seconds; trigger one and deny; trigger one and press Esc; start a background task; end the session.
- [ ] **Step 7: Write `docs/probe-findings.md`:** a table of event by setup (fired or not), event order and delay around approve, deny and Esc, the shape of `usage` and `context_window`, and the plugin sync result per setup.
- [ ] **Step 8: Gate.** If PermissionRequest or the AskUserQuestion PreToolUse does not fire in a cloud session, **stop and take it to the owner**. If a setup did not receive the plugin, record how to install it there. Remove the probe from the account. Commit.

---

### Task 2: Safe needs line and event mapping

**Files:** Create `plugin/hooks/lib/needs.mjs`, `plugin/hooks/lib/map.mjs`, `plugin/test/needs.test.mjs`, `plugin/test/map.test.mjs`

**Interfaces:**
- Produces: `needsLine(toolName: string, toolInput: object): string`
- Produces: `mapEvent(input: object, env: object, now: number, label: string): Report | null`

```ts
type State = 'working' | 'needs_you' | 'your_turn' | 'sick' | 'gone';
type Report = { v: 1; id: string; source: 'cloud' | 'pc'; label: string; title?: string;
  state: State; at: number; needs?: string; context?: number;   // 0-100
  tool?: string; agent?: string; cloudRef?: string };           // cloudRef: 'session_...'
```

- [ ] **Step 1: Write the failing tests**

```js
const sh = (command) => needsLine('Bash', { command });
test('shell: program only', () => assert.equal(sh('npm test -- --grep hunter2'), 'Bash: npm'));
test('shell: assignment skipped', () => assert.equal(sh('TOKEN=hunter2 curl https://x'), 'Bash: curl'));
test('shell: quotes before the program give the tool only', () => {
  assert.equal(sh('TOKEN="a hunter2 b" curl x'), 'Bash');
  assert.equal(sh('"C:\\Program Files\\x.exe" hunter2'), 'Bash');
});
test('file tools: file name only', () =>
  assert.equal(needsLine('Edit', { file_path: 'C:\\Users\\me\\src\\app.ts' }), 'Edit: app.ts'));
test('mcp tools', () => assert.equal(needsLine('mcp__github__create_issue', {}), 'github: create_issue'));
test('capped', () => assert.ok(needsLine('x'.repeat(200), {}).length <= 80));
```

```js
const ev = (e, extra = {}) => mapEvent({ hook_event_name: e, session_id: 's1', ...extra }, {}, 1000, 'repo');
test('states', () => {
  assert.equal(ev('UserPromptSubmit').state, 'working');
  assert.equal(ev('PostToolUse', { tool_name: 'Read' }).state, 'working');
  assert.equal(ev('PostToolUseFailure', { tool_name: 'Read' }).state, 'working');
  assert.equal(ev('Stop').state, 'your_turn');
  assert.equal(ev('Stop', { background_tasks: [{}] }).state, 'working');
  assert.equal(ev('StopFailure').state, 'sick');
  assert.equal(ev('Interrupt').state, 'your_turn');
  assert.equal(ev('SessionEnd').state, 'gone');
  assert.equal(ev('SessionStart', { source: 'startup' }).state, 'your_turn');
});
test('compaction does not reset state', () => assert.equal(ev('SessionStart', { source: 'compact' }), null));
test('questions and plans carry no text', () => {
  for (const [tool, line] of [['AskUserQuestion', 'has a question'], ['ExitPlanMode', 'plan to approve']])
    for (const e of ['PreToolUse', 'PermissionRequest']) {
      const r = ev(e, { tool_name: tool, tool_input: { plan: 'hunter2' } });
      assert.equal(r.state, 'needs_you');
      assert.equal(r.needs, line);
    }
});
test('other PreToolUse is ignored', () => assert.equal(ev('PreToolUse', { tool_name: 'Read' }), null));
test('cloud link ref', () => assert.equal(mapEvent({ hook_event_name: 'Stop', session_id: 's1' },
  { CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_AB' }, 1, 'r').cloudRef, 'session_AB'));
test('no content leaves', () => assert.ok(!JSON.stringify(
  ev('UserPromptSubmit', { prompt: 'hunter2', cwd: '/home/hunter2' })).includes('hunter2')));
```

- [ ] **Step 2: Run `node --test "plugin/test/*.test.mjs"`.** Expected: FAIL, modules not found.
- [ ] **Step 3: Implement both.** Change the mapping only where `docs/probe-findings.md` shows a different event or field, and update the test with it.
- [ ] **Step 4: Run again.** Expected: PASS. Commit.

---

### Task 3: Throttle, context, send, entry point

**Files:** Create `plugin/hooks/lib/{throttle,context,send}.mjs`, `plugin/hooks/report.mjs`, `plugin/hooks/hooks.json`, `plugin/.claude-plugin/plugin.json`, `plugin/config.json`; tests `plugin/test/{throttle,context,report}.test.mjs`

**Interfaces:**
- Consumes: `mapEvent`, `Report`
- Produces: `decide(prev: Mem | null, report: Report, event: string, now: number): { send: boolean; next: Mem }`, where `Mem = { state, sentAt, waiting: { tool, agent } | null }`, kept in `<tmpdir>/aquarium-<id>.json`
- Produces: `contextFill(transcriptPath: string, windowSize: number): number | undefined`
- Produces: `send(relayUrl: string, report: Report, headerFile: string | null): void`
- PC header file: `~/.claude/aquarium-key`, one line `X-Aquarium-Key: <key>`. Cloud sends no key header (the proxy adds it).

- [ ] **Step 1: Write the failing tests**

```js
const r = (state, tool, agent) => ({ state, tool, agent });
test('heartbeat throttled, change sent at once', () => {
  let m = decide(null, r('working'), 'UserPromptSubmit', 0).next;
  assert.equal(decide(m, r('working', 'Read'), 'PostToolUse', 59_000).send, false);
  assert.equal(decide(m, r('working', 'Read'), 'PostToolUse', 61_000).send, true);
  assert.equal(decide(m, r('your_turn'), 'Stop', 1_000).send, true);
});
test('finishing the awaited tool is never throttled', () => {
  let m = decide(null, r('needs_you', 'Bash'), 'PermissionRequest', 0).next;
  m = decide(m, r('working', 'Read'), 'PostToolUse', 1_000).next;       // parallel tool
  assert.equal(decide(m, r('working', 'Bash'), 'PostToolUse', 2_000).send, true);
});
```

`context.test.mjs`: a transcript fixture whose last assistant usage sums to 50 000 (`input_tokens` + `cache_read_input_tokens` + `cache_creation_input_tokens`) with window 200 000 gives `25`; a missing file, a garbage last line, or no window size gives `undefined`. Read at most the last 64 KB.

`report.test.mjs` runs `report.mjs` as a child process with a temporary HOME and relay URL, and asserts for each case **exit 0, empty stdout and stderr, under 1000 ms**: stdin `not json`; empty `relayUrl`; URL on a closed port; a server that never answers; a server returning 500; PC with no key file (and no request made). One success case asserts the local server received exactly the `Report` keys and the `X-Aquarium-Key` header from the file.

- [ ] **Step 2: Run `node --test "plugin/test/*.test.mjs"`.** Expected: FAIL.
- [ ] **Step 3: Implement.** `send` spawns `curl --silent --max-time 3 -H "content-type: application/json" --data-binary @-` (plus `-H @<headerFile>`), `detached`, `windowsHide`, output ignored, then `unref()`. Label: git `origin` repository name, else folder name. `title` from `session_title`. `AQUARIUM_RELAY_URL` overrides `config.json` for tests. `hooks.json` registers the events from Task 2 (`PreToolUse` with matcher `AskUserQuestion|ExitPlanMode`), all `"async": true`.
- [ ] **Step 4: Run again.** Expected: PASS. Commit.

---

### Task 4: Relay ingest and tank state

**Files:** Create `relay/{package.json,wrangler.jsonc,vitest.config.ts}`, `relay/src/{types,index,tank}.ts`, `relay/test/{helpers,ingest.test,tank.test}.ts`

**Interfaces:**
- Consumes: `Report` (mirrored in `types.ts`)
- Produces: `POST /report` with `X-Aquarium-Key` equal to secret `REPORT_KEY`: 204, else 400, 401, 413 (body over 2048 bytes), 429
- Produces: `type Fish = Report & { since: number; seen: number }` (both relay-clock ms)
- Produces: Durable Object `Tank`: `apply(report: Report, now: number): void`, `list(): Fish[]`, `sweep(now: number): void`
- Test helper: `call(path: string, init?: RequestInit): Promise<Response>`, bound to the pool's current worker-fetch API

- [ ] **Step 1: Write the failing tests** (`base(x)` builds a valid `Report` with overrides)

```ts
test('auth and limits', async () => {
  expect((await post(base(), 'wrong')).status).toBe(401);
  expect((await post(base(), VIEW_KEY)).status).toBe(401);
  expect((await post('x'.repeat(3000), REPORT_KEY)).status).toBe(413);
  expect((await post({ v: 1 }, REPORT_KEY)).status).toBe(400);
  expect((await post(base(), REPORT_KEY)).status).toBe(204);
});
test('21st bad key in a minute is slowed', ...);        // 20 x 401, then 429
test('unknown fields are dropped', ...);                // apply {...base(), prompt:'x'}; list()[0] has no prompt
test('older report ignored; gone stays gone', ...);     // at 10 then at 5; gone at 20 then working at 15
test('only the awaited tool clears needs_you', () => {
  tank.apply(base({ state: 'needs_you', tool: 'Bash', needs: 'Bash: npm', at: 1 }), 100);
  tank.apply(base({ state: 'working', tool: 'Read', at: 2 }), 101);
  tank.apply(base({ state: 'working', tool: 'Bash', agent: 'sub1', at: 3 }), 102);
  expect(tank.list()[0].state).toBe('needs_you');
  tank.apply(base({ state: 'working', tool: 'Bash', at: 4 }), 103);
  expect(tank.list()[0].state).toBe('working');
});
test('relay clock, not sender clock', ...);             // at: 0 with now: T gives seen === T and survives sweep(T + 1000)
test('sweep keeps waiting fish', ...);                  // sweep(now + 12h + 1): working, your_turn, sick removed; needs_you kept
test('at most 100 fish, waiting ones evicted last', ...);
```

A `working` report with no `tool` (a new prompt), `your_turn`, `sick` or `gone` also clears `needs_you`. `title` is kept when a later report omits it.

- [ ] **Step 2: Run `npm --prefix relay test`.** Expected: FAIL.
- [ ] **Step 3: Implement.** Compare keys with a constant-time comparison. Keep `gone` as a tombstone for 5 minutes, hidden from `list()`. Persist in the object's SQLite.
- [ ] **Step 4: Run again.** Expected: PASS. Commit.

---

### Task 5: Relay view socket and sweep

**Files:** Modify `relay/src/{index,tank}.ts`; test `relay/test/view.test.ts`

**Interfaces:**
- Produces: `GET /ws`, WebSocket with subprotocols `['aquarium', VIEW_KEY]`, replies with protocol `aquarium`
- Produces: message `{ type: 'tank', now: number, fish: Fish[] }` on connect and after every change; `ping` is auto-answered `pong`

- [ ] **Step 1: Write the failing tests:** no key, wrong key and `REPORT_KEY` give 401; a valid socket receives the current snapshot; a posted report pushes a new one; `ping` returns `pong`; the hourly alarm calls `sweep` and reschedules.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement** with `acceptWebSocket` and `setWebSocketAutoResponse`.
- [ ] **Step 4: Run again.** Expected: PASS. Commit.

---

### Task 6: Tank page, working but plain

**Files:** Create `relay/public/{index.html,model.js,tank.js}`, `relay/test/model.test.mjs`

**Interfaces:**
- Consumes: the `tank` message
- Produces: `view(fish: Fish[], now: number, released: Record<string, number>): ViewFish[]`, adding `mood: 'swim' | 'float' | 'tap' | 'sick' | 'quiet' | 'unsure'`, ordered back to front

- [ ] **Step 1: Write the failing tests:** working and `now - seen > 900_000` is `quiet`; `needs_you` is `tap`, and after 12 hours `unsure` (still drawn); the longest-waiting fish is last (front); a fish released at `seen = S` is hidden and returns when `seen > S`.
- [ ] **Step 2: Run `node --test relay/test/model.test.mjs`.** Expected: FAIL.
- [ ] **Step 3: Implement `model.js`, then the page:** key read from the URL fragment, stored in `localStorage`, fragment removed; reconnect with backoff; a plain "lost the relay" banner after 30 s without a `pong`, fish greyed; screen wake lock re-acquired on visibility; label on each fish; tap shows label, state, time in state, context and the `claude.ai/code/<cloudRef>` link; long press releases an `unsure` fish (stored locally only). All text set with `textContent`.
- [ ] **Step 4: Run the tests (PASS), then `wrangler dev` with fake reports and check in Playwright at 1280x800:** a `needs_you` fish is in front with its line; stopping the server shows the banner; a label of `<img src=x onerror=alert(1)>` appears as text. Commit.

---

### Task 7: Keys, deploy and end to end

**Files:** Create `scripts/keys.mjs`, `README.md`; modify `plugin/config.json`

**Interfaces:**
- Consumes: everything above
- Produces: a deployed relay; the plugin on the owner's account

- [ ] **Step 1: Write `keys.mjs`** (owner runs it on the PC): generates two 32-byte base64url keys, pipes each to `wrangler secret put`, writes `~/.claude/aquarium-key`, prints the report key once for the cloud form and the pairing link `<relay>/#<view key>` as a terminal QR code. Test: given a fake `wrangler`, both secrets are set, they differ, and the file has the header line.
- [ ] **Step 2: With the owner's yes, deploy.** Put the URL in `plugin/config.json`. Commit.
- [ ] **Step 3: The owner runs `keys.mjs`** and, for WSL, copies the key file into the WSL home.
- [ ] **Step 4: With the owner's yes, save the network secret** for the relay host, header `X-Aquarium-Key`, no prefix, on the Default environment.
- [ ] **Step 5: With the owner's yes, save the plugin to their account.**
- [ ] **Step 6: Check each "Done means" line of the spec** from a new cloud session and each PC setup; inspect what the relay stored for extra fields; disconnect the relay URL and confirm sessions behave as before. Record results in `README.md`. Commit.

---

### Task 8: Art, motion and sound

**Files:** Modify `relay/public/tank.js`, `index.html`

**Interfaces:** Consumes `ViewFish`. No changes to the model or relay.

- [ ] **Step 1: Draw original fish** (Canvas 2D): each mood reads without its label; girth grows with `context`; a fish leaving swims off.
- [ ] **Step 2: Add sound,** off until a tap on a speaker control; one chime when a fish starts waiting, none on reconnect.
- [ ] **Step 3: Check in Playwright at 1280x800** with 1, 8 and 40 fish: screenshots for the owner, waiting fish never covered, frame time under 16 ms with 40.
- [ ] **Step 4: Owner looks at it on the tablet** and says what to change. Commit.
