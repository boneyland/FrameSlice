import { describe, expect, it } from 'vitest';
import { codecOrder, latencyMode } from '../src/media/export/encoding';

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

describe('codecOrder', () => {
  it('puts AV1 before VP9 for WebM in Firefox only', () => {
    expect(codecOrder('webm', ['vp9', 'av1', 'vp8'], firefox)).toEqual(['av1', 'vp9', 'vp8']);
    expect(codecOrder('webm', ['vp9', 'av1', 'vp8'], chrome)).toEqual(['vp9', 'av1', 'vp8']);
  });

  it('leaves MP4 alone', () => {
    expect(codecOrder('mp4', ['avc', 'hevc', 'vp9', 'av1'], firefox)).toEqual(['avc', 'hevc', 'vp9', 'av1']);
  });
});
