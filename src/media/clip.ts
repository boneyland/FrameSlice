import { ALL_FORMATS, BlobSource, Input, type InputVideoTrack } from 'mediabunny';
import type { SourceInfo } from '../state/editor';
import { copyFits } from './export/copy';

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

export async function openClip(file: File): Promise<Clip> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new ClipError('This file isn’t a video format the app can read. Try MP4, MOV, WebM or MKV.');

    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new ClipError('This file has no video in it.');
    const decodable = typeof VideoDecoder !== 'undefined' && (await track.canDecode());

    const [width, height, pixel, duration, stats, audio, hdr, copies, startTime, pictureStart, codec] = await Promise.all([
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
        videoTrack: track.number - 1,
        audioTrack: audio ? audio.number - 1 : 0,
        duration,
        frameRate: stats.averagePacketRate,
        copies,
        startTime,
        // Less is a rounding error.
        hidesStart: pictureStart < -0.0005,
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
