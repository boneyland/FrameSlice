import { expect, test } from '@playwright/test';
import { addVideos, choose, hold, openAnother, openApp, release, waitUntilHeld } from './app';

test('Dismiss passes the focus on', async ({ page }) => {
  await openApp(page);
  await addVideos(page, 'broken');
  await page.focus('#dismiss-notice');
  await page.keyboard.press('Enter');
  await expect(page.locator('#add-videos')).toBeFocused();
});

test('Dismiss passes the focus to Cancel opening while that shows', async ({ page }) => {
  await openApp(page);
  await addVideos(page, 'broken');
  await expect(page.locator('#dismiss-notice')).toBeVisible();
  await hold(page, 'b.webm');
  await openAnother(page, 'b');
  await waitUntilHeld(page, 'b.webm');
  await page.focus('#dismiss-notice');
  await page.keyboard.press('Enter');
  await expect(page.locator('#cancel-open')).toBeFocused();
});

test('Cancel opening passes the focus on, whether pressed or no longer needed', async ({ page }) => {
  await openApp(page);
  await hold(page, 'b.webm');
  await openAnother(page, 'b');
  await waitUntilHeld(page, 'b.webm');
  await page.focus('#cancel-open');
  await page.keyboard.press('Enter');
  await expect(page.locator('#open-another')).toBeFocused();

  await openAnother(page, 'b');
  await waitUntilHeld(page, 'b.webm');
  await page.focus('#cancel-open');
  await release(page, 'b.webm');
  await expect(page.locator('#file-name')).toHaveText('b.webm');
  await expect(page.locator('#open-another')).toBeFocused();
});

test('Dismiss passes the focus on when the next add takes it away', async ({ page }) => {
  await openApp(page);
  await addVideos(page, 'broken');
  await page.focus('#dismiss-notice');
  await hold(page, 'b.webm');
  await choose(page, 'b');
  await waitUntilHeld(page, 'b.webm');
  await expect(page.locator('#dismiss-notice')).toBeHidden();
  await expect(page.locator('#add-videos')).toBeFocused();
});

test('Export passes the focus to Cancel, and gets it back', async ({ page }) => {
  await openApp(page);
  await page.selectOption('#container', 'webm');
  for (const end of ['cancelled', 'Saved']) {
    await page.evaluate(() => void (window.holdExport = true));
    await page.focus('#export');
    await page.keyboard.press('Enter');
    await expect(page.locator('#cancel')).toBeFocused();
    if (end === 'cancelled') await page.keyboard.press('Enter');
    await page.evaluate(() => void (window.holdExport = false));
    await expect(page.locator('#export-status')).toContainText(end, { timeout: 15_000 });
    await expect(page.locator('#export')).toBeFocused();
  }
});

test('an export leaves the focus where it went meanwhile', async ({ page }) => {
  await openApp(page);
  await page.selectOption('#container', 'webm');
  await page.evaluate(() => void (window.holdExport = true));
  await page.focus('#export');
  await page.keyboard.press('Enter');
  await expect(page.locator('#cancel')).toBeFocused();
  await page.focus('#add-videos');
  await page.focus('#command-details summary');
  await page.evaluate(() => void (window.holdExport = false));
  await expect(page.locator('#export-status')).toContainText('Saved', { timeout: 15_000 });
  await expect(page.locator('#command-details summary')).toBeFocused();
});

test('Save frame keeps the focus', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => void (window.holdFrame = true));
  await page.focus('#save-frame');
  await page.keyboard.press('Enter');
  // Time for the browser to take the focus off a button that can't be used.
  await page.waitForTimeout(200);
  await page.evaluate(() => void (window.holdFrame = false));
  await expect(page.locator('#export-status')).toContainText('Saved');
  await expect(page.locator('#save-frame')).toBeFocused();
});
