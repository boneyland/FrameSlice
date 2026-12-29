import {
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Output,
  PCM_AUDIO_CODECS,
  type Input,
  type InputAudioTrack,
  type InputTrack,
  type InputVideoTrack,
  type PacketRetrievalOptions,
} from 'mediabunny';
import type { Container, CopyFit } from '../../core/ffmpeg-command';
import { totalLength, type Cut } from '../../core/parts';
import { inBackground } from '../priority';
import { ExportError, type RunExport } from './types';
import { copyTags, outputFormat } from './webcodecs';

/** What a copy will hold. */
export type CopyPlan = {
  /** From one key frame each, to the end of a frame. */
  parts: Cut[];
  /** How much footage is added in all by starting at key frames, in seconds. */
  early: number;
  /** How much that was cut out between two parts stays in, as there is no key frame to go on from, in seconds. */
  kept: number;
  /** How much is added by going on to the first frame, when everything asked for ends before the picture begins, in seconds. */
  late: number;
  length: number;
};

/**
 * Frames are stored in the order they're decoded, which can differ from the order they're shown in. After this many that
 * are all shown too late, no more are expected that aren't.
 */
const LOOKAHEAD = 32;
/** Less than this into a frame is a rounding error. */
const SLIVER = 0.0005;
/** Ends aren't put off for frames that last this long, in seconds. */
export const LONG_FRAME = 0.1;
/** For the last frame of a file that doesn't say how long that is. */
const SOME_FRAME = 1 / 30;

/**
 * Copied video can only start at a key frame, so this moves each part's start back to one. null is for the whole file.
 * `sound` is the sound to copy with it, which can go on where there is no picture.
 */
export async function planCopy(track: InputVideoTrack, sound: InputAudioTrack | null, cuts: readonly Cut[] | null): Promise<CopyPlan> {
  const sink = new EncodedPacketSink(track);
  const tracks = [track, ...(sound ? [sound] : [])];
  const from = Math.min(...(await Promise.all(tracks.map((each) => each.getFirstTimestamp()))));
  const to = Math.max(await endOfPicture(sink), (await sound?.computeDuration()) ?? 0);
  const first = await sink.getFirstKeyPacket({ verifyKeyPackets: true });
  if (!first) throw new ExportError('This video can’t be copied as it is. Choose another quality.');
  // Whatever comes before zero isn't meant to be shown.
  const wanted = (cuts ?? [{ file: 0, start: Math.max(0, from), end: Infinity }])
    // Without the sound, there can be nothing left. Going back to a key frame would only add what wasn't asked for.
    .filter(({ start }) => start < to - SLIVER)
    .map((cut) => ({ ...cut, end: Math.min(cut.end, to) }));
  if (wanted.length === 0) {
    throw new ExportError('The picture ends before what you’re keeping starts, so there is nothing to copy. Change the trim, or keep the sound.');
  }
  const hasPicture = ({ end }: Cut) => first.timestamp < end - SLIVER;
  // A video needs at least one frame. The part that ends last is the nearest to it, and nothing else plays in between.
  const extended = wanted.some(hasPicture) ? null : wanted.reduce((a, b) => (b.end > a.end ? b : a));
  const parts: Cut[] = [];
  let early = 0;
  let kept = 0;
  let late = 0;
  /** Where the part before was to end. */
  let wantedEnd = Infinity;
  for (const cut of wanted) {
    const { file, start, end } = cut;
    const before = await sink.getKeyPacket(start + SLIVER, { verifyKeyPackets: true });
    // Until the picture begins, there can only be sound.
    const begin = before ? before.timestamp : Math.min(first.timestamp, Math.max(start, from));
    const soundOnly = !hasPicture(cut) && cut !== extended;
    // Nor is there any sound yet.
    if (soundOnly && begin >= end) continue;
    const until = soundOnly ? end : await endOfCopy(sink, before ?? first, end);
    if (cut === extended) late = until - Math.max(begin, end);
    const last = parts.at(-1);
    if (last && start >= wantedEnd - SLIVER && begin <= last.end + SLIVER) {
      // Starting over at the key frame would show some footage twice, so what was cut out between the two stays in instead.
      kept += Math.max(0, start - wantedEnd);
      last.end = Math.max(last.end, until);
    } else {
      early += Math.max(0, start - begin);
      parts.push({ file, start: begin, end: until });
    }
    wantedEnd = end;
  }
  return { parts, early, kept, late, length: totalLength(parts) };
}

/**
 * The parts for the FFmpeg command, given those asked for and what a copy will hold. A whole file needs none, unless its
 * copy starts with footage from before zero, which FFmpeg would keep hidden.
 */
export const commandParts = (parts: readonly Cut[] | null, plan: CopyPlan | null) =>
  plan && (parts || plan.parts[0]!.start < 0) ? plan.parts : parts;

/** When the last frame has been shown. */
export async function endOfPicture(sink: EncodedPacketSink): Promise<number> {
  const last = await sink.getPacket(Infinity, METADATA);
  return last ? last.timestamp + (last.duration || SOME_FRAME) : 0;
}

/** Where a copy from a key frame up to `end` really ends, once every frame that others need is in it. */
async function endOfCopy(sink: EncodedPacketSink, first: EncodedPacket, end: number): Promise<number> {
  const options = { metadataOnly: true };
  // Not a key frame right at the end, as that one isn't wanted.
  const nearest = await sink.getKeyPacket(end - 2 * SLIVER, options);
  let packet: EncodedPacket | null = nearest && nearest.timestamp > first.timestamp ? nearest : first;
  /** The latest frame seen so far, and the latest one that is to be kept. */
  let seen = packet;
  let kept = packet;
  for (let late = 0; packet && late < LOOKAHEAD; packet = await sink.getNextPacket(packet, options)) {
    if (packet.timestamp > seen.timestamp) seen = packet;
    if (packet.timestamp < Math.max(end - SLIVER, kept.timestamp)) {
      kept = seen;
      late = 0;
    } else late++;
  }
  const finish = kept.timestamp + (kept.duration || SOME_FRAME);
  if (kept.timestamp >= end - SLIVER) return finish;
  // Whole frames keep the picture smooth where parts meet. But in recordings of a screen that stands still, a frame can
  // last for minutes, or end long before the next one.
  return finish > end && finish - end < LONG_FRAME ? finish : end;
}

/** What a container adds for each packet, in bytes, going by both formats. */
const PACKET_OVERHEAD = 10;
/** And for the file as a whole. It only shows in tiny ones. */
const FILE_OVERHEAD = 1000;
/** How long to add up sizes before letting the page do something else, in milliseconds. */
const TURN = 10;

const METADATA: PacketRetrievalOptions = { metadataOnly: true };
const NO_DATA = new Uint8Array(0);

/** A packet without its data. Mediabunny's own keep the stretch of file around them in memory, even with only metadata. */
const bare = ({ type, timestamp, duration, sequenceNumber, byteLength, sideData: { alphaByteLength } }: EncodedPacket) =>
  new EncodedPacket(NO_DATA, type, timestamp, duration, sequenceNumber, byteLength, { alphaByteLength });

/** Goes through packets without their data, and remembers them, so that no part of a file has to be read twice. */
class RememberingSink extends EncodedPacketSink {
  /** Packets that follow each other in the file. */
  private runs: { packets: EncodedPacket[]; ended: boolean }[] = [];

  override async *packets(first: EncodedPacket): AsyncGenerator<EncodedPacket, void> {
    let run = this.runs.find(({ packets }) => indexOf(packets, first) >= 0);
    if (!run) this.runs.push((run = { packets: [bare(first)], ended: false }));
    const { packets } = run;
    /** The last one that was read, as Mediabunny only goes on from its own. */
    let read: EncodedPacket | null = null;
    for (let i = indexOf(packets, first); ; i++) {
      if (i === packets.length) {
        if (run.ended) return;
        const last = packets[i - 1]!;
        if (read?.sequenceNumber !== last.sequenceNumber) read = await this.find(last, first);
        const next: EncodedPacket | null = read && (await this.getNextPacket(read, METADATA));
        read = next;
        // One that was aborted may still have been reading the same.
        if (i === packets.length) this.extend(run, next);
        if (i === packets.length) return;
      }
      yield packets[i]!;
    }
  }

  private extend(run: (typeof this.runs)[number], next: EncodedPacket | null) {
    if (!next) {
      run.ended = true;
      return;
    }
    const following = this.runs.find(({ packets }) => packets[0]!.sequenceNumber === next.sequenceNumber);
    if (!following) {
      run.packets.push(bare(next));
      return;
    }
    for (const packet of following.packets) run.packets.push(packet);
    run.ended = following.ended;
    this.runs.splice(this.runs.indexOf(following), 1);
  }

  /** Gets a packet from the file again, given one from before it. */
  private async find({ timestamp, sequenceNumber }: EncodedPacket, before: EncodedPacket): Promise<EncodedPacket | null> {
    let packet = await this.getPacket(timestamp, METADATA);
    if (packet?.sequenceNumber === sequenceNumber) return packet;
    // Several can have the same time.
    packet = before;
    while (packet && packet.sequenceNumber !== sequenceNumber) packet = await this.getNextPacket(packet, METADATA);
    return packet;
  }
}

/** Where a packet is among others in the order of the file, or -1. */
function indexOf(packets: readonly EncodedPacket[], { sequenceNumber }: EncodedPacket) {
  let low = 0;
  let high = packets.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (packets[middle]!.sequenceNumber < sequenceNumber) low = middle + 1;
    else high = middle;
  }
  return packets[low]!.sequenceNumber === sequenceNumber ? low : -1;
}

const remembering = new WeakMap<InputTrack, RememberingSink>();
function rememberingSink(track: InputTrack) {
  const sink = remembering.get(track) ?? new RememberingSink(track);
  remembering.set(track, sink);
  return sink;
}

/**
 * About how large a copy will be, in bytes, given the parts it was planned to hold. MP4s list the sizes of their packets,
 * but MKV and WebM files have to be read through. That waits for exports, which read the same file.
 */
export function copySize(
  track: InputVideoTrack,
  sound: InputAudioTrack | null,
  parts: readonly Cut[],
  signal: AbortSignal,
): Promise<number> {
  return inBackground(async (signal) => {
    let bytes = FILE_OVERHEAD;
    let since = performance.now();
    const add = async ({ byteLength, sideData }: EncodedPacket) => {
      bytes += byteLength + (sideData.alphaByteLength ?? 0) + PACKET_OVERHEAD;
      if (performance.now() - since < TURN) return;
      await new Promise((resolve) => setTimeout(resolve));
      since = performance.now();
    };
    const lane = (packets: Lane['packets']): Lane => ({ packets, add, close() {} });
    const lanes = [
      lane(videoPackets(rememberingSink(track), parts, METADATA)),
      ...(sound ? [lane(audioPackets(rememberingSink(sound), parts, METADATA))] : []),
    ];
    // Picture and sound lie side by side in the file, so going through both together reads it once.
    await run(lanes, signal, () => {});
    return bytes;
  }, signal);
}

/** What Mediabunny can put in an MP4, but hardly any player expects there. FFmpeg refuses some of it too. */
const UNUSUAL_IN_MP4: readonly string[] = ['prores', 'vp8', 'vorbis', 'dts', 'truehd', ...PCM_AUDIO_CODECS];

/** Which formats can hold a file's picture and sound as they are. */
export async function copyFits(input: Input, track: InputVideoTrack): Promise<Partial<Record<Container, CopyFit>>> {
  const sound = await input.getPrimaryAudioTrack();
  const [codec, soundCodec, transparent, rotation, flip] = await Promise.all([
    track.getCodec(),
    sound?.getCodec(),
    track.canBeTransparent(),
    track.getRotation(),
    track.getFlip(),
  ]);
  const fit = (container: Container): CopyFit => {
    const format = outputFormat(container, false);
    const holds = (supported: readonly string[], codec: string | null | undefined) =>
      codec != null && supported.includes(codec) && !(container === 'mp4' && UNUSUAL_IN_MP4.includes(codec));
    if (!holds(format.getSupportedVideoCodecs(), codec)) return 'picture';
    // MP4 has no place for transparency.
    if (transparent && container === 'mp4') return 'picture';
    if ((rotation || flip) && !format.supportsVideoTransformationMetadata) return 'rotation';
    if (sound && !holds(format.getSupportedAudioCodecs(), soundCodec)) return 'sound';
    return 'yes';
  };
  return { mp4: fit('mp4'), webm: fit('webm') };
}

/** Packets, timed as they fall in the result, and where they go. */
type Lane = { packets: AsyncGenerator<EncodedPacket, void>; add(packet: EncodedPacket): Promise<void>; close(): void };

/** Copies the compressed picture and sound as they are, so nothing is lost and no codecs are needed. */
export const exportCopy: RunExport = async ({ clips, recipe, destination, signal, onProgress }) => {
  const { container, removeSound } = recipe;
  const { input, track } = clips[0]!;
  const sound = removeSound ? null : await input.getPrimaryAudioTrack();
  const { parts, length } = await planCopy(track, sound, recipe.parts);

  const format = outputFormat(container, destination.streaming);
  const output = new Output({ format, target: destination.target });
  await copyTags(input, output, format);
  const lanes = [await videoLane(output, track, parts), ...(sound ? [await audioLane(output, sound, parts)] : [])];

  try {
    signal.throwIfAborted();
    await output.start();
    await run(lanes, signal, (time) => onProgress(Math.min(time / length, 1)));
    await output.finalize();
    return [];
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  }
};

/** Adds whichever comes first, so the file can be written out without holding much of it back. */
async function run(lanes: Lane[], signal: AbortSignal, onTime: (time: number) => void) {
  const waiting = new Map<Lane, EncodedPacket>();
  const advance = async (lane: Lane) => {
    const { value } = await lane.packets.next();
    if (value) waiting.set(lane, value);
    else {
      waiting.delete(lane);
      lane.close();
    }
  };
  let latest = 0;
  try {
    for (const lane of lanes) await advance(lane);
    while (waiting.size > 0) {
      signal.throwIfAborted();
      const [lane, packet] = [...waiting].reduce((a, b) => (b[1].timestamp < a[1].timestamp ? b : a));
      await lane.add(packet);
      latest = Math.max(latest, packet.timestamp);
      onTime(latest);
      await advance(lane);
    }
    signal.throwIfAborted();
  } finally {
    await Promise.allSettled(lanes.map(({ packets }) => packets.return()));
  }
}

/** What a file says about a track, such as its language. */
async function trackTags(track: InputTrack) {
  const [language, name, disposition] = await Promise.all([track.getLanguageCode(), track.getName(), track.getDisposition()]);
  // Some files have other kinds of codes, which Mediabunny doesn't write.
  return { languageCode: /^[a-z]{3}$/.test(language) ? language : undefined, name: name ?? undefined, disposition };
}

async function videoLane(output: Output, track: InputVideoTrack, parts: readonly Cut[]): Promise<Lane> {
  const [codec, config, rotation, flip, canBeTransparent] = await Promise.all([
    track.getCodec(),
    track.getDecoderConfig(),
    track.getRotation(),
    track.getFlip(),
    track.canBeTransparent(),
  ]);
  const source = new EncodedVideoPacketSource(codec!);
  output.addVideoTrack(source, { ...(await trackTags(track)), rotation, flip, canBeTransparent });
  return {
    packets: videoPackets(new EncodedPacketSink(track), parts),
    add: (packet) => source.add(packet, { decoderConfig: config ?? undefined }),
    close: () => source.close(),
  };
}

async function audioLane(output: Output, track: InputAudioTrack, parts: readonly Cut[]): Promise<Lane> {
  const [codec, config] = await Promise.all([track.getCodec(), track.getDecoderConfig()]);
  const source = new EncodedAudioPacketSource(codec!);
  output.addAudioTrack(source, await trackTags(track));
  return {
    packets: audioPackets(new EncodedPacketSink(track), parts),
    add: (packet) => source.add(packet, { decoderConfig: config ?? undefined }),
    close: () => source.close(),
  };
}

const VERIFIED: PacketRetrievalOptions = { verifyKeyPackets: true };

/** `reading` is how to read the packets after the key frames, which are always verified. */
async function* videoPackets(
  sink: EncodedPacketSink,
  parts: readonly Cut[],
  reading = VERIFIED,
): AsyncGenerator<EncodedPacket, void> {
  let offset = 0;
  for (const { start, end } of parts) {
    const key = (await sink.getKeyPacket(start + SLIVER, VERIFIED)) ?? (await sink.getFirstKeyPacket(VERIFIED))!;
    let late = 0;
    for await (const packet of sink.packets(key, undefined, reading)) {
      if (packet.timestamp >= end - SLIVER) {
        if (++late >= LOOKAHEAD) break;
        continue;
      }
      late = 0;
      // Frames shown before the key frame need ones that aren't in the result.
      if (packet.timestamp < key.timestamp) continue;
      const duration = Math.min(packet.duration, end - packet.timestamp);
      yield packet.clone({ timestamp: packet.timestamp - start + offset, duration });
    }
    offset += end - start;
  }
}

/** Sound comes in packets that can't be cut either, so each goes to the part that has its middle. */
async function* audioPackets(
  sink: EncodedPacketSink,
  parts: readonly Cut[],
  reading: PacketRetrievalOptions = {},
): AsyncGenerator<EncodedPacket, void> {
  let offset = 0;
  /** When packets differ in length, the first of a part can reach further back than the last of the part before. */
  let latest = 0;
  for (const { start, end } of parts) {
    const first = (await sink.getPacket(start, reading)) ?? (await sink.getFirstPacket(reading));
    if (!first) return;
    for await (const packet of sink.packets(first, undefined, reading)) {
      const middle = packet.timestamp + packet.duration / 2;
      if (middle >= end) break;
      if (middle < start) continue;
      latest = Math.max(latest, packet.timestamp - start + offset);
      yield packet.clone({ timestamp: latest });
    }
    offset += end - start;
  }
}
