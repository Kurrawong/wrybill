import { defineConfig } from 'vitest/config';

// The jena demo checkout under .stack/ carries its own Playwright specs, which are not wrybill's tests.
// Claude Code worktrees under .claude/ are other checkouts of this repository, often on older commits.
export default defineConfig({
  test: { exclude: ['**/node_modules/**', '**/dist/**', '**/dist-static/**', '.stack/**', '.claude/**', 'test/usability/**'] },
});
