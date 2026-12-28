import type { Container, CopyFit, Recipe } from './ffmpeg-command';
import { outputSize } from './resize';

const names: Record<Container, string> = { mp4: 'MP4', webm: 'WebM', webp: 'WebP' };

const misfits: Record<Exclude<CopyFit, 'yes'>, string> = {
  picture: 'can’t hold this file’s video as it is.',
  sound: 'can’t hold this file’s sound as it is.',
  rotation: 'can’t store which way up this file’s video goes.',
};

/** Why a file's compressed video can't be copied into the result as it is, or null when it can. */
export function copyBlocker(recipe: Recipe): string | null {
  const { source, inputs, orientation, crop, output, frameRate, container, removeSound } = recipe;
  if (container === 'webp') return 'Not available for WebP animations.';
  if (inputs.length > 1) return 'Not available when joining files.';
  const [input] = inputs;
  // The first video opened sets the frame, even after it has been removed.
  if (input!.width !== source.width || input!.height !== source.height) return 'Not available when the frame size comes from another video.';
  if (orientation.rotation || orientation.mirrored) return 'Not available with a turn or flip.';
  if (crop.width < source.width || crop.height < source.height) return 'Not available with a crop.';
  // Exports round odd sizes and shrink huge ones, which is no choice of the user's.
  const untouched = outputSize(source, { mode: 'crop' });
  if (output.width !== untouched.width || output.height !== untouched.height) return 'Not available with a new size.';
  if (frameRate !== null) return 'Not available with a new frame rate.';
  const fit = input!.copies?.[container] ?? 'picture';
  if (fit === 'yes' || (fit === 'sound' && removeSound)) return null;
  return `${names[container]} ${misfits[fit]}`;
}
