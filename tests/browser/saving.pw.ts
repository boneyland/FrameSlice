import { expect, test } from '@playwright/test';
import { addVideos, expectVideos, hold, openApp, release, waitUntilHeld } from './app';

const REMARK = 'Changes made meanwhile aren’t in it.';

test('an export says when a video joined the track during it', async ({ page }) => {
  await openApp(page);
  const status = page.locator('#export-status');
  await page.selectOption('#container', 'webm');
  await hold(page, 'b.webm');
  await addVideos(page, 'b');
  await waitUntilHeld(page, 'b.webm');
  await page.evaluate(() => void (window.holdExport = true));
  await page.click('#export');
  await expect(status).toContainText('Exporting');
  await release(page, 'b.webm');
  await expectVideos(page, 2);
  await page.evaluate(() => void (window.holdExport = false));
  await expect(status).toContainText('Saved', { timeout: 15_000 });
  await expect(status).toContainText(REMARK);
  await page.click('[data-orient=rotate-left]');
  await expect(status).toBeEmpty();
});

test('a saved frame says when an edit was made during it', async ({ page }) => {
  await openApp(page);
  const status = page.locator('#export-status');
  await page.click('#save-frame');
  await expect(status).toContainText('Saved');
  await expect(status).not.toContainText(REMARK);
  await page.evaluate(() => void (window.holdFrame = true));
  await page.click('#save-frame');
  await page.click('[data-orient=rotate-left]');
  await expect(status).toBeEmpty();
  await page.evaluate(() => void (window.holdFrame = false));
  await expect(status).toContainText(REMARK);
});

test('a saved frame has the edits of the click, even when it waits for a seek', async ({ page }) => {
  await openApp(page);
  const seeking = (on: boolean) =>
    page.evaluate((on) => {
      const video = document.querySelector<HTMLVideoElement>('#videos video')!;
      Object.defineProperty(video, 'seeking', { value: on, configurable: true });
      if (!on) video.dispatchEvent(new Event('seeked'));
    }, on);
  const [, width, height] = /(\d+) × (\d+)/.exec((await page.locator('#file-info').textContent())!)!.map(Number);
  expect(width).not.toBe(height);
  const saved = await page.evaluateHandle(() => {
    const sizes: number[] = [];
    const { toBlob } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      sizes.push(this.width, this.height);
      return toBlob.apply(this, args);
    };
    return sizes;
  });
  await seeking(true);
  await page.click('#save-frame');
  await page.click('[data-orient=rotate-left]');
  await seeking(false);
  await expect(page.locator('#export-status')).toContainText(`${width} × ${height}`);
  expect(await saved.jsonValue()).toEqual([width, height]);
  await expect(page.locator('#export-status')).toContainText(REMARK);
});

test('a saved frame doesn’t mention changes that can’t show in it', async ({ page }) => {
  await openApp(page);
  await hold(page, 'b.webm');
  await addVideos(page, 'b');
  await waitUntilHeld(page, 'b.webm');
  await page.evaluate(() => void (window.holdFrame = true));
  await page.click('#save-frame');
  await release(page, 'b.webm');
  await expectVideos(page, 2);
  await page.evaluate(() => void (window.holdFrame = false));
  await expect(page.locator('#export-status')).toContainText('Saved');
  await expect(page.locator('#export-status')).not.toContainText(REMARK);
});
