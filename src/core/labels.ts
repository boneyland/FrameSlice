import type { Rect, Size } from './geometry';
import { formatTime } from './time';

/** What the export will be, such as "720 × 720, 0:24.00". */
export const resultSummary = ({ width, height }: Size, length: number): string => `${width} × ${height}, ${formatTime(length)}`;

/** How much of FFmpeg has loaded, in bytes. */
export const loadingLabel = (received: number, total: number): string =>
  `Loading FFmpeg… ${Math.floor((received / total) * 100)}%`;

/** What is changing about the crop: its size, or its position. */
export const cropTag = ({ x, y, width, height }: Rect, change: 'move' | 'resize'): string =>
  change === 'resize' ? `${width} × ${height}` : `${x}, ${y}`;
