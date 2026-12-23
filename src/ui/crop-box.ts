import { dragHandle, moveCrop, type Handle } from '../core/geometry';
import type { Editor } from '../state/editor';
import { byId, onDrag, onKeyRelease } from './dom';

const arrows: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export function mountCropBox(editor: Editor, frame: HTMLElement, signal: AbortSignal) {
  const box = byId('crop-box');
  const shade = byId('crop-shade');

  editor.subscribe(({ crop }) => {
    const { width, height } = editor.picture;
    for (const { style } of [box, shade]) {
      style.left = `${(crop.x / width) * 100}%`;
      style.top = `${(crop.y / height) * 100}%`;
      style.width = `${(crop.width / width) * 100}%`;
      style.height = `${(crop.height / height) * 100}%`;
    }
    box.setAttribute(
      'aria-label',
      `Crop area, ${crop.width} by ${crop.height}, at ${crop.x}, ${crop.y}. Arrow keys move it.`,
    );
  });

  const drag = (down: PointerEvent) => {
    const handle = (down.target as HTMLElement).dataset.handle as Handle | undefined;
    const start = editor.state.crop;
    const pixels = editor.picture.width / frame.clientWidth;
    box.focus({ preventScroll: true });
    editor.beginStep();
    return (move: PointerEvent) => {
      const dx = (move.clientX - down.clientX) * pixels;
      const dy = (move.clientY - down.clientY) * pixels;
      editor.setCrop(
        handle
          ? dragHandle(start, handle, dx, dy, editor.picture, editor.lockedRatio)
          : moveCrop(start, dx, dy, editor.picture),
      );
    };
  };
  onDrag(box, signal, drag, () => editor.endStep());

  box.addEventListener(
    'keydown',
    (event) => {
      const arrow = arrows[event.key];
      if (!arrow || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      const step = event.shiftKey ? 10 : 1;
      editor.beginStep();
      editor.setCrop(moveCrop(editor.state.crop, arrow[0] * step, arrow[1] * step, editor.picture));
    },
    { signal },
  );
  onKeyRelease(box, signal, () => editor.endStep());
}
