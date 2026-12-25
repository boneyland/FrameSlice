import { expect, test, type Page } from '@playwright/test';
import { openApp } from './app';

const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:163.0) Gecko/20100101 Firefox/163.0';

/** What the encoder was asked for, and what came out. */
async function exportAs(page: Page, container: 'webm' | 'mp4', quality: string) {
  const seen = await page.evaluateHandle(() => {
    const seen: { config?: VideoEncoderConfig; keyFrames: number[]; quantizers: number[]; formats: (string | null)[]; file?: Blob } = { keyFrames: [], quantizers: [], formats: [] };
    const { configure, encode } = VideoEncoder.prototype;
    VideoEncoder.prototype.configure = function (config) {
      seen.config = config;
      return configure.call(this, config);
    };
    VideoEncoder.prototype.encode = function (frame, options) {
      seen.formats.push(frame.format);
      if (options?.vp9?.quantizer != null) seen.quantizers.push(options.vp9.quantizer);
      if (options?.keyFrame) seen.keyFrames.push(frame.timestamp / 1e6);
      return encode.call(this, frame, options);
    };
    const makeUrl = URL.createObjectURL;
    URL.createObjectURL = (object) => {
      if (object instanceof Blob) seen.file = object;
      return makeUrl.call(URL, object);
    };
    return seen;
  });
  await page.selectOption('#container', container);
  await page.selectOption('#quality', quality);
  await page.click('#export');
  await expect(page.locator('#export-status')).toContainText('Saved', { timeout: 15_000 });
  return seen.evaluate(async ({ config, keyFrames, quantizers, formats, file }) => ({ config: config!, keyFrames, quantizers, formats: [...new Set(formats)], facts: await window.factsOf(file!) }));
}

type Facts = { frames: number; sound: number | null; start: number; duration: number };

declare global {
  interface Window {
    factsOf(file: Blob): Promise<Facts>;
  }
}

async function open(page: Page) {
  await openApp(page);
  await page.evaluate(() => {
    window.factsOf = async (file) => {
      const path = '/src/media/clip.ts';
      const { openClip } = (await import(path)) as typeof import('../../src/media/clip');
      const { input, track } = await openClip(new File([file], 'result'));
      const sound = await input.getPrimaryAudioTrack();
      return {
        frames: (await track.computePacketStats()).packetCount,
        sound: sound && (await sound.computePacketStats()).packetCount,
        start: await input.getFirstTimestamp(),
        duration: await input.computeDuration(),
      };
    };
  });
}

test.describe('in Firefox', () => {
  test.use({ userAgent: FIREFOX });

  test('a WebM uses AV1, with a note, and a bitrate that follows the quality, and realtime mode', async ({ page }) => {
    await open(page);
    const low = await exportAs(page, 'webm', 'low');
    const high = await exportAs(page, 'webm', 'high');
    for (const { config } of [low, high]) expect(config).toMatchObject({ bitrateMode: 'variable', latencyMode: 'realtime' });
    expect(high.config.bitrate).toBeGreaterThan(low.config.bitrate!);
    expect(high.config.codec).toMatch(/^av01/);
    await expect(page.locator('#engine-note')).toContainText('AV1');
  });

  test('an MP4’s encoder is told the frame rate, as it can start out blurry otherwise', async ({ page }) => {
    await open(page);
    const { config } = await exportAs(page, 'mp4', 'medium');
    expect(config.codec).toMatch(/^avc1/);
    expect(config.framerate).toBeCloseTo(15, 1);
    await page.selectOption('#rate-preset', '12');
    expect((await exportAs(page, 'mp4', 'medium')).config.framerate).toBe(12);
  });

  test('a WebM falls back to VP9 without AV1', async ({ page }) => {
    await page.addInitScript(() => {
      const isSupported = VideoEncoder.isConfigSupported.bind(VideoEncoder);
      VideoEncoder.isConfigSupported = async (config) =>
        config.codec.startsWith('av01') ? { supported: false, config } : isSupported(config);
    });
    await open(page);
    const { config } = await exportAs(page, 'webm', 'medium');
    expect(config.codec).toMatch(/^vp09/);
    expect(config.latencyMode).toBe('realtime');
  });
});

test('elsewhere an MP4 gets a bitrate that follows the quality, and a WebM a quantizer that does', async ({ page }) => {
  await open(page);
  const mp4 = { lowest: await exportAs(page, 'mp4', 'very-low'), low: await exportAs(page, 'mp4', 'low'), high: await exportAs(page, 'mp4', 'high') };
  for (const { config } of Object.values(mp4)) {
    expect(config.bitrateMode).toBe('variable');
    expect(config.framerate).toBeUndefined();
    expect(config.codec).toMatch(/^avc1/);
  }
  expect(mp4.high.config.bitrate).toBeGreaterThan(mp4.low.config.bitrate!);
  expect(mp4.low.config.bitrate).toBeGreaterThan(mp4.lowest.config.bitrate!);

  const webm = { lowest: await exportAs(page, 'webm', 'very-low'), low: await exportAs(page, 'webm', 'low'), high: await exportAs(page, 'webm', 'high') };
  for (const { config } of Object.values(webm)) {
    expect(config.bitrateMode).toBe('quantizer');
    expect(config.latencyMode).toBeUndefined();
    expect(config.codec).toMatch(/^vp09/);
  }
  expect(webm.lowest.quantizers[0]).toBe(208);
  expect(webm.low.quantizers[0]).toBe(176);
  expect(webm.high.quantizers[0]).toBe(112);
});

test('key frames are at least 5 seconds apart, as quality dips at each', async ({ page }) => {
  await open(page);
  for (const container of ['webm', 'mp4'] as const) {
    const { keyFrames, facts } = await exportAs(page, container, 'medium');
    expect(facts.duration).toBeGreaterThan(2);
    // The first frame can be encoded twice, as Mediabunny tries it out.
    expect(Math.max(...keyFrames)).toBe(0);
  }
});

for (const [browser, userAgent] of [['Firefox', FIREFOX], ['Chromium', undefined]] as const) {
  test.describe(`in ${browser}`, () => {
    if (userAgent) test.use({ userAgent });

    for (const container of ['webm', 'mp4'] as const) test(`a ${container} keeps its length and frames, whole or trimmed`, async ({ page }) => {
      await open(page);
      const source = await page.evaluate(async () => window.factsOf(await (await fetch('/tests/browser/clips/a.webm')).blob()));
      const whole = await exportAs(page, container, 'medium');
      expect(whole.facts).toMatchObject({ frames: source.frames, sound: source.sound, start: 0 });
      expect(whole.facts.duration).toBeCloseTo(source.duration, 1);

      await page.fill('#trim-start-time', '1');
      await page.press('#trim-start-time', 'Enter');
      const trimmed = await exportAs(page, container, 'medium');
      expect(trimmed.facts.start).toBe(0);
      expect(trimmed.facts.frames).toBe(source.frames - 15);
      expect(trimmed.facts.duration).toBeCloseTo(source.duration - 1, 1);
    });
  });
}

test('a WebM without edits keeps its colours as they are', async ({ page }) => {
  await open(page);
  // Redrawn frames are RGB, and come out in a range that some players show with the wrong contrast.
  expect((await exportAs(page, 'webm', 'medium')).formats).toEqual(['I420']);
});
