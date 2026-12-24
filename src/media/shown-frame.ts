/** When the frame that each video is showing starts, in seconds. */
const starts = new WeakMap<HTMLVideoElement, number>();

/** Keeps track of which frame a video shows. Its clock alone doesn't tell, as steps land right between two frames. */
export function watchFrames(video: HTMLVideoElement) {
  // Older browsers don't have it.
  if (!('requestVideoFrameCallback' in video)) return;
  const note = (_: number, { mediaTime }: { mediaTime: number }) => {
    starts.set(video, mediaTime);
    video.requestVideoFrameCallback(note);
  };
  video.requestVideoFrameCallback(note);
  video.addEventListener('seeking', () => starts.delete(video));
}

/** null while it isn't known, such as during a seek. */
export const shownFrame = (video: HTMLVideoElement): number | null => (video.seeking ? null : (starts.get(video) ?? null));
