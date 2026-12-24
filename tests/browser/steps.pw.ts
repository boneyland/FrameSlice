import { expect, test } from '@playwright/test';
import { openApp } from './app';

test('a crop drag is one undo step, whatever keys are pressed during it', async ({ page }) => {
  await openApp(page);
  const box = page.locator('#crop-box');
  const before = (await box.getAttribute('aria-label'))!;
  const { x, y, width, height } = (await box.boundingBox())!;
  const drag = (by: number) => page.mouse.move(x + width - by, y + height - by);
  await drag(1);
  await page.mouse.down();
  await drag(60);
  await page.keyboard.press('Shift');
  await expect(page.locator('#crop-tag')).toBeVisible();
  await drag(90);
  await drag(120);
  await page.mouse.up();
  await expect(page.locator('#crop-tag')).toBeHidden();
  await expect(box).not.toHaveAttribute('aria-label', before);
  await page.keyboard.press('Control+z');
  await expect(box).toHaveAttribute('aria-label', before);
});

test('a trim drag is one undo step, whatever keys are pressed during it', async ({ page }) => {
  await openApp(page);
  const field = page.locator('#trim-start-time');
  const before = await field.inputValue();
  const handle = (await page.locator('#trim-start').boundingBox())!;
  const drag = (by: number) => page.mouse.move(handle.x + handle.width / 2 + by, handle.y + handle.height / 2);
  await drag(0);
  await page.mouse.down();
  await drag(50);
  await page.keyboard.press('Shift');
  await drag(80);
  await drag(110);
  await page.mouse.up();
  await expect(field).not.toHaveValue(before);
  await page.keyboard.press('Control+z');
  await expect(field).toHaveValue(before);
});

test.describe('with a touchscreen', () => {
  test.use({ hasTouch: true });

  test('a second finger neither moves nor ends a crop drag', async ({ page }) => {
    await openApp(page);
    const box = page.locator('#crop-box');
    const label = () => box.getAttribute('aria-label');
    const { x, y, width, height } = (await box.boundingBox())!;
    const touch = await page.context().newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: { x: number; y: number; id: number }[]) =>
      touch.send('Input.dispatchTouchEvent', { type, touchPoints });
    const corner = (by: number) => ({ x: x + width - by, y: y + height - by, id: 1 });
    const other = (by: number) => ({ x: x + width / 2 + by, y: y + height / 2 + by, id: 2 });

    const whole = await label();
    await send('touchStart', corner(2));
    await send('touchMove', corner(60));
    await expect(box).not.toHaveAttribute('aria-label', whole!);
    const cropped = await label();
    await send('touchStart', corner(60), other(0));
    await send('touchMove', corner(60), other(40));
    await page.waitForTimeout(100);
    expect(await label()).toBe(cropped);
    // Lifts the second.
    await send('touchMove', corner(60));
    await send('touchMove', corner(100));
    await expect(box).not.toHaveAttribute('aria-label', cropped!);
    await expect(page.locator('#crop-tag')).toBeVisible();
    await send('touchEnd');
    await expect(page.locator('#crop-tag')).toBeHidden();
  });
});
