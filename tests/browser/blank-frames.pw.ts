import { expect, test, type Page } from '@playwright/test';
import { addVideos, expectVideos, openApp } from './app';

/** Acts like Firefox for Android, which plays most videos but copies their frames as nothing, without an error. With `times`, only that often. */
const copyNothing = (page: Page, times = 1e9) =>
  page.addInitScript((times) => {
    Object.defineProperty(window, 'VideoDecoder', { value: undefined });
    const { drawImage } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      if (!(args[0] instanceof HTMLVideoElement) || times-- <= 0) (drawImage as (...args: unknown[]) => void).apply(this, args);
    } as typeof drawImage;
  }, times);

test('the track says when the browser can’t copy frames', async ({ page }) => {
  await copyNothing(page);
  await openApp(page);
  await expect(page.locator('.strip .no-stills')).toBeVisible();
  await expect(page.locator('.strip canvas')).toHaveCount(0);
  await addVideos(page, 'b');
  await expectVideos(page, 2);
  await expect(page.locator('.strip .no-stills')).toHaveCount(2);
});

test('the track stops saying so once a frame can be copied', async ({ page }) => {
  await copyNothing(page, 3);
  await openApp(page);
  await expect(page.locator('.strip canvas')).toHaveCount(11);
  await expect(page.locator('.no-stills')).toHaveCount(0);
});

test('the preview says when the browser can’t copy frames', async ({ page }) => {
  await copyNothing(page);
  await openApp(page);
  const note = page.locator('#result-note');
  await expect(note).toBeHidden();
  await page.click('#view-result');
  await expect(note).toBeVisible();
  await expect(note).toContainText('export');
  await page.click('#view-edit');
  await expect(note).toBeHidden();
});

test('saving a frame fails when the browser can’t copy it', async ({ page }) => {
  await copyNothing(page);
  await openApp(page);
  await page.click('#save-frame');
  await expect(page.locator('#export-status')).toContainText('Couldn’t save the frame');
  await expect(page.locator('#export-status')).toHaveAttribute('data-tone', 'error');
});

for (const webCodecs of [true, false]) {
  test(`nothing is said when frames can be copied ${webCodecs ? 'with' : 'without'} WebCodecs`, async ({ page }) => {
    if (!webCodecs) await page.addInitScript(() => Object.defineProperty(window, 'VideoDecoder', { value: undefined }));
    await openApp(page);
    await expect(page.locator('.strip canvas')).toHaveCount(14);
    await expect(page.locator('.no-stills')).toHaveCount(0);
    await page.click('#view-result');
    await expect(page.locator('#result')).toBeVisible();
    await expect(page.locator('#result-note')).toBeHidden();
  });
}
