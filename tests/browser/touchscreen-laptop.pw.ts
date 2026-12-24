import { expect, test } from '@playwright/test';
import { openApp, touchscreen } from './app';

test('the play order leaves a strip to swipe on', async ({ page }) => {
  await openApp(page);
  expect(await page.evaluate(() => matchMedia('(pointer: fine) and (any-pointer: coarse)').matches)).toBe(true);
  await expect(page.locator('#part-list')).toHaveCSS('padding-right', '48px');
});

test('two fingers scroll the track, and the mouse still drags on it', async ({ page }) => {
  await openApp(page);
  await page.click('#zoom-in');
  const send = await touchscreen(page);
  const { x, y, width, height } = (await page.locator('#track-scroll').boundingBox())!;
  const scroller = page.locator('#track-scroll');
  const scrolled = () => scroller.evaluate((element) => element.scrollLeft);
  const fingers = (by: number) => [0.5, 0.6].map((share, id) => ({ x: x + width * share + by, y: y + height / 2, id }));
  const before = await scrolled();
  await send('touchStart', ...fingers(0));
  await send('touchMove', ...fingers(-50));
  await send('touchMove', ...fingers(-100));
  // Resting before the release, so that it doesn't glide.
  await page.waitForTimeout(150);
  await send('touchEnd');
  await expect.poll(scrolled).toBeCloseTo(before + 100, 0);
  await expect(page.locator('#clock')).toHaveText('0:00.00');
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect(page.locator('#clock')).not.toHaveText('0:00.00');
});
