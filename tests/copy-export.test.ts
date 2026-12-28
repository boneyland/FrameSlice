import { ALL_FORMATS, BufferSource, BufferTarget, EncodedPacketSink, Input, type EncodedPacket, type InputTrack, type InputVideoTrack } from 'mediabunny';
import { describe, expect, it } from 'vitest';
import type { Container, Recipe } from '../src/core/ffmpeg-command';
import type { Cut } from '../src/core/parts';
import type { Clip } from '../src/media/clip';
import { copyFits, exportCopy, planCopy } from '../src/media/export/copy';

const FRAME = 1 / 25;

const clips = import.meta.glob<string>('./clips/*', { query: '?inline', import: 'default', eager: true });

async function open(bytes: Uint8Array) {
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
  return { input, track: (await input.getPrimaryVideoTrack())! };
}
const clip = async (name: string) => open(new Uint8Array(await (await fetch(clips[`./clips/${name}`]!)).arrayBuffer()));

async function packetsOf(track: InputTrack) {
  const packets: EncodedPacket[] = [];
  for await (const packet of new EncodedPacketSink(track).packets()) packets.push(packet);
  return packets;
}

async function copy(name: string, parts: Cut[] | null, options: { container?: Container; removeSound?: boolean; signal?: AbortSignal } = {}) {
  const { container = 'mp4', removeSound = false, signal = new AbortController().signal } = options;
  const source = await clip(name);
  const target = new BufferTarget();
  const progress: number[] = [];
  const warnings = await exportCopy({
    clips: [source as unknown as Clip],
    recipe: { parts, container, removeSound, copy: true } as Recipe,
    destination: { target, streaming: false, name: 'out', write: async () => {}, finish: async () => 0, discard: async () => {} },
    signal,
    onProgress: (fraction) => progress.push(fraction),
    onStatus() {},
  });
  const result = await open(new Uint8Array(target.buffer!));
  const sound = await result.input.getPrimaryAudioTrack();
  return { source, result, sound, progress, warnings, video: await packetsOf(result.track) };
}

const part = (start: number, end: number): Cut => ({ file: 0, start, end });
const planFor = async (name: string, parts: Cut[] | null) => {
  const { input, track } = await clip(name);
  return planCopy(track, await input.getPrimaryAudioTrack(), parts);
};
const last = <T>(list: T[]) => list.at(-1)!;

describe('planning a copy', () => {
  it('starts at the key frame before, and says how early that is', async () => {
    const plan = await planFor('bframes.mp4', [part(3.5, 5)]);
    expect(plan.parts[0]!.start).toBeCloseTo(2, 5);
    expect(plan.parts[0]!.end).toBeGreaterThanOrEqual(5 - 1e-6);
    expect(plan.parts[0]!.end).toBeLessThan(5 + 4 * FRAME);
    expect(plan.early).toBeCloseTo(1.5, 5);
    expect(plan.length).toBeCloseTo(plan.parts[0]!.end - 2, 5);
  });
  it('starts on time at a key frame', async () => {
    const plan = await planFor('bframes.mp4', [part(2, 5)]);
    expect(plan.parts[0]!.start).toBeCloseTo(2, 5);
    expect(plan.early).toBeCloseTo(0, 5);
  });
  it.each(['bframes.mp4', 'bframes.mkv'])('keeps all of %s', async (name) => {
    const plan = await planFor(name, null);
    expect(plan.early).toBe(0);
    expect(plan.length).toBeCloseTo(6, 1);
  });
  it('plays on rather than repeat footage, where a part would start before the end of the last', async () => {
    const plan = await planFor('bframes.mp4', [part(0, 3), part(3.5, 5)]);
    expect(plan.parts).toHaveLength(1);
    expect(plan.parts[0]!.start).toBeCloseTo(0, 5);
    expect(plan).toMatchObject({ early: 0, kept: expect.closeTo(0.5, 5) });
  });
  it('keeps the order of parts that share a key frame', async () => {
    const plan = await planFor('bframes.mp4', [part(3, 4), part(2.2, 2.8)]);
    expect(plan.parts).toHaveLength(2);
    expect(plan.parts[1]!.start).toBeCloseTo(2, 5);
    expect(plan.parts[1]!.end).toBeLessThan(3);
    expect(plan).toMatchObject({ early: expect.closeTo(1.2, 5), kept: 0 });
  });
  it('leaves out a key frame right at the end', async () => {
    const plan = await planFor('still.mp4', [part(0, 2)]);
    expect(plan.length).toBeCloseTo(2, 3);
    expect((await planFor('bframes.mp4', [part(0, 2)])).length).toBeCloseTo(2, 3);
  });
  it('adds up several parts', async () => {
    const plan = await planFor('bframes.mp4', [part(4.5, 5), part(0.3, 1)]);
    expect(plan.early).toBeCloseTo(0.8, 5);
  });
});

describe('copying', () => {
  it.each(['bframes.mp4', 'bframes.mkv'])('joins parts of %s without missing or repeated frames', async (name) => {
    const { video, sound, progress } = await copy(name, [part(4.1, 5), part(0.3, 1.5)]);
    const times = video.map(({ timestamp }) => timestamp).sort((a, b) => a - b);
    expect(times[0]).toBeCloseTo(0, 3);
    times.slice(1).forEach((time, i) => expect(Math.abs(time - times[i]! - FRAME)).toBeLessThan(0.0015));
    const heard = await packetsOf(sound!);
    const end = last(heard).timestamp + last(heard).duration;
    expect(Math.abs(end - last(times) - FRAME)).toBeLessThan(0.03);
    // No silence where the parts meet either.
    heard.slice(1).forEach(({ timestamp }, i) => expect(timestamp - heard[i]!.timestamp).toBeLessThan(0.04));
    expect(last(progress)).toBeGreaterThan(0.9);
    expect(Math.max(...progress)).toBeLessThanOrEqual(1);
  });
  it.each<[string, Cut[] | null, number]>([
    ['long-sound.mp4', null, 4],
    ['long-sound.mp4', [part(0, 3)], 3],
    ['late-picture.mkv', null, 4],
    ['late-picture.mkv', [part(0.5, 3)], 2.5],
    // The picture stands still from 2 to 6 seconds, which one says is a long frame, and the other a gap.
    ['still.mp4', [part(0, 3)], 3],
    ['still.mkv', [part(0, 3)], 3],
  ])('keeps the sound of %s where there is no new picture, for parts %j', async (name, parts, length) => {
    const { sound, result, video } = await copy(name, parts);
    const heard = await packetsOf(sound!);
    expect(heard[0]!.timestamp).toBeLessThan(0.03);
    expect(Math.abs(last(heard).timestamp + last(heard).duration - length)).toBeLessThan(0.05);
    expect(await result.input.computeDuration()).toBeLessThan(length + 0.05);
    if (name === 'late-picture.mkv') expect(video[0]!.timestamp).toBeCloseTo(parts ? 1 : 1.5, 1);
  });
  it.each([2.06, 2.26, 2.58])('joins parts where a long sound packet follows a short one, at %d', async (end) => {
    const { sound } = await copy('vorbis.webm', [part(2, end), part(0.4, 1.5)], { container: 'webm' });
    const times = (await packetsOf(sound!)).map(({ timestamp }) => timestamp);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
  it('joins parts of a file with hidden footage before its start', async () => {
    const { video, result } = await copy('hidden.mp4', [part(1, 2), part(0, 0.4)]);
    const { length } = await planFor('hidden.mp4', [part(1, 2), part(0, 0.4)]);
    expect(Math.abs((await result.input.computeDuration()) - length)).toBeLessThan(0.05);
    expect(video[0]!.type).toBe('key');
  });
  it('keeps the language and name of tracks', async () => {
    const { result, sound } = await copy('vorbis.webm', null, { container: 'webm' });
    expect([await sound!.getLanguageCode(), await sound!.getName()]).toEqual(['fra', 'Commentaire']);
    expect(await result.track.getLanguageCode()).toBe('jpn');
  });
  it('leaves the compressed video as it is', async () => {
    const { source, video } = await copy('bframes.mp4', null);
    const original = await packetsOf(source.track);
    expect(video.length).toBe(original.length);
    video.forEach(({ data }, i) => expect(data).toEqual(original[i]!.data));
  });
  it('keeps video from a phone the right way up', async () => {
    const { source, result } = await copy('turned.mp4', [part(1, 3)]);
    const rotation = await source.track.getRotation();
    expect(rotation).not.toBe(0);
    expect(await result.track.getRotation()).toBe(rotation);
  });
  it('copies WebM', async () => {
    const { video, sound } = await copy('vp9.webm', [part(1, 3)], { container: 'webm' });
    expect(video[0]!.type).toBe('key');
    expect(sound).not.toBeNull();
  });
  it('leaves out sound when asked to', async () => {
    expect((await copy('bframes.mp4', null, { removeSound: true })).sound).toBeNull();
  });
  it('stops when cancelled', async () => {
    await expect(copy('bframes.mp4', null, { signal: AbortSignal.abort() })).rejects.toThrow();
  });
});

describe('what fits', () => {
  it.each([
    ['bframes.mp4', 'yes', 'picture'],
    ['turned.mp4', 'yes', 'picture'],
  ])('%s', async (name, mp4, webm) => {
    const { input, track } = await clip(name);
    expect(await copyFits(input, track)).toEqual({ mp4, webm });
  });
  it('keeps VP8 and Vorbis out of MP4, where hardly anything plays them', async () => {
    const input = { getPrimaryAudioTrack: async () => ({ getCodec: async () => 'vorbis' }) } as unknown as Input;
    const track = (codec: string) =>
      ({ getCodec: async () => codec, canBeTransparent: async () => false, getRotation: async () => 0, getFlip: async () => false }) as unknown as InputVideoTrack;
    expect(await copyFits(input, track('vp8'))).toEqual({ mp4: 'picture', webm: 'yes' });
    expect(await copyFits(input, track('vp9'))).toEqual({ mp4: 'sound', webm: 'yes' });
  });
  it.each(['pcm-s16', 'pcm-f32be', 'ulaw'])('keeps uncompressed sound (%s) out of MP4, which many players play without it', async (codec) => {
    const input = { getPrimaryAudioTrack: async () => ({ getCodec: async () => codec }) } as unknown as Input;
    const { track } = await clip('bframes.mp4');
    expect(await copyFits(input, track)).toMatchObject({ mp4: 'sound' });
  });
  it('takes VP9 as WebM', async () => {
    const { input, track } = await clip('vp9.webm');
    expect(await copyFits(input, track)).toMatchObject({ webm: 'yes' });
  });
});
