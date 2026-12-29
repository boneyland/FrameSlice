import { expect, it } from 'vitest';
import { openClip } from '../src/media/clip';

const clips = import.meta.glob<string>('./clips/*', { query: '?inline', import: 'default', eager: true });

async function open(name: string) {
  const clip = await openClip(new File([await (await fetch(clips[`./clips/${name}`]!)).blob()], name));
  clip.dispose();
  return clip.info;
}

it('goes by the numbers in MPEG-TS files, where it may not know every track', async () => {
  // Its first video track is MPEG-2, which Mediabunny leaves out. FFmpeg calls the others 0x101 and 0x102.
  expect(await open('two-pictures.m2t')).toMatchObject({ width: 96, videoStream: 'i:257', audioStream: 'i:258', lacksIndex: true });
});
it('notes which tracks it uses, counted among those of their kind', async () => {
  // Of its two of each, the second ones are to be played.
  expect(await open('two-tracks.mkv')).toMatchObject({ width: 96, videoStream: 'V:1', audioStream: 'a:1' });
  expect(await open('bframes.mp4')).toMatchObject({ videoStream: 'V:0', audioStream: 'a:0' });
});
it('notes which files are fragmented', async () => {
  expect(await open('fragmented.mp4')).toMatchObject({ fragmented: true });
  // The box that tells comes at the end of this one, after all of the footage.
  expect(await open('bframes.mp4')).toMatchObject({ fragmented: false });
  expect(await open('bframes.mkv')).toMatchObject({ fragmented: false });
});
