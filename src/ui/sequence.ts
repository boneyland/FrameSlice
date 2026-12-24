import { fileOf } from '../core/parts';
import { formatTime } from '../core/time';
import type { Clip } from '../media/clip';
import type { Editor, SourceInfo } from '../state/editor';
import { byId, cover, onDrag } from './dom';
import type { Player } from './player';

/** Stills drawn for each file. */
export const STILLS = 14;
const THUMB = { width: 64, height: 36 };

/**
 * The parts in the order they play, to select and drag into another order. Returns a function that redraws them, for
 * when more stills are ready.
 */
export function mountSequence(
  clips: ReadonlyMap<SourceInfo, Clip>,
  editor: Editor,
  player: Player,
  stills: ReadonlyMap<SourceInfo, HTMLCanvasElement[]>,
  signal: AbortSignal,
): () => void {
  const row = byId('sequence');
  const list = byId('part-list');
  const earlier = byId<HTMLButtonElement>('move-earlier');
  const later = byId<HTMLButtonElement>('move-later');
  /** The part last scrolled to, and among how many. */
  let inSight = '';
  /** A list that scrolls would move the parts under the pointer. */
  let dragging = false;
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
    const place = document.createElement('span');
    place.className = 'place number';
    const length = document.createElement('span');
    length.className = 'time number';
    button.append(thumb, place, length);

    // Whether the press is a touch that may become a swipe, which only selects.
    let tapped = false;
    // Parts change places beneath the pointer, while the buttons themselves stay put.
    onDrag(
      button,
      signal,
      ({ pointerType }) => {
        tapped = pointerType === 'touch' && document.body.dataset.layout === 'short';
        if (tapped) return null;
        dragging = true;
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
        dragging = false;
        editor.endStep();
        (list.children[editor.state.selected] as HTMLElement | undefined)?.focus();
      },
    );
    // Other presses have already selected it on the way down; this is for taps and the keyboard.
    button.addEventListener('click', (event) => (tapped || event.detail === 0) && select(index), { signal });
    return button;
  };

  /** Scrolls only the list, as the page or panel around it may be showing something else. */
  const bringIntoSight = (item: Element) => {
    const { paddingTop, paddingBottom } = getComputedStyle(list);
    const box = list.getBoundingClientRect();
    const { top, bottom } = item.getBoundingClientRect();
    const above = box.top + parseFloat(paddingTop) - top;
    const below = bottom - (box.bottom - parseFloat(paddingBottom));
    if (above > 0) list.scrollTop -= above;
    else if (below > 0) list.scrollTop += below;
  };

  const draw = () => {
    const { files, parts, selected } = editor.state;
    const { spans } = editor;
    row.hidden = parts.length < 2;
    earlier.disabled = selected === 0;
    later.disabled = selected === parts.length - 1;
    // Only rebuilt when the count changes, so a focused button keeps its focus.
    if (list.childElementCount !== parts.length) list.replaceChildren(...parts.map((_, i) => makeItem(i)));

    // Room for the widest of each, so that every button stays the same width whatever the order.
    const lengths = parts.map(({ start, end }) => formatTime(end - start));
    list.style.setProperty('--digits', String(String(parts.length).length));
    list.style.setProperty('--time', String(Math.max(...lengths.map((length) => length.length))));

    parts.forEach((part, i) => {
      const button = list.children[i] as HTMLElement;
      const [thumb, place, time] = button.children as unknown as [HTMLCanvasElement, HTMLElement, HTMLElement];
      const length = lengths[i]!;
      const index = fileOf(spans, part);
      const file = files[index]!;
      const name = files.length > 1 ? clips.get(file)!.file.name : null;
      place.textContent = String(i + 1);
      time.textContent = length;
      button.setAttribute('aria-label', `Part ${i + 1}, ${length} long${name === null ? '' : `, from ${name}`}`);
      button.setAttribute('aria-pressed', String(i === selected));
      if (name === null) button.removeAttribute('title');
      else button.title = name;

      const ready = stills.get(file) ?? [];
      const middle = ((part.start + part.end) / 2 - spans[index]!.start) / file.duration;
      const still = ready[Math.min(Math.floor(middle * STILLS), ready.length - 1)];
      if (still && drawn.get(thumb) !== still) {
        drawn.set(thumb, still);
        cover(thumb, still);
      }
    });

    const now = `${selected} of ${parts.length}`;
    if (dragging || now === inSight) return;
    inSight = now;
    bringIntoSight(list.children[selected]!);
  };

  earlier.addEventListener('click', () => editor.movePart(editor.state.selected - 1), { signal });
  later.addEventListener('click', () => editor.movePart(editor.state.selected + 1), { signal });
  // Buttons from an earlier video would be tied to it.
  list.replaceChildren();
  editor.subscribe(draw);
  return draw;
}
