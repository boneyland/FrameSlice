import type { Trim } from './time';

/** Enough to tell single frames apart. */
const PIXELS_PER_SECOND = 400;
/** Browsers stop laying elements out properly somewhere above this. */
const MAX_TRACK_WIDTH = 10_000_000;

/** How far the track can be stretched, where 1 fits all of it in `width` pixels. */
export function maxZoom(duration: number, width: number): number {
  return Math.max(1, Math.min(duration * PIXELS_PER_SECOND, MAX_TRACK_WIDTH) / Math.max(1, width));
}

export type Tile = Trim & { index: number; count: number };

/** Divides a file into equal stretches of about `size` seconds, and returns those that `view` touches. */
export function tilesIn(length: number, view: Trim, size: number): Tile[] {
  const count = Math.max(1, Math.round(length / size));
  const each = length / count;
  const first = Math.max(0, Math.floor(view.start / each));
  const end = Math.min(count, Math.ceil(view.end / each));
  return Array.from({ length: Math.max(0, end - first) }, (_, i) => {
    const index = first + i;
    return { index, count, start: index * each, end: (index + 1) * each };
  });
}
