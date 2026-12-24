import { expect, test } from '@playwright/test';
import { openApp } from './app';

test('the play order leaves a strip to swipe on', async ({ page }) => {
  await openApp(page);
  expect(await page.evaluate(() => matchMedia('(pointer: fine) and (any-pointer: coarse)').matches)).toBe(true);
  await expect(page.locator('#part-list')).toHaveCSS('padding-right', '48px');
});
