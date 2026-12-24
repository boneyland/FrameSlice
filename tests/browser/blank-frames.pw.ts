import { expect, test, type Page } from '@playwright/test';
import { addVideos, expectVideos, openApp } from './app';

/** Acts like Firefox for Android, which plays most videos but copies their frames as nothing, without an error. */
const copyNothing = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(window, 'VideoDecoder', { value: undefined });
    const { drawImage } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      if (!(args[0] instanceof HTMLVideoElement)) (drawImage as (...args: unknown[]) => void).apply(this, args);
    } as typeof drawImage;
  });

const dialog = (page: Page) => page.locator('#ffmpeg-dialog');
const stills = (page: Page) => page.locator('.strip canvas:not(.tile)');
const accept = (page: Page) => page.click('#ffmpeg-dialog [value=yes]');
const decline = (page: Page) => page.click('#ffmpeg-dialog [value=no]');
const LOADED = { timeout: 25_000 };

test('FFmpeg reads the stills once the user agrees', async ({ page }) => {
  test.setTimeout(60_000);
  const engines: string[] = [];
  page.on('request', (request) => request.url().startsWith('http') && /\.wasm$/.test(request.url()) && engines.push(request.url()));
  await copyNothing(page);
  await openApp(page);
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page)).toContainText(/about \d\d MB/);
  // Nothing is downloaded without asking.
  expect(engines).toHaveLength(0);
  await accept(page);
  await expect(stills(page)).toHaveCount(14, LOADED);
  await expect(page.locator('#stills')).toBeHidden();
  const colours = await stills(page).evaluateAll((all) =>
    (all as HTMLCanvasElement[]).map((still) => new Set(still.getContext('2d')!.getImageData(0, 0, still.width, still.height).data).size),
  );
  expect(Math.min(...colours)).toBeGreaterThan(20);
  // Asks only once.
  await addVideos(page, 'b');
  await expectVideos(page, 2);
  await expect(stills(page)).toHaveCount(28, LOADED);
  await expect(dialog(page)).toBeHidden();
});

test('after a no, a button in the track still gets the stills', async ({ page }) => {
  test.setTimeout(60_000);
  await copyNothing(page);
  await openApp(page);
  await decline(page);
  await expect(page.locator('#stills-status')).toHaveText('No stills in this browser');
  await addVideos(page, 'b');
  await expectVideos(page, 2);
  await expect(dialog(page)).toBeHidden();
  await page.click('#get-stills');
  await expect(stills(page)).toHaveCount(28, LOADED);
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('#stills')).toBeHidden();
});

test('the editor’s keys don’t work behind the question, and Escape is a no', async ({ page }) => {
  await copyNothing(page);
  await openApp(page);
  await expect(dialog(page)).toBeVisible();
  const time = await page.locator('#clock').textContent();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.locator('#clock')).toHaveText(time!);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('#get-stills')).toBeVisible();
});

test('reading the stills can be cancelled, and started again when zoomed in', async ({ page }) => {
  test.setTimeout(60_000);
  await copyNothing(page);
  await openApp(page);
  await accept(page);
  await page.click('#cancel-stills');
  await expect(page.locator('#get-stills')).toBeVisible();
  await page.click('#zoom-in');
  await page.click('#get-stills');
  await expect(stills(page)).toHaveCount(14, LOADED);
  const blank = await page.locator('.strip .tile').evaluateAll(
    (all) => (all as HTMLCanvasElement[]).filter((tile) => tile.getContext('2d')!.getImageData(0, 0, 1, 1).data[3] === 0).length,
  );
  expect(blank).toBe(0);
});

test('an export stops the stills, which carry on afterwards', async ({ page }) => {
  test.setTimeout(90_000);
  await copyNothing(page);
  await openApp(page);
  await accept(page);
  await expect(stills(page).nth(1)).toBeAttached(LOADED);
  await page.click('#export');
  await expect(page.locator('#export-status')).toContainText('Saved', { timeout: 40_000 });
  await expect(stills(page)).toHaveCount(14, LOADED);
});

test('the preview says when the browser can’t copy frames', async ({ page }) => {
  await copyNothing(page);
  await openApp(page);
  await decline(page);
  const note = page.locator('#result-note');
  await expect(note).toBeHidden();
  await page.click('#view-result');
  await expect(note).toBeVisible();
  await expect(note).toContainText('export');
  await page.click('#view-edit');
  await expect(note).toBeHidden();
});

/** Goes some frames in, saves the one there, and returns its pixels. */
async function savedPixels(page: Page, steps: number, beforeSaved = async () => {}) {
  await page.evaluate(() => {
    const { toBlob } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      (window as unknown as { saved: number[] }).saved = [...this.getContext('2d')!.getImageData(0, 0, this.width, this.height).data];
      return toBlob.apply(this, args);
    };
  });
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => !document.querySelector<HTMLVideoElement>('#videos video')!.seeking);
  }
  await page.click('[data-orient=rotate-left]');
  await page.click('#save-frame');
  await beforeSaved();
  await expect(page.locator('#export-status')).toContainText('Saved', LOADED);
  return page.evaluate(() => (window as unknown as { saved: number[] }).saved);
}

test('FFmpeg saves the very frame that is showing, with the edits', async ({ page, context }) => {
  test.setTimeout(90_000);
  const difference = (a: number[], b: number[]) => {
    expect(a).toHaveLength(b.length);
    return a.reduce((sum, value, i) => sum + Math.abs(value - b[i]!), 0) / a.length;
  };
  const wanted: number[][] = [];
  for (const steps of [18, 20, 22]) {
    const other = await context.newPage();
    await openApp(other);
    wanted.push(await savedPixels(other, steps));
    await other.close();
  }
  await copyNothing(page);
  await openApp(page);
  await decline(page);
  // Two frames either side, as rounding makes some steps stay on the same one. Pressing the button asks again.
  const saved = await savedPixels(page, 20, () => accept(page));
  const [before, same, after] = wanted.map((pixels) => difference(saved, pixels)) as [number, number, number];
  // Never zero, as decoders differ in how they turn colours into RGB.
  expect(same).toBeLessThan(before * 0.7);
  expect(same).toBeLessThan(after * 0.7);
});

test('no frame is saved when the user says no to FFmpeg', async ({ page }) => {
  await copyNothing(page);
  await openApp(page);
  await decline(page);
  await page.click('#save-frame');
  await decline(page);
  await expect(page.locator('#save-frame')).toBeEnabled();
  await expect(page.locator('#export-status')).toBeEmpty();
});

for (const webCodecs of [true, false]) {
  test(`nothing is asked when frames can be copied ${webCodecs ? 'with' : 'without'} WebCodecs`, async ({ page }) => {
    if (!webCodecs) await page.addInitScript(() => Object.defineProperty(window, 'VideoDecoder', { value: undefined }));
    await openApp(page);
    await expect(stills(page)).toHaveCount(14);
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator('#stills')).toBeHidden();
    await page.click('#view-result');
    await expect(page.locator('#result')).toBeVisible();
    await expect(page.locator('#result-note')).toBeHidden();
  });
}
