import { expect, test } from '@playwright/test';
import { openApp } from './app';

test('the selected part stays in sight in a play order that scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await openApp(page);
  for (let i = 0; i < 14; i++) {
    for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('s');
  }
  const list = page.locator('#part-list');
  await expect(list.locator('button')).toHaveCount(15);
  expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight + 20)).toBe(true);
  const inSight = () =>
    list.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const part = element.querySelector('[aria-pressed=true]')!.getBoundingClientRect();
      return part.top >= box.top && part.bottom <= box.bottom;
    });
  const select = async (share: number, part: number) => {
    await page.locator('#film').scrollIntoViewIfNeeded();
    const film = (await page.locator('#film').boundingBox())!;
    await page.mouse.click(film.x + film.width * share, film.y + film.height / 2);
    await expect(list.locator('button').nth(part)).toHaveAttribute('aria-pressed', 'true');
  };
  await select(0.01, 0);
  expect(await inSight()).toBe(true);
  await select(0.95, 14);
  expect(await inSight()).toBe(true);
  // Other edits leave it where it was scrolled to.
  await list.evaluate((element) => void (element.scrollTop = 0));
  await page.locator('[data-orient=rotate-left]').click();
  expect(await list.evaluate((element) => element.scrollTop)).toBe(0);
});
