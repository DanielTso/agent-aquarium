import { DurableObject } from 'cloudflare:workers';
import type { Fish, Report, State } from './types';

const TOMBSTONE_MS = 5 * 60_000;
const STALE_MS = 12 * 60 * 60_000;
const MAX_FISH = 100;
const MAX_WAITS = 50;
// A report that looks older than a stored time by more than this was not delayed:
// the sender's clock went back.
const MAX_LATE_MS = 60_000;
// Two hooks report each of these, so one prompt arrives twice.
const ONE_PER_CALLER = new Set(['AskUserQuestion', 'ExitPlanMode']);

const SWEEP_MS = 60 * 60_000;

const BAD_KEY_WINDOW_MS = 60_000;
const BAD_KEY_LIMIT = 20;
const MAX_CLIENTS = 1000;

// An open prompt. `at` is the sender's clock.
type Wait = { at: number; tool?: string; agent?: string; needs?: string };
// Sender `at`s: of the report that last changed the state, and of the latest
// reports that ended every wait and main-agent waits.
type Row = { fish: Fish; changedAt: number; endedAll: number; endedMain: number; waits: Wait[] };

const endsAll = ({ state }: Report) => state === 'your_turn' || state === 'gone';
// An API error, or a new prompt.
const endsMain = ({ state, tool, agent }: Report) =>
  state === 'sick' || (state === 'working' && tool === undefined && agent === undefined);

// A prompt is stale only if its own wait was ended after it was raised: dropping
// one because something else finished would show a waiting session as calm.
function isStale(prev: Row, report: Report): boolean {
  if (report.state !== 'needs_you') return report.at < prev.changedAt;
  return report.at < prev.endedAll || (report.agent === undefined && report.at < prev.endedMain);
}

// Brings stored times further ahead than that down to the new clock, so that
// every comparison of `at`s finds a report late only within that margin.
function followClock(row: Row, at: number): Row {
  const ahead = (stored: number) => stored - at > MAX_LATE_MS;
  return {
    ...row,
    changedAt: ahead(row.changedAt) ? at : row.changedAt,
    // An ending seen on the old clock says nothing about prompts on the new one.
    endedAll: ahead(row.endedAll) ? 0 : row.endedAll,
    endedMain: ahead(row.endedMain) ? 0 : row.endedMain,
    waits: row.waits.map((w) => (ahead(w.at) ? { ...w, at } : w)),
  };
}

function waitsAfter(waits: Wait[], report: Report): Wait[] {
  const { state, at, tool, agent, needs } = report;
  if (state === 'needs_you') {
    if (tool !== undefined && ONE_PER_CALLER.has(tool)) {
      const i = waits.findIndex((w) => w.tool === tool && w.agent === agent);
      // The same prompt again, or a later question: as new as the newest of them.
      if (i >= 0) return waits.with(i, { ...waits[i], at: Math.max(waits[i].at, at) });
    }
    return waits.length >= MAX_WAITS ? waits : [...waits, { at, tool, agent, needs }];
  }
  // A report cannot answer a prompt raised after it was sent.
  const answerable = (w: Wait) => w.at <= at;
  if (endsMain(report)) {
    return waits.filter((w) => w.agent !== undefined || !answerable(w));
  }
  if (state === 'working') {
    // `needs` tells one call of a tool from another.
    const done = waits.findIndex(
      (w) => w.tool === tool && w.agent === agent && w.needs === needs && answerable(w),
    );
    return waits.filter((_, i) => i !== done);
  }
  return waits.filter((w) => !answerable(w)); // your_turn, gone
}

export class Tank extends DurableObject<Cloudflare.Env> {
  // Held in memory only: a flood keeps the object awake, and a quiet minute
  // is the window anyway.
  private badKeys = new Map<string, { start: number; count: number }>();

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS fish (id TEXT PRIMARY KEY, state TEXT NOT NULL, seen INTEGER NOT NULL, data TEXT NOT NULL)',
    );
    // Answered by the runtime, so a page's pings never wake the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    // A failing alarm is retried only so often: put a lost one back.
    ctx.blockConcurrencyWhile(() => this.arm());
  }

  // Reached only through the Worker, which has checked the view key.
  override fetch(): Response {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    this.push(Date.now(), [server]);
    // The key was offered as a protocol too: it is never sent back.
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'aquarium' } });
  }

  // Viewers only watch: whatever they send, other than `ping`, is dropped.
  override webSocketMessage(): void {}

  // Without this answer a viewer that closes is left waiting for one. Its code is
  // not echoed, as some that arrive here (1005, 1006) cannot be sent.
  override webSocketClose(socket: WebSocket): void {
    socket.close(1000);
  }

  override async alarm(): Promise<void> {
    this.sweep(Date.now());
    await this.arm();
  }

  async apply(report: Report, now: number): Promise<void> {
    const row = this.ctx.storage.sql.exec<{ data: string }>('SELECT data FROM fish WHERE id = ?', report.id).toArray()[0];
    let prev: Row | undefined = row && JSON.parse(row.data);
    if (prev?.fish.state === 'gone' && now - prev.fish.seen > TOMBSTONE_MS) prev = undefined;
    if (prev) prev = followClock(prev, report.at);
    const endedAll = Math.max(prev?.endedAll ?? 0, endsAll(report) ? report.at : 0);
    const endedMain = Math.max(prev?.endedMain ?? 0, endsMain(report) ? report.at : 0);
    if (prev && isStale(prev, report)) {
      // Too old to change the fish, but the waits it ended are still over.
      if (endedAll !== prev.endedAll || endedMain !== prev.endedMain) {
        const data = JSON.stringify({ ...prev, endedAll, endedMain });
        this.ctx.storage.sql.exec('UPDATE fish SET data = ? WHERE id = ?', data, report.id);
      }
      return;
    }

    const waits = waitsAfter(prev?.waits ?? [], report);
    const state: State = waits.length ? 'needs_you' : report.state;
    const same = prev?.fish.state === state;
    const oldest = waits[0];
    // Fields are picked one by one so that nothing else is ever stored.
    const fish: Fish = {
      v: 1,
      id: report.id,
      source: report.source,
      label: report.label,
      title: report.title ?? prev?.fish.title,
      state,
      at: report.at,
      needs: oldest?.needs,
      context: report.context ?? prev?.fish.context,
      tool: oldest ? oldest.tool : report.tool,
      agent: oldest ? oldest.agent : report.agent,
      cloudRef: report.cloudRef ?? prev?.fish.cloudRef,
      since: same ? prev!.fish.since : now,
      seen: now,
    };
    const next: Row = { fish, changedAt: same ? prev!.changedAt : report.at, endedAll, endedMain, waits };

    this.ctx.storage.sql.exec(
      'INSERT INTO fish (id, state, seen, data) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT (id) DO UPDATE SET state = excluded.state, seen = excluded.seen, data = excluded.data',
      report.id,
      state,
      now,
      JSON.stringify(next),
    );
    if (!row) this.evict();
    // A session that had already left, or was never here, changes nothing shown.
    if (state !== 'gone' || (prev && prev.fish.state !== 'gone')) this.push(now);
    await this.arm();
  }

  list(): Fish[] {
    return this.ctx.storage.sql
      .exec<{ data: string }>("SELECT data FROM fish WHERE state != 'gone' ORDER BY rowid")
      .toArray()
      .map(({ data }) => (JSON.parse(data) as Row).fish);
  }

  // Drops expired tombstones and fish unheard from for 12 hours. A waiting fish
  // is never removed by time.
  sweep(now: number): void {
    const removed = this.ctx.storage.sql
      .exec<{ state: State }>(
        "DELETE FROM fish WHERE (state = 'gone' AND seen < ?) OR (state != 'needs_you' AND seen < ?) RETURNING state",
        now - TOMBSTONE_MS,
        now - STALE_MS,
      )
      .toArray();
    if (removed.some(({ state }) => state !== 'gone')) this.push(now);
  }

  // Counts a bad-key request and says whether to slow this client down.
  badKey(client: string, now: number): boolean {
    let entry = this.badKeys.get(client);
    if (!entry || now - entry.start >= BAD_KEY_WINDOW_MS) {
      this.badKeys.delete(client);
      if (this.badKeys.size >= MAX_CLIENTS) this.badKeys.delete(this.badKeys.keys().next().value!);
      entry = { start: now, count: 0 };
      this.badKeys.set(client, entry);
    }
    return ++entry.count > BAD_KEY_LIMIT;
  }

  // Sends the current snapshot, stamped with the relay's clock.
  private push(now: number, sockets: WebSocket[] = this.ctx.getWebSockets()): void {
    if (!sockets.length) return;
    const message = JSON.stringify({ type: 'tank', now, fish: this.list() });
    for (const socket of sockets) {
      try {
        socket.send(message);
      } catch {
        // Closed or broken: it must not stop the others, or fail a report.
      }
    }
  }

  // Sees that an alarm is due while there is anything to sweep. One already set
  // is left alone, so that frequent reports cannot put it off.
  private async arm(): Promise<void> {
    if (!this.ctx.storage.sql.exec('SELECT 1 FROM fish LIMIT 1').toArray().length) return;
    if ((await this.ctx.storage.getAlarm()) === null) {
      // Real time, not the `now` a caller passed in: this is when to wake.
      await this.ctx.storage.setAlarm(Date.now() + SWEEP_MS);
    }
  }

  // Tombstones go first and waiting fish last; within each, the longest unheard from.
  private evict(): void {
    this.ctx.storage.sql.exec(
      'DELETE FROM fish WHERE id IN (SELECT id FROM fish ' +
        "ORDER BY CASE state WHEN 'gone' THEN 0 WHEN 'needs_you' THEN 2 ELSE 1 END, seen, rowid " +
        'LIMIT MAX(0, (SELECT COUNT(*) FROM fish) - ?))',
      MAX_FISH,
    );
  }
}
