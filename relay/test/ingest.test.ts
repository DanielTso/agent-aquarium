import { reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, test } from 'vitest';
import worker from '../src/index';
import { base, call, post, posted, REPORT_KEY, VIEW_KEY } from './helpers';

beforeEach(() => reset());

test('auth and limits', async () => {
  expect((await post(base(), 'wrong')).status).toBe(401);
  expect((await post(base(), VIEW_KEY)).status).toBe(401);
  expect((await post('x'.repeat(3000), REPORT_KEY)).status).toBe(413);
  expect((await post({ v: 1 }, REPORT_KEY)).status).toBe(400);
  expect((await post(base(), REPORT_KEY)).status).toBe(204);
});

test('a missing key header is refused', async () => {
  const res = await call('/report', { method: 'POST', body: JSON.stringify(base()) });
  expect(res.status).toBe(401);
});

test('with no configured key every request is refused', async () => {
  for (const configured of ['', undefined]) {
    const req = new Request<unknown, IncomingRequestCfProperties>('https://relay.test/report', {
      method: 'POST',
      headers: { 'X-Aquarium-Key': '' },
      body: JSON.stringify(base()),
    });
    const res = await worker.fetch(req, { ...env, REPORT_KEY: configured as string });
    expect(res.status).toBe(401);
  }
});

test('only POST /report exists', async () => {
  expect((await call('/report')).status).toBe(404);
  expect((await call('/', { method: 'POST' })).status).toBe(404);
});

test('a report reaches the tank', async () => {
  const before = Date.now();
  expect((await post(base({ title: 'Fix it', context: 40 }))).status).toBe(204);
  const [fish] = await posted();
  expect(fish).toMatchObject({ id: 's1', label: 'repo', title: 'Fix it', context: 40, state: 'working' });
  expect(fish.seen).toBeGreaterThanOrEqual(before);
  expect(fish.since).toBe(fish.seen);
});

test('unknown fields never reach the tank', async () => {
  expect((await post({ ...base(), prompt: 'hunter2', since: 5, seen: 5, waits: ['hunter2'] })).status).toBe(204);
  const [fish] = await posted();
  expect(JSON.stringify(fish)).not.toContain('hunter2');
  expect(fish.since).not.toBe(5);
  expect(fish.seen).not.toBe(5);
});

describe('21st bad key in a minute is slowed', () => {
  const from = (ip: string) => ({ 'CF-Connecting-IP': ip });

  test('per client address, and a valid key is never refused', async () => {
    for (let i = 0; i < 20; i++) {
      expect((await post(base(), 'wrong', from('192.0.2.1'))).status).toBe(401);
    }
    expect((await post(base(), 'wrong', from('192.0.2.1'))).status).toBe(429);
    expect((await post(base(), REPORT_KEY, from('192.0.2.1'))).status).toBe(204);
    expect((await post(base(), 'wrong', from('192.0.2.2'))).status).toBe(401);
  });

  test('valid requests are not counted', async () => {
    for (let i = 0; i < 25; i++) {
      expect((await post(base(), REPORT_KEY, from('192.0.2.3'))).status).toBe(204);
    }
    expect((await post(base(), 'wrong', from('192.0.2.3'))).status).toBe(401);
  });
});

describe('body size', () => {
  // Pads a valid report with an unknown field to an exact number of bytes.
  const sized = (bytes: number) => {
    const empty = JSON.stringify({ ...base(), pad: '' }).length;
    return JSON.stringify({ ...base(), pad: 'x'.repeat(bytes - empty) });
  };

  test('2048 bytes is accepted, 2049 is not', async () => {
    expect((await post(sized(2048))).status).toBe(204);
    expect((await post(sized(2049))).status).toBe(413);
  });

  test('is counted in bytes, not characters', async () => {
    const body = JSON.stringify({ ...base(), pad: 'é'.repeat(1100) });
    expect(body.length).toBeLessThan(2048);
    expect((await post(body)).status).toBe(413);
  });

  test('is enforced on a streamed body with no declared length', async () => {
    const chunk = new TextEncoder().encode('x'.repeat(1000));
    const body = new ReadableStream({
      start(c) {
        for (let i = 0; i < 4; i++) c.enqueue(chunk);
        c.close();
      },
    });
    const res = await call('/report', { method: 'POST', headers: { 'X-Aquarium-Key': REPORT_KEY }, body });
    expect(res.status).toBe(413);
  });
});

describe('invalid reports get 400', () => {
  const bad: [string, unknown][] = [
    ['not JSON', 'not json'],
    ['null', 'null'],
    ['an array', [base()]],
    ['wrong version', { ...base(), v: 2 }],
    ['no id', { ...base(), id: undefined }],
    ['empty id', { ...base(), id: '' }],
    ['long id', { ...base(), id: 'i'.repeat(129) }],
    ['unknown source', { ...base(), source: 'phone' }],
    ['numeric label', { ...base(), label: 7 }],
    ['long label', { ...base(), label: 'l'.repeat(101) }],
    ['long title', { ...base(), title: 't'.repeat(201) }],
    ['unknown state', { ...base(), state: 'asleep' }],
    ['string time', { ...base(), at: '1' }],
    ['negative time', { ...base(), at: -1 }],
    ['infinite time', JSON.stringify(base()).replace('"at":1', '"at":1e999')],
    ['needs over 80', { ...base(), needs: 'n'.repeat(81) }],
    ['object needs', { ...base(), needs: { text: 'x' } }],
    ['context over 100', { ...base(), context: 101 }],
    ['negative context', { ...base(), context: -1 }],
    ['string context', { ...base(), context: '50' }],
    ['empty tool', { ...base(), tool: '' }],
    ['long tool', { ...base(), tool: 't'.repeat(201) }],
    ['numeric agent', { ...base(), agent: 1 }],
    ['long agent', { ...base(), agent: 'a'.repeat(129) }],
    ['cloudRef that is not a session', { ...base(), cloudRef: 'javascript:alert(1)' }],
    ['cloudRef with a path', { ...base(), cloudRef: 'session_a/../b' }],
    ['null title', { ...base(), title: null }],
  ];

  test.each(bad)('%s', async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(await posted()).toEqual([]);
  });

  test('values at the limits are accepted', async () => {
    const report = base({
      id: 'i'.repeat(128),
      label: 'l'.repeat(100),
      title: 't'.repeat(200),
      needs: 'n'.repeat(80),
      context: 100,
      tool: 't'.repeat(200),
      agent: 'a'.repeat(128),
      cloudRef: 'session_01AbC-d_e',
      state: 'needs_you',
    });
    expect((await post(report)).status).toBe(204);
  });
});
