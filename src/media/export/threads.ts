import { openInputs, type Recipe } from '../../core/ffmpeg-command';

const MAX_THREADS = 8;
/** Every input takes several of the threaded build's fixed supply. It copes with 16, but not with 30. */
const MAX_THREADED_INPUTS = 12;

/** Threads FFmpeg may use here. Browsers only allow shared memory on cross-origin isolated pages; see the README. */
export function threadCount(recipe?: Recipe): number {
  if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') return 1;
  if (recipe && openInputs(recipe) > MAX_THREADED_INPUTS) return 1;
  return Math.min(navigator.hardwareConcurrency || 1, MAX_THREADS);
}
