import { EncodedPacketSink, type EncodedPacket, type InputVideoTrack } from 'mediabunny';
import type { Fill, Recipe, RecipePart } from '../../core/ffmpeg-command';
import { endOfPicture, LONG_FRAME } from './copy';

/** Less than this is a rounding error, in seconds. */
const SLIVER = 0.0005;
/** How many frames to go by for how fast they come. */
const SAMPLE = 1000;
/** Repeating frames less often would move the real ones too far from their time. */
const MIN_RATE = 10;
const MAX_RATE = 120;

const METADATA = { metadataOnly: true };

/**
 * Finds the parts that start or end while the picture stands still, and notes what FFmpeg needs to know to show it there.
 * `tracks` has the picture of each of the recipe's inputs.
 */
export async function fillGaps(tracks: readonly InputVideoTrack[], recipe: Recipe): Promise<Recipe> {
  const { parts, copy } = recipe;
  if (copy || !parts) return recipe;
  const sinks = tracks.map((track) => new EncodedPacketSink(track));
  try {
    const filled: RecipePart[] = [];
    for (const part of parts) {
      const fill = await fillOf(sinks[part.file]!, part);
      filled.push(fill ? { ...part, fill } : part);
    }
    return { ...recipe, parts: filled };
  } catch (error) {
    // Damaged files may still work in FFmpeg, and few need this.
    console.error(error);
    return recipe;
  }
}

async function fillOf(sink: EncodedPacketSink, { start, end }: RecipePart): Promise<Fill | null> {
  const until = Math.min(end, await endOfPicture(sink));
  if (until - start < SLIVER) return null;
  /** The frame that is showing at a moment. */
  const shown = (time: number) => sink.getPacket(time, METADATA);
  /** Whether that is still the same one a while later. */
  const stays = async (frame: EncodedPacket | null, time: number) =>
    frame !== null && (await shown(time))?.timestamp === frame.timestamp;

  const first = await shown(start + SLIVER);
  // FFmpeg finds the frame by itself if it begins right at the start, which commands give in whole milliseconds.
  const early = first !== null && first.timestamp < Number(start.toFixed(3));
  const startsStill = early && (await stays(first, Math.min(start + LONG_FRAME, until - SLIVER)));
  const last = await shown(until - SLIVER);
  const endsStill = await stays(last, until - LONG_FRAME);
  if (!startsStill && !endsStill) return null;
  return {
    // Rounded down, as FFmpeg would drop the frame if this were even slightly too late.
    from: early ? Math.min(start, Math.max(0, Math.floor(first.timestamp * 1000 + 0.001) / 1000)) : start,
    frameRate: await rateOf(sink, first ?? last!, until),
  };
}

/** How fast frames come where there is movement, from `first` on. The average would be too low, as it counts the stills. */
async function rateOf(sink: EncodedPacketSink, first: EncodedPacket, end: number): Promise<number> {
  const times: number[] = [];
  let packet: EncodedPacket | null = first;
  // They come in the order they're decoded, so a few that are shown later can come before the last ones.
  for (let late = 0; packet && late < 32 && times.length < SAMPLE; packet = await sink.getNextPacket(packet, METADATA)) {
    if (packet.timestamp < end) times.push(packet.timestamp);
    else late++;
  }
  times.sort((a, b) => a - b);
  const gaps = times.slice(1).map((time, i) => time - times[i]!).filter((gap) => gap >= 1 / MAX_RATE - SLIVER).sort((a, b) => a - b);
  const short = gaps[Math.floor(gaps.length / 10)];
  if (short === undefined) return MIN_RATE;
  // File formats round times, some to a millisecond, so those that are nearly as short are averaged.
  const alike = gaps.filter((gap) => Math.abs(gap - short) < short / 4);
  const rate = alike.length / alike.reduce((sum, gap) => sum + gap, 0);
  // A multiple still has a frame at each of the real times.
  return Number((rate * Math.ceil(MIN_RATE / rate - 0.01)).toFixed(3));
}
