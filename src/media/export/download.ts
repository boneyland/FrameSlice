import { ExportError } from './types';

/** How long, in milliseconds, a download may go without anything arriving. */
const PATIENCE = 30_000;

/**
 * Downloads a file, giving up once nothing more arrives. `onProgress` gets the bytes so far, after unpacking. The host
 * can't be asked how many there will be, as it gives the packed size.
 */
export async function download(
  url: string,
  type: string,
  signal: AbortSignal,
  onProgress: (received: number) => void,
): Promise<Blob> {
  const stalled = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const seconds = PATIENCE / 1000;
      stalled.abort(new ExportError(`Couldn’t load FFmpeg, as nothing has arrived for ${seconds} seconds. Check your connection and try again.`));
    }, PATIENCE);
  };
  wait();
  try {
    const response = await fetch(url, { signal: AbortSignal.any([signal, stalled.signal]) });
    if (!response.ok || !response.body) throw new Error(`${url} gave status ${response.status}`);
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let received = 0;
    onProgress(received);
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new Blob(chunks, { type });
      wait();
      chunks.push(value);
      received += value.length;
      onProgress(received);
    }
  } catch (error) {
    // Browsers differ in what they throw when stopped.
    signal.throwIfAborted();
    stalled.signal.throwIfAborted();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
