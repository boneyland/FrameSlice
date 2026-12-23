import type { Recipe } from '../../core/ffmpeg-command';
import type { Clip } from '../clip';
import { threadCount } from './threads';
import type { RunExport } from './types';
import { exportWithWebCodecs, pickCodec } from './webcodecs';

export { ExportError } from './types';

/** Whether the export has to join separate parts, which only the FFmpeg engine does. */
export const joins = (parts: Recipe['parts']) => parts !== null && parts.length > 1;

export type Engine = { kind: 'webcodecs'; codec: string } | { kind: 'ffmpeg'; threads: number };

/** Uses the browser's own codecs when they can do the job, and FFmpeg on the CPU when they can't, or to join parts. */
export async function chooseEngine(clip: Clip, { container, output, parts }: Recipe): Promise<Engine> {
  const codec = clip.decodable && !joins(parts) ? await pickCodec(container, output) : null;
  return codec ? { kind: 'webcodecs', codec } : { kind: 'ffmpeg', threads: threadCount() };
}

export async function runnerFor(engine: Engine): Promise<RunExport> {
  if (engine.kind === 'webcodecs') return exportWithWebCodecs;
  return (await import('./ffmpeg')).exportWithFfmpeg;
}
