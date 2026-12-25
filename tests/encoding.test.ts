import { describe, expect, it } from 'vitest';
import { codecOrder, frameRateHint, keepsHdr, latencyMode, vp9Limits } from '../src/media/export/encoding';

const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:163.0) Gecko/20100101 Firefox/163.0';
const chrome = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36';

describe('latencyMode', () => {
  it('is realtime only for AV1 and VP9 in Firefox', () => {
    expect(latencyMode('av1', firefox)).toBe('realtime');
    expect(latencyMode('av1', chrome)).toBeUndefined();
    expect(latencyMode('vp9', firefox)).toBe('realtime');
    expect(latencyMode('avc', firefox)).toBeUndefined();
    expect(latencyMode('vp9', chrome)).toBeUndefined();
  });
});

describe('keepsHdr', () => {
  it('is false only in Firefox', () => {
    expect(keepsHdr(firefox)).toBe(false);
    expect(keepsHdr(chrome)).toBe(true);
  });
});

describe('frameRateHint', () => {
  it('is only for Firefox', () => {
    expect(frameRateHint([30], null, firefox)).toBe(30);
    expect(frameRateHint([30], null, chrome)).toBeUndefined();
  });

  it('is the chosen rate, or else the highest of the files', () => {
    expect(frameRateHint([24, 60], null, firefox)).toBe(60);
    expect(frameRateHint([24, 60], 15, firefox)).toBe(15);
  });

  it('leaves out rates that encoders reject, such as that of a single frame', () => {
    for (const rate of [0, NaN, Infinity]) expect(frameRateHint([rate], null, firefox)).toBeUndefined();
    expect(frameRateHint([NaN, 25], null, firefox)).toBe(25);
  });
});

describe('codecOrder', () => {
  it('puts AV1 before VP9 for WebM in Firefox only', () => {
    expect(codecOrder('webm', ['vp9', 'av1', 'vp8'], firefox)).toEqual(['av1', 'vp9', 'vp8']);
    expect(codecOrder('webm', ['vp9', 'av1', 'vp8'], chrome)).toEqual(['vp9', 'av1', 'vp8']);
  });

  it('leaves MP4 alone', () => {
    expect(codecOrder('mp4', ['avc', 'hevc', 'vp9', 'av1'], firefox)).toEqual(['avc', 'hevc', 'vp9', 'av1']);
  });
});

describe('vp9Limits', () => {
  const size = { width: 1920, height: 1080 };

  it('is only for VP9 in Chromium', () => {
    expect(vp9Limits('medium', 'vp9', size, chrome)).toEqual({ quantizer: 144, highest: 215, bitrate: 1_940_000 });
    expect(vp9Limits('medium', 'avc', size, chrome)).toBeNull();
    expect(vp9Limits('medium', 'vp9', size, firefox)).toBeNull();
  });

  it('starts higher and may go higher at very low quality', () => {
    expect(vp9Limits('very-low', 'vp9', size, chrome)).toEqual({ quantizer: 208, highest: 230, bitrate: 540_000 });
    const older = chrome.replace('Chrome/157', 'Chrome/144');
    expect(vp9Limits('very-low', 'vp9', size, older)!.highest).toBeLessThanOrEqual(63);
  });

  it('uses the smaller scale of older versions', () => {
    const older = chrome.replace('Chrome/157', 'Chrome/144');
    expect(vp9Limits('medium', 'vp9', size, older)).toMatchObject({ quantizer: 36, highest: 54 });
  });

  it('follows the resolution', () => {
    const { bitrate } = vp9Limits('medium', 'vp9', { width: 1280, height: 720 }, chrome)!;
    expect(bitrate / 1_940_000).toBeCloseTo(0.46, 2);
  });
});
