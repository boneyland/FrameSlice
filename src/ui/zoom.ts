import { clamp } from '../core/geometry';
import { fileAt } from '../core/parts';
import type { Trim } from '../core/time';
import { maxZoom } from '../core/zoom';
import type { Editor } from '../state/editor';
import { byId } from './dom';

const STEP = 2;
/** Space beside the track for the trim handles and the area around them that can be grabbed. Matches the padding in timeline.css. */
const MARGIN = 19;

export type TrackView = {
  /** 1 when the whole track fits. */
  readonly zoom: number;
  /** The stretch of time on screen. */
  readonly visible: Trim;
  /** Seconds covered by one pixel. */
  readonly secondsPerPixel: number;
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
  /** Scrolls if `time` is out of sight. When playing, it leaves room for what comes next. */
  reveal(time: number, playing?: boolean): void;
  /** Runs after zooming, scrolling and resizing. */
  onChange(listener: () => void): void;
};

/** Stretches the track inside its scroller. Everything on the track is placed in percentages, so it follows along. */
export function mountZoom(editor: Editor, playheadTime: () => number, signal: AbortSignal): TrackView {
  const scroller = byId('track-scroll');
  const track = byId('track');
  const timeline = byId('timeline');
  const zoomInButton = byId<HTMLButtonElement>('zoom-in');
  const zoomOutButton = byId<HTMLButtonElement>('zoom-out');
  const fitButton = byId<HTMLButtonElement>('zoom-fit');
  const listeners = new Set<() => void>();
  let zoom = 1;
  /** The width last laid out for, and the time that was at its left edge. */
  let laidOut = { width: 0, start: 0 };
  /** The files that `zoom` was chosen for, and the length of the track they made. */
  let { files } = editor.state;
  let { duration, spans } = editor;

  // Not clientWidth, which is rounded: zooming multiplies the difference.
  const room = () => Math.max(1, scroller.getBoundingClientRect().width - 2 * MARGIN);
  /** Of the whole track, on screen or not. */
  const trackWidth = () => Math.max(1, track.getBoundingClientRect().width);
  const limit = () => maxZoom(editor.duration, room());
  /** Pixels from the start of the track. */
  const position = (time: number) => (time / editor.duration) * trackWidth();
  const timeAt = (pixels: number) => (pixels / trackWidth()) * editor.duration;
  const inSight = (time: number) => {
    const offset = position(time) - scroller.scrollLeft;
    return offset >= -MARGIN && offset <= room() + MARGIN;
  };

  const refresh = () => {
    // Narrowing can scroll the track before the resize below has been dealt with.
    if (laidOut.width && laidOut.width !== room()) return;
    laidOut = { width: room(), start: timeAt(scroller.scrollLeft) };
    zoomInButton.disabled = zoom >= limit();
    scroller.toggleAttribute('data-zoomed', zoom > 1);
    // Keeps the strip to swipe on clear of it. Some browsers draw it over the content instead, taking no room.
    timeline.style.setProperty('--scrollbar', `${scroller.offsetHeight - scroller.clientHeight}px`);
    zoomOutButton.disabled = fitButton.disabled = zoom <= 1;
    for (const listener of listeners) listener();
  };

  /** Keeps `anchor` where it is on screen. */
  const setZoom = (wanted: number, anchor: number) => {
    const offset = position(anchor) - scroller.scrollLeft;
    zoom = clamp(wanted, 1, limit());
    track.style.width = `${zoom * 100}%`;
    scroller.scrollLeft = position(anchor) - offset;
    refresh();
  };

  /** Lays the track out afresh, with `start` at the left edge. */
  const layOut = (wanted: number, start: number) => {
    laidOut.width = 0;
    zoom = clamp(wanted, 1, limit());
    track.style.width = `${zoom * 100}%`;
    scroller.scrollLeft = position(start);
    refresh();
  };

  /** Where footage that was at `time` lies now that files have come or gone. If it's gone, what came after it. */
  const relocate = (time: number) => {
    const index = fileAt(spans, time);
    const next = files.findIndex((file, i) => i >= index && editor.state.files.includes(file));
    if (next < 0) return editor.duration;
    const { start } = editor.spans[editor.state.files.indexOf(files[next]!)]!;
    return next === index ? start + time - spans[index]!.start : start;
  };

  /** Keeps the scale and the footage on screen when files come and go, unless the whole track is shown. */
  const keepScale = () => {
    if (files === editor.state.files) return;
    const wanted = zoom === 1 ? 1 : (zoom * editor.duration) / duration;
    const start = relocate(laidOut.start);
    ({ files } = editor.state);
    ({ duration, spans } = editor);
    layOut(wanted, start);
  };

  const anchor = () => {
    const time = playheadTime();
    return inSight(time) ? time : timeAt(scroller.scrollLeft + room() / 2);
  };
  const view: TrackView = {
    get zoom() {
      return zoom;
    },
    get visible() {
      const { scrollLeft } = scroller;
      return { start: Math.max(0, timeAt(scrollLeft - MARGIN)), end: Math.min(editor.duration, timeAt(scrollLeft + room() + MARGIN)) };
    },
    get secondsPerPixel() {
      return timeAt(1);
    },
    zoomIn: () => setZoom(zoom * STEP, anchor()),
    zoomOut: () => setZoom(zoom / STEP, anchor()),
    fit: () => setZoom(1, 0),
    reveal(time, playing = false) {
      // The player can get here before the subscription below.
      keepScale();
      if (zoom === 1 || inSight(time)) return;
      const target = position(time);
      if (playing) scroller.scrollLeft = target - room() * 0.1;
      else scroller.scrollLeft = target < scroller.scrollLeft ? target : target - room();
    },
    onChange: (listener) => void listeners.add(listener),
  };

  zoomInButton.addEventListener('click', view.zoomIn, { signal });
  zoomOutButton.addEventListener('click', view.zoomOut, { signal });
  fitButton.addEventListener('click', view.fit, { signal });
  // Browsers report a pinch on a trackpad as Ctrl and the wheel.
  scroller.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const pixels = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 30);
      const time = clamp(timeAt(event.clientX - track.getBoundingClientRect().left), 0, editor.duration);
      setZoom(zoom * Math.exp(-pixels * 0.005), time);
    },
    { signal, passive: false },
  );
  scroller.addEventListener('scroll', refresh, { signal });

  const resized = new ResizeObserver(() => layOut(zoom, laidOut.start));
  resized.observe(scroller);
  signal.addEventListener('abort', () => resized.disconnect());
  editor.subscribe(keepScale);
  view.fit();
  return view;
}
