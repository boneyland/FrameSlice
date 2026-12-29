import { ALL_FORMATS, BlobSource, Input, MP4, MPEG_TS, QTFF, type InputFormat, type InputTrack, type InputVideoTrack } from 'mediabunny';
import type { SourceInfo } from '../state/editor';
import { copyFits } from './export/copy';
import { isFragmented } from './fragmented';

export class ClipError extends Error {}

/** An opened video file. Call dispose() when finished with it. */
export type Clip = {
  file: File;
  input: Input;
  track: InputVideoTrack;
  info: SourceInfo;
  /** Whether WebCodecs can decode it. If not, the preview player and FFmpeg do the work. */
  decodable: boolean;
  hdr: boolean;
  dispose(): void;
};

/** What FFmpeg calls a track. */
function streamOf(track: InputTrack, format: InputFormat): string {
  if (format === MPEG_TS) {
    // Mediabunny leaves out tracks it doesn't know there, so counting could go wrong. It keeps the number that the file
    // itself has for a track, which FFmpeg goes by too, but only internally.
    const pid = (track as unknown as { _backing?: { elementaryStream?: { pid?: unknown } } })._backing?.elementaryStream?.pid;
    if (typeof pid === 'number') return `i:${pid}`;
  }
  // The capital leaves out cover pictures, which Mediabunny doesn't count either.
  return `${track.type === 'video' ? 'V' : 'a'}:${track.number - 1}`;
}

export async function openClip(file: File): Promise<Clip> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new ClipError('This file isn’t a video format the app can read. Try MP4, MOV, WebM or MKV.');

    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new ClipError('This file has no video in it.');
    const decodable = typeof VideoDecoder !== 'undefined' && (await track.canDecode());

    const [width, height, pixel, duration, stats, audio, hdr, copies, startTime, pictureStart, codec, format] = await Promise.all([
      track.getDisplayWidth(),
      track.getDisplayHeight(),
      track.getPixelAspectRatio(),
      input.computeDuration(),
      track.computePacketStats(200),
      input.getPrimaryAudioTrack(),
      track.hasHighDynamicRange(),
      copyFits(input, track),
      input.getFirstTimestamp(),
      track.getFirstTimestamp(),
      track.getCodec(),
      input.getFormat(),
    ]);
    return {
      file,
      input,
      track,
      info: {
        width,
        height,
        squarePixels: pixel.num === pixel.den,
        hasAudio: audio !== null,
        videoStream: streamOf(track, format),
        audioStream: audio ? streamOf(audio, format) : undefined,
        duration,
        frameRate: stats.averagePacketRate,
        copies,
        startTime,
        pictureStart,
        lacksIndex: format === MPEG_TS,
        fragmented: (format === MP4 || format === QTFF) && (await isFragmented(file)),
        codec,
      },
      decodable,
      hdr,
      dispose: () => input.dispose(),
    };
  } catch (error) {
    input.dispose();
    throw error;
  }
}
