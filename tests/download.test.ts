import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { download } from '../src/media/export/download';
import { ExportError } from '../src/media/export/types';

let body: ReadableStreamDefaultController<Uint8Array>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', async (_: string, { signal }: RequestInit) => {
    const stream = new ReadableStream<Uint8Array>({ start: (controller) => void (body = controller) });
    signal!.addEventListener('abort', () => body.error(new DOMException('Aborted', 'AbortError')));
    return new Response(stream);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const start = (signal = new AbortController().signal) => {
  const seen: number[] = [];
  const result = download('/x.wasm', 'application/wasm', signal, (received) => seen.push(received));
  const settled = result.then(() => 'done', (error: unknown) => error);
  return { seen, result, settled };
};

it('reports how much has arrived, and returns all of it', async () => {
  const { seen, result } = start();
  await vi.advanceTimersByTimeAsync(0);
  body.enqueue(new Uint8Array([1, 2, 3]));
  await vi.advanceTimersByTimeAsync(0);
  body.enqueue(new Uint8Array([4]));
  body.close();
  const blob = await result;
  expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([1, 2, 3, 4]);
  expect(blob.type).toBe('application/wasm');
  expect(seen).toEqual([0, 3, 4]);
});

it('gives up once nothing has arrived for 30 seconds, however long it took before', async () => {
  const { settled } = start();
  for (let i = 0; i < 3; i++) {
    await vi.advanceTimersByTimeAsync(29_000);
    body.enqueue(new Uint8Array([i]));
  }
  await vi.advanceTimersByTimeAsync(29_000);
  expect(await Promise.race([settled, 'waiting'])).toBe('waiting');
  await vi.advanceTimersByTimeAsync(1_000);
  const error = await settled;
  expect(error).toBeInstanceOf(ExportError);
  expect((error as Error).message).toContain('30 seconds');
});

it('gives up when there is no answer at all', async () => {
  vi.stubGlobal('fetch', (_: string, { signal }: RequestInit) =>
    new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))),
  );
  const { settled } = start();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(await settled).toBeInstanceOf(ExportError);
});

it('stops when cancelled', async () => {
  const job = new AbortController();
  const { settled } = start(job.signal);
  await vi.advanceTimersByTimeAsync(0);
  job.abort();
  expect(await settled).toBe(job.signal.reason);
  expect(vi.getTimerCount()).toBe(0);
});
