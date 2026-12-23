import { formatTime, parseTime, type Trim } from '../core/time';
import type { Clip } from '../media/clip';
import { filmstrip } from '../media/filmstrip';
import type { Editor } from '../state/editor';
import { byId, onDrag, showValue } from './dom';
import type { Player } from './player';

const STILLS = 14;
const STILL_HEIGHT = 96;

export function mountTimeline(clip: Clip, editor: Editor, player: Player, signal: AbortSignal) {
  const track = byId('track');
  const playhead = byId('playhead');
  const playButton = byId<HTMLButtonElement>('play');
  const clock = byId('clock');
  const length = byId('clip-length');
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
    player.seek(editor.state.trim[edge]);
  };

  editor.subscribe(({ trim }) => {
    track.style.setProperty('--start', percent(trim.start));
    track.style.setProperty('--end', percent(trim.end));
    for (const { edge, handle, field } of edges) {
      handle.setAttribute('aria-valuemax', String(duration));
      handle.setAttribute('aria-valuenow', trim[edge].toFixed(2));
      handle.setAttribute('aria-valuetext', formatTime(trim[edge]));
      showValue(field, formatTime(trim[edge]));
    }
    length.textContent = formatTime(trim.end - trim.start);
  });

  for (const { edge, handle, field } of edges) {
    onDrag(handle, signal, (down) => {
      const grabbedAt = timeAt(down) - editor.state.trim[edge];
      handle.focus();
      return (move) => setEdge(edge, timeAt(move) - grabbedAt);
    });
    handle.addEventListener(
      'keydown',
      (event) => {
        const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (!direction) return;
        event.preventDefault();
        event.stopPropagation();
        setEdge(edge, editor.state.trim[edge] + direction * (event.shiftKey ? 1 : 0.1));
      },
      { signal },
    );
    field.addEventListener(
      'change',
      () => {
        const time = parseTime(field.value);
        if (time !== null) setEdge(edge, time);
        field.value = formatTime(editor.state.trim[edge]);
      },
      { signal },
    );
    byId(`mark-${edge}`).addEventListener('click', () => setEdge(edge, player.time), { signal });
  }

  onDrag(byId('film'), signal, (down) => {
    player.pause();
    player.seek(timeAt(down));
    return (move) => player.seek(timeAt(move));
  });

  playButton.addEventListener('click', () => player.toggle(), { signal });
  const showTime = () => {
    playhead.style.left = percent(player.time);
    clock.textContent = formatTime(player.time);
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
