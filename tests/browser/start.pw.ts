import { expect, test } from '@playwright/test';
import { choose, hold, openApp, waitUntilHeld } from './app';

const name = `${'n'.repeat(250)}.webm`;

for (const [width, height, empty] of [[360, 640, 400], [360, 500, 400], [320, 568, 400], [700, 800, 400], [1280, 900, 540]] as const) {
  test(`the frame holds a long message at ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openApp(page, null);
    expect((await page.locator('#drop-frame').boundingBox())!.height).toBeCloseTo(empty, 0);
    await hold(page, name);
    await choose(page, { name, clip: 'a' });
    await waitUntilHeld(page, name);
    const { top, bottom, text } = await page.evaluate(() => {
      const { top, bottom } = document.querySelector('#drop-frame')!.getBoundingClientRect();
      // The text itself, as the element's own box doesn't grow with it.
      const range = document.createRange();
      range.selectNodeContents(document.querySelector('#message')!);
      return { top, bottom, text: range.getBoundingClientRect().bottom };
    });
    expect(text).toBeLessThanOrEqual(bottom - 2);
    expect(top).toBeGreaterThanOrEqual(0);
  });
}
