import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // model.test.mjs runs on node:test, not here.
  test: { include: ['test/**/*.test.ts'] },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      // Obvious fakes: the real keys exist only as Worker secrets.
      miniflare: {
        bindings: { REPORT_KEY: 'fake-report-key', VIEW_KEY: 'fake-view-key' },
      },
    }),
  ],
});
