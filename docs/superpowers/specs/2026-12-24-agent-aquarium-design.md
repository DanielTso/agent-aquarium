# Agent Aquarium: design

Date: 2026-12-24
Status: approved by the owner, 2026-12-24

## Intent

A full-screen fish tank on the owner's Samsung Android tablet. Each Claude Code session is one fish.
At a glance the owner sees which sessions are working and which one needs them.

Why (the designer's reading, not the owner's words): it should be fun to leave running, and it must be
trustworthy at the moment a session needs the owner.

Single owner, personal use.

## Goals

- Show every Claude Code session the owner runs, both cloud sessions and sessions on their Windows PC.
- Make "needs you" impossible to miss within a few seconds of it happening.
- Be look-only and safe to leave on all day.
- Be something the owner enjoys looking at.

## Non-goals

- Approving, answering or sending anything to a session from the tablet.
- Antigravity CLI or any agent other than Claude Code.
- Cost figures, history, charts or analytics.
- Phone or push notifications. The tablet stays on the tank all day (owner).
- More than one user or an account system.

## Anti-goals (failures even if it technically works)

- A tank that shows a calm fish while a session is stuck waiting, or an alarm for one that is not.
- Reporting that slows, blocks or breaks a session.
- Conversation text, code, commands or secrets leaving a session.
- A status dashboard with fish pasted on it. The fish carry the meaning.

## How it works

```
cloud sessions --+
                 +--> Aquarium plugin (hooks) --HTTPS--> relay (Cloudflare) --> tank page on tablet
PC sessions -----+
```

### 1. Plugin

One Claude Code plugin with command hooks. The owner adds it to their claude.ai account
(claude.ai/customize/plugins, or "save to my account"), which makes it available in new cloud
sessions and syncs it to Claude Code on the PC when signed in with the same account.

Events used and what they mean:

| Hook event | Fish state |
|---|---|
| SessionStart | appears, "your turn" |
| UserPromptSubmit | working |
| PermissionRequest | needs you |
| PreToolUse, matching AskUserQuestion or ExitPlanMode | needs you |
| PostToolUse, PostToolUseFailure | working (clears "needs you") |
| Stop, with no background tasks | your turn |
| Stop, with background tasks still running | working |
| StopFailure | sick (API error, such as a rate limit) |
| Interrupt | your turn |
| SessionEnd | swims off |

Rules for the hook:

- It never blocks or slows a session: run asynchronously, short network timeout, always exit 0.
- It prints nothing. Output from some hooks is added to the model's context.
- With no relay address or key configured it does nothing.
- It must work on Linux (cloud) and on all four ways the owner runs Claude Code on the PC: Windows
  terminal, desktop app, IDE extension, and WSL.
- It must send through the cloud session's HTTPS proxy and trust its certificate bundle. Note that
  Node's built-in fetch ignores proxy variables by default.
- Heartbeats are throttled to at most one a minute per session. A change of state is always sent at once.
- Because hooks run asynchronously, events can arrive out of order. Each carries a time, and the relay
  ignores an event older than the state it already holds.

Clearing "needs you": answering a question fires PostToolUse at once. Approving a permission prompt is
not expected to fire anything until the approved tool finishes, so that fish keeps tapping until then. A
denial or Esc clears on the next event from the session. The tank must never show a fish as calm while
it may still be waiting, so it does not guess.

Every session that runs the plugin appears, including scheduled and session-started ones. Short runs
swim in and out.

### 2. What leaves a session

Only these fields:

- session id
- where it runs: cloud or PC
- label: repository name, else folder name (session title too, if the hook input provides one)
- state and time
- "needs" line, at most 80 characters, built from a fixed pattern: the tool name plus the program name
  (for shell commands) or the file name (for file tools). Questions and plans show only "has a question"
  or "plan to approve". No command arguments, question text or output.
- context fill percentage, if it can be read (see the probe)
- added while planning: the tool name and subagent id (so only the awaited tool clears "needs you"), and
  for cloud sessions the claude.ai session reference used for the link

### 3. Relay

A Cloudflare Worker with one SQLite-backed Durable Object, intended to fit the Workers Free plan.

- Accepts events, holds the current state of each session, and pushes changes to the tablet over a
  WebSocket (hibernating, so an idle tank costs nothing).
- Serves the tank page from the same address.
- Two separate secrets: a report key that can only post events, and a view key that can only read.
  Both are long random strings.
- Limits body size, field lengths and the number of fish, and slows repeated bad-key attempts.
- Nothing it receives can reach back into a session.

Stale fish: a working fish with no news for 15 minutes dims to "gone quiet". A reclaimed cloud
container may never send SessionEnd, so a fish that is not waiting on the owner is removed after 12
hours without news. A "needs you" fish is never removed by time alone: after 12 hours it fades to
"still waiting?" and a long press releases it from the tank (which changes nothing in the session).

### 4. Keys

- Cloud: the report key is saved as a network secret on the owner's Default cloud environment, header
  `X-Aquarium-Key`, for the relay's host. The network proxy adds it, so sessions never hold it. Saving
  it also allows that host.
- PC: the report key is stored in a file under the owner's user profile, outside any repository. WSL has
  its own home folder, so it needs its own copy.
- Tablet: the owner opens a one-time link (QR code) carrying the view key in the URL fragment. The page
  stores it.
- Keys are never committed. The relay address is plugin configuration, not a secret.

### 5. Tank page

- One fish per session, labelled.
- Working fish swim. "Your turn" fish float calmly with a small bubble and do not demand attention.
- A "needs you" fish comes to the front, taps the glass and shows its needs line and how long it has
  waited. With several, the longest-waiting is in front.
- Sick fish look unwell. Quiet fish dim.
- Fish get fatter as context fills.
- Tapping a fish shows label, state, time in state, context and, for cloud sessions, a link that opens
  the session on claude.ai.
- Sound is off until the owner turns it on.
- If the page loses the relay, it says so clearly instead of showing stale fish as current.
- It keeps the tablet screen awake while visible.
- All art is original.

## Constraints

- The owner's cloud environment blocks unlisted hosts. The owner has one cloud environment, Default, so
  one saved key covers all cloud sessions. A new environment would need its own.
- Hooks in `~/.claude/settings.json` do not run in cloud sessions. Plugins installed only on the PC are
  not available there either, hence the account-level plugin.
- Free tier hosting is the target.
- Cloud sessions offer only Accept edits, Plan and Auto, and run most commands without asking (checked in the
  docs while building). There, "needs you" will mostly mean a question or a plan to approve.
- The page runs in the tablet's browser, over HTTPS, full screen. Sound needs a tap first.

## Approaches considered

| Approach | Trade-off | Outcome |
|---|---|---|
| A. Account plugin plus small relay | One path for every session; nothing to host on the PC; Claude Code only; relay is on the internet | Chosen by the owner |
| B. A, plus ccdeck feeding the relay from the PC | Adds Antigravity sessions and cost; second data path; ccdeck not yet run on Windows | Not chosen |
| C. Hooks committed into each repository | Versioned and visible; repeated per repository; does not load in sessions with several repositories | Ruled out |
| D. A scheduled task that reads the cloud session list | No hooks; runs hourly at best, too slow for "needs you" | Ruled out |

## Decided

- Cloud sessions and PC sessions both appear (owner).
- The PC setups are Windows terminal, desktop app, IDE extension and WSL (owner).
- The tablet stays on the tank (owner).
- Approach A (owner).
- Cloudflare for the relay, because it can hold live connections and the owner already uses it
  (designer's call).
- Waiting fish are not expired by time; every plugin session appears (designer's calls).
- "Your turn" does not tap the glass; only permission prompts, questions and plans do (designer's call).
- Questions and plans show no text (designer's call, to keep conversation inside the session).

## Order of work

1. **Probe, before anything else.** A throwaway plugin that writes each hook event's name and field
   names to a local file. Run it in a cloud session and in each of the four PC setups. It must show: PermissionRequest and
   PreToolUse(AskUserQuestion) fire; Stop reports background tasks; the account plugin reaches a new
   cloud session and each PC setup (plugin sync is documented for terminal sessions; the desktop app,
   IDE extension and WSL are unverified); and whether context window size and token use can be read. It must also record the order
   and timing of events around approving, denying and pressing Esc on a permission prompt. Only session-start hooks
   from account plugins have been seen to run so far. If "needs you" events do not fire in cloud
   sessions, stop and revisit the design with the owner.
2. Relay and tank page driven by made-up events.
3. The real plugin and key setup, checked end to end from a cloud session and from the PC.
4. Art, motion and sound.

Deploying the relay, saving the plugin to the account and saving the network secret each need the
owner's go-ahead.

## Done means

- A permission prompt or question in a cloud session and in a PC session each turns the right fish to
  "needs you" within 5 seconds. Answering a question turns it back within 5 seconds. An approved
  permission turns it back when the approved tool finishes, unless the probe finds an earlier signal.
- With the relay unreachable, sessions behave exactly as before.
- Inspecting what the relay received shows only the listed fields.
- The tablet shows the tank for a working day without being touched.

## Left to the builder

Rendering technique, visual style, fish behaviour and animation, the hook script's language (within the
rules above), data shapes, tests and tooling.
