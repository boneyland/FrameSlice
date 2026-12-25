import {
  canEncodeVideo,
  Conversion,
  Mp4OutputFormat,
  Output,
  VideoSampleSink,
  VideoSampleSource,
  WebMOutputFormat,
  type DiscardedTrack,
  type VideoCodec,
} from 'mediabunny';
import type { Container, Recipe } from '../../core/ffmpeg-command';
import { codecOrder, KEY_FRAME_INTERVAL, latencyMode, videoQuality } from './encoding';
import { joinedVideo } from './retime';
import { ExportError, type ExportRequest, type RunExport } from './types';

const formats = {
  // Streaming to disk can't move the index to the front afterwards, so it stays at the end there.
  mp4: (streaming: boolean) => new Mp4OutputFormat({ fastStart: streaming ? false : 'in-memory' }),
  webm: () => new WebMOutputFormat(),
};

export function outputFormat(container: Container, streaming: boolean) {
  if (container === 'webp') throw new ExportError('Your browser can’t make WebP animations itself.');
  return formats[container](streaming);
}

/** The codec this browser would use, or null when it can't produce this container at this size and quality. */
export async function pickCodec({ container, output, quality }: Recipe): Promise<VideoCodec | null> {
  // Browsers have no encoder for animated WebP.
  if (container === 'webp' || typeof VideoEncoder === 'undefined') return null;
  const codecs = codecOrder(container, outputFormat(container, false).getSupportedVideoCodecs());
  for (const codec of codecs) {
    if (await canEncodeVideo(codec, { ...output, quality: videoQuality(quality, codec) })) return codec;
  }
  return null;
}

/** The crop as Mediabunny wants it, or undefined when the whole picture is kept. */
export function cropOption({ source, crop }: Recipe) {
  if (crop.width * crop.height >= source.width * source.height) return undefined;
  return { left: crop.x, top: crop.y, width: crop.width, height: crop.height };
}

/** Exports one range with the browser's own codecs, which usually run on dedicated hardware. */
export const exportWithWebCodecs: RunExport = async ({ clips, recipe, destination, signal, onProgress }) => {
  const { orientation, output: size, parts, frameRate, container, quality, removeSound } = recipe;
  const codec = await pickCodec(recipe);
  if (!codec) throw new ExportError('Your browser can’t encode this format at this size.');
  if (latencyMode(codec)) return exportInMode(codec, { clips, recipe, destination, signal, onProgress });

  // Mediabunny applies these in the same order as the editor: rotate, mirror, crop, resize.
  const conversion = await Conversion.init({
    input: clips[0]!.input,
    output: new Output({ format: outputFormat(container, destination.streaming), target: destination.target }),
    tracks: 'primary',
    video: {
      rotate: orientation.rotation,
      flip: orientation.mirrored,
      // Bake the turn into the pixels, since some players ignore rotation metadata.
      allowTransformationMetadata: false,
      crop: cropOption(recipe),
      width: size.width,
      height: size.height,
      fit: 'fill',
      frameRate: frameRate ?? undefined,
      codec,
      quality: videoQuality(quality, codec),
      keyFrameInterval: KEY_FRAME_INTERVAL,
      // Copying compressed video can only start on a key frame; encoding makes the trim exact.
      forceTranscode: true,
    },
    audio: { discard: removeSound },
    trim: parts?.[0],
    showWarnings: false,
  });
  signal.throwIfAborted();

  const lost = conversion.discardedTracks;
  if (!conversion.isValid || lost.some(({ track }) => track.type === 'video')) {
    throw new ExportError('Your browser can’t convert this video. Try the other format, or run the FFmpeg command.');
  }

  signal.addEventListener('abort', () => void conversion.cancel(), { once: true });
  conversion.onProgress = onProgress;
  await conversion.execute();
  // Sound removed on purpose needs no warning.
  return removeSound ? [] : lostAudio(lost);
};

type ModeRequest = Omit<ExportRequest, 'onStatus'>;

/**
 * The same, with the encoder in the mode that `latencyMode` asks for. Conversion can't pass that on, so it only does the
 * sound here, which it copies as it is when it can.
 */
async function exportInMode(codec: VideoCodec, { clips, recipe, destination, signal, onProgress }: ModeRequest): Promise<string[]> {
  const { orientation, output: size, parts, frameRate, container, quality, removeSound } = recipe;
  const { input, track, info } = clips[0]!;
  const format = outputFormat(container, destination.streaming);
  const output = new Output({ format, target: destination.target });

  const { creationTime: _, raw, ...tags } = await input.getMetadataTags();
  // Raw tags only make sense in the format they came from.
  const sameFormat = (await input.getFormat()).mimeType === format.mimeType;
  output.setMetadataTags(sameFormat ? { ...tags, raw } : tags);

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

  const sound = removeSound ? null : await input.getPrimaryAudioTrack();
  // A file can start late, or before zero, which means that the start isn't to be shown.
  const start = parts?.[0]?.start ?? Math.max(0, await input.getFirstTimestamp(sound ? [track, sound] : [track]));
  const end = parts?.[0]?.end;
  const conversion = await Conversion.init({
    input,
    output,
    composable: true,
    tracks: 'primary',
    video: { discard: true },
    audio: { discard: removeSound },
    trim: { start, end },
    showWarnings: false,
  });

  const cancel = () => void conversion.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    await output.start();
    const length = (end ?? info.duration) - start;
    const sink = new VideoSampleSink(track);
    const frames = joinedVideo((from, to) => sink.samples(from, to), [{ file: 0, start, end: end ?? Infinity }]);
    for await (const frame of frames) {
      const { timestamp } = frame;
      try {
        signal.throwIfAborted();
        await encoder.add(frame);
      } finally {
        frame.close();
      }
      // Kept in step with the picture, so that the file can be written out without holding much of either back.
      await conversion.execute({ until: timestamp });
      onProgress(Math.min(timestamp / length, 1));
    }
    encoder.close();
    await conversion.execute();
    signal.throwIfAborted();
    await output.finalize();
  } catch (error) {
    if (!signal.aborted) cancel();
    await output.cancel().catch(() => {});
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
  return removeSound ? [] : lostAudio(conversion.discardedTracks);
}

const lostAudio = (lost: readonly DiscardedTrack[]) =>
  lost.filter(({ track }) => track.type === 'audio').map(({ reason }) => lostAudioWarning(reason));

export function lostAudioWarning(reason: DiscardedTrack['reason']): string {
  const cause =
    reason === 'no_encodable_target_codec'
      ? 'your browser can’t encode audio for this format'
      : 'your browser can’t decode this file’s audio';
  return `Saved without sound: ${cause}. The FFmpeg command will keep it.`;
}
