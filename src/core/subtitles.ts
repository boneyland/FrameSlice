import { resultTime, type Parts } from './parts';

export type Cue = { start: number; end: number; text: string };

/** What a cut leaves of a line is dropped below this many seconds, as it would only flash past. */
const FLASH = 0.1;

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

/** Moves lines to where they fall once the parts are joined. A line that runs across a cut stays in one piece. */
export function retimeCues(cues: Cue[], parts: Parts): Cue[] {
  return cues.flatMap(({ start, end, text }) => {
    const cue = { start: resultTime(parts, start), end: resultTime(parts, end), text };
    const shown = cue.end - cue.start;
    return shown > 0.0005 && shown >= Math.min(FLASH, end - start) - 0.0005 ? [cue] : [];
  });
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
