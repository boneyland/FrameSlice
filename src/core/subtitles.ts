import { totalLength, type Parts } from './parts';
import type { Trim } from './time';

export type Cue = { start: number; end: number; text: string };

/** What a cut leaves of a line is dropped below this many seconds, as it would only flash past. */
const FLASH = 0.1;

/** Whether enough of a line is left to show. */
function lasts(left: Trim, whole: Trim): boolean {
  const shown = left.end - left.start;
  return shown > 0.0005 && shown >= Math.min(FLASH, whole.end - whole.start) - 0.0005;
}

const TIMING = /^(\d+):(\d\d):(\d\d)[,.](\d{3}) --> (\d+):(\d\d):(\d\d)[,.](\d{3})/;

export function parseSrt(srt: string): Cue[] {
  // Split at numbered timing lines rather than blank ones, since a line's own text may hold blanks.
  const blocks = srt.replace(/\r\n?/g, '\n').split(/^\d+\n(?=\d+:\d\d:\d\d[,.]\d{3} --> )/m);
  return blocks.flatMap((block) => {
    const match = TIMING.exec(block);
    if (!match) return [];
    const [h1, m1, s1, ms1, h2, m2, s2, ms2] = match.slice(1).map(Number) as [number, number, number, number, number, number, number, number];
    const text = block.slice(block.indexOf('\n') + 1).replace(/\n\s*\n/g, '\n').trim();
    return text ? [{ start: h1 * 3600 + m1 * 60 + s1 + ms1 / 1000, end: h2 * 3600 + m2 * 60 + s2 + ms2 / 1000, text }] : [];
  });
}

/**
 * Moves lines to where they fall once the parts are joined. A line that runs across a cut stays in one piece, unless
 * its parts no longer play one after the other.
 */
export function retimeCues(cues: Cue[], parts: Parts): Cue[] {
  const offsets = parts.map((_, i) => totalLength(parts.slice(0, i)));
  const moved = cues.flatMap(({ start, end, text }) => {
    const pieces: Cue[] = [];
    parts.forEach((part, i) => {
      const from = Math.max(start, part.start);
      const to = Math.min(end, part.end);
      if (to <= from) return;
      const shift = offsets[i]! - part.start;
      const last = pieces.at(-1);
      if (last && from + shift - last.end < 0.0005) last.end = to + shift;
      else pieces.push({ start: from + shift, end: to + shift, text });
    });
    return pieces.filter((piece) => lasts(piece, { start, end }));
  });
  return moved.sort((a, b) => a.start - b.start);
}

export type CueTrack = { language: string | null; title: string | null; cues: Cue[] };

/**
 * Lines up the subtitles of several files, so that one track can run through them all. Tracks go together when they
 * have the same language, and the same place among their file's tracks in that language. `spans` says where each file
 * lies on the track. Lines that run past the end of their file are cut there, so they don't show over the next one.
 */
export function joinTracks(files: CueTrack[][], spans: Parts): CueTrack[] {
  const joined = new Map<string, CueTrack>();
  files.forEach((tracks, file) => {
    const seen = new Map<string, number>();
    for (const { language, title, cues } of tracks) {
      const name = language ?? 'und';
      const nth = seen.get(name) ?? 0;
      seen.set(name, nth + 1);
      const key = `${name} ${nth}`;
      const track = joined.get(key) ?? { language, title, cues: [] };
      joined.set(key, track);
      const span = spans[file]!;
      for (const { start, end, text } of cues) {
        const whole = { start: start + span.start, end: end + span.start };
        const left = { start: whole.start, end: Math.min(whole.end, span.end) };
        if (lasts(left, whole)) track.cues.push({ ...left, text });
      }
    }
  });
  return [...joined.values()];
}

export function formatSrt(cues: Cue[]): string {
  return cues.map(({ start, end, text }, i) => `${i + 1}\n${srtTime(start)} --> ${srtTime(end)}\n${text}\n`).join('\n');
}

function srtTime(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  const pad = (n: number, digits = 2) => String(Math.floor(n)).padStart(digits, '0');
  return `${pad(ms / 3_600_000)}:${pad((ms / 60_000) % 60)}:${pad((ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

export type SubtitleStream = { index: number; codec: string; language: string | null; title: string | null };

/** Picks the subtitle streams out of what FFmpeg prints about a file. */
export function subtitleStreams(log: string[]): SubtitleStream[] {
  const streams: SubtitleStream[] = [];
  let current: SubtitleStream | null = null;
  for (const line of log.flatMap((message) => message.split('\n'))) {
    if (/^\s*Stream #/.test(line)) {
      const match = /Stream #0:(\d+)(?:\[\w+\])?(?:\((\w+)\))?: Subtitle: (\w+)/.exec(line);
      current = match && { index: Number(match[1]), language: match[2] ?? null, codec: match[3]!, title: null };
      if (current) streams.push(current);
    } else if (current) {
      const title = /^\s+title\s*: (.+)$/.exec(line);
      if (title) current.title ??= title[1]!.trim();
    }
  }
  return streams;
}
