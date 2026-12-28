import { openInputs, type Container, type Recipe } from '../core/ffmpeg-command';
import { formatBytes, resultSummary } from '../core/labels';
import { totalLength } from '../core/parts';
import { formatTime } from '../core/time';
import type { Clip } from '../media/clip';
import { chooseDestination, type Destination } from '../media/destination';
import { canReadAll, chooseEngine, ExportError, runnerFor, type Engine } from '../media/export';
import { copySize, type CopyPlan } from '../media/export/copy';
import type { ExportRequest } from '../media/export/types';
import { urgently } from '../media/priority';
import { shownFrame } from '../media/shown-frame';
import type { Editor, SourceInfo } from '../state/editor';
import type { OnCopyPlan } from './copy-plan';
import { byId } from './dom';
import { mayUseFfmpeg } from './ffmpeg-consent';
import { setLocked } from './locked';
import type { Player } from './player';
import { captureFrame, lookOf, PictureError, pngOf } from './result';

const codecNames: Record<string, string> = { avc: 'H.264', hevc: 'H.265', vp9: 'VP9', vp8: 'VP8', av1: 'AV1' };

const formatNames: Record<Container, string> = { mp4: 'MP4', webm: 'WebM', webp: 'WebP' };

export function mountExport(
  clips: ReadonlyMap<SourceInfo, Clip>,
  editor: Editor,
  player: Player,
  onCopyPlan: OnCopyPlan,
  signal: AbortSignal,
) {
  const start = byId<HTMLButtonElement>('export');
  const saveFrame = byId<HTMLButtonElement>('save-frame');
  const cancel = byId<HTMLButtonElement>('cancel');
  const progress = byId<HTMLProgressElement>('progress');
  const running = byId('export-running');
  const status = byId('export-status');
  const summary = byId('summary');
  let current: AbortController | null = null;
  /** What would have been exported when the message was shown. */
  let shownFor = '';
  const wanted = () => JSON.stringify(editor.recipe);

  const say = (text: string, tone: 'info' | 'error' = 'info') => {
    status.textContent = text;
    status.dataset.tone = tone;
    shownFor = wanted();
  };
  /** `changed` is whether what was saved has been edited since the saving began. Videos can still join the track then. */
  const saySaved = (text: string, changed: boolean) =>
    say(changed ? `${text} Changes made meanwhile aren’t in it.` : text);
  /** The button that gets the focus back once it can be used again. */
  let pressed: HTMLElement | null = null;
  /** Buttons lose the focus once they're disabled or hidden, some browsers only a moment later. */
  const focusIsLost = () => [document.body, start, saveFrame, cancel].includes(document.activeElement as HTMLElement);
  const setRunning = (on: boolean) => {
    // Whoever cancels with the keyboard goes back to Export.
    if (!on && document.activeElement === cancel) pressed = start;
    setLocked(on);
    start.hidden = on;
    saveFrame.hidden = on;
    running.hidden = !on;
    progress.value = 0;
    if (on && pressed && focusIsLost()) cancel.focus();
  };
  const setBusy = (on: boolean) => {
    // Only for the keyboard. After a click, Space is to play the video, not to cancel the export.
    if (on) pressed = [start, saveFrame].find((button) => button.matches(':focus-visible')) ?? null;
    start.disabled = on;
    saveFrame.disabled = on;
    if (on) return;
    if (pressed && focusIsLost()) pressed.focus();
    pressed = null;
  };
  say('');
  setRunning(false);
  setBusy(false);
  mountEngineNote(clips, editor, signal);
  let plan: CopyPlan | null = null;
  /** About how large a copy will be. Encoded results can't be told beforehand. */
  let bytes: number | null = null;
  const summarise = () => {
    const { copy, parts } = editor.state;
    // Only encoding rounds odd sizes.
    summary.textContent = resultSummary(copy ? editor.source : editor.output, plan?.length ?? totalLength(parts), bytes);
  };
  const measure = async ({ parts }: CopyPlan, signal: AbortSignal) => {
    const { files, removeSound } = editor.state;
    const { input, track } = clips.get(files[0]!)!;
    try {
      const sound = removeSound ? null : await input.getPrimaryAudioTrack();
      const size = await copySize(track, sound, parts, signal);
      signal.throwIfAborted();
      bytes = size;
      summarise();
    } catch (error) {
      // It's only an extra, so it's left out.
      if (!signal.aborted) console.error(error);
    }
  };
  let measuring = new AbortController();
  signal.addEventListener('abort', () => measuring.abort());
  onCopyPlan((next) => {
    plan = next;
    bytes = null;
    measuring.abort();
    measuring = new AbortController();
    if (plan) void measure(plan, measuring.signal);
    summarise();
  });
  editor.subscribe(({ container }) => {
    start.textContent = `Export ${formatNames[container]}`;
    summarise();
    // "Saved" mustn't stay beside an edit that hasn't been.
    if (!current && status.textContent && wanted() !== shownFor) say('');
  });

  const run = async () => {
    let destination: Destination | null = null;
    const job = new AbortController();
    setBusy(true);
    try {
      const { state, recipe } = editor;
      const made = wanted();
      const markSaved = editor.beginSave();
      const used = state.files.map((file) => clips.get(file)!);
      // First, because browsers only open a save dialog directly after a click.
      destination = await chooseDestination(used[0]!.file.name, recipe.container);
      if (!destination) return;

      current = job;
      player.pause();
      setRunning(true);
      const engine = await chooseEngine(used, recipe);
      say(engine.kind === 'ffmpeg' ? 'Loading FFmpeg…' : 'Exporting…');
      const runExport = await runnerFor(engine, recipe);
      const request: ExportRequest = {
        clips: used,
        recipe,
        destination,
        signal: job.signal,
        onProgress(fraction) {
          progress.value = fraction;
          say(`Exporting… ${Math.floor(fraction * 100)}%`);
        },
        onStatus: say,
      };
      const warnings = await urgently(() => runExport(request));
      job.signal.throwIfAborted();
      const bytes = await destination.finish();
      markSaved();
      saySaved([`Saved ${destination.name} (${formatBytes(bytes)}).`, ...warnings].join(' '), wanted() !== made);
    } catch (error) {
      await destination?.discard();
      if (job.signal.aborted) say('Export cancelled.');
      else {
        console.error(error);
        say(error instanceof ExportError ? error.message : `Export failed: ${(error as Error).message}`, 'error');
      }
    } finally {
      current = null;
      setRunning(false);
      setBusy(false);
    }
  };

  const writeFrame = async () => {
    let destination: Destination | null = null;
    setBusy(true);
    try {
      const look = lookOf(editor);
      const { width, height } = look.output;
      const { file, video } = player;
      const shown = { file, time: video.currentTime, start: shownFrame(video) };
      const { name } = clips.get(shown.file)!.file;
      const time = formatTime(shown.time).replaceAll(':', '-');
      // Started before the save dialog opens, to catch the frame that was showing at the click.
      const capture = captureFrame(look, player, signal);
      // Reported below, once the dialog has closed.
      capture.catch(() => {});
      destination = await chooseDestination(name, 'png', `frame-${time}`);
      if (!destination) return;
      const picture = await capture.catch(async (error) => {
        if (!(error instanceof PictureError)) throw error;
        if (!(await mayUseFfmpeg(signal, true))) return null;
        say('Loading FFmpeg…');
        // A seek that was under way at the click has ended by now.
        if (video.currentTime === shown.time) shown.start ??= shownFrame(video);
        const { readFrame } = await import('../media/ffmpeg-frames');
        const frame = await urgently(() => readFrame(clips.get(shown.file)!, shown.time, shown.start, signal, say));
        return pngOf(look, shown.file, frame);
      });
      if (!picture) {
        await destination.discard();
        return say('');
      }
      await destination.write(new Uint8Array(await picture.arrayBuffer()));
      const bytes = await destination.finish();
      if (signal.aborted) return;
      const changed = JSON.stringify(lookOf(editor)) !== JSON.stringify(look);
      saySaved(`Saved ${destination.name} (${width} × ${height}, ${formatBytes(bytes)}).`, changed);
    } catch (error) {
      await destination?.discard();
      if (signal.aborted) return;
      console.error(error);
      say(`Couldn’t save the frame: ${(error as Error).message}`, 'error');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  };

  start.addEventListener('click', run, { signal });
  saveFrame.addEventListener('click', writeFrame, { signal });
  cancel.addEventListener('click', () => current?.abort(), { signal });
  window.addEventListener('beforeunload', (event) => (current || editor.hasUnsavedEdits) && event.preventDefault(), { signal });
}

/** In seconds. Longer animations are better off as videos. */
const LONG_ANIMATION = 15;

/** Says so when the export will be slower, or less widely playable, than usual. */
function mountEngineNote(clips: ReadonlyMap<SourceInfo, Clip>, editor: Editor, signal: AbortSignal) {
  const note = byId('engine-note');
  let shown = '';

  editor.subscribe(async ({ files }) => {
    const used = files.map((file) => clips.get(file)!);
    const { recipe } = editor;
    const { container, output, quality } = recipe;
    const length = recipe.parts ? totalLength(recipe.parts) : editor.duration;
    const long = container === 'webp' && length > LONG_ANIMATION;
    const key = `${container} ${long} ${output.width}x${output.height} ${quality} ${canReadAll(used)} ${openInputs(recipe)} ${recipe.frameRate} ${recipe.copy}`;
    if (key === shown) return;
    shown = key;
    const engine = await chooseEngine(used, recipe);
    if (signal.aborted || key !== shown) return;
    note.textContent = describe(engine, recipe, long);
    note.hidden = !note.textContent;
  });
}

function describe(engine: Engine, { container }: Recipe, long: boolean): string {
  if (engine.kind === 'copy') return '';
  if (engine.kind === 'ffmpeg') {
    const threads = engine.threads > 1 ? `${engine.threads} threads` : 'one thread';
    if (container === 'webp') {
      const warning = long ? ' It suits short clips: one this long will be slow to make, and a large file.' : '';
      return `A looping animation without sound, for use like a GIF. Made with FFmpeg, which downloads about 35 MB the first time.${warning}`;
    }
    return `This browser can’t do this conversion itself, so FFmpeg will run on your processor, using ${threads}. It’s slower, and downloads about 35 MB the first time.`;
  }
  if (container === 'mp4' && engine.codec !== 'avc') {
    return `This browser can’t make H.264, so the MP4 will use ${codecNames[engine.codec] ?? engine.codec}. Some older players won’t open it.`;
  }
  if (container === 'webm' && engine.codec === 'av1') return 'The WebM will use AV1. Some older players won’t open it.';
  return '';
}
