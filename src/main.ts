import './styles/base.css';
import './styles/stage.css';
import './styles/timeline.css';
import './styles/settings.css';

import { ClipError, openClip, type Clip } from './media/clip';
import { Editor, type SourceInfo } from './state/editor';
import { loadPreferences, savePreferences } from './state/preferences';
import { mountCommand } from './ui/command-panel';
import { byId } from './ui/dom';
import { mountExport } from './ui/export-panel';
import { mountFilePicker } from './ui/file-picker';
import { mountHistory } from './ui/history';
import { mountInspector } from './ui/inspector';
import { Player } from './ui/player';
import { mountStage } from './ui/stage';
import { mountSubtitles } from './ui/subtitles-panel';
import { mountTimeline } from './ui/timeline';

const message = byId('message');

/** Everything belonging to the open video is torn down by aborting this. */
let session = new AbortController();
/** Puts more files on the track of the open video. */
let addToSession = async (_files: File[]) => {};
/** Whether the open video has edits that would be lost. */
let hasUnsavedEdits = () => false;

async function open([file, ...rest]: File[]) {
  if (!file) return;
  if (hasUnsavedEdits() && !confirm('Open another video? Your edits to this one haven’t been exported and will be lost.')) return;
  hasUnsavedEdits = () => false;
  const opening = new AbortController();
  const { signal } = opening;
  session.abort();
  session = opening;
  message.dataset.tone = 'info';
  message.textContent = `Opening ${file.name}…`;
  document.body.dataset.screen = 'start';

  try {
    const { clip, video } = await load(file, signal);
    document.body.dataset.screen = 'editor';
    message.textContent = '';

    const clips = new Map([[clip.info, clip]]);
    const editor = new Editor(clip.info, loadPreferences());
    editor.subscribe((state, previous) => {
      if (state.container !== previous.container || state.quality !== previous.quality) savePreferences(state);
    });
    hasUnsavedEdits = () => editor.hasUnsavedEdits;
    const player = new Player(editor, video, signal);
    mountTitle(clips, editor);
    mountStage(editor, player, signal);
    mountTimeline(clips, editor, player, signal);
    mountInspector(editor, signal);
    mountHistory(editor, signal);
    mountSubtitles(clips, editor, signal);
    mountCommand(clips, editor, signal);
    mountExport(clips, editor, player, signal);
    addToSession = (files) => add(files, clips, editor, player, signal);
    await addToSession(rest);
  } catch (error) {
    if (signal.aborted) return;
    opening.abort();
    console.error(error);
    document.body.dataset.screen = 'start';
    message.dataset.tone = 'error';
    message.textContent = explain(error, file);
  }
}

async function add(files: File[], clips: Map<SourceInfo, Clip>, editor: Editor, player: Player, signal: AbortSignal) {
  const status = byId('add-status');
  const added: SourceInfo[] = [];
  const problems: string[] = [];
  status.dataset.tone = 'info';
  status.textContent = '';
  for (const file of files) {
    status.textContent = `Adding ${file.name}…`;
    try {
      const { clip, video } = await load(file, signal);
      clips.set(clip.info, clip);
      player.addVideo(clip.info, video);
      added.push(clip.info);
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      problems.push(`${file.name}: ${explain(error, file)}`);
    }
  }
  status.dataset.tone = problems.length ? 'error' : 'info';
  status.textContent = problems.join(' ');
  if (added.length === 0) return;
  editor.addFiles(added);
  player.pause();
  player.seek(editor.trim.start);
}

const explain = (error: unknown, file: File) =>
  error instanceof ClipError ? error.message : `Couldn’t open ${file.name}. The file may be damaged.`;

/** Opens a file and a player for it, until the signal aborts. */
async function load(file: File, signal: AbortSignal): Promise<{ clip: Clip; video: HTMLVideoElement }> {
  const clip = await openClip(file);
  try {
    signal.throwIfAborted();
    const video = await loadVideo(file, signal);
    signal.addEventListener('abort', () => clip.dispose());
    return { clip, video };
  } catch (error) {
    clip.dispose();
    throw error;
  }
}

function loadVideo(file: File, signal: AbortSignal): Promise<HTMLVideoElement> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'auto';
  byId('videos').append(video);
  const unload = () => {
    URL.revokeObjectURL(url);
    video.removeAttribute('src');
    video.load();
    video.remove();
  };
  signal.addEventListener('abort', unload);
  return new Promise((resolve, reject) => {
    const fail = (error: unknown) => {
      signal.removeEventListener('abort', unload);
      unload();
      reject(error);
    };
    video.addEventListener('loadeddata', () => resolve(video), { once: true, signal });
    video.addEventListener('error', () => fail(new ClipError('Your browser can’t play this video, so it can’t be previewed here.')), { once: true, signal });
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    video.src = url;
  });
}

/** The names of the files, and what the result starts out from. */
function mountTitle(clips: ReadonlyMap<SourceInfo, Clip>, editor: Editor) {
  byId('add-status').textContent = '';
  const { width, height } = editor.source;
  editor.subscribe(({ files }) => {
    const names = files.map((file) => clips.get(file)!.file.name);
    const title = byId('file-name');
    title.textContent = names.length > 1 ? `${names[0]} + ${names.length - 1} more` : names[0]!;
    title.title = names.join('\n');
    const rates = [...new Set(files.map(({ frameRate }) => Number(frameRate.toFixed(2))))];
    const sound = files.some(({ hasAudio }) => hasAudio) ? '' : ', no sound';
    byId('file-info').textContent = `${width} × ${height}, ${rates.join(' and ')} fps${sound}`;
  });
}

mountFilePicker(open, (files) => addToSession(files));

// Only in builds, as it would get in the way of the development server.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./service-worker.js').catch((error) => console.warn('Offline use is unavailable', error));
}
