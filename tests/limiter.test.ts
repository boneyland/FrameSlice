import { describe, expect, it } from 'vitest';
import { QuantizerLimiter } from '../src/media/export/limiter';

const RATE = 1_000_000;

/** Encodes frames that take `bits(quantizer)` each, and returns the quantizers used. */
function run(seconds: number, bits: (quantizer: number) => number, frameRate = 30) {
  const limiter = new QuantizerLimiter({ quantizer: 144, highest: 215, bitrate: RATE });
  const used: number[] = [];
  let total = 0;
  for (let i = 0; i < seconds * frameRate; i++) {
    const quantizer = limiter.quantizer;
    used.push(quantizer);
    limiter.sent();
    limiter.encoded(bits(quantizer) / 8, i / frameRate, i === 0);
    total += bits(quantizer);
  }
  return { used, bitrate: total / seconds };
}

describe('QuantizerLimiter', () => {
  it('leaves videos within the bitrate alone', () => {
    const { used } = run(10, () => (0.9 * RATE) / 30);
    expect(new Set(used)).toEqual(new Set([144]));
  });

  it('allows a short burst, such as a key frame', () => {
    const limiter = new QuantizerLimiter({ quantizer: 144, highest: 215, bitrate: RATE });
    limiter.sent();
    limiter.encoded((0.9 * RATE) / 8, 0, true);
    expect(limiter.quantizer).toBe(144);
  });

  it('settles near the bitrate when a higher quantizer is enough', () => {
    // Halves for every 40 steps, from three times the bitrate.
    const { used, bitrate } = run(60, (quantizer) => ((3 * RATE) / 30) * 2 ** ((144 - quantizer) / 40));
    expect(bitrate).toBeGreaterThan(0.95 * RATE);
    expect(bitrate).toBeLessThan(1.1 * RATE);
    expect(Math.max(...used)).toBeLessThan(215);
  });

  it('goes over the bitrate rather than past the highest quantizer', () => {
    const { used, bitrate } = run(20, () => (4 * RATE) / 30);
    expect(Math.max(...used)).toBe(215);
    expect(bitrate).toBeCloseTo(4 * RATE);
  });

  it('recovers soon after a very complex stretch, however long', () => {
    const limiter = new QuantizerLimiter({ quantizer: 144, highest: 215, bitrate: RATE });
    let time = 0;
    const encode = (seconds: number, rate: number) => {
      for (const end = time + seconds; time < end; time += 1 / 30) {
        limiter.sent();
        limiter.encoded(rate / 30 / 8, time, false);
      }
    };
    encode(60, 8 * RATE);
    expect(limiter.quantizer).toBe(215);
    encode(3, 0.1 * RATE);
    expect(limiter.quantizer).toBe(144);
  });

  it('counts frames that the encoder still holds', () => {
    const limiter = new QuantizerLimiter({ quantizer: 144, highest: 215, bitrate: RATE });
    limiter.sent();
    limiter.encoded(RATE / 8, 0, false);
    expect(limiter.quantizer).toBe(144);
    limiter.sent();
    expect(limiter.quantizer).toBeGreaterThan(144);
  });
});
