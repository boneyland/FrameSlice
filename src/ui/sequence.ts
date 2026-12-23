import { fileOf } from '../core/parts';
import { formatTime } from '../core/time';
import type { Editor, SourceInfo } from '../state/editor';
import { byId, onDrag } from './dom';
import type { Player } from './player';

/** Stills drawn for each file. */
export const STILLS = 14;
const THUMB = { width: 64, height: 36 };

/**
 * The parts in the order they play, to select and drag into another order. Returns a function that redraws them, for
 * when more stills are ready.
 */
export function mountSequence(
  editor: Editor,
  player: Player,
  stills: ReadonlyMap<SourceInfo, HTMLCanvasElement[]>,
  signal: AbortSignal,
): () => void {
  const row = byId('sequence');
  const list = byId('part-list');
  const earlier = byId<HTMLButtonElement>('move-earlier');
  const later = byId<HTMLButtonElement>('move-later');
  const drawn = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();

  const select = (index: number) => {
    editor.selectPart(index);
    player.pause();
    player.seek(editor.trim.start);
  };

  const makeItem = (index: number) => {
    const button = document.createElement('button');
    button.type = 'button';
    const thumb = document.createElement('canvas');
    Object.assign(thumb, THUMB);
    const label = document.createElement('span');
    label.className = 'number';
    button.append(thumb, label);

    // Parts change places beneath the pointer, while the buttons themselves stay put.
    onDrag(
      button,
      signal,
      () => {
        button.focus();
        select(index);
        editor.beginStep();
        return ({ clientX, clientY }) => {
          const over = [...list.children].findIndex((item) => {
            const { left, right, top, bottom } = item.getBoundingClientRect();
            return clientX >= left && clientX < right && clientY >= top && clientY < bottom;
          });
          if (over >= 0) editor.movePart(over);
        };
      },
      () => {
        editor.endStep();
        (list.children[editor.state.selected] as HTMLElement | undefined)?.focus();
      },
    );
    // Pointers have already selected it on the way down; this is for the keyboard.
    button.addEventListener('click', (event) => event.detail === 0 && select(index), { signal });
    return button;
  };

  const draw = () => {
    const { files, parts, selected } = editor.state;
    const { spans } = editor;
    row.hidden = parts.length < 2;
    earlier.disabled = selected === 0;
    later.disabled = selected === parts.length - 1;
    // Only rebuilt when the count changes, so a focused button keeps its focus.
    if (list.childElementCount !== parts.length) list.replaceChildren(...parts.map((_, i) => makeItem(i)));

    parts.forEach((part, i) => {
      const button = list.children[i]!;
      const [thumb, label] = button.children as unknown as [HTMLCanvasElement, HTMLElement];
      const length = formatTime(part.end - part.start);
      label.textContent = `${i + 1} · ${length}`;
      button.setAttribute('aria-label', `Part ${i + 1}, ${length} long`);
      button.setAttribute('aria-pressed', String(i === selected));

      const index = fileOf(spans, part);
      const file = files[index]!;
      const ready = stills.get(file) ?? [];
      const middle = ((part.start + part.end) / 2 - spans[index]!.start) / file.duration;
      const still = ready[Math.min(Math.floor(middle * STILLS), ready.length - 1)];
      if (still && drawn.get(thumb) !== still) {
        drawn.set(thumb, still);
        cover(thumb, still);
      }
    });
  };

  earlier.addEventListener('click', () => editor.movePart(editor.state.selected - 1), { signal });
  later.addEventListener('click', () => editor.movePart(editor.state.selected + 1), { signal });
  // Buttons from an earlier video would be tied to it.
  list.replaceChildren();
  editor.subscribe(draw);
  return draw;
}

/** Fills the thumbnail with the still, cutting off whatever doesn't fit. */
function cover(thumb: HTMLCanvasElement, still: HTMLCanvasElement) {
  const scale = Math.max(thumb.width / still.width, thumb.height / still.height);
  const width = still.width * scale;
  const height = still.height * scale;
  thumb.getContext('2d')!.drawImage(still, (thumb.width - width) / 2, (thumb.height - height) / 2, width, height);
}
