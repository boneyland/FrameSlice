import { clamp } from './geometry';

export type Trim = { start: number; end: number };

export const MIN_CLIP = 0.1;

/** 83.456 becomes "1:23.46"; hours appear only when needed. */
export function formatTime(seconds: number): string {
  const hundredths = Math.max(0, Math.round(seconds * 100));
  const total = Math.floor(hundredths / 100);
  const pad = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = `${pad(total % 60)}.${pad(hundredths % 100)}`;
  return hours > 0 ? `${hours}:${pad(minutes)}:${rest}` : `${minutes}:${rest}`;
}

/** Accepts "83.4", "1:23.4" or "1:02:03". Returns null when it isn't a time. */
export function parseTime(text: string): number | null {
  const parts = text.trim().split(':');
  if (parts.length > 3 || !parts.every((part) => /^\d+(\.\d+)?$|^\.\d+$/.test(part))) return null;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

export function moveTrimEdge(trim: Trim, edge: keyof Trim, time: number, limits: Trim): Trim {
  const gap = Math.min(MIN_CLIP, limits.end - limits.start);
  return edge === 'start'
    ? { ...trim, start: clamp(time, limits.start, trim.end - gap) }
    : { ...trim, end: clamp(time, trim.start + gap, limits.end) };
}
