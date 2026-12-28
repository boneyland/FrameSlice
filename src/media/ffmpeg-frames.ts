import { pictureOf, seekMode } from '../core/ffmpeg-command';
import type { Size } from '../core/geometry';
import type { Clip } from './clip';
import { loadFfmpeg, mountInputs } from './export/ffmpeg';

/** In seconds. File formats round when frames start, some to a millisecond. */
const ROUNDING = 0.004;

type Reader = (args: string[]) => Promise<HTMLCanvasElement | null>;

/** Starts FFmpeg on a file. `read` gets a frame at the given size, and `stop` must be called in the end. */
async function openReader(
  clip: Clip,
  { width, height }: Size,
  signal: AbortSignal,
  onStatus: (text: string) => void,
): Promise<{ read: Reader; stop: () => void }> {
  const ffmpeg = await loadFfmpeg(signal, onStatus);
  const end = () => ffmpeg.terminate();
  signal.addEventListener('abort', end, { once: true });
  const stop = () => {
    signal.removeEventListener('abort', end);
    // Also gives back all the memory it used.
    end();
  };
  try {
    signal.throwIfAborted();
    const [input] = (await mountInputs(ffmpeg, [clip.file])) as [string];
    const output = '/frame.rgba';
    const read: Reader = async (seek) => {
      // Pixels as they are, which needs no decoding here. With -update, a later frame replaces the one before.
      const code = await ffmpeg.exec([
        ...seekMode(clip.info),
        ...seek,
        ...['-i', input, '-map', pictureOf(clip.info), '-vf', `scale=${width}:${height}`],
        ...['-c:v', 'rawvideo', '-pix_fmt', 'rgba', '-f', 'image2', '-update', '1'],
        ...(seek.includes('-t') ? [] : ['-frames:v', '1']),
        output,
      ]);
      signal.throwIfAborted();
      if (code !== 0) return null;
      // Without a frame there is no file either.
      const pixels = (await ffmpeg.readFile(output).catch(() => null)) as Uint8Array<ArrayBuffer> | null;
      signal.throwIfAborted();
      if (pixels?.length !== width * height * 4) return null;
      await ffmpeg.deleteFile(output);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('the browser is out of memory.');
      context.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.length), width, height), 0, 0);
      return canvas;
    };
    return { read, stop };
  } catch (error) {
    stop();
    throw error;
  }
}

/** Stills at the given times, yielded as they become ready. null where there is no frame. */
export async function* readStills(
  clip: Clip,
  times: number[],
  height: number,
  signal: AbortSignal,
  onStatus: (text: string) => void,
): AsyncGenerator<HTMLCanvasElement | null> {
  const width = Math.max(1, Math.round((height * clip.info.width) / clip.info.height));
  const { read, stop } = await openReader(clip, { width, height }, signal, onStatus);
  try {
    for (const time of times) yield await read(['-ss', time.toFixed(3)]);
  } finally {
    stop();
  }
}

/** The frame that a player shows at the given time, at full size. `start` is when that frame starts, if known. */
export async function readFrame(
  clip: Clip,
  time: number,
  start: number | null,
  signal: AbortSignal,
  onStatus: (text: string) => void,
): Promise<HTMLCanvasElement> {
  const { read, stop } = await openReader(clip, clip.info, signal, onStatus);
  onStatus('Reading the frame…');
  try {
    if (start !== null) {
      const frame = await read(['-ss', Math.max(0, start - ROUNDING).toFixed(6)]);
      if (frame) return frame;
    }
    // It's the last one to start by then. That is a moment ago, or longer where frames are missing.
    for (const before of [1.5 / clip.info.frameRate, 1, 10]) {
      const from = Math.max(0, time - before);
      const frame = await read(['-ss', from.toFixed(6), '-t', (time - from + 0.00001).toFixed(6)]);
      if (frame) return frame;
    }
  } finally {
    stop();
  }
  throw new Error('FFmpeg found no picture there.');
}
