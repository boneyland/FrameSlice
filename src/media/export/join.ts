import {
  AudioSampleSink,
  AudioSampleSource,
  getFirstEncodableAudioCodec,
  NON_PCM_AUDIO_CODECS,
  Output,
  Quality,
  QUALITY_HIGH,
  VideoSampleSink,
  VideoSampleSource,
  type AudioCodec,
  type AudioSample,
  type InputAudioTrack,
  type OutputFormat,
  type VideoSample,
} from 'mediabunny';
import { totalLength, type Parts } from '../../core/parts';
import { joinedAudio, joinedVideo } from './retime';
import { ExportError, type RunExport } from './types';
import { cropOption, formats, lostAudioWarning, pickCodec } from './webcodecs';

/** One output track: where its samples come from, and the encoder they go to. */
type Lane<T extends VideoSample | AudioSample = VideoSample | AudioSample> = {
  samples: AsyncGenerator<T, void>;
  add(sample: T): Promise<void>;
  close(): void;
};

/** Exports several parts as one video with the browser's own codecs. Mediabunny's Conversion only does one range. */
export const joinWithWebCodecs: RunExport = async ({ clip, recipe, destination, signal, onProgress }) => {
  const { orientation, output: size, frameRate, container, quality } = recipe;
  const parts = recipe.parts!;
  const codec = await pickCodec(recipe);
  if (!codec) throw new ExportError('Your browser can’t encode this format at this size.');

  const format = formats[container](destination.streaming);
  const output = new Output({ format, target: destination.target });
  const { creationTime: _, ...tags } = await clip.input.getMetadataTags();
  output.setMetadataTags(tags);

  // One encoder for all the parts, so frame rate changes run smoothly across the joins.
  const encoder = new VideoSampleSource({
    codec,
    quality: new Quality(quality),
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
  const frames = new VideoSampleSink(clip.track);
  const video: Lane<VideoSample> = {
    samples: joinedVideo((start, end) => frames.samples(start, end), parts),
    add: (sample) => encoder.add(sample),
    close: () => encoder.close(),
  };

  const audioTrack = await clip.input.getPrimaryAudioTrack();
  const audio = audioTrack && (await audioLane(audioTrack, parts, format, output));
  const warnings = typeof audio === 'string' ? [audio] : [];
  const lanes = [video, ...(audio && typeof audio !== 'string' ? [audio] : [])] as Lane[];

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

/** Adds sound to the output. Returns a warning for the user when that can't be done. */
async function audioLane(
  track: InputAudioTrack,
  parts: Parts,
  format: OutputFormat,
  output: Output,
): Promise<Lane<AudioSample> | string | null> {
  if (!(await track.canDecode())) return lostAudioWarning('undecodable_source_codec');
  const sink = new AudioSampleSink(track);
  // Decoded sound can differ from what the file declares, so go by a real sample.
  // Not looked up by the track's first timestamp, as some codecs drop the very start when decoding.
  const samples = sink.samples();
  const { value: first } = await samples.next();
  await samples.return();
  if (!first) return null;
  const { format: sampleFormat, sampleRate, numberOfChannels } = first;
  first.close();

  const target = await pickAudio(format.getSupportedAudioCodecs(), { sampleRate, numberOfChannels });
  if (!target) return lostAudioWarning('no_encodable_target_codec');
  const encoder = new AudioSampleSource({ codec: target.codec, quality: QUALITY_HIGH, transform: target.resample });
  output.addAudioTrack(encoder);
  return {
    samples: joinedAudio((start, end) => sink.samples(start, end), parts, { format: sampleFormat, sampleRate, numberOfChannels }),
    add: (sample) => encoder.add(sample),
    close: () => encoder.close(),
  };
}

type AudioShape = { sampleRate: number; numberOfChannels: number };

/** Prefers a compressed codec, converting to ordinary 48 kHz stereo when none takes the sound as it is. */
async function pickAudio(
  codecs: AudioCodec[],
  shape: AudioShape,
): Promise<{ codec: AudioCodec; resample?: AudioShape } | null> {
  const compressed = codecs.filter((codec) => (NON_PCM_AUDIO_CODECS as readonly AudioCodec[]).includes(codec));
  const ordinary = { sampleRate: 48000, numberOfChannels: 2 };
  const asIs = await getFirstEncodableAudioCodec(compressed, { ...shape, quality: QUALITY_HIGH });
  if (asIs) return { codec: asIs };
  const converted = await getFirstEncodableAudioCodec(compressed, { ...ordinary, quality: QUALITY_HIGH });
  if (converted) return { codec: converted, resample: ordinary };
  const raw = await getFirstEncodableAudioCodec(codecs, shape);
  return raw && { codec: raw };
}
