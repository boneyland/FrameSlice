import { ALL_FORMATS, BufferSource, BufferTarget, CustomSource, EncodedAudioPacketSource, EncodedPacketSink, EncodedVideoPacketSource, Input, MkvOutputFormat, Output, type EncodedPacket, type InputTrack, type InputVideoTrack } from 'mediabunny';
import { describe, expect, it } from 'vitest';
import type { Container, Recipe } from '../src/core/ffmpeg-command';
import type { Cut } from '../src/core/parts';
import type { Clip } from '../src/media/clip';
import { commandParts, copyFits, copySize, exportCopy, planCopy } from '../src/media/export/copy';
import { urgently } from '../src/media/priority';

const FRAME = 1 / 25;

const clips = import.meta.glob<string>('./clips/*', { query: '?inline', import: 'default', eager: true });

async function open(bytes: Uint8Array) {
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
  return { input, track: (await input.getPrimaryVideoTrack())! };
}
/** Changes the bytes of a clip, to test what is rare in files. */
type Patch = (bytes: Uint8Array) => void;
async function clip(name: string, patch?: Patch) {
  const bytes = new Uint8Array(await (await fetch(clips[`./clips/${name}`]!)).arrayBuffer());
  patch?.(bytes);
  return open(bytes);
}

/** Where the name of an MP4's first box of a kind is. */
function findBox(bytes: Uint8Array, name: string) {
  const at = bytes.findIndex((_, i) => [...name].every((letter, j) => bytes[i + j] === letter.charCodeAt(0)));
  if (at < 0) throw new Error(`There is no ${name} box.`);
  return at;
}
/** Mirrors the picture: the first number of its matrix, 44 bytes after the name, goes from 1 to -1. */
const flipped: Patch = (bytes) => bytes.set([0xff, 0xff, 0, 0], findBox(bytes, 'tkhd') + 44);
/** Without a list of key frames, every frame counts as one. */
const allMarkedAsKeys: Patch = (bytes) => bytes.set(new TextEncoder().encode('free'), findBox(bytes, 'stss'));

/** Turns the length that an MKV gives for every frame into padding, so that the last one has none. */
const noFrameLength: Patch = (bytes) => {
  const at = bytes.findIndex((_, i) => bytes[i] === 0x23 && bytes[i + 1] === 0xe3 && bytes[i + 2] === 0x83);
  if (at < 0) throw new Error('There is no length for frames.');
  bytes.set([0xec, 0x80 + (bytes[at + 3]! & 0x7f) + 2], at);
};

async function packetsOf(track: InputTrack) {
  const packets: EncodedPacket[] = [];
  for await (const packet of new EncodedPacketSink(track).packets()) packets.push(packet);
  return packets;
}

async function copy(name: string, parts: Cut[] | null, options: { container?: Container; removeSound?: boolean; signal?: AbortSignal; patch?: Patch } = {}) {
  const { container = 'mp4', removeSound = false, signal = new AbortController().signal } = options;
  const source = await clip(name, options.patch);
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
  it.each<[Cut[], number, number]>([
    [[part(0, 0.5)], 1.563, 1.063],
    // The one that ends last is nearest to the picture.
    [[part(0.6, 0.9), part(0, 0.3)], 1.263, 0.663],
  ])('goes on to the first frame when parts %j all end before it, and says by how much', async (parts, length, late) => {
    const plan = await planFor('late-picture.mkv', parts);
    expect(plan.parts).toHaveLength(parts.length);
    expect(plan).toMatchObject({ early: 0, kept: 0, late: expect.closeTo(late, 3), length: expect.closeTo(length, 3) });
  });
  it.each([
    [[part(2, 3), part(0.2, 0.5)], 0.477],
    [[part(0.2, 0.5), part(2, 3)], 0.477],
    [[part(0.2, 0.5), part(0.8, 3)], 0],
  ])('ends a part before the picture on time when another of %j has some', async (parts, early) => {
    const plan = await planFor('late-picture.mkv', parts);
    expect(plan.parts).toHaveLength(2);
    expect(plan.parts.find(({ start }) => start === 0.2)!.end).toBe(0.5);
    expect(plan).toMatchObject({ early: expect.closeTo(early, 3), kept: 0, late: 0 });
  });
  it('leaves out parts from before anything begins', async () => {
    const { track } = await clip('late-picture.mkv');
    const plan = await planCopy(track, null, [part(2, 3), part(0, 0.5), part(3.2, 3.5)]);
    expect(plan.parts).toEqual([{ file: 0, start: expect.closeTo(1.523, 3), end: expect.closeTo(3.5, 1) }]);
    expect(plan.kept).toBeCloseTo(0.2, 5);
    // Unless there would be no picture at all.
    const single = await planCopy(track, null, [part(0, 0.5)]);
    expect(single).toMatchObject({ early: 0, late: expect.closeTo(0.04, 3), length: expect.closeTo(0.04, 3) });
  });
  describe('without the sound of a file whose picture ends at 2 seconds, before it', () => {
    const planSilent = async (parts: Cut[]) => planCopy((await clip('long-sound.mp4')).track, null, parts);

    it.each([[[part(2.5, 4), part(0, 1)]], [[part(0, 1), part(2.5, 4)]]])('leaves out the part of %j from after the picture', async (parts) => {
      const plan = await planSilent(parts);
      expect(plan.parts).toEqual([{ file: 0, start: 0, end: expect.closeTo(1, 1) }]);
      expect(plan).toMatchObject({ early: 0, kept: 0, late: 0 });
    });
    it.each([2, 2.5])('says so when the only part starts at %d', async (start) => {
      await expect(planSilent([part(start, 4)])).rejects.toThrow('The picture ends before');
    });
    it('keeps a part that starts during the last frame', async () => {
      const plan = await planSilent([part(2 - FRAME / 2, 4)]);
      expect(plan.parts).toHaveLength(1);
      expect(plan.parts[0]!.end).toBeCloseTo(2, 2);
    });
    it('keeps a part that starts at a last frame of unknown length', async () => {
      const { track } = await clip('bframes.mkv', noFrameLength);
      const frame = last(await packetsOf(track).then((packets) => packets.sort((a, b) => a.timestamp - b.timestamp)));
      expect(frame.duration).toBe(0);
      const plan = await planCopy(track, null, [part(frame.timestamp, 7)]);
      expect(last(plan.parts).end).toBeGreaterThan(frame.timestamp);
    });
    it('keeps the part when the sound stays', async () => {
      const plan = await planFor('long-sound.mp4', [part(2.5, 4)]);
      expect(plan.parts[0]!.end).toBeCloseTo(4, 1);
    });
  });
  it('doesn’t count ends that are a few frames late', async () => {
    const plan = await planFor('bframes.mp4', [part(2, 3.01)]);
    expect(plan.parts[0]!.end).toBeGreaterThan(3.01);
    expect(plan.late).toBe(0);
  });
  it('adds up several parts', async () => {
    const plan = await planFor('bframes.mp4', [part(4.5, 5), part(0.3, 1)]);
    expect(plan.early).toBeCloseTo(0.8, 5);
  });
});

describe('the size of a copy', () => {
  const never = new AbortController().signal;

  it.each<[string, Cut[] | null, boolean, Container]>([
    ['bframes.mp4', null, false, 'mp4'],
    ['bframes.mp4', [part(3.5, 5)], false, 'mp4'],
    ['bframes.mp4', [part(4.5, 5), part(0.3, 1)], false, 'mp4'],
    ['bframes.mkv', [part(2, 5)], true, 'mp4'],
    ['vp9.webm', null, false, 'webm'],
    ['late-picture.mkv', [part(0, 0.5)], false, 'mp4'],
  ])('is close to that of the file made from %s with parts %j', async (name, parts, removeSound, container) => {
    const { source, result } = await copy(name, parts, { removeSound, container });
    const sound = removeSound ? null : await source.input.getPrimaryAudioTrack();
    const plan = await planCopy(source.track, sound, parts);
    const size = await copySize(source.track, sound, plan.parts, never);
    const actual = await result.input.source.getSize();
    expect(Math.abs(size / actual - 1)).toBeLessThan(0.05);
  });
  it('stops being added up when aborted', async () => {
    const { track } = await clip('bframes.mp4');
    await expect(copySize(track, null, [part(0, 6)], AbortSignal.abort())).rejects.toThrow();
  });

  /** An MKV larger than what Mediabunny keeps in memory: vorbis.webm, with its frames padded to 20 MB in all. */
  async function largeFile() {
    const { input, track } = await clip('vorbis.webm');
    const sound = (await input.getPrimaryAudioTrack())!;
    const target = new BufferTarget();
    const output = new Output({ format: new MkvOutputFormat(), target });
    const video = new EncodedVideoPacketSource((await track.getCodec())!);
    const audio = new EncodedAudioPacketSource((await sound.getCodec())!);
    output.addVideoTrack(video);
    output.addAudioTrack(audio);
    await output.start();
    const frames = await packetsOf(track);
    const addFrames = async () => {
      const decoderConfig = (await track.getDecoderConfig())!;
      for (const frame of frames) {
        const data = new Uint8Array(20e6 / frames.length);
        data.set(frame.data);
        await video.add(frame.clone({ data }), { decoderConfig });
      }
      video.close();
    };
    const addSound = async () => {
      const decoderConfig = (await sound.getDecoderConfig())!;
      for (const packet of await packetsOf(sound)) await audio.add(packet, { decoderConfig });
      audio.close();
    };
    await Promise.all([addFrames(), addSound()]);
    await output.finalize();
    return new Uint8Array(target.buffer!);
  }
  const large = largeFile();

  /** Opens a file and counts the bytes that are read from it. */
  async function counted(bytes: Uint8Array) {
    const read = (start: number, end: number) => bytes.slice(start, end);
    const input = new Input({ source: new CustomSource({ getSize: () => bytes.length, read }), formats: ALL_FORMATS });
    const track = (await input.getPrimaryVideoTrack())!;
    const sound = (await input.getPrimaryAudioTrack())!;
    const count = { bytes: 0, total: bytes.length, onHalf() {} };
    input.source.onread = (start, end) => {
      count.bytes += end - start;
      if (count.bytes > count.total / 2) count.onHalf();
    };
    const size = (parts: Cut[], signal = never) => copySize(track, sound, parts, signal);
    return { count, size };
  }
  /** What a file that hasn't been read yet gives. */
  const afresh = async (bytes: Uint8Array, parts: Cut[]) => (await counted(bytes)).size(parts);

  it('takes reading an MKV once, for the picture and the sound together', async () => {
    const { count, size } = await counted(await large);
    await size([part(0, 4)]);
    expect(count.bytes).toBeGreaterThan(count.total * 0.8);
    expect(count.bytes).toBeLessThan(count.total * 1.1);
  });
  it('takes reading little more of an MKV after a trim', async () => {
    const { count, size } = await counted(await large);
    await size([part(0, 4)]);
    count.bytes = 0;
    expect(await size([part(0, 2.9)])).toBe(await afresh(await large, [part(0, 2.9)]));
    // Finding where the part starts takes its first cluster, which is large in this file.
    expect(count.bytes).toBeLessThan(count.total * 0.5);
  });
  it.each(['vorbis.webm', 'bframes.mkv', 'bframes.mp4', 'two-pictures.m2t'])('is the same for %s whatever was read before', async (name) => {
    const bytes = new Uint8Array(await (await fetch(clips[`./clips/${name}`]!)).arrayBuffer());
    const { size } = await counted(bytes);
    for (const parts of [[part(1, 1.5)], [part(0, 0.7)], [part(0.5, 2.3)], [part(2.5, 3), part(0.2, 1)], [part(0, 6)], [part(1.2, 2)]]) {
      expect(await size(parts)).toBe(await afresh(bytes, parts));
    }
  });
  it('goes on from where it was aborted', async () => {
    const parts = [part(0, 4)];
    const { count, size } = await counted(await large);
    const stop = new AbortController();
    const half = new Promise<void>((resolve) => (count.onHalf = resolve));
    const first = size(parts, stop.signal);
    first.catch(() => {});
    await half;
    stop.abort();
    // Not waiting for the first to end, as the app doesn't either.
    const second = size(parts);
    await expect(first).rejects.toThrow();
    expect(await second).toBe(await afresh(await large, parts));
    expect(count.bytes).toBeLessThan(count.total * 1.4);
  });
  it('waits for an export to end, which reads the same file', async () => {
    const { count, size } = await counted(await large);
    let finish = () => {};
    const exporting = urgently(() => new Promise<void>((resolve) => (finish = resolve)));
    const result = size([part(0, 4)]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(count.bytes).toBe(0);
    finish();
    await exporting;
    expect(await result).toBeGreaterThan(0);
  });
});

describe('the parts for the FFmpeg command', () => {
  it('are left out for a whole file, unless that would hide what the copy shows', async () => {
    expect(commandParts(null, await planFor('bframes.mp4', null))).toBeNull();
    const plan = await planFor('hidden.mp4', null);
    expect(plan.early).toBeCloseTo(1.5, 5);
    expect(commandParts(null, plan)).toBe(plan.parts);
  });
  it('start at key frames', async () => {
    const parts = [part(3.5, 5)];
    const plan = await planFor('bframes.mp4', parts);
    expect(commandParts(parts, plan)).toBe(plan.parts);
    expect(commandParts(parts, null)).toBe(parts);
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
  it.each([
    [[part(0, 0.5)], 1.523, 1.563],
    [[part(2, 3), part(0.2, 0.5)], 0, 1.777],
    [[part(0.2, 0.5), part(2, 3)], 0.3, 1.777],
  ])('copies parts %j of a file whose picture starts late as planned', async (parts, picture, length) => {
    const { video, sound } = await copy('late-picture.mkv', parts);
    const plan = await planFor('late-picture.mkv', parts);
    const heard = await packetsOf(sound!);
    expect(plan.length).toBeCloseTo(length, 2);
    expect(video[0]!.timestamp).toBeCloseTo(picture, 2);
    expect(Math.abs(last(heard).timestamp + last(heard).duration - length)).toBeLessThan(0.03);
    expect(last(video).timestamp + last(video).duration).toBeLessThan(length + 0.03);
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
  it('keeps a flip that the file asks for', async () => {
    const { source, result } = await copy('bframes.mp4', [part(1, 3)], { patch: flipped });
    expect(await source.track.getFlip()).toBe(true);
    expect(await result.track.getFlip()).toBe(true);
  });
  it('leaves out frames shown before a part’s key frame, which need ones that aren’t there', async () => {
    const { source, video } = await copy('open-gop.mp4', [part(4, 5), part(2, 3)]);
    const stored = (await packetsOf(source.track)).map(({ timestamp }) => timestamp);
    expect(stored[stored.findIndex((time) => Math.abs(time - 2) < 0.001) + 1]).toBeLessThan(2 - FRAME / 2);
    const { parts, length } = await planFor('open-gop.mp4', [part(4, 5), part(2, 3)]);
    expect(parts.map(({ start }) => start)).toEqual([expect.closeTo(4, 5), expect.closeTo(2, 5)]);
    const times = video.map(({ timestamp }) => timestamp).sort((a, b) => a - b);
    expect(times).toHaveLength(Math.round(length / FRAME));
    times.forEach((time, i) => expect(time).toBeCloseTo(i * FRAME, 2));
  });
  it('starts at a real key frame where a file marks others as key frames too', async () => {
    const { source, video } = await copy('bframes.mp4', [part(3.5, 5)], { patch: allMarkedAsKeys });
    expect((await packetsOf(source.track)).every(({ type }) => type === 'key')).toBe(true);
    const { video: expected } = await copy('bframes.mp4', [part(3.5, 5)]);
    const contents = (packets: EncodedPacket[]) => packets.map(({ timestamp, data }) => ({ timestamp, data }));
    expect(contents(video)).toEqual(contents(expected));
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
  it('keeps ProRes out of MP4, where hardly anything plays it', async () => {
    const { input, track } = await clip('bframes.mp4');
    track.getCodec = async () => 'prores';
    expect(await copyFits(input, track)).toEqual({ mp4: 'picture', webm: 'picture' });
  });
  it.each(['pcm-s16', 'pcm-f32be', 'ulaw', 'dts', 'truehd'])('keeps %s sound out of MP4, which many players play without it', async (codec) => {
    const input = { getPrimaryAudioTrack: async () => ({ getCodec: async () => codec }) } as unknown as Input;
    const { track } = await clip('bframes.mp4');
    expect(await copyFits(input, track)).toMatchObject({ mp4: 'sound' });
  });
  it.each(['aac', 'mp3', 'opus', 'flac', 'ac3', 'eac3'])('takes %s sound as MP4', async (codec) => {
    const input = { getPrimaryAudioTrack: async () => ({ getCodec: async () => codec }) } as unknown as Input;
    const { track } = await clip('bframes.mp4');
    expect(await copyFits(input, track)).toMatchObject({ mp4: 'yes' });
  });
  it('keeps see-through video out of MP4, which would lose that', async () => {
    const { input, track } = await clip('vp9.webm');
    expect((await copyFits(input, track)).mp4).not.toBe('picture');
    track.canBeTransparent = async () => true;
    expect(await copyFits(input, track)).toEqual({ mp4: 'picture', webm: 'yes' });
  });
  it.each([['turned', 90, false], ['flipped', 0, true]] as const)('keeps %s video out of WebM, which can’t store that', async (_, rotation, flip) => {
    const { input, track } = await clip('vp9.webm');
    track.getRotation = async () => rotation;
    track.getFlip = async () => flip;
    expect(await copyFits(input, track)).toMatchObject({ webm: 'rotation' });
  });
  it('takes VP9 as WebM', async () => {
    const { input, track } = await clip('vp9.webm');
    expect(await copyFits(input, track)).toMatchObject({ webm: 'yes' });
  });
});
