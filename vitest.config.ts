import { defineConfig } from 'vitest/config';

// The jena demo checkout under .stack/ carries its own Playwright specs, which are not wrybill's tests.
export default defineConfig({
  test: { exclude: ['**/node_modules/**', '**/dist/**', '**/dist-static/**', '.stack/**', 'test/usability/**'] },
});
