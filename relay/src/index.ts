import type { Report, State } from './types';

export { Tank } from './tank';

const MAX_BODY = 2048;
const STATES: readonly unknown[] = ['working', 'needs_you', 'your_turn', 'sick', 'gone'] satisfies State[];

// Compares digests so that neither the key's content nor its length shows in the timing.
async function keyMatches(given: string | null, expected: string | undefined): Promise<boolean> {
  if (!expected || given === null) return false;
  const digest = (s: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return crypto.subtle.timingSafeEqual(await digest(given), await digest(expected));
}

// The body as text, or null once it passes `limit` bytes.
async function readBody(request: Request, limit: number): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > limit) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return new Blob(chunks).text();
}

const text = (v: unknown, max: number, min = 0): v is string =>
  typeof v === 'string' && v.length >= min && v.length <= max;
const num = (v: unknown, max: number): v is number => typeof v === 'number' && v >= 0 && v <= max;
const optional = <T>(v: unknown, ok: (v: unknown) => v is T): v is T | undefined => v === undefined || ok(v);

// The report is untrusted: every field is checked and only known fields are copied.
function parseReport(body: string): Report | null {
  let input: unknown;
  try {
    input = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof input !== 'object' || input === null) return null;
  const { v, id, source, label, title, state, at, needs, context, tool, agent, cloudRef } = input as Record<
    string,
    unknown
  >;
  if (
    v !== 1 ||
    !text(id, 128, 1) ||
    (source !== 'cloud' && source !== 'pc') ||
    !text(label, 100) ||
    !optional(title, (x) => text(x, 200)) ||
    !STATES.includes(state) ||
    !num(at, Number.MAX_SAFE_INTEGER) ||
    !optional(needs, (x) => text(x, 80)) ||
    !optional(context, (x) => num(x, 100)) ||
    !optional(tool, (x) => text(x, 200, 1)) ||
    !optional(agent, (x) => text(x, 128, 1)) ||
    !optional(cloudRef, (x): x is string => text(x, 128) && /^session_[A-Za-z0-9_-]+$/.test(x))
  ) {
    return null;
  }
  return { v, id, source, label, title, state: state as State, at, needs, context, tool, agent, cloudRef };
}

// A browser cannot set headers on a WebSocket, so the page sends the view key as
// the second subprotocol: `aquarium, <key>`.
function offeredKey(request: Request): string | null {
  const [name, key] = (request.headers.get('Sec-WebSocket-Protocol') ?? '').split(',').map((s) => s.trim());
  return name === 'aquarium' && key !== undefined ? key : null;
}

const reply = (status: number) => new Response(null, { status });

export default {
  async fetch(request, env): Promise<Response> {
    const route = `${request.method} ${new URL(request.url).pathname}`;
    const viewing = route === 'GET /ws';
    if (!viewing && route !== 'POST /report') return reply(404);
    const tank = env.TANK.getByName('tank');
    // Each route takes its own key only. Only bad keys are counted, so a valid
    // key is never refused.
    const given = viewing ? offeredKey(request) : request.headers.get('X-Aquarium-Key');
    if (!(await keyMatches(given, viewing ? env.VIEW_KEY : env.REPORT_KEY))) {
      const client = request.headers.get('CF-Connecting-IP') ?? 'unknown';
      return reply((await tank.badKey(client, Date.now())) ? 429 : 401);
    }
    if (viewing) {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return reply(426);
      return tank.fetch(request);
    }
    const body = await readBody(request, MAX_BODY);
    if (body === null) return reply(413);
    const report = parseReport(body);
    if (!report) return reply(400);
    await tank.apply(report, Date.now());
    return reply(204);
  },
} satisfies ExportedHandler<Cloudflare.Env>;
