import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

/**
 * The scenario tasks of the usability round (docs/usability.md), driven by Playwright. Each
 * task is the path a participant is expected to take; the script records how long it took and
 * which surfaces it passed through, and fails when a step the design relies on is missing. The
 * results go to test/usability/results/<date>.json, beside the figures from the sessions with
 * people, which this script does not replace.
 */

interface Result { task: string; ms: number; surfaces: string[]; ok: boolean; note?: string }
const results: Result[] = [];

const surfaceOf = (url: string) => {
  const path = new URL(url).pathname.replace(/\/+$/, '') || '/';
  return path === '/' ? 'canvas' : path.slice(1).split('/')[0];
};

/** Runs one task, recording the surfaces visited in order (each once in a row). */
async function task(page: Page, name: string, run: () => Promise<string | void>) {
  const surfaces: string[] = [];
  const note = (url: string) => { const s = surfaceOf(url); if (surfaces[surfaces.length - 1] !== s) surfaces.push(s); };
  note(page.url());
  const onNav = (frame: { url(): string }) => note(frame.url());
  page.on('framenavigated', onNav);
  // The app changes the address with pushState, which fires no navigation event.
  const poll = setInterval(() => note(page.url()), 100);
  const t0 = Date.now();
  let ok = true, message: string | undefined;
  try { message = (await run()) ?? undefined; } catch (e) { ok = false; message = (e as Error).message.split('\n')[0]; throw e; }
  finally {
    clearInterval(poll);
    page.off('framenavigated', onNav);
    results.push({ task: name, ms: Date.now() - t0, surfaces, ok, ...(message ? { note: message } : {}) });
  }
}

/** Opens a bundled example from the Open page and waits for the canvas. */
async function openExample(page: Page, id: string) {
  await page.goto('/open');
  await page.locator(`[data-example="${id}"]`).click();
  await expect(page.locator('#canvas')).toBeVisible();
  await expect(page.locator('#status')).toContainText(/concepts|classes/);
}

test.beforeEach(async ({ page }) => {
  // A fresh browser each time: no recent list, no remembered layout.
  await page.addInitScript(() => localStorage.clear());
});

test('1. Index an abstract: find the term for milk with almost no fat', async ({ page }) => {
  await openExample(page, 'dairy');
  await task(page, 'indexing: skim milk by a synonym', async () => {
    await page.locator('#nav-search').click();
    const box = page.locator('.s-input');
    await box.fill('skimmed');
    // Semi-skimmed milk matches on its label and ranks first; Skim milk matches on an
    // alternative label, shown under its preferred label.
    const hit = page.locator('.hit', { hasText: 'Skim milk' }).first();
    await expect(hit).toContainText(/also: skimmed milk/);
    await hit.locator('a.hit-label').click();
    await expect(page.locator('h1')).toContainText('Skim milk');
  });
});

test('2. Learn a scheme: how is milk divided?', async ({ page }) => {
  await openExample(page, 'dairy');
  await task(page, 'learning: arrays under Milk', async () => {
    await page.locator('a[data-route="browse"]').click();
    await page.locator('.item', { hasText: 'Milk' }).first().click();
    // Guide terms appear as group headers, not as concepts.
    const groups = page.locator('.b-group');
    await expect(groups).toHaveCount(2);
    await expect(groups.first()).toContainText(/milk by/);
    return `${await groups.count()} arrays`;
  });
});

test('3. Place a concept: where does Tuff sit, and what else is it under?', async ({ page }) => {
  await openExample(page, 'rock-types');
  await task(page, 'polyhierarchy: Tuff has two broader concepts', async () => {
    await page.locator('#nav-search').click();
    await page.locator('.s-input').fill('tuff');
    await page.locator('.hit', { hasText: 'Tuff' }).locator('a', { hasText: 'Browse' }).click();
    // Browse shows the canonical path; the details head shows every broader path.
    await expect(page.locator('.b-bar .crumbs')).toContainText('Clastic');
    const paths = page.locator('.col.detail .panel-head .crumbs');
    await expect(paths).toHaveCount(2);
    await expect(page.locator('.col.detail .panel-head')).toContainText('Pyroclastic');
  });
});

test('4. Recover from a dead end: a word the scheme does not use', async ({ page }) => {
  await openExample(page, 'rock-types');
  await task(page, 'zero hits: recovery offered', async () => {
    await page.locator('#nav-search').click();
    await page.locator('.s-input').fill('obsidianite');
    const empty = page.locator('.s-results .empty');
    await expect(empty).toContainText(/No concepts found for .obsidianite. in Rock types/);
    await expect(empty.locator('.actions a, .actions button').first()).toBeVisible();
  });
});

test('5. Understand shape: focus the canvas on one branch and come back', async ({ page }) => {
  await openExample(page, 'rock-types');
  await task(page, 'focus mode on Igneous rock', async () => {
    const card = page.locator('#canvas').locator('.node.top .card', { hasText: 'Igneous rock' }).first();
    await card.dblclick();
    await expect(page.locator('#canvas-path')).toBeVisible();
    await expect(page).toHaveURL(/focus=/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#canvas-path')).toBeHidden();
  });
});

test.afterAll(() => {
  mkdirSync('test/usability/results', { recursive: true });
  const name = `test/usability/results/${new Date().toISOString().slice(0, 10)}.json`;
  writeFileSync(name, JSON.stringify({ at: new Date().toISOString(), results }, null, 2) + '\n');
});
