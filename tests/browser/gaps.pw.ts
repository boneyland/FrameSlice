import { expect, test, type Page } from '@playwright/test';
import type { Recipe } from '../../src/core/ffmpeg-command';
import type { Destination } from '../../src/media/destination';
import { openApp } from './app';

// It moves for the first second of every four, growing brighter, and has no frames in between.
const CLIP = 'gaps';

/** Exports parts of the clip with FFmpeg, and returns how long the result is and how bright at the given times. */
const exportParts = (page: Page, cuts: [number, number][], times: number[]) =>
  page.evaluate(
    async ([name, cuts, times]) => {
      const load = (path: string) => import(path);
      const { openClip } = (await load('/src/media/clip.ts')) as typeof import('../../src/media/clip');
      const { exportWithFfmpeg } = (await load('/src/media/export/ffmpeg.ts')) as typeof import('../../src/media/export/ffmpeg');
      const clip = await openClip(new File([await (await fetch(`/tests/browser/clips/${name}.webm`)).blob()], name));
      const { width, height } = clip.info;
      const recipe: Recipe = {
        source: { width, height },
        inputs: [clip.info],
        orientation: { rotation: 0, mirrored: false },
        crop: { x: 0, y: 0, width, height },
        output: { width, height },
        parts: cuts.map(([start, end]) => ({ file: 0, start, end })),
        frameRate: null,
        container: 'webm',
        quality: 'high',
        reduceNoise: false,
        removeSound: false,
        copy: false,
      };
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      const destination = { write: async (bytes: Uint8Array<ArrayBuffer>) => void chunks.push(bytes) } as unknown as Destination;
      await exportWithFfmpeg({ clips: [clip], recipe, destination, signal: new AbortController().signal, onProgress() {}, onStatus() {} });
      clip.dispose();

      const video = document.createElement('video');
      video.src = URL.createObjectURL(new Blob(chunks));
      await new Promise((resolve, reject) => ((video.onloadeddata = resolve), (video.onerror = reject)));
      const context = new OffscreenCanvas(width, height).getContext('2d')!;
      const brightness: number[] = [];
      for (const time of times) {
        const seeked = new Promise((resolve) => (video.onseeked = resolve));
        video.currentTime = time;
        await seeked;
        context.drawImage(video, 0, 0);
        brightness.push(context.getImageData(width / 2, height / 2, 1, 1).data[0]!);
      }
      return { length: video.duration, brightness };
    },
    [CLIP, cuts, times] as const,
  );

test.describe('FFmpeg keeps the picture that is showing when a part starts', () => {
  test.beforeEach(({ page }) => openApp(page, null));

  test('in a part without any frame of its own', async ({ page }) => {
    const { length, brightness } = await exportParts(page, [[2, 3.5]], [0, 1.4]);
    expect(length).toBeGreaterThan(1.4);
    expect(length).toBeLessThan(1.6);
    // What comes next, after the end, is far brighter.
    expect(Math.abs(brightness[0]! - brightness[1]!)).toBeLessThan(8);
    expect(brightness[0]).toBeLessThan(70);
  });

  test('in joined parts', async ({ page }) => {
    const { length, brightness } = await exportParts(page, [[6, 7], [2, 3.5], [4.2, 4.6]], [0, 0.9, 1.1, 2.4, 2.7]);
    expect(length).toBeGreaterThan(2.8);
    expect(length).toBeLessThan(3.05);
    const [a, b, c, d, e] = brightness as [number, number, number, number, number];
    expect(Math.abs(a - b)).toBeLessThan(8);
    expect(Math.abs(c - d)).toBeLessThan(8);
    expect(a - c).toBeGreaterThan(50);
    expect(e - d).toBeGreaterThan(50);
  });
});

test('the command opens the video at the frame that is showing', async ({ page }) => {
  await openApp(page, { name: 'a.webm', clip: CLIP });
  const command = page.locator('#command');
  await expect(command).toHaveValue(/^ffmpeg -i a\.webm /);
  await page.fill('#trim-start-time', '2');
  await page.press('#trim-start-time', 'Enter');
  await expect(command).toHaveValue(/^ffmpeg -ss 0\.96 .*tpad=/);
  await expect(page.locator('#copy-command')).toBeEnabled();
  await page.click('#undo');
  await expect(command).toHaveValue(/^ffmpeg -i a\.webm /);
});
