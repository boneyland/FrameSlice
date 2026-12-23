import { formatTime, parseTime, type Trim } from '../core/time';
import { fileOf, totalLength } from '../core/parts';
import type { Clip } from '../media/clip';
import { filmstrip } from '../media/filmstrip';
import type { Editor, SourceInfo } from '../state/editor';
import { byId, onDrag, onKeyRelease, showValue } from './dom';
import type { Player } from './player';
import { mountSequence, STILLS } from './sequence';

const STILL_HEIGHT = 96;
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

  const edges = (['start', 'end'] as const).map((edge) => ({
    edge,
    handle: byId(`trim-${edge}`),
    field: byId<HTMLInputElement>(`trim-${edge}-time`),
  }));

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
        film.toggleAttribute('data-grabbing', true);
        editor.shiftPart(timeAt(move) - grabbedAt);
        player.seek(editor.trim.start, fileOf(editor.spans, editor.trim));
      };
    },
    () => {
      film.removeAttribute('data-grabbing');
      editor.endStep();
    },
  );
  film.addEventListener('pointermove', showGrab, { signal });

  onDrag(playhead, signal, (down) => {
    const grabbedAt = timeAt(down) - player.time;
    player.pause();
    return (move) => player.seek(timeAt(move) - grabbedAt);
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
      if (target.closest('input, select, [inert]') || event.ctrlKey || event.metaKey || event.altKey) return;
      if (byId('workspace').inert) return;
      if (event.key === ' ' && !target.closest('button')) player.toggle();
      else if (event.key === 'ArrowLeft') player.step(event.shiftKey ? -10 : -1);
      else if (event.key === 'ArrowRight') player.step(event.shiftKey ? 10 : 1);
      else if (event.key === 'i') setEdge('start', player.time);
      else if (event.key === 'o') setEdge('end', player.time);
      else if (event.key === 's') editor.split(player.time);
      else if (event.key === 'a') editor.add(player.time);
      else if (event.key === '[') editor.movePart(editor.state.selected - 1);
      else if (event.key === ']') editor.movePart(editor.state.selected + 1);
      else if (event.key === 'Delete' || event.key === 'Backspace') editor.removePart();
      else return;
      event.preventDefault();
    },
    { signal },
  );

  const stills = new Map<SourceInfo, HTMLCanvasElement[]>();
  const drawSequence = mountSequence(editor, player, stills, signal);
  mountFilm(clips, editor, stills, drawSequence, signal);
}

/** One strip of stills for each file, as wide as the file is long. `onStill` runs as each still becomes ready. */
function mountFilm(
  clips: ReadonlyMap<SourceInfo, Clip>,
  editor: Editor,
  stills: Map<SourceInfo, HTMLCanvasElement[]>,
  onStill: () => void,
  signal: AbortSignal,
) {
  const film = byId('film');
  const strips = new Map<SourceInfo, HTMLElement>();
  let drawing = Promise.resolve();

  const strip = (file: SourceInfo) => {
    const known = strips.get(file);
    if (known) return known;
    const clip = clips.get(file)!;
    const element = document.createElement('div');
    element.className = 'strip';
    // Shares below 1 in total wouldn't fill the track.
    element.style.flexGrow = String(file.duration * 1000);
    element.dataset.name = clip.file.name;
    strips.set(file, element);
    const ready: HTMLCanvasElement[] = [];
    stills.set(file, ready);
    // One file at a time, to go easy on memory.
    drawing = drawing.then(async () => {
      try {
        for await (const still of filmstrip(clip, STILLS, STILL_HEIGHT, signal)) {
          if (signal.aborted) return;
          element.append(still);
          ready.push(still);
          onStill();
        }
      } catch (error) {
        // The strip is decoration; trimming works without it.
        if (!signal.aborted) console.warn('Could not draw the filmstrip', error);
      }
    });
    return element;
  };

  editor.subscribe(({ files }, previous) => {
    if (files === previous.files && film.contains(strips.get(files[0]!) ?? null)) return;
    film.replaceChildren(...files.map(strip));
    film.toggleAttribute('data-named', files.length > 1);
  });
}
