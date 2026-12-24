import type { Size } from './geometry';

/** Aspect ratios offered as buttons. Every entry has its rotated twin, so turning the clip always lands on another entry. */
export const RATIOS = ['free', 'original', '1:1', '16:9', '4:3', '5:4', '9:16', '3:4', '4:5'] as const;
/** Any other ratio is a custom one, such as "21:9". */
export type RatioKey = 'free' | 'original' | `${number}:${number}`;

/** Longer shapes would leave next to nothing of most videos. */
export const MAX_RATIO = 20;

export const isCustomRatio = (key: RatioKey) => !(RATIOS as readonly RatioKey[]).includes(key);

/** Accepts "21:9", "21/9", "21x9", "2.35" or "2,35". Returns null when it isn't a usable ratio. */
export function parseRatio(text: string): RatioKey | null {
  const [, width, height = '1'] = /^(\d*\.?\d+)(?:\s*[:/x×]\s*(\d*\.?\d+))?$/i.exec(text.trim().replaceAll(',', '.')) ?? [];
  const [w, h] = [Number(width), Number(height)];
  const value = w / h;
  return value >= 1 / MAX_RATIO && value <= MAX_RATIO ? `${w}:${h}` : null;
}

export function ratioValue(key: RatioKey, picture: Size): number | null {
  if (key === 'free') return null;
  if (key === 'original') return picture.width / picture.height;
  const [w, h] = key.split(':').map(Number) as [number, number];
  return w / h;
}

/** The size of an outline of the shape, whose longer side is `longest`. Free has no shape, so it gets a square. */
export function ratioShape(key: RatioKey, picture: Size, longest: number): Size {
  const sides = key === 'original' ? [picture.width, picture.height] : key === 'free' ? [1, 1] : key.split(':').map(Number);
  const [width, height] = sides as [number, number];
  const longer = Math.max(width, height);
  return { width: (width * longest) / longer, height: (height * longest) / longer };
}

export function rotateRatio(key: RatioKey): RatioKey {
  if (!key.includes(':')) return key;
  return key.split(':').reverse().join(':') as RatioKey;
}
