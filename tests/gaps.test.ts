import { ALL_FORMATS, BufferSource, Input } from 'mediabunny';
import { expect, it } from 'vitest';
import type { Recipe } from '../src/core/ffmpeg-command';
import { fillGaps } from '../src/media/export/gaps';

const clips = import.meta.glob<string>('./clips/*', { query: '?inline', import: 'default', eager: true });

async function fills(name: string, cuts: [number, number][], change: Partial<Recipe> = {}) {
  const bytes = await (await fetch(clips[`./clips/${name}`]!)).arrayBuffer();
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
  const track = (await input.getPrimaryVideoTrack())!;
  const parts = cuts.map(([start, end]) => ({ file: 0, start, end }));
  const filled = await fillGaps([track], { parts, copy: false, ...change } as Recipe);
  input.dispose();
  return filled.parts!.map(({ fill }) => fill);
}

// It moves for the first second of every four, at 25 fps, and has no frames in between.
it('opens at the frame that is showing, where the picture stands still', async () => {
  const [within, into] = await fills('gaps.mp4', [[2, 3.5], [2, 5]]);
  expect(within!.from).toBeCloseTo(0.96, 2);
  expect(into!.from).toBeCloseTo(0.96, 2);
  // Not the average, which would lose most of the movement.
  expect(into!.frameRate).toBeCloseTo(25, 1);
  // Any moment of a still can be told apart well enough.
  expect(within!.frameRate).toBeGreaterThanOrEqual(10);
});
it('holds the last frame when a part ends in a still', async () => {
  const [fill] = await fills('gaps.mp4', [[4.2, 6]]);
  expect(fill).toEqual({ from: 4.2, frameRate: 25 });
});
it('leaves parts alone where frames come steadily, or that start with one', async () => {
  expect(await fills('gaps.mp4', [[0.21, 0.8], [4, 4.96], [4.01, 4.96]])).toEqual([undefined, undefined, undefined]);
  expect(await fills('bframes.mp4', [[0.21, 0.8], [0.5, 1]])).toEqual([undefined, undefined]);
  expect(await fills('bframes.mkv', [[0.21, 0.8], [0.5, 1]])).toEqual([undefined, undefined]);
});
it('doesn’t hold a picture that has ended', async () => {
  // Its sound runs on.
  expect(await fills('long-sound.mp4', [[2.5, 2.9]])).toEqual([undefined]);
});
it('has nothing to do for copies', async () => {
  expect(await fills('gaps.mp4', [[2, 3.5]], { copy: true })).toEqual([undefined]);
});
