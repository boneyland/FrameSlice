import type { Recipe } from '../../core/ffmpeg-command';
import type { Clip } from '../clip';
import { joinWithWebCodecs } from './join';
import { threadCount } from './threads';
import type { RunExport } from './types';
import { exportWithWebCodecs, pickCodec } from './webcodecs';

export { ExportError } from './types';

export type Engine = { kind: 'webcodecs'; codec: string } | { kind: 'ffmpeg'; threads: number };

/** Uses the browser's own codecs when they can do the job, and FFmpeg on the CPU when they can't. */
export async function chooseEngine(clip: Clip, { container, output }: Recipe): Promise<Engine> {
  const codec = clip.decodable ? await pickCodec(container, output) : null;
  return codec ? { kind: 'webcodecs', codec } : { kind: 'ffmpeg', threads: threadCount() };
}

export async function runnerFor(engine: Engine, { parts }: Recipe): Promise<RunExport> {
  if (engine.kind === 'webcodecs') return parts && parts.length > 1 ? joinWithWebCodecs : exportWithWebCodecs;
  return (await import('./ffmpeg')).exportWithFfmpeg;
}
