import type { Recipe } from '../../core/ffmpeg-command';
import type { Clip } from '../clip';
import { exportCopy } from './copy';
import { keepsHdr } from './encoding';
import { joinWithWebCodecs } from './join';
import { threadCount } from './threads';
import type { RunExport } from './types';
import { exportWithWebCodecs, pickCodec } from './webcodecs';

export { ExportError } from './types';

export type Engine = { kind: 'copy' } | { kind: 'webcodecs'; codec: string } | { kind: 'ffmpeg'; threads: number };

/** Whether the browser's own codecs can read these files, with the right colours. */
export const canReadAll = (clips: Clip[]) => clips.every(({ decodable, hdr }) => decodable && (!hdr || keepsHdr()));

/** Copies when asked to. Otherwise uses the browser's own codecs when they can do the job, and FFmpeg on the CPU when they can't. */
export async function chooseEngine(clips: Clip[], recipe: Recipe): Promise<Engine> {
  if (recipe.copy) return { kind: 'copy' };
  const codec = canReadAll(clips) ? await pickCodec(recipe) : null;
  return codec ? { kind: 'webcodecs', codec } : { kind: 'ffmpeg', threads: threadCount(recipe) };
}

export async function runnerFor(engine: Engine, { inputs, parts, source }: Recipe): Promise<RunExport> {
  if (engine.kind === 'copy') return exportCopy;
  if (engine.kind === 'webcodecs') {
    const [first] = inputs;
    const framed = first!.width === source.width && first!.height === source.height;
    return inputs.length === 1 && framed && (parts?.length ?? 1) === 1 ? exportWithWebCodecs : joinWithWebCodecs;
  }
  return (await import('./ffmpeg')).exportWithFfmpeg;
}
