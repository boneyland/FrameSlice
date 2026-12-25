import { expect, test, type Page } from '@playwright/test';
import { openApp } from './app';

const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:163.0) Gecko/20100101 Firefox/163.0';

/** What the encoder was asked for, and what came out. */
async function exportAs(page: Page, container: 'webm' | 'mp4', quality: string) {
  const seen = await page.evaluateHandle(() => {
    const seen: { config?: VideoEncoderConfig; keyFrames: number[]; file?: Blob } = { keyFrames: [] };
    const { configure, encode } = VideoEncoder.prototype;
    VideoEncoder.prototype.configure = function (config) {
      seen.config = config;
      return configure.call(this, config);
    };
    VideoEncoder.prototype.encode = function (frame, options) {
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
  return seen.evaluate(async ({ config, keyFrames, file }) => ({ config: config!, keyFrames, facts: await window.factsOf(file!) }));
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

  test('a WebM keeps its length and frames, whole or trimmed', async ({ page }) => {
    await open(page);
    const source = await page.evaluate(async () => window.factsOf(await (await fetch('/tests/browser/clips/a.webm')).blob()));
    const whole = await exportAs(page, 'webm', 'medium');
    expect(whole.facts).toMatchObject({ frames: source.frames, sound: source.sound, start: 0 });
    expect(whole.facts.duration).toBeCloseTo(source.duration, 1);

    await page.fill('#trim-start-time', '1');
    await page.press('#trim-start-time', 'Enter');
    const trimmed = await exportAs(page, 'webm', 'medium');
    expect(trimmed.facts.start).toBe(0);
    expect(trimmed.facts.frames).toBe(source.frames - 15);
    expect(trimmed.facts.duration).toBeCloseTo(source.duration - 1, 1);
  });
});

test('elsewhere both formats get a bitrate that follows the quality', async ({ page }) => {
  await open(page);
  for (const container of ['webm', 'mp4'] as const) {
    const low = await exportAs(page, container, 'low');
    const high = await exportAs(page, container, 'high');
    for (const { config } of [low, high]) {
      // Chromium's VP9 encoder goes far over a variable bitrate on some videos.
      expect(config.bitrateMode).toBe(container === 'webm' ? 'constant' : 'variable');
      expect(config.latencyMode).toBeUndefined();
      expect(config.codec).toMatch(container === 'webm' ? /^vp09/ : /^avc1/);
    }
    expect(high.config.bitrate).toBeGreaterThan(low.config.bitrate!);
  }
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
