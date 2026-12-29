import { expect, test, type Page } from '@playwright/test';
import { liftLast, openApp, touchscreen } from './app';

/** Zooms in, with two parts and the playhead near the start. */
async function zoomed(page: Page) {
  await openApp(page);
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('s');
  // Room for the second part to shift.
  await page.fill('#trim-end-time', '0:03.00');
  await page.keyboard.press('Enter');
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  // As far as it goes, which is 1600 pixels for this clip.
  while (await page.locator('#zoom-in').isEnabled()) await page.click('#zoom-in');
  await page.locator('#track').scrollIntoViewIfNeeded();
  await scrollTo(page, 0);
  const box = (await page.locator('#track-scroll').boundingBox())!;
  const track = (await page.locator('#track').boundingBox())!;
  return { left: box.x, width: box.width, y: track.y + track.height / 2 };
}
const scrollTo = async (page: Page, left: number) => {
  await page.locator('#track-scroll').evaluate((element, left) => void (element.scrollLeft = left), left);
  await page.waitForTimeout(100);
};
const scrolled = (page: Page) => page.locator('#track-scroll').evaluate((element) => element.scrollLeft);
const edits = (page: Page) =>
  page.evaluate(() => ({
    clock: document.querySelector('#clock')!.textContent,
    segments: document.querySelector('#segments')!.innerHTML,
    parts: [...document.querySelectorAll('#part-list button')].map((part) => part.getAttribute('aria-pressed')),
  }));

test.use({ hasTouch: true });

for (const [name, width, height] of [['wide', 1280, 900], ['narrow', 407, 783], ['short', 863, 360]] as const) {
  test(`two fingers scroll the track and change nothing in the ${name} layout`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const send = await touchscreen(page);
    const { left, width: room, y } = await zoomed(page);
    const lift = await liftLast(page);
    // Out of sight of the playhead, on the second part.
    await scrollTo(page, 560);
    const before = { ...(await edits(page)), scroll: await scrolled(page) };
    const a = (by: number) => ({ x: left + room * 0.5 + by, y, id: 1 });
    const b = (by: number) => ({ x: left + room * 0.7 + by, y: y + 5, id: 2 });
    // One lands first, and has begun to drag by the time the other does.
    await send('touchStart', a(0));
    await send('touchMove', a(-8));
    await send('touchStart', a(-8), b(0));
    for (let by = 10; by <= 60; by += 10) await send('touchMove', a(-8 - by), b(-by));
    await expect.poll(() => scrolled(page)).toBeCloseTo(before.scroll + 60, 0);
    // The one left goes on scrolling.
    await lift();
    await send('touchMove', a(-88));
    await expect.poll(() => scrolled(page)).toBeCloseTo(before.scroll + 80, 0);
    // Resting before the release, so that it doesn't glide.
    await page.waitForTimeout(150);
    await send('touchEnd');
    await page.waitForTimeout(300);
    const { scroll: _, ...unchanged } = before;
    expect(await edits(page)).toEqual(unchanged);
    expect(await scrolled(page)).toBeCloseTo(before.scroll + 80, 0);
    // And one finger drags again.
    await send('touchStart', a(0));
    await send('touchEnd');
    await expect(page.locator('#clock')).not.toHaveText(before.clock!);
  });
}

test('a second finger leaves a trim drag that is well under way alone', async ({ page }) => {
  const send = await touchscreen(page);
  const { y } = await zoomed(page);
  const handle = (await page.locator('#trim-start').boundingBox())!;
  const field = page.locator('#trim-start-time');
  const a = (by: number) => ({ x: handle.x + handle.width / 2 + by, y, id: 1 });
  const b = { x: handle.x + 200, y, id: 2 };
  const scroll = await scrolled(page);
  const start = await field.inputValue();
  await send('touchStart', a(0));
  await send('touchMove', a(30));
  await expect(field).not.toHaveValue(start);
  await page.waitForTimeout(300);
  const dragged = await field.inputValue();
  await send('touchStart', a(30), b);
  await send('touchMove', a(30), { ...b, x: b.x - 40 });
  await expect(field).toHaveValue(dragged);
  await send('touchMove', a(60), { ...b, x: b.x - 40 });
  await expect(field).not.toHaveValue(dragged);
  const end = await field.inputValue();
  await send('touchEnd');
  await expect(field).toHaveValue(end);
  expect(await scrolled(page)).toBe(scroll);
  await page.keyboard.press('Control+z');
  await expect(field).toHaveValue(start);
});

/**
 * Swipes 60 pixels at 0.5 pixels a millisecond, and lifts both fingers at once. The touches say when they were made, as
 * the app would take them for resting fingers if a slow computer sent the last one late.
 */
async function fling(page: Page) {
  let time: number | undefined;
  const send = await touchscreen(page, () => time);
  const { left, width, y } = await zoomed(page);
  const fingers = (by: number) => [0.5, 0.7].map((share, id) => ({ x: left + width * share + by, y, id }));
  time = Date.now();
  await send('touchStart', ...fingers(0));
  for (let by = 10; by <= 60; by += 10) {
    time += 20;
    await send('touchMove', ...fingers(-by));
    await page.waitForTimeout(20);
  }
  time += 20;
  await send('touchEnd');
  // Later touches are made as they're sent.
  time = undefined;
  return { send, fingers };
}
const still = async (page: Page) => {
  const before = await scrolled(page);
  await page.waitForTimeout(150);
  return (await scrolled(page)) === before;
};

test('a quick swipe glides on, then comes to rest', async ({ page }) => {
  await fling(page);
  const before = await edits(page);
  await expect.poll(() => scrolled(page)).toBeGreaterThan(90);
  await expect.poll(() => still(page)).toBe(true);
  expect(await scrolled(page)).toBeLessThan(500);
  expect(await edits(page)).toEqual(before);
});

test('a touch stops the glide and does nothing else', async ({ page }) => {
  const { send, fingers } = await fling(page);
  const before = await edits(page);
  await expect.poll(() => scrolled(page)).toBeGreaterThan(65);
  await send('touchStart', fingers(0)[0]!);
  expect(await still(page)).toBe(true);
  await send('touchEnd');
  await page.waitForTimeout(100);
  expect(await edits(page)).toEqual(before);
  // The next one drags as usual.
  await send('touchStart', fingers(0)[0]!);
  await send('touchEnd');
  await expect(page.locator('#clock')).not.toHaveText(before.clock!);
});

test('scrolling it some other way ends the glide', async ({ page }) => {
  await fling(page);
  await expect.poll(() => scrolled(page)).toBeGreaterThan(65);
  await page.evaluate(() => void (document.querySelector('#track-scroll')!.scrollLeft = 5));
  await page.waitForTimeout(200);
  expect(await scrolled(page)).toBe(5);
});

test('nothing glides for those who want less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fling(page);
  await page.waitForTimeout(300);
  expect(await scrolled(page)).toBeCloseTo(60, 0);
});
