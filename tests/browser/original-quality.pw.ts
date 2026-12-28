import { expect, test, type Page } from '@playwright/test';
import { choose, openApp } from './app';

declare global {
  interface Window {
    holdPlan: boolean;
  }
}

const note = (page: Page) => page.locator('#quality-note');
const original = (page: Page) => page.locator('#quality option[value=original]');

/** Opens the clip, whose only key frame is its first frame, and asks for its original quality as WebM. */
async function chooseOriginal(page: Page) {
  await openApp(page);
  await page.selectOption('#container', 'webm');
  await page.selectOption('#quality', 'original');
}

async function trimStart(page: Page, time: string) {
  await page.fill('#trim-start-time', time);
  await page.press('#trim-start-time', 'Enter');
}

/** Keeps the app from finding key frames, and so from planning a copy, while `holdPlan` is true. */
const holdPlan = (page: Page) =>
  page.evaluate(async () => {
    window.holdPlan = true;
    // By the very address the app loaded it from, or it would be another copy.
    const { name } = performance.getEntriesByType('resource').find(({ name }) => name.includes('/deps/mediabunny.js'))!;
    const { EncodedPacketSink } = await import(name);
    const { getKeyPacket } = EncodedPacketSink.prototype;
    EncodedPacketSink.prototype.getKeyPacket = async function (...args: unknown[]) {
      while (window.holdPlan) await new Promise((resolve) => setTimeout(resolve, 20));
      return getKeyPacket.apply(this, args);
    };
  });

/** Has exports write to a file on disk, or what looks like one, which can be slow or full. */
const saveTo = (page: Page, disk: 'slow' | 'full') =>
  page.evaluate((disk) => {
    window.holdExport = disk === 'slow';
    const write = async () => {
      if (disk === 'full') throw new Error('The disk is full');
      while (window.holdExport) await new Promise((resolve) => setTimeout(resolve, 20));
    };
    const file = { write, close: async () => {}, abort: async () => {} };
    const handle = { name: 'out.webm', createWritable: async () => file, getFile: async () => new File([], 'out.webm') };
    (window as { showSaveFilePicker?: unknown }).showSaveFilePicker = async () => handle;
  }, disk);

test('the original quality is saved without encoding anything', async ({ page }) => {
  await chooseOriginal(page);
  await page.evaluate(() => {
    window.VideoEncoder = class {
      constructor() {
        throw new Error('Nothing was to be encoded');
      }
    } as unknown as typeof VideoEncoder;
  });
  await page.click('#export');
  await expect(page.locator('#export-status')).toContainText('Saved a-edited.webm');
});

test('a note says how early the result starts, and the length counts it', async ({ page }) => {
  await chooseOriginal(page);
  await expect(note(page)).toBeHidden();
  await trimStart(page, '1');
  await expect(note(page)).toHaveText('Starts 1.0 s early, at the nearest key frame.');
  await expect(page.locator('#summary')).toContainText('0:04.00');
  await page.selectOption('#quality', 'low');
  await expect(note(page)).toBeHidden();
  await expect(page.locator('#summary')).toContainText('0:03.00');
});

test('about how large the file will be is shown for the original quality only', async ({ page }) => {
  await openApp(page);
  const summary = page.locator('#summary');
  await page.selectOption('#container', 'webm');
  await expect(summary).not.toContainText('about');
  await page.selectOption('#quality', 'original');
  await expect(summary).toContainText(/, about \d+ kB$/);
  const whole = await summary.textContent();
  await page.fill('#trim-end-time', '2');
  await page.press('#trim-end-time', 'Enter');
  await expect(summary).toContainText(/0:02\.\d+, about \d+ kB$/);
  expect(await summary.textContent()).not.toBe(whole);
  await page.selectOption('#quality', 'low');
  await expect(summary).not.toContainText('about');
});

test('only the latest trim counts', async ({ page }) => {
  await chooseOriginal(page);
  await trimStart(page, '1');
  await trimStart(page, '2');
  await expect(note(page)).toHaveText('Starts 2.0 s early, at the nearest key frame.');
  await page.waitForTimeout(400);
  await expect(note(page)).toHaveText('Starts 2.0 s early, at the nearest key frame.');
});

test('an edit that needs encoding brings back the quality from before', async ({ page }) => {
  await openApp(page);
  await page.selectOption('#container', 'webm');
  await page.selectOption('#quality', 'low');
  await page.selectOption('#quality', 'original');
  await page.click('#ratios button:has-text("1:1")');
  await expect(page.locator('#quality')).toHaveValue('low');
  await expect(original(page)).toBeDisabled();
  await expect(note(page)).toHaveText('Not available with a crop. Quality is back to Low.');
  await page.click('#undo');
  await expect(original(page)).toBeEnabled();
  await expect(page.locator('#quality')).toHaveValue('low');
  await expect(note(page)).toBeHidden();
});

test('it isn’t offered in a format that can’t hold the video, or remembered', async ({ page }) => {
  await chooseOriginal(page);
  await page.selectOption('#container', 'mp4');
  await expect(original(page)).toBeDisabled();
  await expect(note(page)).toContainText('MP4 can’t hold this file’s video as it is.');
  await page.selectOption('#container', 'webm');
  await page.selectOption('#quality', 'original');
  await page.click('#open-another');
  await choose(page, 'b');
  await expect(page.locator('#file-name')).toHaveText('b.webm');
  await expect(page.locator('#quality')).toHaveValue('high');
});

test('the command copies too', async ({ page }) => {
  await openApp(page);
  await page.selectOption('#container', 'webm');
  await page.click('#command-details summary');
  const command = page.locator('#command');
  await expect(page.locator('#command-note')).toContainText('compresses the video differently');
  await page.selectOption('#quality', 'original');
  await expect(command).toHaveValue(/-c copy/);
  await expect(page.locator('#command-note')).toHaveText(
    'Copies the video without compressing it again, like Export. Run it in the folder that holds the video.',
  );
  await holdPlan(page);
  await trimStart(page, '1');
  // Its times aren't known yet.
  await expect(page.locator('#copy-command')).toBeDisabled();
  await expect(command).toHaveValue('');
  await page.evaluate(() => void (window.holdPlan = false));
  await expect(command).toHaveValue(/-ss 0 -t 4 -i a\.webm .*-c copy/);
  await expect(page.locator('#copy-command')).toBeEnabled();
});

test('it can be cancelled', async ({ page }) => {
  await chooseOriginal(page);
  await saveTo(page, 'slow');
  await page.click('#export');
  await page.click('#cancel');
  await page.evaluate(() => void (window.holdExport = false));
  await expect(page.locator('#export-status')).toHaveText('Export cancelled.');
  await expect(page.locator('#export')).toBeEnabled();
});

test('a full disk is reported', async ({ page }) => {
  await chooseOriginal(page);
  await saveTo(page, 'full');
  await page.click('#export');
  await expect(page.locator('#export-status')).toHaveText('Export failed: The disk is full');
  await expect(page.locator('#export')).toBeEnabled();
});

test('subtitles are timed to what the copy keeps', async ({ page }) => {
  test.setTimeout(60_000);
  await openApp(page, { name: 'a.webm', clip: 'subtitled' });
  await page.selectOption('#container', 'webm');
  await trimStart(page, '1');
  await page.click('#find-subtitles');
  const save = page.locator('#save-subtitles');
  await expect(save).toBeVisible({ timeout: 30_000 });
  const written = await page.evaluateHandle(() => {
    const texts: string[] = [];
    const write = async (bytes: Uint8Array) => void texts.push(new TextDecoder().decode(bytes));
    const file = { write, close: async () => {}, abort: async () => {} };
    const handle = { name: 'a.srt', createWritable: async () => file, getFile: async () => new File([], 'a.srt') };
    (window as { showSaveFilePicker?: unknown }).showSaveFilePicker = async () => handle;
    return texts;
  });
  const texts = () => written.jsonValue();
  await save.click();
  await expect.poll(texts).toEqual([expect.stringContaining('00:00:01,000 --> 00:00:02,000')]);
  // The only key frame is the first frame, so the copy starts there. Until that is known, there's nothing to save.
  await page.selectOption('#quality', 'original');
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(async () => (await texts())[1]).toContain('00:00:02,000 --> 00:00:03,000');
});

test('a copy that can’t be planned is explained', async ({ page }) => {
  await openApp(page);
  await page.selectOption('#container', 'webm');
  await page.click('#command-details summary');
  // As when no frame turns out to be a real key frame.
  await page.evaluate(async () => {
    // By the very address the app loaded it from, or it would be another copy.
    const { name } = performance.getEntriesByType('resource').find(({ name }) => name.includes('/deps/mediabunny.js'))!;
    const { EncodedPacketSink } = await import(name);
    EncodedPacketSink.prototype.getKeyPacket = async () => null;
    EncodedPacketSink.prototype.getFirstKeyPacket = async () => null;
  });
  await page.selectOption('#quality', 'original');
  const problem = 'This video can’t be copied as it is. Choose another quality.';
  await expect(note(page)).toHaveText(problem);
  await expect(page.locator('#command-note')).toHaveText(problem);
  await expect(page.locator('#copy-command')).toBeDisabled();
  await page.selectOption('#quality', 'low');
  await expect(note(page)).toBeHidden();
  await expect(page.locator('#copy-command')).toBeEnabled();
});
