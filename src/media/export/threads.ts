const MAX_THREADS = 8;

/** Threads FFmpeg may use here. Browsers only allow shared memory on cross-origin isolated pages; see the README. */
export function threadCount(): number {
  if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') return 1;
  return Math.min(navigator.hardwareConcurrency || 1, MAX_THREADS);
}
