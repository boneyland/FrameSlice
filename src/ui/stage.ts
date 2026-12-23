import { fitInside } from '../core/geometry';
import type { Editor } from '../state/editor';
import { mountCropBox } from './crop-box';
import { byId } from './dom';
import type { Player } from './player';
import { mountResult } from './result';

/** The picture area: the turned video with its crop box, or a preview of the finished result. */
export function mountStage(editor: Editor, player: Player, signal: AbortSignal) {
  const stage = byId('stage');
  const frame = byId('frame');

  const layout = () => {
    const { picture, source } = editor;
    const style = getComputedStyle(stage);
    const width = stage.clientWidth - parseFloat(style.paddingLeft) * 2;
    const height = stage.clientHeight - parseFloat(style.paddingTop) * 2;
    const scale = Math.max(0, Math.min(width / picture.width, height / picture.height));
    frame.style.width = `${picture.width * scale}px`;
    frame.style.height = `${picture.height * scale}px`;
    const { rotation, mirrored } = editor.state.orientation;
    // CSS applies the last function first: rotate, then mirror.
    const transform = `translate(-50%, -50%) scaleX(${mirrored ? -1 : 1}) rotate(${rotation}deg)`;
    for (const [file, { style }] of player.videos) {
      const { width, height } = fitInside(file, source);
      Object.assign(style, { width: `${width * scale}px`, height: `${height * scale}px`, transform });
    }
  };

  editor.subscribe((state, previous) => {
    if (state === previous || state.orientation !== previous.orientation || state.files !== previous.files) layout();
  });
  const observer = new ResizeObserver(layout);
  observer.observe(stage);
  signal.addEventListener('abort', () => observer.disconnect());

  mountCropBox(editor, frame, signal);
  const result = mountResult(editor, player);

  const tabs = [byId<HTMLButtonElement>('view-edit'), byId<HTMLButtonElement>('view-result')];
  const show = (view: 'edit' | 'result') => {
    stage.dataset.view = view;
    tabs[0].setAttribute('aria-pressed', String(view === 'edit'));
    tabs[1].setAttribute('aria-pressed', String(view === 'result'));
    result.setActive(view === 'result');
  };
  tabs[0].addEventListener('click', () => show('edit'), { signal });
  tabs[1].addEventListener('click', () => show('result'), { signal });
  show('edit');
}
