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
/** Aborted when another file is chosen while one is still opening. */
let loading = new AbortController();
/** Puts more files on the track of the open video. */
let addToSession = async (_files: File[]) => {};
/** Pauses the open video. */
let pauseSession = () => {};
/** Whether the open video has edits that would be lost. */
let hasUnsavedEdits = () => false;

async function open([file, ...rest]: File[]) {
  if (!file) return;
  loading.abort();
  const opening = new AbortController();
  loading = opening;
  const { signal } = opening;
  const say = (text: string, tone: 'info' | 'error' = 'info') => {
    const status = document.body.dataset.screen === 'editor' ? byId('open-status') : message;
    status.dataset.tone = tone;
    status.textContent = text;
  };
  say(`Opening ${file.name}…`);
  // The button to pause it is about to be locked.
  pauseSession();
  setLocked(document.body.dataset.screen === 'editor');

  try {
    // The video that is open stays until this one turns out to work.
    const { clip, video } = await load(file, signal).finally(() => loading === opening && setLocked(false));
    if (hasUnsavedEdits() && !confirm('Open another video? Your edits to this one haven’t been exported and will be lost.')) {
      opening.abort();
      say('');
      return;
    }
    session.abort();
    session = opening;
    // From here on it's only up to the session.
    loading = new AbortController();
    hasUnsavedEdits = () => false;
    document.body.dataset.screen = 'editor';
    message.textContent = '';

    const clips = new Map([[clip.info, clip]]);
    const editor = new Editor(clip.info, loadPreferences());
    editor.subscribe((state, previous) => {
      if (state.container !== previous.container || state.quality !== previous.quality) savePreferences(state);
    });
    hasUnsavedEdits = () => editor.hasUnsavedEdits;
    const player = new Player(editor, video, signal);
    pauseSession = () => player.pause();
    mountTitle(clips, editor);
    mountStage(editor, player, signal);
    mountTimeline(clips, editor, player, signal);
    mountInspector(editor, signal);
    mountHistory(editor, signal);
    mountSubtitles(clips, editor, signal);
    mountCommand(clips, editor, signal);
    mountExport(clips, editor, player, signal);
    addToSession = (files) => add(files, clips, editor, player, signal);
    await add(rest, clips, editor, player, signal, true);
  } catch (error) {
    if (signal.aborted) return;
    opening.abort();
    console.error(error);
    if (session === opening) document.body.dataset.screen = 'start';
    say(explain(error, file), 'error');
  }
}

/** Goes back to the open video when another takes too long to open. */
function cancelOpening() {
  loading.abort();
  // The file that was opening mustn't unlock anything later on.
  loading = new AbortController();
  setLocked(false);
  byId('open-status').textContent = '';
}

/** Keeps the open video from being edited or exported while another is opening. */
function setLocked(on: boolean) {
  byId('cancel-open').hidden = !on;
  for (const id of ['workspace', 'settings', 'export-bar', 'open-another', 'add-videos']) byId(id).inert = on;
}

/** `opening` is for files opened together with the first, which don't count as an edit. */
async function add(
  files: File[],
  clips: Map<SourceInfo, Clip>,
  editor: Editor,
  player: Player,
  signal: AbortSignal,
  opening = false,
) {
  const status = byId('add-status');
  const added: SourceInfo[] = [];
  const problems: string[] = [];
  byId('open-status').textContent = '';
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
  editor.addFiles(added, opening);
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
    let loaded = false;
    video.addEventListener('loadeddata', () => ((loaded = true), resolve(video)), { once: true, signal });
    video.addEventListener(
      'error',
      () => {
        if (loaded) reportBroken(file, video);
        else fail(new ClipError('Your browser can’t play this video, so it can’t be previewed here.'));
      },
      { signal },
    );
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    video.src = url;
  });
}

/** For a video that opened, but then turned out to be damaged further on. */
function reportBroken(file: File, video: HTMLVideoElement) {
  console.error(video.error);
  const status = byId('add-status');
  status.dataset.tone = 'error';
  status.textContent = `Your browser couldn’t play the rest of ${file.name}, so its preview has stopped. The file may be damaged. Your edits are still here, and you can try exporting them.`;
}

/** The names of the files, and what the result starts out from. */
function mountTitle(clips: ReadonlyMap<SourceInfo, Clip>, editor: Editor) {
  byId('open-status').textContent = '';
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

byId('cancel-open').addEventListener('click', cancelOpening);
mountFilePicker(open, (files) => addToSession(files));

// Only in builds, as it would get in the way of the development server.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./service-worker.js').catch((error) => console.warn('Offline use is unavailable', error));
}
