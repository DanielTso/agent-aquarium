import { runInDurableObject } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import type { Tank } from '../src/tank';
import type { Fish, Report } from '../src/types';

export const REPORT_KEY = env.REPORT_KEY;
export const VIEW_KEY = (env as unknown as { VIEW_KEY: string }).VIEW_KEY;

export const base = (x: Partial<Report> = {}): Report => ({
  v: 1,
  id: 's1',
  source: 'cloud',
  label: 'repo',
  state: 'working',
  at: 1,
  ...x,
});

export const call = (path: string, init?: RequestInit): Promise<Response> =>
  exports.default.fetch(new Request(`https://relay.test${path}`, init));

export const post = (body: unknown, key: string = REPORT_KEY, headers: Record<string, string> = {}) =>
  call('/report', {
    method: 'POST',
    headers: { 'X-Aquarium-Key': key, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

// The fish in the object the Worker writes to.
export const posted = async (): Promise<Fish[]> =>
  (await env.TANK.getByName('tank').list()) as Fish[];

// Runs against a fresh, empty Tank each time.
export const withTank = <R>(fn: (tank: Tank, state: DurableObjectState) => R | Promise<R>) =>
  runInDurableObject(env.TANK.get(env.TANK.newUniqueId()), fn);
