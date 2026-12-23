import type { Recipe } from '../core/ffmpeg-command';
import type { Clip } from '../media/clip';
import { chooseDestination, type Destination } from '../media/destination';
import { chooseEngine, ExportError, joins, runnerFor, type Engine } from '../media/export';
import type { Editor } from '../state/editor';
import { byId } from './dom';
import type { Player } from './player';

const codecNames: Record<string, string> = { avc: 'H.264', hevc: 'H.265', vp9: 'VP9', vp8: 'VP8', av1: 'AV1' };

export function mountExport(clip: Clip, editor: Editor, player: Player, signal: AbortSignal) {
  const start = byId<HTMLButtonElement>('export');
  const cancel = byId<HTMLButtonElement>('cancel');
  const progress = byId<HTMLProgressElement>('progress');
  const running = byId('export-running');
  const status = byId('export-status');
  const locked = [byId('workspace'), byId('settings'), byId('open-another')];
  let current: AbortController | null = null;

  const say = (text: string, tone: 'info' | 'error' = 'info') => {
    status.textContent = text;
    status.dataset.tone = tone;
  };
  const setRunning = (on: boolean) => {
    for (const element of locked) element.inert = on;
    start.hidden = on;
    running.hidden = !on;
    progress.value = 0;
  };
  say('');
  setRunning(false);
  mountEngineNote(clip, editor, signal);

  const run = async () => {
    let destination: Destination | null = null;
    const job = new AbortController();
    start.disabled = true;
    try {
      const { recipe } = editor;
      // First, because browsers only open a save dialog directly after a click.
      destination = await chooseDestination(clip.file.name, recipe.container);
      if (!destination) return;

      current = job;
      player.pause();
      setRunning(true);
      const engine = await chooseEngine(clip, recipe);
      say(engine.kind === 'ffmpeg' ? 'Loading FFmpeg…' : 'Exporting…');
      const runExport = await runnerFor(engine);
      const warnings = await runExport({
        clip,
        recipe,
        destination,
        signal: job.signal,
        onProgress(fraction) {
          progress.value = fraction;
          say(`Exporting… ${Math.floor(fraction * 100)}%`);
        },
      });
      job.signal.throwIfAborted();
      const bytes = await destination.finish();
      say([`Saved ${destination.name} (${formatBytes(bytes)}).`, ...warnings].join(' '));
    } catch (error) {
      await destination?.discard();
      if (job.signal.aborted) say('Export cancelled.');
      else {
        console.error(error);
        say(error instanceof ExportError ? error.message : `Export failed: ${(error as Error).message}`, 'error');
      }
    } finally {
      current = null;
      start.disabled = false;
      setRunning(false);
    }
  };

  start.addEventListener('click', run, { signal });
  cancel.addEventListener('click', () => current?.abort(), { signal });
  window.addEventListener('beforeunload', (event) => current && event.preventDefault(), { signal });
}

/** Says so when the export will be slower, or less widely playable, than usual. */
function mountEngineNote(clip: Clip, editor: Editor, signal: AbortSignal) {
  const note = byId('engine-note');
  let shown = '';

  editor.subscribe(async () => {
    const { recipe } = editor;
    const { container, output, parts } = recipe;
    const key = `${container} ${output.width}x${output.height} ${joins(parts)}`;
    if (key === shown) return;
    shown = key;
    const engine = await chooseEngine(clip, recipe);
    if (signal.aborted || key !== shown) return;
    note.textContent = describe(engine, recipe);
    note.hidden = !note.textContent;
  });
}

function describe(engine: Engine, { container, parts }: Recipe): string {
  if (engine.kind === 'ffmpeg') {
    const threads = engine.threads > 1 ? `${engine.threads} threads` : 'one thread';
    const reason = joins(parts) ? 'Joining parts needs FFmpeg, which' : 'This browser can’t do this conversion itself, so FFmpeg';
    return `${reason} will run on your processor, using ${threads}. It’s slower, and downloads about 35 MB first.`;
  }
  if (container === 'mp4' && engine.codec !== 'avc') {
    return `This browser can’t make H.264, so the MP4 will use ${codecNames[engine.codec] ?? engine.codec}. Some older players won’t open it.`;
  }
  return '';
}

function formatBytes(bytes: number): string {
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} kB`;
  if (bytes < 1e9) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${(bytes / 1e9).toFixed(2)} GB`;
}
