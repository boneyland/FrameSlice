import { formatTime, parseTime, type Trim } from '../core/time';
import { fileOf, totalLength } from '../core/parts';
import type { Clip } from '../media/clip';
import type { Editor, SourceInfo } from '../state/editor';
import { byId, onDrag, onKeyRelease, showValue } from './dom';
import { mountFilm } from './film';
import type { Player } from './player';
import { mountSequence } from './sequence';
import { onTwoFingers } from './two-fingers';
import { mountZoom } from './zoom';

/** How far, in pixels, the pointer moves before a press on a part becomes a drag. */
const DRAG_THRESHOLD = 4;

export function mountTimeline(clips: ReadonlyMap<SourceInfo, Clip>, editor: Editor, player: Player, signal: AbortSignal) {
  const track = byId('track');
  const playhead = byId('playhead');
  const playButton = byId<HTMLButtonElement>('play');
  const clock = byId('clock');
  const speed = byId<HTMLSelectElement>('speed');
  const length = byId('clip-length');
  const segments = byId('segments');
  const splitButton = byId<HTMLButtonElement>('split');
  const addButton = byId<HTMLButtonElement>('add-part');
  const removeButton = byId<HTMLButtonElement>('remove-part');
  const percent = (time: number) => `${(Math.min(time, editor.duration) / editor.duration) * 100}%`;
  const timeAt = (event: PointerEvent) => {
    const { left, width } = track.getBoundingClientRect();
    return ((event.clientX - left) / width) * editor.duration;
  };

  const view = mountZoom(editor, () => player.time, signal);
  /** By file, as the time on the track also changes when files before it come and go. */
  const position = () => ({ file: player.file, time: player.video.currentTime });
  let shown = position();
  /** Off while a part is dragged or the track swiped, as the view then follows the pointer. */
  let following = true;
  /** Keeps the playhead in sight as it moves, but leaves the view alone when it doesn't. */
  const follow = () => {
    const now = position();
    const moved = now.file !== shown.file || now.time !== shown.time;
    shown = now;
    if (following && moved) view.reveal(player.time, player.playing);
  };

  const edges = (['start', 'end'] as const).map((edge) => ({
    edge,
    handle: byId(`trim-${edge}`),
    field: byId<HTMLInputElement>(`trim-${edge}-time`),
  }));

  const trimFields = edges[0].field.closest<HTMLElement>('.trim-fields')!;

  const setEdge = (edge: keyof Trim, time: number) => {
    editor.setTrim(edge, time);
    player.pause();
    player.seek(editor.trim[edge], fileOf(editor.spans, editor.trim));
  };

  /** Dims what is removed, and outlines what is kept, numbered in the order it plays. */
  const drawSegments = () => {
    const { parts, selected } = editor.state;
    const { duration } = editor;
    const segment = (name: string, start: number, end: number) => {
      const element = document.createElement('div');
      element.className = name;
      element.style.left = percent(start);
      element.style.right = `calc(100% - ${percent(end)})`;
      return element;
    };
    const onTrack = [...parts].sort((a, b) => a.start - b.start);
    segments.replaceChildren(
      ...[...onTrack, { start: duration, end: duration }].map(({ start }, i) => segment('cut', onTrack[i - 1]?.end ?? 0, start)),
      ...parts.map(({ start, end }, i) => {
        const kept = segment(i === selected ? 'kept selected' : 'kept', start, end);
        if (parts.length > 1) kept.dataset.number = String(i + 1);
        return kept;
      }),
    );
  };

  const updateButtons = () => {
    splitButton.disabled = !editor.canSplit(player.time);
    addButton.disabled = !editor.canAdd(player.time);
    removeButton.disabled = editor.state.parts.length < 2;
  };

  const showTime = () => {
    playhead.style.left = percent(player.time);
    clock.textContent = formatTime(player.time);
    follow();
    updateButtons();
    playButton.dataset.playing = String(player.playing);
    playButton.setAttribute('aria-label', player.playing ? 'Pause' : 'Play');
  };

  editor.subscribe(({ parts }) => {
    const { trim, trimLimits } = editor;
    drawSegments();
    showTime();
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
    // The most characters a time can have here, for the fields to make room for.
    trimFields.style.setProperty('--time', String(formatTime(editor.duration).length));
  });

  for (const { edge, handle, field } of edges) {
    const drag = (down: PointerEvent) => {
      const grabbedAt = timeAt(down) - editor.trim[edge];
      // Scrolling the handle into view would move the track under the pointer.
      handle.focus({ preventScroll: true });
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

  const film = byId('film');
  const partAt = (time: number) => editor.state.parts.findIndex(({ start, end }) => time >= start && time < end);
  const showGrab = (event: PointerEvent) => film.toggleAttribute('data-grab', editor.canShift(partAt(timeAt(event))));

  // Drags a part along the track when it has room to move, and the playhead otherwise.
  onDrag(
    film,
    signal,
    (down) => {
      const time = timeAt(down);
      const index = partAt(time);
      editor.selectPart(index);
      player.pause();
      player.seek(time);
      if (!editor.canShift(index)) return (move) => player.seek(timeAt(move));

      const grabbedAt = time - editor.trim.start;
      let dragging = false;
      return (move) => {
        if (!dragging && Math.abs(move.clientX - down.clientX) < DRAG_THRESHOLD) return;
        if (!dragging) editor.beginStep();
        dragging = true;
        following = false;
        film.toggleAttribute('data-grabbing', true);
        const { start } = editor.trim;
        const pointer = timeAt(move);
        editor.shiftPart(pointer - grabbedAt);
        player.seek(editor.trim.start, fileOf(editor.spans, editor.trim));
        if (editor.trim.start !== start) view.reveal(pointer);
      };
    },
    () => {
      film.removeAttribute('data-grabbing');
      if (!following) {
        // The last seek may not have been reported yet, and mustn't move the view once it is.
        shown = position();
        following = true;
      }
      editor.endStep();
    },
  );
  film.addEventListener('pointermove', showGrab, { signal });

  onDrag(playhead, signal, (down) => {
    const grabbedAt = timeAt(down) - player.time;
    player.pause();
    return (move) => player.seek(timeAt(move) - grabbedAt);
  });

  onTwoFingers(byId('track-scroll'), signal, {
    press() {
      const { files, selected } = editor.state;
      const { file, time } = player;
      return () => {
        editor.cancelStep();
        editor.selectPart(selected);
        player.seek(time, files.indexOf(file));
      };
    },
    // The playhead goes back to where it was, which may be out of sight.
    begin: () => void (following = false),
    end() {
      shown = position();
      following = true;
    },
  });

  splitButton.addEventListener('click', () => editor.split(player.time), { signal });
  addButton.addEventListener('click', () => editor.add(player.time), { signal });
  removeButton.addEventListener('click', () => editor.removePart(), { signal });

  playButton.addEventListener('click', () => player.toggle(), { signal });
  player.onTick(showTime);
  speed.value = String(player.speed);
  speed.addEventListener('change', () => (player.speed = Number(speed.value)), { signal });

  document.addEventListener(
    'keydown',
    (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('input, select, textarea, [inert]') || event.ctrlKey || event.metaKey || event.altKey) return;
      if (byId('workspace').inert) return;
      // Caps Lock makes them capitals.
      const letter = event.key.toLowerCase();
      if (event.key === ' ' && !target.closest('button, summary')) player.toggle();
      else if (event.key === 'ArrowLeft') player.step(event.shiftKey ? -10 : -1);
      else if (event.key === 'ArrowRight') player.step(event.shiftKey ? 10 : 1);
      else if (letter === 'i') setEdge('start', player.time);
      else if (letter === 'o') setEdge('end', player.time);
      else if (letter === 's') editor.split(player.time);
      else if (letter === 'a') editor.add(player.time);
      else if (event.key === '+' || event.key === '=') view.zoomIn();
      else if (event.key === '-') view.zoomOut();
      else if (event.key === '0') view.fit();
      else if (event.key === '[') editor.movePart(editor.state.selected - 1);
      else if (event.key === ']') editor.movePart(editor.state.selected + 1);
      else if (event.key === 'Delete' || event.key === 'Backspace') editor.removePart();
      else return;
      event.preventDefault();
    },
    { signal },
  );

  const stills = new Map<SourceInfo, HTMLCanvasElement[]>();
  const drawSequence = mountSequence(clips, editor, player, stills, signal);
  mountFilm(clips, editor, view, stills, drawSequence, signal);
}
