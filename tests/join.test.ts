import { EncodedVideoPacketSource, NullTarget, Output, type Input, type MetadataTags } from 'mediabunny';
import { expect, it, vi } from 'vitest';
import type { Container, Recipe } from '../src/core/ffmpeg-command';
import type { Clip } from '../src/media/clip';
import { joinWithWebCodecs } from '../src/media/export/join';
import type { ExportRequest } from '../src/media/export/types';

// There are no encoders here, but the tags are set before any are needed.
vi.mock('../src/media/export/webcodecs', async (original) => ({
  ...(await original<object>()),
  pickCodec: async () => 'vp9',
  needsRedraw: async () => false,
  frameEncoder: () => ({ source: new EncodedVideoPacketSource('vp9') }),
}));

it.each<[Container, MetadataTags]>([
  ['webm', { title: 'Title', raw: { MAKER: 'me' } }],
  // Raw tags would mean nothing there.
  ['mp4', { title: 'Title' }],
])('keeps what a WebM file says about itself, as %s', async (container, tags) => {
  const input = {
    getMetadataTags: async () => ({ title: 'Title', creationTime: new Date(), raw: { MAKER: 'me' } }),
    getFormat: async () => ({ mimeType: 'video/webm' }),
  } as unknown as Input;
  const set = vi.spyOn(Output.prototype, 'setMetadataTags');
  const request = {
    clips: [{ input, info: {} } as Clip],
    recipe: { parts: [{ file: 0, start: 0, end: 1 }], container, removeSound: true } as unknown as Recipe,
    destination: { target: new NullTarget(), streaming: false },
    signal: AbortSignal.abort(),
  } as unknown as ExportRequest;
  await expect(joinWithWebCodecs(request)).rejects.toThrow();
  expect(set.mock.lastCall).toEqual([tags]);
});
