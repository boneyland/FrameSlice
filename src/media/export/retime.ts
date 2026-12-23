import { AudioSample, type VideoSample } from 'mediabunny';
import type { Parts } from '../../core/parts';

/** Decoded media between two moments of the source, including whatever straddles either end. */
type Read<T> = (start: number, end: number) => AsyncIterable<T>;

/** Too short to be a frame of its own; left over when a cut falls a rounding error away from a frame's edge. */
const SLIVER = 0.0005;
/** Containers round timestamps, so sound this close together (in seconds) counts as continuous. */
const JITTER = 0.02;

/** The frames of each part, timed as they fall in the joined result. The caller closes them. */
export async function* joinedVideo(read: Read<VideoSample>, parts: Parts): AsyncGenerator<VideoSample, void> {
  let offset = 0;
  for (const part of parts) {
    for await (const frame of read(part.start, part.end)) {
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
 * closes the samples. `like` is any sample from the same track.
 */
export async function* joinedAudio(
  read: Read<AudioSample>,
  parts: Parts,
  like: Pick<AudioSample, 'format' | 'sampleRate' | 'numberOfChannels'>,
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
    for await (const sample of read(part.start, part.end)) {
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

function silence(
  { format, sampleRate, numberOfChannels }: Pick<AudioSample, 'format' | 'sampleRate' | 'numberOfChannels'>,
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
