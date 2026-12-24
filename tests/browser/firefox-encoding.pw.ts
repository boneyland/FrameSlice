import { expect, test, type Page } from '@playwright/test';
import { openApp } from './app';

const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:163.0) Gecko/20100101 Firefox/163.0';

/** What the encoder was asked for, and what came out. */
async function exportAs(page: Page, container: 'webm' | 'mp4', quality: string) {
  const seen = await page.evaluateHandle(() => {
    const seen: { config?: VideoEncoderConfig; file?: Blob } = {};
    const { configure } = VideoEncoder.prototype;
    VideoEncoder.prototype.configure = function (config) {
      seen.config = config;
      return configure.call(this, config);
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
  return seen.evaluate(async ({ config, file }) => ({ config: config!, facts: await window.factsOf(file!) }));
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

  test('a WebM gets a bitrate that follows the quality, and realtime mode', async ({ page }) => {
    await open(page);
    const low = await exportAs(page, 'webm', 'low');
    const high = await exportAs(page, 'webm', 'high');
    for (const { config } of [low, high]) expect(config).toMatchObject({ bitrateMode: 'variable', latencyMode: 'realtime' });
    expect(high.config.bitrate).toBeGreaterThan(low.config.bitrate!);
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

test('elsewhere a WebM gets a fixed quantizer', async ({ page }) => {
  await open(page);
  const { config } = await exportAs(page, 'webm', 'medium');
  expect(config.bitrateMode).toBe('quantizer');
  expect(config.latencyMode).toBeUndefined();
});
