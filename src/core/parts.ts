import { clamp } from './geometry';
import { MIN_CLIP, type Trim } from './time';

/**
 * The stretches of footage to keep, in the order they play: at least one, never overlapping. They may touch.
 * Times are on the track, where all the files lie end to end. A part never runs from one file into another.
 */
export type Parts = readonly Trim[];

/** A part as the exporters want it: which file it comes from, and times within that file. */
export type Cut = Trim & { file: number };

/** Where each file lies on the track. */
export function fileSpans(files: readonly { duration: number }[]): Trim[] {
  let end = 0;
  return files.map(({ duration }) => ({ start: end, end: (end += duration) }));
}

/** Index of the file at a moment on the track. */
export function fileAt(spans: Parts, time: number): number {
  const index = spans.findIndex(({ end }) => time < end);
  return index < 0 ? spans.length - 1 : index;
}

/** Index of the file a part belongs to. */
export function fileOf(spans: Parts, { start, end }: Trim): number {
  // The middle is safe from rounding, unlike the edges.
  return fileAt(spans, (start + end) / 2);
}

export function toCuts(parts: Parts, spans: Parts): Cut[] {
  return parts.map((part) => {
    const file = fileOf(spans, part);
    const span = spans[file]!;
    const within = (time: number) => clamp(time, span.start, span.end) - span.start;
    return { file, start: within(part.start), end: within(part.end) };
  });
}

export function fromCuts(cuts: readonly Cut[], spans: Parts): Trim[] {
  return cuts.map(({ file, start, end }) => {
    const span = spans[file]!;
    return { start: Math.min(span.start + start, span.end), end: Math.min(span.start + end, span.end) };
  });
}

/** Like splice, but returns a new list. */
export function replaceParts(parts: Parts, index: number, remove: number, ...added: Trim[]): Trim[] {
  return [...parts.slice(0, index), ...added, ...parts.slice(index + remove)];
}

/** Changes when a part plays, moving it to position `to`. */
export function movePart(parts: Parts, from: number, to: number): Trim[] {
  return replaceParts(replaceParts(parts, from, 1), to, 0, parts[from]!);
}

/** Cuts the part under `time` in two. Returns null when there is none, or a piece would be too short. */
export function splitPart(parts: Parts, time: number): Trim[] | null {
  const index = parts.findIndex(({ start, end }) => time >= start + MIN_CLIP && time <= end - MIN_CLIP);
  if (index < 0) return null;
  const { start, end } = parts[index]!;
  return replaceParts(parts, index, 1, { start, end: time }, { start: time, end });
}

/**
 * Keeps the removed footage from `time` up to the next part or the end of its file. It plays straight after the part
 * it follows on the track. Returns null when there is too little footage there.
 */
export function addPart(parts: Parts, time: number, file: Trim): Trim[] | null {
  if (parts.some(({ start, end }) => time >= start && time < end)) return null;
  const inFile = parts.filter(({ start, end }) => end > file.start && start < file.end);
  const before = inFile.filter(({ end }) => end <= time).sort((a, b) => b.end - a.end)[0];
  const after = inFile.filter(({ start }) => start > time).sort((a, b) => a.start - b.start)[0];
  const end = after?.start ?? file.end;
  if (end - time < MIN_CLIP) return null;
  const index = before ? parts.indexOf(before) + 1 : after ? parts.indexOf(after) : parts.length;
  return replaceParts(parts, index, 0, { start: time, end });
}

/** How far a part can stretch before it meets its neighbours on the track, or the ends of its file. */
export function partLimits(parts: Parts, index: number, file: Trim): Trim {
  const part = parts[index]!;
  const others = parts.filter((other) => other !== part);
  return {
    start: Math.max(file.start, ...others.map(({ end }) => end).filter((end) => end <= part.start)),
    end: Math.min(file.end, ...others.map(({ start }) => start).filter((start) => start >= part.end)),
  };
}

/** Joins cuts that run on from one another, since a cut with nothing removed changes nothing. */
export function mergeTouching(cuts: readonly Cut[]): Cut[] {
  const merged: Cut[] = [];
  for (const cut of cuts) {
    const last = merged.at(-1);
    if (last && last.file === cut.file && Math.abs(cut.start - last.end) < 0.001) last.end = cut.end;
    else merged.push({ ...cut });
  }
  return merged;
}

export function totalLength(parts: Parts): number {
  return parts.reduce((total, { start, end }) => total + end - start, 0);
}

/** Index of the first part to begin after `time` on the track, or -1. */
function nextOnTrack(parts: Parts, time: number): number {
  return parts.reduce((best, { start }, i) => (start > time && (best < 0 || start < parts[best]!.start) ? i : best), -1);
}

/** Where a moment on the track falls in the joined result. Removed footage counts as the start of the part after it. */
export function resultTime(parts: Parts, time: number): number {
  const inside = parts.findIndex(({ start, end }) => time >= start && time < end);
  const index = inside < 0 ? nextOnTrack(parts, time) : inside;
  if (index < 0) return totalLength(parts);
  return totalLength(parts.slice(0, index)) + Math.max(0, time - parts[index]!.start);
}

/** Pausing at the end of a part can leave the player this many seconds to either side of it. */
const SLOP = 0.05;

/** Which part to play from a moment on the track, and where to start. At the end of a part, that's the one played next. */
export function playFrom(parts: Parts, time: number): { index: number; time: number } {
  const inside = parts.findIndex(({ start, end }) => time >= start && time < end - SLOP);
  if (inside >= 0) return { index: inside, time };
  const ending = parts.findIndex(({ end }) => Math.abs(end - time) <= SLOP);
  const index = ending >= 0 ? (ending + 1) % parts.length : Math.max(0, nextOnTrack(parts, time));
  return { index, time: parts[index]!.start };
}
