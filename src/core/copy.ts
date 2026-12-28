import type { Container, CopyFit, Recipe } from './ffmpeg-command';
import { toEven } from './resize';

const names: Record<Container, string> = { mp4: 'MP4', webm: 'WebM', webp: 'WebP' };

const misfits: Record<Exclude<CopyFit, 'yes'>, string> = {
  picture: 'can’t hold this file’s video as it is.',
  sound: 'can’t hold this file’s sound as it is.',
  rotation: 'can’t store which way up this file’s video goes.',
};

/** Why a file's compressed video can't be copied into the result as it is, or null when it can. */
export function copyBlocker({ source, inputs, orientation, crop, output, frameRate, container, removeSound }: Recipe): string | null {
  if (container === 'webp') return 'Not available for WebP animations.';
  if (inputs.length > 1) return 'Not available when joining files.';
  if (orientation.rotation || orientation.mirrored) return 'Not available with a turn or flip.';
  if (crop.width < source.width || crop.height < source.height) return 'Not available with a crop.';
  // Exports round odd sizes, which is no choice of the user's.
  if (output.width !== toEven(source.width) || output.height !== toEven(source.height)) return 'Not available with a new size.';
  if (frameRate !== null) return 'Not available with a new frame rate.';
  const fit = inputs[0]!.copies?.[container] ?? 'picture';
  if (fit === 'yes' || (fit === 'sound' && removeSound)) return null;
  return `${names[container]} ${misfits[fit]}`;
}
