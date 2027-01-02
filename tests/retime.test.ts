import { AudioSample, VideoSample } from 'mediabunny';
import { describe, expect, it } from 'vitest';
import { convertedAudio, joinedAudio, joinedVideo } from '../src/media/export/retime';

const RATE = 1000;

/** Sound whose every sample holds its own source position, in blocks of 64, between two moments. */
const sound = (from: number, to: number, jitter = 0) =>
  async function* (start: number, end: number) {
    for (let at = Math.round(from * RATE); at < to * RATE; at += 64) {
      const frames = Math.min(64, Math.round(to * RATE) - at);
      if ((at + frames) / RATE <= start || at / RATE >= end) continue;
      const data = Int16Array.from({ length: frames }, (_, i) => at + i + 1);
      const wobble = (at / 64) % 2 ? jitter : -jitter;
      yield new AudioSample({ data, format: 's16', sampleRate: RATE, numberOfChannels: 1, timestamp: at / RATE + wobble });
    }
  };

async function heard(samples: AsyncIterable<AudioSample>): Promise<number[]> {
  const result: number[] = [];
  for await (const sample of samples) {
    expect(Math.round(sample.timestamp * RATE)).toBe(result.length);
    const data = new Int16Array(sample.numberOfFrames);
    sample.copyTo(data, { planeIndex: 0 });
    result.push(...data);
    sample.close();
  }
  return result;
}

const like = { format: 's16', sampleRate: RATE, numberOfChannels: 1 } as const;
const parts = [{ file: 0, start: 0.1, end: 0.35 }, { file: 0, start: 1, end: 1.5 }];

describe('joined sound', () => {
  it('cuts to the sample', async () => {
    const result = await heard(joinedAudio(sound(0, 2), parts, like));
    expect(result).toHaveLength(750);
    expect([result[0], result[249], result[250], result[749]]).toEqual([101, 350, 1001, 1500]);
  });
  it('fills in for sound that starts late, ends early or is missing', async () => {
    const late = await heard(joinedAudio(sound(1.2, 2), parts, like));
    expect(late.slice(0, 450).every((value) => value === 0)).toBe(true);
    expect([late[450], late.length]).toEqual([1201, 750]);
    const early = await heard(joinedAudio(sound(0, 0.2), parts, like));
    expect([early[99], early[100], early.length]).toEqual([200, 0, 750]);
  });
  it('does not drift when timestamps are rounded', async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ file: 0, start: i * 0.2 + 0.03, end: i * 0.2 + 0.13 }));
    const result = await heard(joinedAudio(sound(0, 9, 0.001), many, like));
    expect(result).toHaveLength(4000);
    result.forEach((value, i) => value && expect(Math.abs(value - 1 - (Math.floor(i / 100) * 200 + 30 + (i % 100)))).toBeLessThanOrEqual(3));
  });
});

describe('converted sound', () => {
  const RISE = 1 / 8000;
  /** A steadily rising mono signal, which straight lines should reproduce exactly. */
  async function* ramp(rate: number, blocks: number, gapAfter = Infinity) {
    for (let block = 0; block < blocks; block++) {
      const data = Float32Array.from({ length: 100 }, (_, i) => (block * 100 + i) * RISE);
      const timestamp = (block * 100) / rate + (block >= gapAfter ? 1 : 0);
      yield new AudioSample({ data, format: 'f32', sampleRate: rate, numberOfChannels: 1, timestamp });
    }
  }
  const read = async (samples: AsyncIterable<AudioSample>) => {
    const values: number[] = [];
    const times: number[] = [];
    for await (const sample of samples) {
      expect([sample.sampleRate, sample.numberOfChannels]).toEqual([48000, 2]);
      const data = new Float32Array(sample.numberOfFrames * 2);
      sample.copyTo(data, { planeIndex: 0, format: 'f32' });
      for (let i = 0; i < data.length; i += 2) {
        expect(data[i]).toBe(data[i + 1]);
        values.push(data[i]!);
        times.push(sample.timestamp + i / 2 / 48000);
      }
      sample.close();
    }
    return { values, times };
  };
  it.each([44100, 48000, 96000])('has no seams from %i Hz', async (rate) => {
    const { values, times } = await read(convertedAudio(ramp(rate, 20), 48000));
    expect(values.length).toBe(Math.floor((1999 * 48000) / rate) + 1);
    values.forEach((value, i) => {
      expect(value).toBeCloseTo((i * rate * RISE) / 48000, 5);
      expect(times[i]).toBeCloseTo(i / 48000, 6);
    });
  });
  it.each<[number, number[]]>([
    [3, []],
    [5, []],
    [6, [3]],
    [8, [3]],
  ])('keeps every channel but the bass of %i', async (channels, bass) => {
    for (let heard = 0; heard < channels; heard++) {
      const data = new Float32Array(100 * channels);
      for (let i = 0; i < 100; i++) data[i * channels + heard] = 0.5;
      async function* one() {
        yield new AudioSample({ data, format: 'f32', sampleRate: 48000, numberOfChannels: channels, timestamp: 0 });
      }
      let loudest = 0;
      for await (const sample of convertedAudio(one(), 48000)) {
        const out = new Float32Array(sample.numberOfFrames * 2);
        sample.copyTo(out, { planeIndex: 0, format: 'f32' });
        sample.close();
        loudest = Math.max(loudest, ...out.map(Math.abs));
      }
      if (bass.includes(heard)) expect(loudest, `channel ${heard}`).toBe(0);
      else expect(loudest, `channel ${heard}`).toBeGreaterThan(0.3);
    }
  });
  it('starts afresh after a gap', async () => {
    const { times } = await read(convertedAudio(ramp(44100, 4, 2), 48000));
    expect(times.some((time) => Math.abs(time - (1 + 200 / 44100)) < 1e-6)).toBe(true);
  });
});

describe('joined picture', () => {
  it('runs on without gaps, cutting short frames that straddle an edge', async () => {
    async function* frames(start: number, end: number) {
      for (let i = Math.floor(start * 10 + 1e-9); i / 10 < end; i++) {
        yield new VideoSample(new Uint8Array(4), { format: 'RGBA', codedWidth: 1, codedHeight: 1, timestamp: i / 10, duration: 0.1 });
      }
    }
    const times: number[][] = [];
    for await (const frame of joinedVideo(frames, [{ file: 0, start: 0.15, end: 0.4 }, { file: 0, start: 1, end: 1.2 }])) {
      times.push([frame.timestamp, frame.duration].map((time) => Number(time.toFixed(3))));
      frame.close();
    }
    expect(times).toEqual([[0, 0.05], [0.05, 0.1], [0.15, 0.1], [0.25, 0.1], [0.35, 0.1]]);
  });
});
