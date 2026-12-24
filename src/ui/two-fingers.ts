import { clamp } from '../core/geometry';
import { endDrags, isDragging } from './dom';

/** How far, in pixels, and how long, in milliseconds, the first finger may drag something and still turn out to be one of two. */
const SLACK = 10;
const GRACE = 250;
/** How long, in milliseconds, before the release counts towards the speed. Fingers that rest this long don't fling. */
const RECENT = 80;
/** How long, in milliseconds, a glide takes to lose about two thirds of its speed. */
const GLIDE = 325;
/** In pixels per millisecond. Slower than this is standing still. */
const SLOWEST = 0.03;

type Handlers = {
  /** Runs as the first finger lands, before it drags anything. Returns what takes back all it does. */
  press(): () => void;
  /** Runs once a second finger makes it a swipe. */
  begin(): void;
  /** Runs once every finger is up. */
  end(): void;
};

/** Scrolls the element sideways with two fingers, as one finger drags what is in it. It glides on after a quick swipe. */
export function onTwoFingers(scroller: HTMLElement, signal: AbortSignal, { press, begin, end }: Handlers) {
  /** Where each finger is, by pointer. */
  const fingers = new Map<number, number>();
  let first = { x: 0, y: 0, time: 0, moved: false };
  let takeBack: (() => void) | null = null;
  let swiping = false;
  /** Kept here, as browsers round what they scroll to. */
  let left = 0;
  /** Where it was lately, to tell the speed. */
  let trail: { time: number; left: number }[] = [];
  let frame = 0;

  const limit = () => scroller.scrollWidth - scroller.clientWidth;
  /** Returns whether there was a glide to stop. */
  const stopGlide = () => {
    const gliding = frame !== 0;
    cancelAnimationFrame(frame);
    frame = 0;
    return gliding;
  };
  signal.addEventListener('abort', stopGlide);

  const glide = (released: number) => {
    const recent = trail.filter(({ time }) => released - time < RECENT);
    const [from, to] = [recent[0], recent.at(-1)];
    if (!from || !to || to.time <= from.time || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const speed = (to.left - from.left) / (to.time - from.time);
    const start = left;
    const begun = performance.now();
    let expected = scroller.scrollLeft;
    const step = (now: number) => {
      frame = 0;
      // Something else has scrolled it, such as the playhead or zooming.
      if (Math.abs(scroller.scrollLeft - expected) > 1) return;
      const slowed = Math.exp(-Math.max(0, now - begun) / GLIDE);
      const target = start + speed * GLIDE * (1 - slowed);
      left = clamp(target, 0, limit());
      scroller.scrollLeft = left;
      expected = scroller.scrollLeft;
      if (left === target && Math.abs(speed) * slowed > SLOWEST) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  const finish = () => {
    fingers.clear();
    takeBack = null;
    if (!swiping) return;
    swiping = false;
    end();
  };

  // Each on the way down to what is under the finger, to get there before any drag.
  const options = { signal, capture: true };
  scroller.addEventListener(
    'pointerdown',
    (event) => {
      const { pointerType, pointerId, isPrimary, clientX: x, clientY: y, timeStamp: time } = event;
      const caught = stopGlide();
      if (pointerType !== 'touch') return;
      // No other finger is on the screen, even if the release of one was missed.
      if (isPrimary) finish();
      if (fingers.size === 0) {
        first = { x, y, time, moved: false };
        takeBack = press();
      }
      fingers.set(pointerId, x);
      // A touch that stops the glide does nothing else, unless another finger joins it.
      if (fingers.size === 1 && !caught) return;

      event.stopPropagation();
      event.preventDefault();
      if (fingers.size === 1) return;
      if (!swiping) {
        if (isDragging(scroller) && first.moved && time - first.time > GRACE) {
          // A drag well under way goes on, and stays.
          takeBack = null;
          return;
        }
        takeBack?.();
        takeBack = null;
        endDrags(scroller);
        swiping = true;
        trail = [];
        begin();
      }
      left = scroller.scrollLeft;
      // What is under them may go as the track scrolls.
      for (const id of fingers.keys()) scroller.setPointerCapture(id);
    },
    options,
  );
  scroller.addEventListener(
    'pointermove',
    ({ pointerId, clientX, clientY, timeStamp: time }) => {
      const before = fingers.get(pointerId);
      if (before === undefined) return;
      fingers.set(pointerId, clientX);
      first.moved ||= Math.hypot(clientX - first.x, clientY - first.y) > SLACK;
      if (!swiping) return;
      left = clamp(left - (clientX - before) / fingers.size, 0, limit());
      scroller.scrollLeft = left;
      trail = [...trail.filter((point) => time - point.time < RECENT), { time, left }];
    },
    options,
  );
  for (const type of ['pointerup', 'pointercancel'] as const) {
    addEventListener(
      type,
      ({ pointerId, timeStamp }) => {
        if (!fingers.delete(pointerId) || fingers.size > 0) return;
        const fling = swiping && type === 'pointerup';
        finish();
        if (fling) glide(timeStamp);
      },
      options,
    );
  }
}
