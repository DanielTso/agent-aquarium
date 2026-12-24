import { evictDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, test } from 'vitest';
import type { Tank } from '../src/tank';
import type { Report } from '../src/types';
import { base, withTank } from './helpers';

const MIN = 60_000;
const HOUR = 60 * MIN;

// Applies reports in order; the relay clock is 100, 101, ...
const feed = (tank: Tank, reports: Partial<Report>[], start = 100) =>
  reports.forEach((r, i) => tank.apply(base(r), start + i));
const only = (tank: Tank) => {
  const fish = tank.list();
  expect(fish).toHaveLength(1);
  return fish[0];
};
const asks = (x: Partial<Report> = {}): Partial<Report> => ({ state: 'needs_you', tool: 'Bash', needs: 'Bash: npm', ...x });

test('unknown fields are dropped', () =>
  withTank((tank) => {
    tank.apply({ ...base(), prompt: 'x' } as Report, 100);
    expect(tank.list()[0]).not.toHaveProperty('prompt');
  }));

describe('order', () => {
  test('older report ignored; gone stays gone', () =>
    withTank((tank) => {
      feed(tank, [{ state: 'your_turn', at: 10 }, { state: 'working', at: 5 }]);
      expect(only(tank)).toMatchObject({ state: 'your_turn', at: 10, seen: 100 });
      feed(tank, [{ state: 'gone', at: 20 }, { state: 'working', at: 15 }], 200);
      expect(tank.list()).toEqual([]);
    }));

  test('is judged against the last state change, not the last heartbeat', () =>
    withTank((tank) => {
      feed(tank, [{ at: 0 }, { at: 2, tool: 'Read' }, asks({ at: 1 })]);
      expect(only(tank).state).toBe('needs_you');
    }));

  test('a newer report brings a gone session back', () =>
    withTank((tank) => {
      feed(tank, [{ state: 'gone', at: 20 }, { state: 'working', at: 25 }]);
      expect(only(tank)).toMatchObject({ state: 'working', since: 101 });
    }));
});

describe('waits', () => {
  test('only the awaited tool clears needs_you', () =>
    withTank((tank) => {
      tank.apply(base({ state: 'needs_you', tool: 'Bash', needs: 'Bash: npm', at: 1 }), 100);
      tank.apply(base({ state: 'working', tool: 'Read', at: 2 }), 101);
      tank.apply(base({ state: 'working', tool: 'Bash', agent: 'sub1', at: 3 }), 102);
      expect(tank.list()[0].state).toBe('needs_you');
      tank.apply(base({ state: 'working', tool: 'Bash', at: 4 }), 103);
      expect(tank.list()[0].state).toBe('working');
    }));

  test('several open prompts: the oldest shows, since stays, each completion removes one', () =>
    withTank((tank) => {
      feed(tank, [
        asks({ at: 1 }),
        asks({ at: 2, needs: 'Bash: git' }),
        asks({ at: 3, tool: 'Edit', needs: 'Edit: app.ts' }),
      ]);
      expect(only(tank)).toMatchObject({ needs: 'Bash: npm', tool: 'Bash', since: 100 });
      feed(tank, [{ tool: 'Bash', at: 4 }], 200);
      expect(only(tank)).toMatchObject({ state: 'needs_you', needs: 'Bash: git', since: 100, seen: 200 });
      feed(tank, [{ tool: 'Bash', at: 5 }], 300);
      expect(only(tank)).toMatchObject({ state: 'needs_you', needs: 'Edit: app.ts', tool: 'Edit', since: 100 });
      feed(tank, [{ tool: 'Edit', at: 6 }], 400);
      expect(only(tank)).toMatchObject({ state: 'working', since: 400 });
      expect(only(tank)).not.toHaveProperty('needs');
    }));

  test.each(['AskUserQuestion', 'ExitPlanMode'])('%s counts once per tool and agent', (tool) =>
    withTank((tank) => {
      // PreToolUse and PermissionRequest both report the one question.
      feed(tank, [asks({ tool, at: 1 }), asks({ tool, at: 2 }), { tool, at: 3 }]);
      expect(only(tank).state).toBe('working');
      feed(tank, [asks({ tool, at: 4 }), asks({ tool, at: 5, agent: 'sub1' }), { tool, at: 6 }], 200);
      expect(only(tank)).toMatchObject({ state: 'needs_you', agent: 'sub1' });
    }));

  test('a new prompt clears main-agent waits only', () =>
    withTank((tank) => {
      feed(tank, [asks({ at: 1 }), asks({ at: 2, agent: 'sub1', needs: 'Bash: rm' }), { at: 3 }]);
      expect(only(tank)).toMatchObject({ state: 'needs_you', agent: 'sub1', needs: 'Bash: rm' });
    }));

  test('a subagent wait is not cleared by main-agent activity', () =>
    withTank((tank) => {
      feed(tank, [asks({ at: 1, agent: 'sub1' }), { at: 2, tool: 'Bash' }, { at: 3 }, { at: 4, tool: 'Bash', agent: 'sub2' }]);
      expect(only(tank).state).toBe('needs_you');
      feed(tank, [{ at: 5, tool: 'Bash', agent: 'sub1' }], 200);
      expect(only(tank).state).toBe('working');
    }));

  test.each(['your_turn', 'gone'] as const)('%s removes every wait', (state) =>
    withTank((tank) => {
      feed(tank, [asks({ at: 1 }), asks({ at: 2, agent: 'sub1' }), { state, at: 3 }]);
      expect(tank.list().map((f) => f.state)).toEqual(state === 'gone' ? [] : ['your_turn']);
      // Nothing is left over to resurface.
      feed(tank, [{ state: 'working', at: 4 }], 200);
      expect(only(tank).state).toBe('working');
    }));

  test('sick removes main-agent waits', () =>
    withTank((tank) => {
      feed(tank, [asks({ at: 1 }), { state: 'sick', at: 2 }]);
      expect(only(tank).state).toBe('sick');
      expect(only(tank)).not.toHaveProperty('needs');
    }));

  test('a subagent wait survives sick', () =>
    withTank((tank) => {
      feed(tank, [asks({ at: 1 }), asks({ at: 2, agent: 'sub1', needs: 'Bash: rm' }), { state: 'sick', at: 3 }]);
      expect(only(tank)).toMatchObject({ state: 'needs_you', needs: 'Bash: rm', since: 100 });
    }));

  test('a late completion cannot clear a prompt raised after it', () =>
    withTank((tank) => {
      // The fish has waited since 1, so a report sent at 3 is not stale, but
      // it was sent before the Bash prompt at 5 and cannot be its answer.
      feed(tank, [asks({ at: 1, tool: 'Edit' }), asks({ at: 5 }), { at: 3, tool: 'Bash' }, { at: 6, tool: 'Edit' }]);
      expect(only(tank)).toMatchObject({ state: 'needs_you', tool: 'Bash' });
    }));

  test('a late new prompt or turn end cannot clear a later prompt', () =>
    withTank((tank) => {
      feed(tank, [asks({ at: 1, tool: 'Edit' }), asks({ at: 5 }), { at: 3 }]);
      expect(only(tank)).toMatchObject({ state: 'needs_you', tool: 'Bash' });
      feed(tank, [{ state: 'your_turn', at: 4 }], 200);
      expect(only(tank)).toMatchObject({ state: 'needs_you', tool: 'Bash' });
    }));

  test('the list of open waits is bounded', () =>
    withTank((tank, state) => {
      feed(tank, Array.from({ length: 80 }, (_, i) => asks({ at: i + 1 })));
      const { data } = state.storage.sql.exec<{ data: string }>('SELECT data FROM fish').one();
      expect(JSON.parse(data).waits).toHaveLength(50);
    }));
});

describe('a prompt that arrives late', () => {
  test('is kept when another tool finished after it was sent', () =>
    withTank((tank) => {
      // A is open. B is raised at 4, A's tool finishes at 5, and that report
      // overtakes B's on the way here.
      feed(tank, [asks({ at: 1 }), { at: 5, tool: 'Bash' }, asks({ at: 4, tool: 'Edit', needs: 'Edit: app.ts' })]);
      expect(only(tank)).toMatchObject({ state: 'needs_you', needs: 'Edit: app.ts', since: 102 });
      feed(tank, [{ at: 6, tool: 'Edit' }], 200);
      expect(only(tank).state).toBe('working');
    }));

  test.each([
    ['your_turn', { state: 'your_turn' }, true],
    ['gone', { state: 'gone' }, true],
    ['a new prompt', { state: 'working' }, false],
    ['sick', { state: 'sick' }, false],
  ] as const)('%s sent after it makes it stale if it ends that wait', (_name, ender, endsSubagentWaits) =>
    withTank((tank) => {
      feed(tank, [
        { ...ender, id: 'main', at: 5 },
        asks({ id: 'main', at: 4 }),
        { ...ender, id: 'sub', at: 5 },
        asks({ id: 'sub', at: 4, agent: 'sub1' }),
      ]);
      const waiting = tank.list().filter((f) => f.state === 'needs_you');
      expect(waiting.map((f) => f.id)).toEqual(endsSubagentWaits ? [] : ['sub']);
    }));

  test('an ending report counts even if it was itself too old to change the fish', () =>
    withTank((tank) => {
      feed(tank, [{ at: 5, tool: 'Read' }, { state: 'your_turn', at: 3 }, asks({ at: 2 })]);
      expect(only(tank)).toMatchObject({ state: 'working', seen: 100 });
    }));
});

describe('what a fish remembers', () => {
  test('title and context are kept when a later report omits them', () =>
    withTank((tank) => {
      feed(tank, [{ title: 'Fix it', context: 40, at: 1 }, { state: 'your_turn', at: 2 }]);
      expect(only(tank)).toMatchObject({ title: 'Fix it', context: 40 });
      feed(tank, [{ title: 'Ship it', context: 0, at: 3 }], 200);
      expect(only(tank)).toMatchObject({ title: 'Ship it', context: 0 });
    }));

  test('since is when the state began', () =>
    withTank((tank) => {
      feed(tank, [{ at: 1 }, { at: 2 }]);
      expect(only(tank)).toMatchObject({ since: 100, seen: 101 });
      feed(tank, [{ state: 'your_turn', at: 3 }], 200);
      expect(only(tank).since).toBe(200);
    }));

  test('relay clock, not sender clock', () =>
    withTank((tank) => {
      const T = 1_800_000_000_000;
      tank.apply(base({ at: 0 }), T);
      expect(only(tank).seen).toBe(T);
      tank.sweep(T + 1000);
      expect(only(tank).since).toBe(T);
    }));

  test('it survives the object being evicted', async () => {
    const stub = env.TANK.getByName('evicted');
    await stub.apply(base(asks({ at: 1 })), 100);
    await evictDurableObject(stub);
    await stub.apply(base({ tool: 'Read', at: 2 }), 101);
    expect(await stub.list()).toMatchObject([{ state: 'needs_you', needs: 'Bash: npm', since: 100 }]);
  });
});

describe('leaving', () => {
  test('sweep keeps waiting fish', () =>
    withTank((tank) => {
      const now = 1000;
      for (const [id, state] of [['a', 'working'], ['b', 'your_turn'], ['c', 'sick'], ['d', 'needs_you']] as const) {
        tank.apply(base({ id, state }), now);
      }
      tank.sweep(now + 12 * HOUR);
      expect(tank.list()).toHaveLength(4);
      tank.sweep(now + 12 * HOUR + 1);
      expect(tank.list().map((f) => f.id)).toEqual(['d']);
    }));

  test('a gone session stays a hidden tombstone for 5 minutes', () =>
    withTank((tank) => {
      tank.apply(base({ state: 'gone', at: 20 }), 1000);
      expect(tank.list()).toEqual([]);
      tank.sweep(1000 + 5 * MIN);
      tank.apply(base({ at: 15 }), 1000 + 5 * MIN);
      expect(tank.list()).toEqual([]);
      tank.sweep(1000 + 5 * MIN + 1);
      tank.apply(base({ at: 15 }), 1000 + 5 * MIN + 1);
      expect(only(tank).state).toBe('working');
    }));

  test('an expired tombstone blocks nothing even before a sweep', () =>
    withTank((tank) => {
      tank.apply(base({ state: 'gone', at: 20, title: 'old' }), 1000);
      tank.apply(base({ at: 15 }), 1000 + 5 * MIN + 1);
      expect(only(tank).state).toBe('working');
      expect(only(tank)).not.toHaveProperty('title');
    }));
});

describe('at most 100 fish', () => {
  const fill = (tank: Tank, from: number, to: number, x: Partial<Report> = {}) => {
    for (let i = from; i < to; i++) tank.apply(base({ id: `f${i}`, ...x }), 1000 + i);
  };
  const ids = (tank: Tank) => tank.list().map((f) => f.id);

  test('at most 100 fish, waiting ones evicted last', () =>
    withTank((tank) => {
      fill(tank, 0, 2, { state: 'needs_you' }); // the two longest unheard from
      fill(tank, 2, 100);
      fill(tank, 100, 102);
      expect(ids(tank)).toHaveLength(100);
      expect(ids(tank)).toEqual(expect.arrayContaining(['f0', 'f1', 'f4', 'f100', 'f101']));
      expect(ids(tank)).not.toContain('f2');
      expect(ids(tank)).not.toContain('f3');
    }));

  test('waiting fish are evicted, oldest first, when all are waiting', () =>
    withTank((tank) => {
      fill(tank, 0, 101, { state: 'needs_you' });
      expect(ids(tank)).toHaveLength(100);
      expect(ids(tank)).not.toContain('f0');
      expect(ids(tank)).toContain('f100');
    }));

  test('tombstones make room first', () =>
    withTank((tank) => {
      fill(tank, 0, 100);
      tank.apply(base({ id: 'f99', state: 'gone', at: 2 }), 2000);
      fill(tank, 100, 101);
      expect(ids(tank)).toHaveLength(100);
      expect(ids(tank)).toContain('f0');
    }));
});

test('bad keys are counted per client in one-minute windows', () =>
  withTank((tank) => {
    for (let i = 0; i < 20; i++) expect(tank.badKey('a', 1000 + i)).toBe(false);
    expect(tank.badKey('a', 1000 + MIN - 1)).toBe(true);
    expect(tank.badKey('b', 1000 + MIN - 1)).toBe(false);
    expect(tank.badKey('a', 1000 + MIN)).toBe(false);
  }));
