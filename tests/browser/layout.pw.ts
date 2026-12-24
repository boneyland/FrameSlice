import { expect, test, type Page } from '@playwright/test';
import { openApp, settle } from './app';

const layout = (page: Page) => page.evaluate(() => document.body.dataset.layout);
const resize = async (page: Page, width: number, height: number) => {
  await page.setViewportSize({ width, height });
  await settle(page);
};

type Press = { type: string; on?: string; pointerId?: number; button?: number; buttons?: number };

/** Sends events that Playwright can't, such as a press whose release never comes. */
const send = (page: Page, ...events: Press[]) =>
  page.evaluate((events) => {
    for (const { type, on, ...rest } of events) {
      const event = type.startsWith('pointer') ? new PointerEvent(type, { pointerId: 1, bubbles: true, ...rest }) : new Event(type);
      (on ? document.querySelector(on)! : window).dispatchEvent(event);
    }
  }, events);

const DOWN = { type: 'pointerdown', button: 0, buttons: 1 };

test.describe('with a press whose release went elsewhere, the layout still follows the window', () => {
  const presses: Record<string, Press[]> = {
    'another button': [{ type: 'pointerdown', button: 2, buttons: 2 }],
    'a context menu': [DOWN, { type: 'contextmenu' }],
    'another window': [DOWN, { type: 'blur' }],
    'a mouse that moves on': [DOWN, { type: 'pointermove', buttons: 0 }],
    'a native menu': [{ ...DOWN, on: '#speed' }],
  };
  for (const [name, events] of Object.entries(presses)) {
    test(name, async ({ page }) => {
      await openApp(page);
      await send(page, ...events);
      await resize(page, 700, 900);
      expect(await layout(page)).toBe('narrow');
    });
  }
});

test('the layout waits until every finger is up', async ({ page }) => {
  await openApp(page);
  await send(page, { ...DOWN, pointerId: 7 }, { ...DOWN, pointerId: 8 }, { type: 'pointerup', pointerId: 8 });
  await resize(page, 700, 900);
  expect(await layout(page)).toBe('wide');
  await send(page, { type: 'pointerup', pointerId: 7 });
  await settle(page);
  expect(await layout(page)).toBe('narrow');
});

test('the layout doesn’t change while an on-screen keyboard closes', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openApp(page);
  const changes = await page.evaluateHandle(() => {
    const seen: string[] = [];
    new MutationObserver(() => seen.push(document.body.dataset.layout!)).observe(document.body, { attributeFilter: ['data-layout'] });
    return seen;
  });
  // The keyboard takes its height off the window.
  await page.focus('#crop-width');
  await resize(page, 1024, 400);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.waitForTimeout(200);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForTimeout(700);
  expect(await changes.jsonValue()).toEqual([]);

  // A window that stays low is another matter.
  await page.focus('#crop-width');
  await resize(page, 1024, 400);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect(page.locator('body')).toHaveAttribute('data-layout', 'short');
});

test('the layout follows the window’s width while a field has the focus', async ({ page }) => {
  await openApp(page);
  await page.focus('#crop-width');
  await resize(page, 700, 900);
  expect(await layout(page)).toBe('narrow');
  await expect(page.locator('#crop-width')).toBeFocused();
});

test('pinch zoom leaves the layout alone', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openApp(page);
  // As Safari reports it at 2×.
  await page.evaluate(() => {
    Object.defineProperty(window, 'innerWidth', { value: 512 });
    Object.defineProperty(window, 'innerHeight', { value: 384 });
  });
  await send(page, DOWN, { type: 'pointerup' });
  await settle(page);
  expect(await layout(page)).toBe('wide');
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('each tab opens at its top', async ({ page }) => {
    await page.setViewportSize({ width: 863, height: 360 });
    await openApp(page);
    const scroller = page.locator('.scroller');
    const toEnd = () => scroller.evaluate((element) => ((element.scrollTop = element.scrollHeight), element.scrollTop));
    const top = () => scroller.evaluate((element) => element.scrollTop);
    await page.click('#tab-output');
    const end = await toEnd();
    expect(end).toBeGreaterThan(0);
    await page.click('#tab-output');
    expect(await top()).toBe(end);
    await page.click('#tab-crop');
    expect(await top()).toBe(0);
    await page.click('#tab-output');
    await toEnd();
    await page.keyboard.press('ArrowLeft');
    expect(await top()).toBe(0);
  });

  test('turning it changes the layout while the FFmpeg command has the focus', async ({ page }) => {
    await page.setViewportSize({ width: 407, height: 783 });
    await openApp(page);
    await page.click('#command-details summary');
    await page.click('#command');
    await expect(page.locator('#command')).toBeFocused();
    await resize(page, 863, 360);
    expect(await layout(page)).toBe('short');
    await expect(page.locator('#command')).toBeVisible();
  });
});
