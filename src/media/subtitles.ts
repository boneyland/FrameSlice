import { parseSrt, subtitleStreams, type Cue, type SubtitleStream } from '../core/subtitles';
import { loadFfmpeg, mountInputs } from './export/ffmpeg';
import { ExportError } from './export/types';

export type SubtitleTrack = SubtitleStream & { cues: Cue[] };

const TEXT_CODECS = ['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text'];

/**
 * Reads every text subtitle track, with times as they are in the source. `images` counts those that aren't text.
 * `onStatus` gets what is happening, for showing to the user.
 */
export async function readSubtitles(
  file: File,
  signal: AbortSignal,
  onStatus: (text: string) => void,
): Promise<{ tracks: SubtitleTrack[]; images: number }> {
  const ffmpeg = await loadFfmpeg(signal, onStatus);
  onStatus('Reading subtitles…');
  const stop = () => ffmpeg.terminate();
  signal.addEventListener('abort', stop, { once: true });
  const log: string[] = [];
  let listening = true;
  ffmpeg.on('log', ({ message }) => listening && log.push(message));
  try {
    signal.throwIfAborted();
    const [input] = (await mountInputs(ffmpeg, [file])) as [string];
    // With no output this only describes the file, and always "fails".
    await ffmpeg.exec(['-hide_banner', '-i', input]);
    listening = false;
    const streams = subtitleStreams(log);
    const text = streams.filter(({ codec }) => TEXT_CODECS.includes(codec));
    if (text.length === 0) return { tracks: [], images: streams.length };

    // All in one go, because each run has to read through the whole file.
    const outputs = text.flatMap(({ index }) => ['-map', `0:${index}`, '-c:s', 'srt', `/${index}.srt`]);
    // -copyts keeps the times the rest of the app sees.
    const code = await ffmpeg.exec(['-copyts', '-i', input, ...outputs]);
    if (code !== 0) throw new ExportError('Couldn’t read this video’s subtitles.');

    const tracks: SubtitleTrack[] = [];
    for (const stream of text) {
      const srt = (await ffmpeg.readFile(`/${stream.index}.srt`, 'utf8')) as string;
      tracks.push({ ...stream, cues: parseSrt(srt) });
    }
    return { tracks, images: streams.length - text.length };
  } finally {
    signal.removeEventListener('abort', stop);
    ffmpeg.terminate();
  }
}
