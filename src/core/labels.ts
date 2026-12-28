import type { Rect, Size } from './geometry';
import { formatTime } from './time';

/** What the export will be, such as "720 × 720, 0:24.00". */
export const resultSummary = ({ width, height }: Size, length: number): string => `${width} × ${height}, ${formatTime(length)}`;

/**
 * Says what a copy adds to what was asked for, in seconds, as it can only start at key frames and needs a picture. Leaves
 * out next to nothing.
 */
export function copyLabel({ early, kept, late }: { early: number; kept: number; late: number }, parts: number): string {
  const seconds = (length: number) => `${length.toFixed(1)} s`;
  const notes: string[] = [];
  if (early >= 0.05) {
    notes.push(
      parts > 1
        ? `Parts start at the nearest key frames, which adds ${seconds(early)}.`
        : `Starts ${seconds(early)} early, at the nearest key frame.`,
    );
  }
  if (kept >= 0.05) notes.push(`${seconds(kept)} of removed footage stays in, as a cut can only end at a key frame.`);
  if (late >= 0.05) notes.push(`Goes on for ${seconds(late)} more, as there is no picture before then.`);
  return notes.join(' ');
}

/** How much of FFmpeg has loaded, in bytes. */
export const loadingLabel = (received: number, total: number): string =>
  `Loading FFmpeg… ${Math.floor((received / total) * 100)}%`;

/** What is changing about the crop: its size, or its position. */
export const cropTag = ({ x, y, width, height }: Rect, change: 'move' | 'resize'): string =>
  change === 'resize' ? `${width} × ${height}` : `${x}, ${y}`;
