import { expect, it } from 'vitest';
import { openClip } from '../src/media/clip';

const clips = import.meta.glob<string>('./clips/*', { query: '?inline', import: 'default', eager: true });

async function open(name: string) {
  const clip = await openClip(new File([await (await fetch(clips[`./clips/${name}`]!)).blob()], name));
  clip.dispose();
  return clip.info;
}

it('notes which tracks it uses, counted among those of their kind', async () => {
  // Of its two of each, the second ones are to be played.
  expect(await open('two-tracks.mkv')).toMatchObject({ width: 96, videoTrack: 1, audioTrack: 1 });
  expect(await open('bframes.mp4')).toMatchObject({ videoTrack: 0, audioTrack: 0 });
});
