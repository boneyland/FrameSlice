import { expect, it } from 'vitest';
import { inBackground, urgently } from '../src/media/priority';

const forever = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
const tick = () => new Promise((resolve) => setTimeout(resolve));

it('stops background work for something urgent, and calls it again afterwards', async () => {
  const { signal } = new AbortController();
  let calls = 0;
  const result = inBackground(async (stop) => (++calls === 1 ? forever(stop) : 'done'), signal);
  let finish = () => {};
  const export_ = urgently(() => new Promise<void>((resolve) => (finish = resolve)));
  await tick();
  expect(calls).toBe(1);
  finish();
  await export_;
  expect(await result).toBe('done');
  expect(calls).toBe(2);
});

it('waits for all urgent work, even when some of it fails', async () => {
  let started = false;
  let finish = () => {};
  const failing = urgently(() => Promise.reject(new Error('no')));
  const other = urgently(() => new Promise<void>((resolve) => (finish = resolve)));
  const result = inBackground(async () => void (started = true), new AbortController().signal);
  await expect(failing).rejects.toThrow('no');
  await tick();
  expect(started).toBe(false);
  finish();
  await Promise.all([other, result]);
  expect(started).toBe(true);
});

it('ends when cancelled, while running and while waiting', async () => {
  const running = new AbortController();
  const first = inBackground(forever, running.signal);
  running.abort(new Error('cancelled'));
  await expect(first).rejects.toThrow('cancelled');

  let finish = () => {};
  const urgentWork = urgently(() => new Promise<void>((resolve) => (finish = resolve)));
  const waiting = new AbortController();
  const second = inBackground(async () => 'never', waiting.signal);
  await tick();
  waiting.abort(new Error('cancelled'));
  await expect(second).rejects.toThrow('cancelled');
  finish();
  await urgentWork;
});

it('passes on errors of its own', async () => {
  await expect(inBackground(() => Promise.reject(new Error('broken')), new AbortController().signal)).rejects.toThrow('broken');
});
