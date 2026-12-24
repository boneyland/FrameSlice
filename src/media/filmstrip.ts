import { CanvasSink } from 'mediabunny';
import type { Clip } from './clip';
import { canCopyFrame } from './copyable';

/** The middles of `count` equal stretches. */
export const evenTimes = (duration: number, count: number) => Array.from({ length: count }, (_, i) => ((i + 0.5) / count) * duration);

/** Stills for the timeline at the given times, in ascending order, yielded as they become ready. null where there is no frame, or none that can be copied. */
export function filmstrip(clip: Clip, times: number[], height: number, signal: AbortSignal): AsyncGenerator<HTMLCanvasElement | null> {
  return clip.decodable ? decoded(clip, times, height) : captured(clip, times, height, signal);
}

async function* decoded(clip: Clip, times: number[], height: number) {
  const sink = new CanvasSink(clip.track, { height });
  const first = await clip.track.getFirstTimestamp();
  for await (const still of sink.canvasesAtTimestamps(times.map((time) => Math.max(first, time)))) {
    yield still && (still.canvas as HTMLCanvasElement);
  }
}

/** Without WebCodecs: steps a hidden player through the clip and copies each frame. */
async function* captured(clip: Clip, times: number[], height: number, signal: AbortSignal) {
  const video = document.createElement('video');
  const url = URL.createObjectURL(clip.file);
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await once(video, 'loadeddata', signal);
    for (const time of times) {
      const seeked = once(video, 'seeked', signal);
      video.currentTime = time;
      await seeked;
      if (!canCopyFrame(video)) {
        yield null;
        continue;
      }
      const canvas = document.createElement('canvas');
      canvas.height = height;
      canvas.width = Math.max(1, Math.round((height * clip.info.width) / clip.info.height));
      canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
      yield canvas;
    }
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

function once(video: HTMLVideoElement, type: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    video.addEventListener(type, () => resolve(), { once: true });
    video.addEventListener('error', () => reject(video.error), { once: true });
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}
