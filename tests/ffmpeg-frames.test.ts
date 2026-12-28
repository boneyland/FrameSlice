import { beforeEach, expect, it, vi } from 'vitest';
import type { Clip } from '../src/media/clip';
import { readFrame, readStills } from '../src/media/ffmpeg-frames';

const exec = vi.fn(async (_args: string[]) => 1);
vi.mock('../src/media/export/ffmpeg', () => ({
  loadFfmpeg: async () => ({ exec, terminate() {} }),
  mountInputs: async () => ['in'],
}));
beforeEach(() => exec.mockClear());

const clip = (info: object) => ({ info: { width: 64, height: 48, frameRate: 25, ...info } }) as Clip;
const { signal } = new AbortController();
const commands = () => exec.mock.calls.map(([args]) => args.join(' '));

/** Both ways of reading frames. No frame is ever found, so every way of looking for one is tried. */
async function read(info: object) {
  for await (const _ of readStills(clip(info), [5], 48, signal, () => {}));
  await expect(readFrame(clip(info), 5, 4.98, signal, () => {})).rejects.toThrow('no picture');
}

it('goes by the times in files that don’t start at zero', async () => {
  await read({ startTime: 3 });
  expect(commands()).toHaveLength(5);
  for (const command of commands()) expect(command).toMatch(/^-seek_timestamp 1 -ss /);
});

it('counts from zero otherwise', async () => {
  for (const startTime of [undefined, 0, -1.5]) await read({ startTime });
  for (const command of commands()) expect(command).toMatch(/^-ss .* -map 0:V:0 /);
});

it('reads the track that the app uses', async () => {
  await read({ videoStream: 'V:1' });
  for (const command of commands()) expect(command).toContain(' -map 0:V:1 ');
});
