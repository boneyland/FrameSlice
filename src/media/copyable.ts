/** Videos with a frame that could be copied. Those stay that way, so they needn't be checked again. */
const known = new WeakSet<HTMLVideoElement>();

/**
 * Whether the frame that a video is showing can be drawn onto a canvas. Firefox for Android plays videos that the
 * phone's own chip decodes, but draws them as nothing, without an error (Mozilla's bug 1526207). A frame that is fully
 * transparent looks the same.
 */
export function canCopyFrame(video: HTMLVideoElement): boolean {
  if (known.has(video)) return true;
  const side = 8;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(video, 0, 0, side, side);
  const { data } = context.getImageData(0, 0, side, side);
  const drawn = data.some((value, i) => i % 4 === 3 && value > 0);
  if (drawn) known.add(video);
  return drawn;
}
