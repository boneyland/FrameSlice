import type { Recipe } from '../../core/ffmpeg-command';
import type { Clip } from '../clip';
import { joinWithWebCodecs } from './join';
import { threadCount } from './threads';
import type { RunExport } from './types';
import { exportWithWebCodecs, pickCodec } from './webcodecs';

export { ExportError } from './types';

export type Engine = { kind: 'webcodecs'; codec: string } | { kind: 'ffmpeg'; threads: number };

/** Uses the browser's own codecs when they can do the job, and FFmpeg on the CPU when they can't. */
export async function chooseEngine(clips: Clip[], recipe: Recipe): Promise<Engine> {
  const codec = clips.every(({ decodable }) => decodable) ? await pickCodec(recipe) : null;
  return codec ? { kind: 'webcodecs', codec } : { kind: 'ffmpeg', threads: threadCount(recipe) };
}

export async function runnerFor(engine: Engine, { inputs, parts, source }: Recipe): Promise<RunExport> {
  if (engine.kind === 'webcodecs') {
    const [first] = inputs;
    const framed = first!.width === source.width && first!.height === source.height;
    return inputs.length === 1 && framed && (parts?.length ?? 1) === 1 ? exportWithWebCodecs : joinWithWebCodecs;
  }
  return (await import('./ffmpeg')).exportWithFfmpeg;
}
