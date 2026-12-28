import './styles/base.css';
import './styles/stage.css';
import './styles/timeline.css';
import './styles/settings.css';
import './styles/layout.css';
import './styles/landscape.css';

import { ClipError, openClip, type Clip } from './media/clip';
import { watchFrames } from './media/shown-frame';
import { Editor, type SourceInfo } from './state/editor';
import { loadPreferences, savePreferences } from './state/preferences';
import { mountAbout } from './ui/about';
import { mountCommand } from './ui/command-panel';
import { mountCopyPlan } from './ui/copy-plan';
import { byId, passFocus } from './ui/dom';
import { mountExport } from './ui/export-panel';
import { mountFilePicker } from './ui/file-picker';
import { mountHistory } from './ui/history';
import { mountInspector } from './ui/inspector';
import { mountLayout } from './ui/layout';
import { setLocked } from './ui/locked';
import { mountNotices, notify } from './ui/notices';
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
/** Shows a problem with the open video, at once or when nothing is being added any more. */
let reportProblem = (_problem: string) => {};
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
    if (document.body.dataset.screen === 'editor') return notify('open-status', text, tone);
    message.dataset.tone = tone;
    message.textContent = text;
  };
  say(`Opening ${file.name}…`);
  // The button to pause it is about to be locked.
  pauseSession();
  setOpening(document.body.dataset.screen === 'editor');

  try {
    // The video that is open stays until this one turns out to work.
    const { clip, video } = await load(file, signal).finally(() => loading === opening && setOpening(false));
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
    const onCopyPlan = mountCopyPlan(clips, editor, signal);
    mountTitle(clips, editor);
    mountStage(editor, player, signal);
    mountTimeline(clips, editor, player, signal);
    mountInspector(editor, onCopyPlan, signal);
    mountHistory(editor, signal);
    mountSubtitles(clips, editor, onCopyPlan, signal);
    mountCommand(clips, editor, onCopyPlan, signal);
    mountExport(clips, editor, player, onCopyPlan, signal);
    const { add, report } = adder(clips, editor, player, signal);
    addToSession = add;
    reportProblem = report;
    await add(rest, true);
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
  setOpening(false);
  notify('open-status', '');
}

/** Keeps the open video from being edited or exported while another is opening. */
function setOpening(on: boolean) {
  setLocked(on);
  byId('export-bar').inert = on;
  const cancel = byId('cancel-open');
  if (!on) passFocus(cancel, 'open-another');
  cancel.hidden = !on;
}

/**
 * `add` puts files on the track. Files chosen while others are being added wait for those. `opening` is for files opened
 * together with the first, which don't count as an edit. `report` shows a problem beside any from adding.
 */
function adder(clips: Map<SourceInfo, Clip>, editor: Editor, player: Player, signal: AbortSignal) {
  /** Shown once nothing is waiting, as the next message would replace them. */
  let problems: string[] = [];
  let waiting = 0;
  let last = Promise.resolve();
  /** Gives up on the file being loaded, which may never finish by itself. */
  let loadingFile: AbortController | null = null;
  const cancel = byId('cancel-add');
  const showCancel = (on: boolean) => {
    if (!on) passFocus(cancel, 'add-videos', 'cancel-open', 'cancel');
    cancel.hidden = !on;
  };
  const showProblems = () => notify('add-status', problems.join(' '), problems.length ? 'error' : 'info');
  // An earlier video may have left it.
  showCancel(false);
  cancel.addEventListener('click', () => loadingFile?.abort(), { signal });

  const addNow = async (files: File[], opening: boolean) => {
    const added: SourceInfo[] = [];
    for (const file of files) {
      if (signal.aborted) return;
      notify('add-status', `Adding ${file.name}…`);
      showCancel(true);
      const current = new AbortController();
      const endWithSession = () => current.abort(signal.reason);
      signal.addEventListener('abort', endWithSession);
      loadingFile = current;
      try {
        // From when it has loaded, only the session can abort this.
        const { clip, video } = await load(file, current.signal).finally(() => (loadingFile = null));
        clips.set(clip.info, clip);
        player.addVideo(clip.info, video);
        added.push(clip.info);
      } catch (error) {
        signal.removeEventListener('abort', endWithSession);
        if (signal.aborted) return;
        if (current.signal.aborted) continue;
        console.error(error);
        problems.push(`${file.name}: ${explain(error, file)}`);
      }
    }
    if (added.length === 0) return;
    editor.addFiles(added, opening);
    player.pause();
    player.seek(editor.trim.start);
  };

  const add = (files: File[], opening = false): Promise<void> => {
    notify('open-status', '');
    if (waiting === 0) problems = [];
    waiting++;
    const turn = last
      .then(() => addNow(files, opening))
      .finally(() => {
        waiting--;
        if (waiting > 0 || signal.aborted) return;
        showCancel(false);
        showProblems();
      });
    last = turn.catch(() => {});
    return turn;
  };

  const report = (problem: string) => {
    // Those that were dismissed mustn't come back.
    if (waiting === 0 && !byId('add-status').textContent) problems = [];
    problems.push(problem);
    if (waiting === 0) showProblems();
  };

  return { add, report };
}

const explain = (error: unknown, file: File) =>
  error instanceof ClipError ? error.message : `Couldn’t open ${file.name}. The file may be damaged.`;

/** Opens a file and a player for it, until the signal aborts. */
async function load(file: File, signal: AbortSignal): Promise<{ clip: Clip; video: HTMLVideoElement }> {
  const opened = openClip(file);
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  // Reading the file may never end either.
  const clip = await Promise.race([opened, aborted]).catch((error) => {
    opened.then((late) => late.dispose(), () => {});
    throw error;
  });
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
  // Firefox would let Tab stop on it, though it has no controls.
  video.tabIndex = -1;
  watchFrames(video);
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
  reportProblem(
    `Your browser couldn’t play the rest of ${file.name}, so its preview has stopped. The file may be damaged. Your edits are still here, and you can try exporting them.`,
  );
}

/** The names of the files, and what the result starts out from. */
function mountTitle(clips: ReadonlyMap<SourceInfo, Clip>, editor: Editor) {
  notify('open-status', '');
  notify('add-status', '');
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

mountNotices();
byId('cancel-open').addEventListener('click', cancelOpening);
mountLayout();
mountAbout();
mountFilePicker(open, (files) => addToSession(files));

// Only in builds, as it would get in the way of the development server.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./service-worker.js').catch((error) => console.warn('Offline use is unavailable', error));
}
