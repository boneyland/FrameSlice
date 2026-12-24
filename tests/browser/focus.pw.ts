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
