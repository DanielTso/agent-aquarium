import { evictDurableObject, reset, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import worker from '../src/index';
import type { Fish } from '../src/types';
import { base, call, post, posted, REPORT_KEY, VIEW_KEY } from './helpers';

beforeEach(() => reset());

const MIN = 60_000;
const HOUR = 60 * MIN;

const tank = () => env.TANK.getByName('tank');
const alarmAt = () => runInDurableObject(tank(), (_, state) => state.storage.getAlarm());

const upgrade = (protocols: string | null, headers: Record<string, string> = {}) =>
  call('/ws', {
    headers: {
      Upgrade: 'websocket',
      ...(protocols === null ? {} : { 'Sec-WebSocket-Protocol': protocols }),
      ...headers,
    },
  });
const offer = (key: string) => `aquarium, ${key}`;

type Snapshot = { type: string; now: number; fish: Fish[] };

// A connected tank page: messages are read one at a time, in the order sent.
async function open() {
  const res = await upgrade(offer(VIEW_KEY));
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  const inbox: string[] = [];
  const waiting: ((data: string) => void)[] = [];
  ws.addEventListener('message', ({ data }) => {
    const reader = waiting.shift();
    if (reader) reader(data as string);
    else inbox.push(data as string);
  });
  ws.accept();
  const next = (): Promise<string> =>
    inbox.length ? Promise.resolve(inbox.shift()!) : new Promise((resolve) => waiting.push(resolve));
  const snapshot = async () => JSON.parse(await next()) as Snapshot;
  // Nothing was pushed if the answer to a ping is the next thing to arrive.
  const quiet = async () => {
    ws.send('ping');
    expect(await next()).toBe('pong');
  };
  return { ws, res, next, snapshot, quiet };
}

const ids = ({ fish }: Snapshot) => fish.map((f) => f.id);

describe('who may connect', () => {
  test.each([
    ['no protocol header', null],
    ['no key', 'aquarium'],
    ['an empty key', 'aquarium, '],
    ['a wrong key', offer('wrong')],
    ['the report key', offer(REPORT_KEY)],
    ['the key without the protocol name', VIEW_KEY],
    ['another protocol name', `other, ${VIEW_KEY}`],
    ['the key in the first place', `${VIEW_KEY}, aquarium`],
  ])('%s gets 401', async (_name, protocols) => {
    const res = await upgrade(protocols);
    expect(res.status).toBe(401);
    expect(res.webSocket).toBeNull();
  });

  test('the report header does not open a socket either', async () => {
    const res = await upgrade(null, { 'X-Aquarium-Key': VIEW_KEY });
    expect(res.status).toBe(401);
  });

  test('with no configured view key everything is refused', async () => {
    for (const configured of ['', undefined]) {
      for (const protocols of ['aquarium', 'aquarium, ', offer(VIEW_KEY)]) {
        const req = new Request<unknown, IncomingRequestCfProperties>('https://relay.test/ws', {
          headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': protocols },
        });
        const res = await worker.fetch(req, { ...env, VIEW_KEY: configured as string });
        expect(res.status).toBe(401);
      }
    }
  });

  test('bad keys share the /report limit, and a valid key is never refused', async () => {
    const from = { 'CF-Connecting-IP': '192.0.2.1' };
    for (let i = 0; i < 10; i++) {
      expect((await post(base(), 'wrong', from)).status).toBe(401);
      expect((await upgrade(offer('wrong'), from)).status).toBe(401);
    }
    expect((await upgrade(offer('wrong'), from)).status).toBe(429);
    expect((await post(base(), 'wrong', from)).status).toBe(429);
    expect((await upgrade(offer(VIEW_KEY), from)).status).toBe(101);
    expect((await upgrade(offer('wrong'), { 'CF-Connecting-IP': '192.0.2.2' })).status).toBe(401);
  });

  test('the reply names the protocol and never the key', async () => {
    const { res } = await open();
    expect(res.headers.get('Sec-WebSocket-Protocol')).toBe('aquarium');
    expect(JSON.stringify([...res.headers])).not.toContain(VIEW_KEY);
  });

  test('a request that is not an upgrade gets 426', async () => {
    const res = await call('/ws', { headers: { 'Sec-WebSocket-Protocol': offer(VIEW_KEY) } });
    expect(res.status).toBe(426);
  });

  test('only GET /ws exists', async () => {
    const res = await call('/ws', { method: 'POST', headers: { 'Sec-WebSocket-Protocol': offer(VIEW_KEY) } });
    expect(res.status).toBe(404);
  });
});

describe('what a viewer is sent', () => {
  test('the current snapshot on connect', async () => {
    await post(base({ title: 'Fix it' }));
    const before = Date.now();
    const message = await (await open()).snapshot();
    expect(message).toEqual({ type: 'tank', now: expect.any(Number), fish: await posted() });
    expect(message.now).toBeGreaterThanOrEqual(before);
    expect(message.fish).toMatchObject([{ id: 's1', title: 'Fix it' }]);
  });

  test('an empty tank is still a snapshot', async () => {
    expect(await (await open()).snapshot()).toMatchObject({ type: 'tank', fish: [] });
  });

  test('a posted report pushes a new one to every viewer', async () => {
    const viewers = [await open(), await open()];
    for (const v of viewers) await v.snapshot();
    expect((await post(base())).status).toBe(204);
    for (const v of viewers) {
      const message = await v.snapshot();
      expect(ids(message)).toEqual(['s1']);
      expect(message.now).toBe(message.fish[0].seen);
    }
  });

  test('every change to the list is pushed, and nothing else', async () => {
    const viewer = await open();
    await viewer.snapshot();
    await post(base({ at: 10 }));
    await viewer.snapshot();
    // A heartbeat moves `seen`.
    await post(base({ at: 11 }));
    await viewer.snapshot();
    // Too old to change anything.
    await post(base({ at: 5, state: 'your_turn' }));
    await viewer.quiet();
    // A session never seen leaving shows nothing.
    await post(base({ id: 's2', state: 'gone' }));
    await viewer.quiet();
    await post(base({ at: 12, state: 'gone' }));
    expect(ids(await viewer.snapshot())).toEqual([]);
    // Already gone.
    await post(base({ at: 13, state: 'gone' }));
    await viewer.quiet();
  });

  test('a fish evicted to make room is gone from the snapshot', async () => {
    for (let i = 0; i < 100; i++) await tank().apply(base({ id: `f${i}` }), Date.now());
    const viewer = await open();
    await viewer.snapshot();
    await post(base({ id: 'new' }));
    const shown = ids(await viewer.snapshot());
    expect(shown).toHaveLength(100);
    expect(shown).toContain('new');
    expect(shown).not.toContain('f0');
  });

  test('one broken socket does not stop the others, or fail the report', async () => {
    const viewer = await open();
    await viewer.snapshot();
    await runInDurableObject(tank(), (_, state) => {
      const sockets = state.getWebSockets.bind(state);
      const broken = {
        send() {
          throw new TypeError('broken');
        },
      } as unknown as WebSocket;
      // First in the list, so the others come after it.
      state.getWebSockets = () => [broken, ...sockets()];
    });
    expect((await post(base())).status).toBe(204);
    expect(ids(await viewer.snapshot())).toEqual(['s1']);
  });

  test.each([
    ['with a code', [1000, 'bye']],
    ['without one', []],
  ])('a viewer leaving %s is answered, and the rest carry on', async (_name, args) => {
    const left = await open();
    const stays = await open();
    await stays.snapshot();
    const closed = new Promise<CloseEvent>((resolve) => left.ws.addEventListener('close', resolve));
    left.ws.close(...(args as [number?, string?]));
    expect((await post(base())).status).toBe(204);
    expect(ids(await stays.snapshot())).toEqual(['s1']);
    // Unanswered, a page would sit half closed until it gave up.
    expect((await closed).code).toBe(1000);
  });
});

describe('what a viewer sends', () => {
  test('ping is answered pong without waking the tank', async () => {
    const viewer = await open();
    await viewer.snapshot();
    await viewer.quiet();
    await runInDurableObject(tank(), (_, state) => {
      const [socket] = state.getWebSockets();
      expect(state.getWebSocketAutoResponseTimestamp(socket)).not.toBeNull();
    });
  });

  test('anything else is ignored', async () => {
    await post(base());
    const before = await posted();
    const viewer = await open();
    await viewer.snapshot();
    viewer.ws.send(JSON.stringify(base({ id: 'intruder', state: 'needs_you' })));
    viewer.ws.send('sweep');
    viewer.ws.send(new Uint8Array([1, 2, 3]));
    await viewer.quiet();
    expect(await posted()).toEqual(before);
  });

  test('the socket outlives the object being evicted', async () => {
    const viewer = await open();
    await viewer.snapshot();
    await evictDurableObject(tank());
    await viewer.quiet();
    await post(base());
    expect(ids(await viewer.snapshot())).toEqual(['s1']);
  });
});

describe('the hourly alarm', () => {
  // Heard from 13 hours ago by the relay's clock.
  const stale = (id: string) => tank().apply(base({ id }), Date.now() - 13 * HOUR);
  const expectInAnHour = async (from: number) => {
    const at = await alarmAt();
    expect(at).toBeGreaterThanOrEqual(from + HOUR);
    expect(at).toBeLessThanOrEqual(Date.now() + HOUR);
  };

  test('is not set for an empty tank', async () => {
    await (await open()).snapshot();
    expect(await alarmAt()).toBeNull();
  });

  test('is set by the first report', async () => {
    const before = Date.now();
    await post(base());
    await expectInAnHour(before);
  });

  test('is not pushed later by further reports', async () => {
    await post(base());
    const soon = Date.now() + MIN;
    await runInDurableObject(tank(), (_, state) => state.storage.setAlarm(soon));
    await post(base({ at: 2 }));
    await post(base({ id: 's2' }));
    expect(await alarmAt()).toBe(soon);
  });

  test('sweeps, pushes the result and is set again', async () => {
    await stale('old');
    await post(base({ id: 'new' }));
    const viewer = await open();
    expect(ids(await viewer.snapshot())).toEqual(['old', 'new']);
    const before = Date.now();
    expect(await runDurableObjectAlarm(tank())).toBe(true);
    expect(ids(await viewer.snapshot())).toEqual(['new']);
    await expectInAnHour(before);
  });

  test('pushes nothing when the list is unchanged', async () => {
    await tank().apply(base({ id: 'left', state: 'gone' }), Date.now() - HOUR);
    await post(base());
    const viewer = await open();
    await viewer.snapshot();
    expect(await runDurableObjectAlarm(tank())).toBe(true);
    await viewer.quiet();
  });

  test('stops once there is nothing left to sweep', async () => {
    await stale('old');
    expect(await runDurableObjectAlarm(tank())).toBe(true);
    expect(await posted()).toEqual([]);
    expect(await alarmAt()).toBeNull();
  });

  test('survives the object being evicted', async () => {
    await post(base());
    const at = await alarmAt();
    expect(at).not.toBeNull();
    await evictDurableObject(tank());
    expect(await alarmAt()).toBe(at);
  });

  test('is restored on waking if state was left without one', async () => {
    await post(base());
    await runInDurableObject(tank(), (_, state) => state.storage.deleteAlarm());
    await evictDurableObject(tank());
    const before = Date.now();
    await tank().list();
    await expectInAnHour(before);
  });

  test('wakes an evicted tank by itself', async () => {
    await stale('old');
    await runInDurableObject(tank(), (_, state) => state.storage.setAlarm(Date.now() + 500));
    await evictDurableObject(tank());
    await vi.waitFor(async () => expect(await posted()).toEqual([]), { timeout: 4000, interval: 100 });
  });
});
