// Set with `wrangler secret put`, so `wrangler types` cannot see it. Not listed as
// a required secret: that would block a first deploy, which comes before the keys.
declare global {
  namespace Cloudflare {
    interface Env {
      REPORT_KEY: string;
      VIEW_KEY: string;
    }
  }
}

export type State = 'working' | 'needs_you' | 'your_turn' | 'sick' | 'gone';

// Mirrors the plugin's Report: the only fields that leave a session.
export type Report = {
  v: 1;
  id: string;
  source: 'cloud' | 'pc';
  label: string;
  title?: string;
  state: State;
  at: number; // sender's clock
  needs?: string;
  context?: number; // 0-100
  tool?: string;
  agent?: string;
  cloudRef?: string; // 'session_...'
};

export type Fish = Report & { since: number; seen: number }; // both relay-clock ms
