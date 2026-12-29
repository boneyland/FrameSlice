import { FFmpeg } from '@ffmpeg/ffmpeg';
import singleCore from '@ffmpeg/core?url';
import singleWasm from '@ffmpeg/core/wasm?url';
import threadedCore from '@ffmpeg/core-mt?url';
import threadedWasm from '@ffmpeg/core-mt/wasm?url';
import { ffmpegArgs } from '../../core/ffmpeg-command';
import { loadingLabel } from '../../core/labels';
import { totalLength } from '../../core/parts';
import { download } from './download';
import { fillGaps } from './gaps';
import { threadCount } from './threads';
import { ExportError, type RunExport } from './types';

/** In bytes, from vite.config.ts. */
declare const __ENGINE_SIZES__: { single: number; threaded: number };

const CHUNK = 4 * 1024 * 1024;

/** How much there is to download, in bytes. */
export const engineSize = () => (threadCount() > 1 ? __ENGINE_SIZES__.threaded : __ENGINE_SIZES__.single);

/** Whether the service worker has kept it from an earlier use. */
export async function isEngineSaved(): Promise<boolean> {
  // Only secure pages have it.
  if (!('caches' in globalThis)) return false;
  const url = threadCount() > 1 ? threadedWasm : singleWasm;
  return (await caches.match(new URL(url, document.baseURI).href).catch(() => undefined)) !== undefined;
}

/** Exports on the CPU with FFmpeg compiled to WebAssembly, for browsers without usable codecs of their own. */
export const exportWithFfmpeg: RunExport = async ({ clips, recipe, destination, signal, onProgress, onStatus }) => {
  const ffmpeg = await loadFfmpeg(signal, onStatus, threadCount(recipe));
  const stop = () => ffmpeg.terminate();
  signal.addEventListener('abort', stop, { once: true });

  const length = recipe.parts ? totalLength(recipe.parts) : clips[0]!.info.duration;
  const report = (seconds: number) => onProgress(Math.min(Math.max(seconds / length, 0), 1) || 0);
  const animation = recipe.container === 'webp';
  const log: string[] = [];
  ffmpeg.on('log', ({ message }) => {
    // Animations are only written at the end, so their progress comes from the frames going in.
    if (animation && message.includes('showinfo')) {
      const time = /pts_time:([\d.]+)/.exec(message)?.[1];
      if (time) report(Number(time));
      return;
    }
    log.push(message);
    if (log.length > 40) log.shift();
  });
  // "time" is how much output has been written, in microseconds.
  if (!animation) ffmpeg.on('progress', ({ time }) => report(time / 1e6));

  try {
    signal.throwIfAborted();
    const inputs = await mountInputs(ffmpeg, clips.map(({ file }) => file));
    const filled = await fillGaps(clips.map(({ track }) => track), recipe);
    signal.throwIfAborted();
    const output = `/out.${recipe.container}`;
    const code = await ffmpeg.exec(ffmpegArgs(filled, inputs, output, 'fast'));
    if (code !== 0) throw new ExportError(explain(log));

    const file = await ffmpeg.open(output, 'r');
    for (let position = 0; ; ) {
      const bytes = await ffmpeg.read(file, CHUNK, position);
      if (bytes.length === 0) break;
      await destination.write(bytes);
      position += bytes.length;
    }
    return [];
  } catch (error) {
    if (signal.aborted || error instanceof ExportError) throw error;
    console.error(log.join('\n'));
    throw new ExportError(explain([...log, String(error)]));
  } finally {
    signal.removeEventListener('abort', stop);
    // Also gives back all the memory it used.
    ffmpeg.terminate();
  }
};

/** Gives FFmpeg the files, read from disk as needed rather than copied into memory. Returns their paths. */
export async function mountInputs(ffmpeg: FFmpeg, files: File[]): Promise<string[]> {
  const blobs = files.map((data, i) => ({ name: `video${i}`, data }));
  await ffmpeg.createDir('/in');
  await ffmpeg.mount('WORKERFS' as never, { blobs }, '/in');
  return blobs.map(({ name }) => `/in/${name}`);
}

/** `onStatus` gets how much has loaded, for showing to the user. */
export async function loadFfmpeg(
  signal: AbortSignal,
  onStatus: (text: string) => void,
  threads = threadCount(),
): Promise<FFmpeg> {
  if (threads > 1) {
    try {
      return await start({ coreURL: threadedCore, wasmURL: threadedWasm, size: __ENGINE_SIZES__.threaded, threads }, signal, onStatus);
    } catch (error) {
      signal.throwIfAborted();
      // On a connection that stalls, the other build wouldn't arrive either.
      if (error instanceof ExportError) throw error;
      console.warn('Multi-threaded FFmpeg did not start; using one thread instead', error);
    }
  }
  try {
    return await start({ coreURL: singleCore, wasmURL: singleWasm, size: __ENGINE_SIZES__.single }, signal, onStatus);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ExportError) throw error;
    console.error(error);
    throw new ExportError('Couldn’t load FFmpeg. Check your connection and try again.');
  }
}

async function start(
  { size, ...config }: { coreURL: string; wasmURL: string; size: number; threads?: number },
  signal: AbortSignal,
  onStatus: (text: string) => void,
) {
  signal.throwIfAborted();
  // Not by FFmpeg itself, which doesn't say how far it has got and would wait for ever.
  const wasm = await download(config.wasmURL, 'application/wasm', signal, (received) => onStatus(loadingLabel(received, size)));
  onStatus('Starting FFmpeg…');
  // Its small script too: left to the worker, a stalled one would hang here with no time limit.
  const core = await download(new URL(config.coreURL, document.baseURI).href, 'text/javascript', signal, () => {});
  const coreURL = URL.createObjectURL(core);
  const wasmURL = URL.createObjectURL(wasm);
  const ffmpeg = new FFmpeg();
  const stop = () => ffmpeg.terminate();
  signal.addEventListener('abort', stop, { once: true });
  try {
    // All of FFmpeg's threads have started from coreURL by the time load() returns, so it can be revoked after.
    await ffmpeg.load({ ...config, coreURL, wasmURL });
    return ffmpeg;
  } catch (error) {
    ffmpeg.terminate();
    throw error;
  } finally {
    URL.revokeObjectURL(coreURL);
    URL.revokeObjectURL(wasmURL);
    signal.removeEventListener('abort', stop);
  }
}

function explain(log: string[]): string {
  const text = log.join('\n');
  if (/out of memory|cannot allocate|memory access|allocation failed|OOM/i.test(text)) {
    return 'The browser ran out of memory. Try a shorter clip or smaller size, or run the FFmpeg command instead.';
  }
  const reason = log.filter((line) => /error|invalid|failed|unknown/i.test(line)).pop();
  return `FFmpeg couldn’t convert this video${reason ? ` (${reason.trim()})` : ''}.`;
}
