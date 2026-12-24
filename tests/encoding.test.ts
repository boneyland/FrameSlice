import { describe, expect, it } from 'vitest';
import { latencyMode } from '../src/media/export/encoding';

const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:163.0) Gecko/20100101 Firefox/163.0';
const chrome = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36';

describe('latencyMode', () => {
  it('is realtime only for VP9 in Firefox', () => {
    expect(latencyMode('vp9', firefox)).toBe('realtime');
    expect(latencyMode('avc', firefox)).toBeUndefined();
    expect(latencyMode('vp9', chrome)).toBeUndefined();
  });
});
