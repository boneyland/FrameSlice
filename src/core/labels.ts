import type { Rect, Size } from './geometry';
import { formatTime } from './time';

/** What the export will be, such as "720 × 720, 0:24.00". */
export const resultSummary = ({ width, height }: Size, length: number): string => `${width} × ${height}, ${formatTime(length)}`;

/** Says how much a copy adds by starting at key frames, in seconds. Empty when that's next to nothing. */
export function earlyLabel(early: number, parts: number): string {
  if (early < 0.05) return '';
  const seconds = `${early.toFixed(1)} s`;
  return parts > 1 ? `Parts start at the nearest key frames, which adds ${seconds}.` : `Starts ${seconds} early, at the nearest key frame.`;
}

/** How much of FFmpeg has loaded, in bytes. */
export const loadingLabel = (received: number, total: number): string =>
  `Loading FFmpeg… ${Math.floor((received / total) * 100)}%`;

/** What is changing about the crop: its size, or its position. */
export const cropTag = ({ x, y, width, height }: Rect, change: 'move' | 'resize'): string =>
  change === 'resize' ? `${width} × ${height}` : `${x}, ${y}`;
