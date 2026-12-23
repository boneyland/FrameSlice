import {
  Conversion,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
  type DiscardedTrack,
  type VideoCodec,
} from 'mediabunny';
import type { Container, Recipe } from '../../core/ffmpeg-command';
import { ExportError, type RunExport } from './types';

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
  return getFirstEncodableVideoCodec(outputFormat(container, false).getSupportedVideoCodecs(), { ...output, quality: new Quality(quality) });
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
      quality: new Quality(quality),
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
  if (removeSound) return [];
  return lost.filter(({ track }) => track.type === 'audio').map(({ reason }) => lostAudioWarning(reason));
};

export function lostAudioWarning(reason: DiscardedTrack['reason']): string {
  const cause =
    reason === 'no_encodable_target_codec'
      ? 'your browser can’t encode audio for this format'
      : 'your browser can’t decode this file’s audio';
  return `Saved without sound: ${cause}. The FFmpeg command will keep it.`;
}
