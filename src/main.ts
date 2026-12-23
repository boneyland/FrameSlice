import './styles/base.css';
import './styles/stage.css';
import './styles/timeline.css';
import './styles/settings.css';

import { ClipError, openClip } from './media/clip';
import { Editor } from './state/editor';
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

const video = byId<HTMLVideoElement>('video');
const message = byId('message');

/** Everything belonging to the open clip is torn down by aborting this. */
let session = new AbortController();

async function open(file: File) {
  const opening = new AbortController();
  session.abort();
  session = opening;
  message.dataset.tone = 'info';
  message.textContent = `Opening ${file.name}…`;
  document.body.dataset.screen = 'start';

  try {
    const clip = await openClip(file);
    if (opening.signal.aborted) return clip.dispose();
    opening.signal.addEventListener('abort', () => clip.dispose());

    await loadVideo(file, opening.signal);
    if (opening.signal.aborted) return;

    document.body.dataset.screen = 'editor';
    message.textContent = '';
    byId('file-name').textContent = file.name;
    const { width, height, frameRate } = clip.info;
    byId('file-info').textContent = `${width} × ${height}, ${Number(frameRate.toFixed(2))} fps${clip.info.hasAudio ? '' : ', no sound'}`;

    const editor = new Editor(clip.info);
    const player = new Player(video, editor, opening.signal);
    mountStage(editor, player, opening.signal);
    mountTimeline(clip, editor, player, opening.signal);
    mountInspector(editor, opening.signal);
    mountHistory(editor, opening.signal);
    mountSubtitles(clip, editor, opening.signal);
    mountCommand(clip.file.name, editor, opening.signal);
    mountExport(clip, editor, player, opening.signal);
  } catch (error) {
    if (opening.signal.aborted) return;
    opening.abort();
    console.error(error);
    document.body.dataset.screen = 'start';
    message.dataset.tone = 'error';
    message.textContent = error instanceof ClipError ? error.message : `Couldn’t open ${file.name}. The file may be damaged.`;
  }
}

function loadVideo(file: File, signal: AbortSignal): Promise<void> {
  const url = URL.createObjectURL(file);
  signal.addEventListener('abort', () => {
    URL.revokeObjectURL(url);
    video.removeAttribute('src');
    video.load();
  });
  return new Promise((resolve, reject) => {
    video.addEventListener('loadeddata', () => resolve(), { once: true, signal });
    video.addEventListener('error', () => reject(new ClipError('Your browser can’t play this video, so it can’t be previewed here.')), { once: true, signal });
    video.src = url;
  });
}

mountFilePicker(open);
