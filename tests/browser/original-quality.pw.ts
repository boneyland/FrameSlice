import { expect, test, type Page } from '@playwright/test';
import { choose, openApp } from './app';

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
  await trimStart(page, '1');
  // Its times aren't known yet.
  await expect(page.locator('#copy-command')).toBeDisabled();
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
