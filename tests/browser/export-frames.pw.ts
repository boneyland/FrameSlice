import { expect, test, type Page } from '@playwright/test';
import type { Recipe } from '../../src/core/ffmpeg-command';
import { choose, openApp } from './app';

const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:163.0) Gecko/20100101 Firefox/163.0';

type Options = {
  edits?: Partial<Recipe>;
  /** Exports it as parts to join, rather than as one range. */
  join?: boolean;
  /** Makes every reading of the quantizer differ, to tell when it was read. */
  countQuantizers?: boolean;
};

/** Exports a clip, and returns what its encoder was given and the first frame that came out. */
const exportClip = (page: Page, name: string, options: Options = {}) =>
  page.evaluate(
    async ([name, { edits, join, countQuantizers }]) => {
      const load = (path: string) => import(path);
      const { openClip } = (await load('/src/media/clip.ts')) as typeof import('../../src/media/clip');
      const { chooseDestination } = (await load('/src/media/destination.ts')) as typeof import('../../src/media/destination');
      const { exportWithWebCodecs } = (await load('/src/media/export/webcodecs.ts')) as typeof import('../../src/media/export/webcodecs');
      const { joinWithWebCodecs } = (await load('/src/media/export/join.ts')) as typeof import('../../src/media/export/join');
      const { QuantizerLimiter } = (await load('/src/media/export/limiter.ts')) as typeof import('../../src/media/export/limiter');
      if (countQuantizers) {
        let next = 0;
        Object.defineProperty(QuantizerLimiter.prototype, 'quantizer', { get: () => next++ });
      }
      const formats = new Set<string | null>();
      const quantizers: (number | null | undefined)[] = [];
      const { encode } = VideoEncoder.prototype;
      VideoEncoder.prototype.encode = function (frame, options) {
        formats.add(frame.format);
        quantizers.push(options?.vp9?.quantizer);
        return encode.call(this, frame, options);
      };

      const clip = await openClip(new File([await (await fetch(`/tests/browser/clips/${name}.webm`)).blob()], name));
      const { width, height } = clip.info;
      const recipe: Recipe = {
        source: { width, height },
        inputs: [clip.info],
        orientation: { rotation: 0, mirrored: false },
        crop: { x: 0, y: 0, width, height },
        output: { width, height },
        parts: join ? [{ file: 0, start: 0, end: 0.2 }, { file: 0, start: 0.4, end: 0.6 }] : [{ file: 0, start: 0, end: 0.4 }],
        frameRate: null,
        container: 'webm',
        quality: 'medium',
        reduceNoise: false,
        removeSound: true,
        copy: false,
        ...edits,
      };
      const destination = (await chooseDestination(name, recipe.container))!;
      const run = join ? joinWithWebCodecs : exportWithWebCodecs;
      await run({ clips: [clip], recipe, destination, signal: new AbortController().signal, onProgress() {}, onStatus() {} });
      VideoEncoder.prototype.encode = encode;

      const { buffer } = destination.target as import('mediabunny').BufferTarget;
      const video = document.createElement('video');
      video.src = URL.createObjectURL(new Blob([buffer!]));
      // Loaded isn't enough, as there may be no frame to draw yet.
      await new Promise((resolve, reject) => (video.requestVideoFrameCallback(resolve), (video.onerror = reject)));
      const context = new OffscreenCanvas(video.videoWidth, video.videoHeight).getContext('2d')!;
      context.drawImage(video, 0, 0);
      const pixel = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)];
      const corner = pixel(4, 4);
      const centre = pixel(video.videoWidth / 2, video.videoHeight / 2);
      return { formats: [...formats], quantizers, corner, centre, size: [video.videoWidth, video.videoHeight] };
    },
    [name, options] as const,
  );

test.beforeEach(({ page }) => openApp(page, null));

test.describe('see-through parts come out black', () => {
  const crop = { x: 0, y: 0, width: 300, height: 240 };
  const cases: Record<string, Options> = {
    'without edits': {},
    cropped: { edits: { crop, output: { width: 300, height: 240 } } },
    'in joined parts': { join: true },
    'in an MP4 without edits': { edits: { container: 'mp4' } },
  };
  for (const [name, options] of Object.entries(cases)) {
    test(name, async ({ page }) => {
      // Red all over, and only opaque in the middle.
      const { corner, centre } = await exportClip(page, 'alpha', options);
      expect(centre[0]).toBeGreaterThan(200);
      expect(Math.max(...corner)).toBeLessThan(20);
    });
  }
});

test.describe('joined parts of one file', () => {
  test('keep their colours as they are without edits', async ({ page }) => {
    expect((await exportClip(page, 'a', { join: true })).formats).toEqual(['I420']);
  });

  test('are redrawn when resized', async ({ page }) => {
    const { formats, size } = await exportClip(page, 'a', { join: true, edits: { output: { width: 160, height: 90 } } });
    expect(formats).not.toContain('I420');
    expect(size).toEqual([160, 90]);
  });

  test('are redrawn when fitted inside another frame, even if the result has their own size', async ({ page }) => {
    const { width, height } = await page.evaluate(async () => {
      const path = '/src/media/clip.ts';
      const { openClip } = (await import(path)) as typeof import('../../src/media/clip');
      return (await openClip(new File([await (await fetch('/tests/browser/clips/a.webm')).blob()], 'a'))).info;
    });
    const source = { width: width * 2, height: height * 2 };
    const { formats, size } = await exportClip(page, 'a', { join: true, edits: { source, crop: { x: 0, y: 0, ...source } } });
    expect(formats).not.toContain('I420');
    expect(size).toEqual([width, height]);
  });
});

for (const join of [false, true]) {
  test(`frames repeated for a higher frame rate get a quantizer of their own${join ? ', in joined parts' : ''}`, async ({ page }) => {
    const { quantizers } = await exportClip(page, 'a', { join, countQuantizers: true, edits: { frameRate: 60 } });
    expect(quantizers.length).toBeGreaterThan(20);
    // The very first is a trial without edits.
    expect(new Set(quantizers).size).toBe(quantizers.length);
    expect(quantizers).not.toContain(undefined);
    expect(quantizers).toEqual([...quantizers].sort((a, b) => a! - b!));
  });
}

test.describe('in Firefox', () => {
  test.use({ userAgent: FIREFOX });

  test('codecs are tried out in the mode that exports use', async ({ page }) => {
    await page.addInitScript(() => {
      const isSupported = VideoEncoder.isConfigSupported.bind(VideoEncoder);
      const tried: [string, string | undefined][] = [];
      Object.assign(window, { tried });
      VideoEncoder.isConfigSupported = (config) => (tried.push([config.codec, config.latencyMode]), isSupported(config));
    });
    await page.reload();
    await choose(page, 'a');
    await page.selectOption('#container', 'webm');
    await expect(page.locator('#engine-note')).toContainText('AV1');
    const tried = await page.evaluate(() => (window as unknown as { tried: [string, string | undefined][] }).tried);
    const av1 = tried.filter(([codec]) => codec.startsWith('av01'));
    expect(av1.length).toBeGreaterThan(0);
    expect(av1.every(([, mode]) => mode === 'realtime')).toBe(true);
  });

  test('HDR videos go to FFmpeg, as Firefox gets their colours wrong', async ({ page }) => {
    await choose(page, { name: 'a.webm', clip: 'hdr' });
    await page.selectOption('#container', 'webm');
    await expect(page.locator('#engine-note')).toContainText('FFmpeg');
  });
});

test('elsewhere HDR videos use the browser’s own codecs', async ({ page }) => {
  await choose(page, { name: 'a.webm', clip: 'hdr' });
  await page.selectOption('#container', 'webm');
  await expect(page.locator('#file-name')).toHaveText('a.webm');
  await expect(page.locator('#engine-note')).toBeHidden();
});
