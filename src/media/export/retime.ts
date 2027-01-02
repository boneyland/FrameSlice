import { AudioSample, type VideoSample } from 'mediabunny';
import type { Cut } from '../../core/parts';

export type AudioShape = Pick<AudioSample, 'format' | 'sampleRate' | 'numberOfChannels'>;

/** Decoded media between two moments of a file, including whatever straddles either end. */
type Read<T> = (start: number, end: number, file: number) => AsyncIterable<T>;

/** Too short to be a frame of its own; left over when a cut falls a rounding error away from a frame's edge. */
const SLIVER = 0.0005;
/** Containers round timestamps, so sound this close together (in seconds) counts as continuous. */
const JITTER = 0.02;

/** The frames of each part, timed as they fall in the joined result. The caller closes them. */
export async function* joinedVideo(read: Read<VideoSample>, parts: readonly Cut[]): AsyncGenerator<VideoSample, void> {
  let offset = 0;
  for (const part of parts) {
    for await (const frame of read(part.start, part.end, part.file)) {
      const start = Math.max(frame.timestamp, part.start);
      const end = Math.min(frame.timestamp + frame.duration, part.end);
      if (start >= part.end || (frame.duration > 0 && end - start < SLIVER)) {
        frame.close();
        continue;
      }
      frame.setTimestamp(start - part.start + offset);
      frame.setDuration(Math.max(0, end - start));
      yield frame;
    }
    offset += part.end - part.start;
  }
}

/**
 * The sound of each part, cut to the sample and timed as it falls in the joined result. Audio encoders ignore gaps,
 * which would pull later parts out of step with the picture, so missing sound is filled with silence. The caller
 * closes the samples. `like` describes the samples, which
 * must all be alike.
 */
export async function* joinedAudio(
  read: Read<AudioSample>,
  parts: readonly Cut[],
  like: AudioShape,
): AsyncGenerator<AudioSample, void> {
  const { sampleRate } = like;
  /** Frames written so far. Counting them, rather than adding up times, keeps rounding from building up. */
  let written = 0;
  let offset = 0;

  function* silenceUntil(frame: number) {
    while (written < frame) {
      const frames = Math.min(frame - written, sampleRate);
      yield silence(like, frames, written / sampleRate);
      written += frames;
    }
  }

  for (const part of parts) {
    const partEnd = Math.round((offset + part.end - part.start) * sampleRate);
    for await (const sample of read(part.start, part.end, part.file)) {
      const position = Math.round((sample.timestamp - part.start + offset) * sampleRate);
      const partStart = Math.round(offset * sampleRate);
      if (position - written > JITTER * sampleRate) yield* silenceUntil(Math.min(position, partEnd));
      const from = Math.max(0, partStart - position);
      const to = Math.min(sample.numberOfFrames, from + partEnd - written);
      if (from >= to) {
        sample.close();
        continue;
      }
      const kept = from > 0 || to < sample.numberOfFrames ? sample.trim(from, to) : sample;
      if (kept !== sample) sample.close();
      kept.setTimestamp(written / sampleRate);
      written += to - from;
      yield kept;
    }
    yield* silenceUntil(partEnd);
    offset += part.end - part.start;
  }
}

/**
 * How much of each channel goes to the left and right speakers, by number of channels, in the order the decoders give
 * them: front left, front right, centre, bass, back left, back right, side left, side right, skipping those a layout
 * hasn't (3: no bass or surround; 5: no bass). The bass is left out. 7 channels come as 6.1 or 7.0, which differ in
 * the middle, so they're not here yet and keep only the front left and right.
 */
const HALF = Math.SQRT1_2;
const speakers: Record<number, [left: number[], right: number[]]> = {
  1: [[1], [1]],
  3: [[1, 0, HALF], [0, 1, HALF]],
  4: [[0.5, 0, 0.5, 0], [0, 0.5, 0, 0.5]],
  5: [[1, 0, HALF, HALF, 0], [0, 1, HALF, 0, HALF]],
  6: [[1, 0, HALF, 0, HALF, 0], [0, 1, HALF, 0, 0, HALF]],
  8: [[1, 0, HALF, 0, HALF, 0, HALF, 0], [0, 1, HALF, 0, 0, HALF, 0, HALF]],
};

/**
 * Turns sound of any kind into 32-bit stereo at the given rate. In-between values are drawn on a straight line, across
 * the joins between samples too, so that those can't be heard. Closes the samples it reads.
 */
export async function* convertedAudio(samples: AsyncIterable<AudioSample>, sampleRate: number): AsyncGenerator<AudioSample, void> {
  /** Where the current stretch of unbroken sound began, and how much of it has been read and written. */
  let began = 0;
  let read = 0;
  let written = 0;
  let last: [number, number] | null = null;

  for await (const sample of samples) {
    const { numberOfFrames: frames, numberOfChannels: channels, sampleRate: rate, timestamp } = sample;
    const data = new Float32Array(frames * channels);
    sample.copyTo(data, { planeIndex: 0, format: 'f32' });
    sample.close();
    if (!last || Math.abs(timestamp - (began + read / rate)) > JITTER) {
      began = timestamp;
      read = written = 0;
      last = null;
    }

    // The last frame before this sample comes first, to draw the line from.
    const lead: number = last ? 1 : 0;
    const stereo = new Float32Array((frames + lead) * 2);
    if (last) stereo.set(last);
    const [left, right] = speakers[channels] ?? [[1], [0, 1]];
    for (let i = 0; i < frames; i++) {
      const mix = (gains: number[]) => gains.reduce((sum, gain, channel) => sum + gain * data[i * channels + channel]!, 0);
      stereo[(i + lead) * 2] = mix(left);
      stereo[(i + lead) * 2 + 1] = mix(right);
    }

    const base = read - lead;
    read += frames;
    last = [stereo.at(-2)!, stereo.at(-1)!];
    const until = Math.floor(((read - 1) * sampleRate) / rate) + 1;
    if (until <= written) continue;
    const result = new Float32Array((until - written) * 2);
    for (let i = written; i < until; i++) {
      const position = (i * rate) / sampleRate - base;
      const before = Math.min(Math.max(Math.floor(position), 0), frames + lead - 1);
      const after = Math.min(before + 1, frames + lead - 1);
      for (const side of [0, 1]) {
        const from = stereo[before * 2 + side]!;
        result[(i - written) * 2 + side] = from + (stereo[after * 2 + side]! - from) * (position - before);
      }
    }
    yield new AudioSample({ data: result, format: 'f32', sampleRate, numberOfChannels: 2, timestamp: began + written / sampleRate });
    written = until;
  }
}

function silence(
  { format, sampleRate, numberOfChannels }: AudioShape,
  frames: number,
  timestamp: number,
): AudioSample {
  const unsigned = format.startsWith('u8');
  const bytes = unsigned ? 1 : format.startsWith('s16') ? 2 : 4;
  const data = new Uint8Array(frames * numberOfChannels * bytes);
  // Unsigned samples are silent halfway up their range.
  if (unsigned) data.fill(128);
  return new AudioSample({ data, format, sampleRate, numberOfChannels, timestamp });
}
