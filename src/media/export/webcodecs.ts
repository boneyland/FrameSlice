import {
  canEncodeVideo,
  Conversion,
  Mp4OutputFormat,
  NullTarget,
  Output,
  VideoSampleSink,
  VideoSampleSource,
  type VideoSample,
  WebMOutputFormat,
  type Input,
  type OutputFormat,
  type DiscardedTrack,
  type VideoCodec,
} from 'mediabunny';
import type { Container, Recipe } from '../../core/ffmpeg-command';
import type { Clip } from '../clip';
import { codecOrder, frameRateHint, KEY_FRAME_INTERVAL, latencyMode, videoQuality, vp9Limits } from './encoding';
import { QuantizerLimiter } from './limiter';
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
export async function pickCodec(recipe: Recipe): Promise<VideoCodec | null> {
  const { container, output, quality } = recipe;
  // Browsers have no encoder for animated WebP.
  if (container === 'webp' || typeof VideoEncoder === 'undefined') return null;
  const codecs = codecOrder(container, outputFormat(container, false).getSupportedVideoCodecs());
  for (const codec of codecs) {
    // In the mode it will run in, as Firefox tries out a frame, which takes long in AV1's default mode.
    const options = { ...output, quality: videoQuality(quality, codec, output), latencyMode: latencyMode(codec), frameRate: rateHint(recipe) };
    if (await canEncodeVideo(codec, options)) return codec;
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
  // Conversion also leaves what's under see-through parts visible, unless there are edits.
  const special = latencyMode(codec) || vp9Limits(quality, codec, size) || rateHint(recipe);
  if (special || (await clips[0]!.track.canBeTransparent())) {
    return exportFrames(codec, { clips, recipe, destination, signal, onProgress });
  }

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
      quality: videoQuality(quality, codec, size),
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

const rateHint = ({ inputs, frameRate }: Recipe) => frameRateHint(inputs.map((input) => input.frameRate), frameRate);

type FramesRequest = Omit<ExportRequest, 'onStatus'>;

/**
 * Encodes frames with a recipe's edits, and with settings that Conversion can't pass on. Without `redraw`, they go to the
 * encoder as they are, for when there are no edits.
 */
export function frameEncoder(codec: VideoCodec, recipe: Recipe, redraw = true) {
  const { orientation, output: size, frameRate, quality } = recipe;
  const limits = vp9Limits(quality, codec, size);
  const limiter = limits && new QuantizerLimiter(limits);
  const hint = rateHint(recipe);
  const source = new VideoSampleSource({
    codec,
    quality: videoQuality(quality, codec, size),
    keyFrameInterval: KEY_FRAME_INTERVAL,
    latencyMode: latencyMode(codec),
    sizeChangeBehavior: 'fill',
    transform: {
      frameRate: frameRate ?? undefined,
      ...(redraw && {
        rotate: orientation.rotation,
        flip: orientation.mirrored,
        crop: cropOption(recipe),
        width: size.width,
        height: size.height,
        fit: 'fill',
        // Paints see-through parts on black, as the result can't have any.
        alpha: 'discard',
        // Redrawing even unchanged frames avoids pixel formats that encoders reject, such as HDR ones.
        force: true,
      }),
      // Here rather than in `add`, as changing the frame rate can repeat frames, even after the last one is added.
      ...(limiter && {
        process: (frame: VideoSample) => {
          frame.setEncodeOptions({ vp9: { quantizer: limiter.quantizer } });
          return frame;
        },
      }),
    },
    // The encoder gets this same object.
    onEncoderConfig: (config) => {
      if (hint) config.framerate = hint;
    },
    // Not counted as they're added, as changing the frame rate can repeat or drop some.
    onEncodedSample: () => limiter?.sent(),
    onEncodedPacket: ({ byteLength, timestamp, type }) => limiter?.encoded(byteLength, timestamp, type === 'key'),
  });
  return {
    source,
    add: (frame: VideoSample) => source.add(frame),
    close: () => source.close(),
  };
}

/**
 * Whether a file's frames have to be redrawn before encoding. Redrawn ones come out as full-range sRGB, which some players
 * show with the wrong contrast, so it's best avoided. Conversion decides in much the same way.
 */
export async function needsRedraw(codec: VideoCodec, { track, info }: Clip, recipe: Recipe): Promise<boolean> {
  const { source, orientation, output: size } = recipe;
  // Joining fits files of another size inside the frame first.
  if (info.width !== source.width || info.height !== source.height) return true;
  if (await track.canBeTransparent()) return true;
  if (orientation.rotation || orientation.mirrored || cropOption(recipe) || !info.squarePixels) return true;
  if ((await track.getRotation()) || (await track.getFlip())) return true;
  if ((await track.getCodedWidth()) !== size.width || (await track.getCodedHeight()) !== size.height) return true;

  // Encoders reject some pixel formats, such as HDR ones, so try a frame.
  const frame = await new VideoSampleSink(track).getSample(await track.getFirstTimestamp());
  if (!frame) return true;
  const encoder = frameEncoder(codec, recipe, false);
  const output = new Output({ format: outputFormat(recipe.container, true), target: new NullTarget() });
  output.addVideoTrack(encoder.source);
  try {
    await output.start();
    await encoder.add(frame);
    await output.finalize();
    return false;
  } catch {
    await output.cancel().catch(() => {});
    return true;
  } finally {
    frame.close();
  }
}

/** Keeps what the file says about itself, such as its title. */
export async function copyTags(input: Input, output: Output, format: OutputFormat) {
  const { creationTime: _, raw, ...tags } = await input.getMetadataTags();
  // Raw tags only make sense in the format they came from.
  const sameFormat = (await input.getFormat()).mimeType === format.mimeType;
  output.setMetadataTags(sameFormat ? { ...tags, raw } : tags);
}

/**
 * The same, frame by frame, for settings that Conversion can't pass on. It only does the sound here, which it copies as it
 * is when it can.
 */
async function exportFrames(codec: VideoCodec, { clips, recipe, destination, signal, onProgress }: FramesRequest): Promise<string[]> {
  const { parts, frameRate, container, removeSound } = recipe;
  const { input, track, info } = clips[0]!;
  const format = outputFormat(container, destination.streaming);
  const output = new Output({ format, target: destination.target });

  await copyTags(input, output, format);

  const encoder = frameEncoder(codec, recipe, await needsRedraw(codec, clips[0]!, recipe));
  output.addVideoTrack(encoder.source, { frameRate: frameRate ?? undefined });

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
