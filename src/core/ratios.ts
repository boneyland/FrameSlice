import type { Size } from './geometry';

/** Aspect ratio choices. Every entry has its rotated twin, so turning the clip always lands on another entry. */
export const RATIOS = ['free', 'original', '1:1', '16:9', '4:3', '5:4', '9:16', '3:4', '4:5'] as const;
export type RatioKey = (typeof RATIOS)[number];

export function ratioValue(key: RatioKey, picture: Size): number | null {
  if (key === 'free') return null;
  if (key === 'original') return picture.width / picture.height;
  const [w, h] = key.split(':').map(Number);
  return w / h;
}

export function rotateRatio(key: RatioKey): RatioKey {
  if (!key.includes(':')) return key;
  return key.split(':').reverse().join(':') as RatioKey;
}
