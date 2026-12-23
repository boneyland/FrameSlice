import { formatTime, parseTime, type Trim } from '../core/time';
import { totalLength } from '../core/parts';
import type { Clip } from '../media/clip';
import { filmstrip } from '../media/filmstrip';
import type { Editor } from '../state/editor';
import { byId, onDrag, onKeyRelease, showValue } from './dom';
import type { Player } from './player';

const STILLS = 14;
const STILL_HEIGHT = 96;

export function mountTimeline(clip: Clip, editor: Editor, player: Player, signal: AbortSignal) {
  const track = byId('track');
  const playhead = byId('playhead');
  const playButton = byId<HTMLButtonElement>('play');
  const clock = byId('clock');
  const length = byId('clip-length');
  const segments = byId('segments');
  const partList = byId('part-list');
  const splitButton = byId<HTMLButtonElement>('split');
  const addButton = byId<HTMLButtonElement>('add-part');
  const removeButton = byId<HTMLButtonElement>('remove-part');
  const { duration } = editor.source;
  const percent = (time: number) => `${(Math.min(time, duration) / duration) * 100}%`;
  const timeAt = (event: PointerEvent) => {
    const { left, width } = track.getBoundingClientRect();
    return ((event.clientX - left) / width) * duration;
  };

  const edges = (['start', 'end'] as const).map((edge) => ({
    edge,
    handle: byId(`trim-${edge}`),
    field: byId<HTMLInputElement>(`trim-${edge}-time`),
  }));

  const setEdge = (edge: keyof Trim, time: number) => {
    editor.setTrim(edge, time);
    player.pause();
    player.seek(editor.trim[edge]);
  };

  const selectPart = (index: number) => {
    editor.selectPart(index);
    player.pause();
    player.seek(editor.trim.start);
  };

  /** Dims what is removed and outlines what is kept. */
  const drawSegments = () => {
    const { parts, selected } = editor.state;
    const segment = (name: string, start: number, end: number) => {
      const element = document.createElement('div');
      element.className = name;
      element.style.left = percent(start);
      element.style.right = `calc(100% - ${percent(end)})`;
      return element;
    };
    segments.replaceChildren(
      ...[...parts, { start: duration, end: duration }].map(({ start }, i) => segment('cut', parts[i - 1]?.end ?? 0, start)),
      ...parts.map(({ start, end }, i) => segment(i === selected ? 'kept selected' : 'kept', start, end)),
    );
  };

  const drawPartList = () => {
    const { parts, selected } = editor.state;
    partList.hidden = parts.length < 2;
    // Only rebuilt when the count changes, so a focused button keeps its focus.
    if (partList.childElementCount !== parts.length) {
      partList.replaceChildren(
        ...parts.map((_, i) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = String(i + 1);
          button.setAttribute('aria-label', `Part ${i + 1}`);
          button.addEventListener('click', () => selectPart(i), { signal });
          return button;
        }),
      );
    }
    [...partList.children].forEach((button, i) => button.setAttribute('aria-pressed', String(i === selected)));
  };

  const updateButtons = () => {
    splitButton.disabled = !editor.canSplit(player.time);
    addButton.disabled = !editor.canAdd(player.time);
    removeButton.disabled = editor.state.parts.length < 2;
  };

  editor.subscribe(({ parts }) => {
    const { trim, trimLimits } = editor;
    drawSegments();
    drawPartList();
    updateButtons();
    track.style.setProperty('--start', percent(trim.start));
    track.style.setProperty('--end', percent(trim.end));
    for (const { edge, handle, field } of edges) {
      handle.setAttribute('aria-valuemin', trimLimits.start.toFixed(2));
      handle.setAttribute('aria-valuemax', trimLimits.end.toFixed(2));
      handle.setAttribute('aria-valuenow', trim[edge].toFixed(2));
      handle.setAttribute('aria-valuetext', formatTime(trim[edge]));
      showValue(field, formatTime(trim[edge]));
    }
    length.textContent = formatTime(totalLength(parts));
  });

  for (const { edge, handle, field } of edges) {
    const drag = (down: PointerEvent) => {
      const grabbedAt = timeAt(down) - editor.trim[edge];
      handle.focus();
      editor.beginStep();
      return (move: PointerEvent) => setEdge(edge, timeAt(move) - grabbedAt);
    };
    onDrag(handle, signal, drag, () => editor.endStep());
    onKeyRelease(handle, signal, () => editor.endStep());
    handle.addEventListener(
      'keydown',
      (event) => {
        const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (!direction) return;
        event.preventDefault();
        event.stopPropagation();
        editor.beginStep();
        setEdge(edge, editor.trim[edge] + direction * (event.shiftKey ? 1 : 0.1));
      },
      { signal },
    );
    field.addEventListener(
      'change',
      () => {
        const time = parseTime(field.value);
        if (time !== null) setEdge(edge, time);
        field.value = formatTime(editor.trim[edge]);
      },
      { signal },
    );
    byId(`mark-${edge}`).addEventListener('click', () => setEdge(edge, player.time), { signal });
  }

  onDrag(byId('film'), signal, (down) => {
    const time = timeAt(down);
    editor.selectPart(editor.state.parts.findIndex(({ start, end }) => time >= start && time < end));
    player.pause();
    player.seek(time);
    return (move) => player.seek(timeAt(move));
  });

  splitButton.addEventListener('click', () => editor.split(player.time), { signal });
  addButton.addEventListener('click', () => editor.add(player.time), { signal });
  removeButton.addEventListener('click', () => editor.removePart(), { signal });

  playButton.addEventListener('click', () => player.toggle(), { signal });
  const showTime = () => {
    playhead.style.left = percent(player.time);
    clock.textContent = formatTime(player.time);
    updateButtons();
    playButton.dataset.playing = String(player.playing);
    playButton.setAttribute('aria-label', player.playing ? 'Pause' : 'Play');
  };
  player.onTick(showTime);
  showTime();

  document.addEventListener(
    'keydown',
    (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('input, select, [inert]') || event.ctrlKey || event.metaKey || event.altKey) return;
      if (byId('workspace').inert) return;
      if (event.key === ' ' && !target.closest('button')) player.toggle();
      else if (event.key === 'ArrowLeft') player.step(event.shiftKey ? -10 : -1);
      else if (event.key === 'ArrowRight') player.step(event.shiftKey ? 10 : 1);
      else if (event.key === 'i') setEdge('start', player.time);
      else if (event.key === 'o') setEdge('end', player.time);
      else if (event.key === 's') editor.split(player.time);
      else if (event.key === 'a') editor.add(player.time);
      else if (event.key === 'Delete' || event.key === 'Backspace') editor.removePart();
      else return;
      event.preventDefault();
    },
    { signal },
  );

  void drawFilmstrip(clip, signal);
}

async function drawFilmstrip(clip: Clip, signal: AbortSignal) {
  const film = byId('film');
  film.replaceChildren();
  try {
    for await (const still of filmstrip(clip, STILLS, STILL_HEIGHT, signal)) {
      if (signal.aborted) return;
      film.append(still);
    }
  } catch (error) {
    // The strip is decoration; trimming works without it.
    if (!signal.aborted) console.warn('Could not draw the filmstrip', error);
  }
}
