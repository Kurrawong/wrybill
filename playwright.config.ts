import { defineConfig } from '@playwright/test';

/**
 * The usability round in test/usability (see docs/usability.md). The app is served by Vite on
 * its own port so a dev server already running on 5178 is left alone.
 */
export default defineConfig({
  testDir: 'test/usability',
  timeout: 60_000,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5185', viewport: { width: 1280, height: 800 } },
  webServer: {
    command: 'pnpm --filter @wrybill/app exec vite --port 5185 --strictPort',
    url: 'http://localhost:5185/open',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
