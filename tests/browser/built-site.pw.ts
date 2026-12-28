import { expect, test, type Page } from '@playwright/test';
import { choose, openApp } from './app';

// The built site doesn't have the tests' clips.
test.beforeEach(({ page }) =>
  page.route('/tests/browser/clips/*', (route) => route.fulfill({ path: `.${new URL(route.request().url()).pathname}` })),
);

/** Waits until the service worker has saved the app and handles the page's requests. */
const waitUntilSaved = (page: Page) =>
  page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');

/** Comes back later without a connection, and opens a clip. */
async function returnOffline(page: Page) {
  await page.context().setOffline(true);
  const [worker] = page.context().serviceWorkers();
  // Neither the page nor the service worker may still have a connection.
  const connects = () => fetch('/not-saved', { cache: 'no-store' }).then(() => true, () => false);
  expect(await page.evaluate(connects)).toBe(false);
  expect(await worker!.evaluate(connects)).toBe(false);
  // It shares FFmpeg's scripts from memory for some seconds (see service-worker.js). Later on, only saved ones are left.
  await worker!.evaluate('workers.clear()');
  await page.reload();
  await choose(page, 'a');
  await expect(page.locator('#file-name')).toHaveText('a.webm');
}

async function exportAs(page: Page, container: 'webm' | 'webp') {
  await page.selectOption('#container', container);
  await page.click('#export');
  await expect(page.locator('#export-status')).toContainText('Saved', { timeout: 50_000 });
}

test('the built site opens and exports a video', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await openApp(page);
  // FFmpeg needs this for several threads.
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await exportAs(page, 'webm');
  expect(errors).toEqual([]);
});

test('after one visit, the app opens and exports without a connection', async ({ page }) => {
  await openApp(page, null);
  await waitUntilSaved(page);
  await returnOffline(page);
  await exportAs(page, 'webm');
});

for (const threads of ['several threads', 'one thread']) {
  test(`once used, FFmpeg on ${threads} works without a connection`, async ({ page }) => {
    test.setTimeout(120_000);
    if (threads === 'one thread') {
      await page.addInitScript(() => Object.defineProperty(window, 'crossOriginIsolated', { value: false }));
    }
    await openApp(page);
    await waitUntilSaved(page);
    await exportAs(page, 'webp');
    // Only the engine that was used. It is saved in the background, which can end after the export.
    const savedEngines = () =>
      page.evaluate(async () => {
        const urls: string[] = [];
        for (const name of await caches.keys()) {
          for (const { url } of await (await caches.open(name)).keys()) if (url.endsWith('.wasm')) urls.push(url);
        }
        return urls.length;
      });
    await expect.poll(savedEngines).toBe(1);

    await returnOffline(page);
    await exportAs(page, 'webp');
  });
}
