import {
  AudioSampleSink,
  AudioSampleSource,
  getFirstEncodableAudioCodec,
  NON_PCM_AUDIO_CODECS,
  Output,
  QUALITY_HIGH,
  VideoSample,
  VideoSampleSink,
  VideoSampleSource,
  type AudioCodec,
  type AudioSample,
  type OutputFormat,
} from 'mediabunny';
import type { Recipe } from '../../core/ffmpeg-command';
import { fitInside } from '../../core/geometry';
import { totalLength, type Cut } from '../../core/parts';
import type { Clip } from '../clip';
import { KEY_FRAME_INTERVAL, latencyMode, videoQuality } from './encoding';
import { convertedAudio, joinedAudio, joinedVideo, type AudioShape } from './retime';
import { ExportError, type RunExport } from './types';
import { cropOption, lostAudioWarning, outputFormat, pickCodec } from './webcodecs';

/** One output track: where its samples come from, and the encoder they go to. */
type Lane<T extends VideoSample | AudioSample = VideoSample | AudioSample> = {
  samples: AsyncGenerator<T, void>;
  add(sample: T): Promise<void>;
  close(): void;
};

/** Exports parts of any number of files as one video with the browser's own codecs. Mediabunny's Conversion only does one range. */
export const joinWithWebCodecs: RunExport = async ({ clips, recipe, destination, signal, onProgress }) => {
  const { orientation, output: size, frameRate, container, quality, removeSound } = recipe;
  const parts = recipe.parts ?? [{ file: 0, start: 0, end: clips[0]!.info.duration }];
  const codec = await pickCodec(recipe);
  if (!codec) throw new ExportError('Your browser can’t encode this format at this size.');

  const format = outputFormat(container, destination.streaming);
  const output = new Output({ format, target: destination.target });
  const { creationTime: _, ...tags } = await clips[0]!.input.getMetadataTags();
  output.setMetadataTags(tags);

  // One encoder for all the parts, so frame rate changes run smoothly across the joins.
  const encoder = new VideoSampleSource({
    codec,
    quality: videoQuality(quality, codec),
    keyFrameInterval: KEY_FRAME_INTERVAL,
    latencyMode: latencyMode(codec),
    sizeChangeBehavior: 'fill',
    transform: {
      rotate: orientation.rotation,
      flip: orientation.mirrored,
      crop: cropOption(recipe),
      width: size.width,
      height: size.height,
      fit: 'fill',
      frameRate: frameRate ?? undefined,
      // Redrawing even unchanged frames avoids pixel formats that encoders reject, such as HDR ones.
      force: true,
    },
  });
  output.addVideoTrack(encoder, { frameRate: frameRate ?? undefined });
  const readers = clips.map((clip) => frameReader(clip, recipe));
  const video: Lane<VideoSample> = {
    samples: joinedVideo((start, end, file) => readers[file]!(start, end), parts),
    add: (sample) => encoder.add(sample),
    close: () => encoder.close(),
  };

  const { lane: audio, warnings } = removeSound
    ? { lane: null, warnings: [] }
    : await audioLane(clips, parts, format, output);
  const lanes = [video, ...(audio ? [audio] : [])] as Lane[];

  try {
    signal.throwIfAborted();
    await output.start();
    const length = totalLength(parts);
    await run(lanes, signal, (time) => onProgress(Math.min(time / length, 1)));
    await output.finalize();
    return warnings;
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  }
};

/** Encodes whichever lane is furthest behind, so the file can be written out without holding much of it back. */
async function run(lanes: Lane[], signal: AbortSignal, onTime: (time: number) => void) {
  const waiting = new Map<Lane, VideoSample | AudioSample>();
  const advance = async (lane: Lane) => {
    const { value, done } = await lane.samples.next();
    if (done) lane.close();
    else waiting.set(lane, value);
  };
  try {
    for (const lane of lanes) await advance(lane);
    while (waiting.size > 0) {
      signal.throwIfAborted();
      const [lane, sample] = [...waiting].reduce((a, b) => (b[1].timestamp < a[1].timestamp ? b : a));
      await lane.add(sample);
      onTime(sample.timestamp);
      waiting.delete(lane);
      sample.close();
      await advance(lane);
    }
    signal.throwIfAborted();
  } finally {
    for (const sample of waiting.values()) sample.close();
    // Stops the decoders if this ended early.
    await Promise.allSettled(lanes.map(({ samples }) => samples.return()));
  }
}

/** Reads a file's frames, fitted inside the frame with black around them if they are another size. */
function frameReader({ track, info }: Clip, { source }: Recipe) {
  const sink = new VideoSampleSink(track);
  if (info.width === source.width && info.height === source.height) {
    return (start: number, end: number) => sink.samples(start, end);
  }
  const { x, y, width, height } = fitInside(info, source);
  const canvas = new OffscreenCanvas(source.width, source.height);
  const context = canvas.getContext('2d', { alpha: false })!;
  return async function* (start: number, end: number) {
    for await (const frame of sink.samples(start, end)) {
      const { timestamp, duration } = frame;
      context.fillRect(0, 0, canvas.width, canvas.height);
      frame.draw(context, x, y, width, height);
      frame.close();
      yield new VideoSample(canvas, { timestamp, duration });
    }
  };
}

type Sound = { sink: AudioSampleSink; shape: AudioShape };

/** Adds sound to the output, silent where a file has none. The warnings say what couldn't be kept. */
async function audioLane(
  clips: Clip[],
  parts: readonly Cut[],
  format: OutputFormat,
  output: Output,
): Promise<{ lane: Lane<AudioSample> | null; warnings: string[] }> {
  const sounds: (Sound | null)[] = [];
  const mute: string[] = [];
  for (const { input, file } of clips) {
    const track = await input.getPrimaryAudioTrack();
    const decodable = track !== null && (await track.canDecode());
    if (track && !decodable) mute.push(file.name);
    sounds.push(decodable ? await openSound(new AudioSampleSink(track)) : null);
  }
  const present = sounds.filter((sound) => sound !== null);
  if (present.length === 0) {
    return { lane: null, warnings: mute.length ? [lostAudioWarning('undecodable_source_codec')] : [] };
  }

  // One encoder takes all the sound, so it has to be alike throughout.
  const first = present[0]!.shape;
  const alike = present.every(({ shape }) => shape.format === first.format && sameSound(shape, first));
  const shape: AudioShape = alike ? first : { format: 'f32', sampleRate: 48000, numberOfChannels: 2 };

  const target = await pickAudio(format.getSupportedAudioCodecs(), shape);
  if (!target) return { lane: null, warnings: [lostAudioWarning('no_encodable_target_codec')] };
  const encoder = new AudioSampleSource({ codec: target.codec, quality: QUALITY_HIGH, transform: target.resample });
  output.addAudioTrack(encoder);

  async function* read(start: number, end: number, file: number) {
    const sink = sounds[file]?.sink;
    if (sink) yield* alike ? sink.samples(start, end) : convertedAudio(sink.samples(start, end), shape.sampleRate);
  }
  return {
    lane: {
      samples: joinedAudio(read, parts, shape),
      add: (sample) => encoder.add(sample),
      close: () => encoder.close(),
    },
    warnings: mute.map((name) => `${name} is silent in the result: your browser can’t decode its audio. The FFmpeg command will keep it.`),
  };
}

const sameSound = (a: AudioShape, b: AudioShape) => a.sampleRate === b.sampleRate && a.numberOfChannels === b.numberOfChannels;

/** Returns null when there turns out to be no sound at all. */
async function openSound(sink: AudioSampleSink): Promise<Sound | null> {
  // Decoded sound can differ from what the file declares, so go by a real sample.
  // Not looked up by the track's first timestamp, as some codecs drop the very start when decoding.
  const samples = sink.samples();
  const { value: first } = await samples.next();
  await samples.return();
  if (!first) return null;
  const { format, sampleRate, numberOfChannels } = first;
  first.close();
  return { sink, shape: { format, sampleRate, numberOfChannels } };
}

type EncodedShape = Omit<AudioShape, 'format'>;

/** Prefers a compressed codec, converting to ordinary 48 kHz stereo when none takes the sound as it is. */
async function pickAudio(
  codecs: AudioCodec[],
  { sampleRate, numberOfChannels }: EncodedShape,
): Promise<{ codec: AudioCodec; resample?: EncodedShape } | null> {
  const shape = { sampleRate, numberOfChannels };
  const compressed = codecs.filter((codec) => (NON_PCM_AUDIO_CODECS as readonly AudioCodec[]).includes(codec));
  const ordinary = { sampleRate: 48000, numberOfChannels: 2 };
  const asIs = await getFirstEncodableAudioCodec(compressed, { ...shape, quality: QUALITY_HIGH });
  if (asIs) return { codec: asIs };
  const converted = await getFirstEncodableAudioCodec(compressed, { ...ordinary, quality: QUALITY_HIGH });
  if (converted) return { codec: converted, resample: ordinary };
  const raw = await getFirstEncodableAudioCodec(codecs, shape);
  return raw && { codec: raw };
}
