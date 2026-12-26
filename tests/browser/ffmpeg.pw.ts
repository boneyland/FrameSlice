import { expect, test, type Page } from '@playwright/test';
import { openApp } from './app';

/** Collects what the status says from here on. */
const watch = (page: Page, id: string) =>
  page.evaluateHandle((id) => {
    const seen: string[] = [];
    const status = document.querySelector(id)!;
    new MutationObserver(() => seen.push(status.textContent!)).observe(status, { childList: true });
    return seen;
  }, id);

for (const threads of ['several threads', 'one thread']) {
  test(`exporting with FFmpeg on ${threads} shows how much of it has loaded`, async ({ page }) => {
    test.setTimeout(60_000);
    if (threads === 'one thread') {
      await page.addInitScript(() => Object.defineProperty(window, 'crossOriginIsolated', { value: false }));
    }
    const engines: string[] = [];
    page.on('request', (request) => request.url().startsWith('http') && /\.wasm$/.test(request.url()) && engines.push(request.url()));
    await openApp(page);
    await page.selectOption('#container', 'webp');
    const seen = await watch(page, '#export-status');
    await page.click('#export');
    await expect(page.locator('#export-status')).toContainText('Saved', { timeout: 50_000 });
    const messages = await seen.jsonValue();
    expect(messages.some((text) => /^Loading FFmpeg… [1-9]\d?%$/.test(text))).toBe(true);
    expect(messages).toContain('Starting FFmpeg…');
    // Downloaded once, and the right one.
    expect(engines).toHaveLength(1);
    expect(engines[0]!.includes('core-mt')).toBe(threads === 'several threads');
  });
}

test('finding subtitles shows how much of FFmpeg has loaded', async ({ page }) => {
  await openApp(page);
  const seen = await watch(page, '#subtitles-status');
  await page.click('#find-subtitles');
  await expect(page.locator('#subtitles-status')).toContainText('no subtitles inside', { timeout: 25_000 });
  const messages = await seen.jsonValue();
  expect(messages.some((text) => /^Loading FFmpeg… \d+%$/.test(text))).toBe(true);
  expect(messages).toContain('Reading subtitles…');
});

test('a download of FFmpeg that stalls ends with a message', async ({ page }) => {
  await page.clock.install();
  await openApp(page);
  await page.selectOption('#container', 'webp');
  await page.evaluate(() => {
    const { fetch } = window;
    window.fetch = async (input, init) => {
      if (!String(input).endsWith('.wasm')) return fetch(input, init);
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(10_000_000));
          init!.signal!.addEventListener('abort', () => controller.error(new Error('aborted')));
        },
      });
      return new Response(body);
    };
  });
  await page.click('#export');
  const status = page.locator('#export-status');
  await expect(status).toHaveText('Loading FFmpeg… 30%');
  await page.clock.fastForward(31_000);
  await expect(status).toContainText('nothing has arrived for 30 seconds');
  await expect(page.locator('#export')).toBeEnabled();
});

test('a download of FFmpeg’s script that stalls ends with a message', async ({ page }) => {
  await page.clock.install();
  await openApp(page);
  await page.selectOption('#container', 'webp');
  await page.evaluate(() => {
    const { fetch } = window;
    window.fetch = async (input, init) => {
      if (!/ffmpeg-core[^/]*\.js$/.test(String(input))) return fetch(input, init);
      // Never sends anything.
      const body = new ReadableStream({
        start(controller) {
          init!.signal!.addEventListener('abort', () => controller.error(new Error('aborted')));
        },
      });
      return new Response(body);
    };
  });
  await page.click('#export');
  const status = page.locator('#export-status');
  await expect(status).toHaveText('Starting FFmpeg…', { timeout: 30_000 });
  await page.clock.fastForward(31_000);
  await expect(status).toContainText('nothing has arrived for 30 seconds');
  await expect(page.locator('#export')).toBeEnabled();
});
