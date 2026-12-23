import { clamp } from './geometry';
import { MIN_CLIP, type Trim } from './time';

/** The stretches of the source to keep: at least one, in source order, never overlapping. They may touch. */
export type Parts = readonly Trim[];

/** Like splice, but returns a new list. */
export function replaceParts(parts: Parts, index: number, remove: number, ...added: Trim[]): Trim[] {
  return [...parts.slice(0, index), ...added, ...parts.slice(index + remove)];
}

/** Cuts the part under `time` in two. Returns null when there is none, or a piece would be too short. */
export function splitPart(parts: Parts, time: number): Trim[] | null {
  const index = parts.findIndex(({ start, end }) => time >= start + MIN_CLIP && time <= end - MIN_CLIP);
  if (index < 0) return null;
  const { start, end } = parts[index]!;
  return replaceParts(parts, index, 1, { start, end: time }, { start: time, end });
}

/** Keeps the removed footage from `time` up to the next part. Returns null when there is too little of it there. */
export function addPart(parts: Parts, time: number, duration: number): Trim[] | null {
  if (parts.some(({ start, end }) => time >= start && time < end)) return null;
  const next = parts.findIndex(({ start }) => start > time);
  const index = next < 0 ? parts.length : next;
  const end = parts[index]?.start ?? duration;
  return end - time < MIN_CLIP ? null : replaceParts(parts, index, 0, { start: time, end });
}

/** How far a part can stretch before it meets its neighbours. */
export function partLimits(parts: Parts, index: number, duration: number): Trim {
  return { start: parts[index - 1]?.end ?? 0, end: parts[index + 1]?.start ?? duration };
}

/** Joins parts that touch, since a cut with nothing removed changes nothing. */
export function mergeTouching(parts: Parts): Trim[] {
  const merged: Trim[] = [];
  for (const part of parts) {
    const last = merged.at(-1);
    if (last && part.start - last.end < 0.001) last.end = part.end;
    else merged.push({ ...part });
  }
  return merged;
}

export function totalLength(parts: Parts): number {
  return parts.reduce((total, { start, end }) => total + end - start, 0);
}

/** Where a moment of the source falls in the joined result. */
export function resultTime(parts: Parts, time: number): number {
  return parts.reduce((total, { start, end }) => total + clamp(time - start, 0, end - start), 0);
}

/** `time` if it is kept, otherwise the start of the next part, going round to the first after the last. */
export function playableTime(parts: Parts, time: number): number {
  const part = parts.find(({ end }) => time < end);
  return part ? Math.max(time, part.start) : parts[0]!.start;
}
