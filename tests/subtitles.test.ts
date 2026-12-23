import { describe, expect, it } from 'vitest';
import { formatSrt, parseSrt, retimeCues, subtitleStreams } from '../src/core/subtitles';

const srt = '1\n00:00:00,500 --> 00:00:02,000\nfirst\nline\n\n2\r\n01:02:03,004 --> 01:02:05,000\r\n<i>second</i>\n';

describe('srt', () => {
  it('reads and writes', () => {
    expect(parseSrt(srt)).toEqual([
      { start: 0.5, end: 2, text: 'first\nline' },
      { start: 3723.004, end: 3725, text: '<i>second</i>' },
    ]);
    expect(formatSrt(parseSrt(srt))).toBe(srt.replaceAll('\r', ''));
  });
  it('keeps numbers and blank lines that belong to the text', () => {
    const text = '1\n00:00:01,000 --> 00:00:02,000\n42\n\nmore\n\n2\n00:00:03,000 --> 00:00:04,000\nend\n';
    expect(parseSrt(text).map((cue) => cue.text)).toEqual(['42\nmore', 'end']);
  });
});

describe('retiming', () => {
  const parts = [{ start: 1, end: 3 }, { start: 6, end: 8 }];
  const at = (start: number, end: number) => retimeCues([{ start, end, text: 'x' }], parts).map((cue) => [cue.start, cue.end]);
  it('trims, moves and drops lines to match the parts', () => {
    expect(at(0.5, 2)).toEqual([[0, 1]]);
    expect(at(2, 7)).toEqual([[1, 3]]);
    expect(at(6.5, 9)).toEqual([[2.5, 4]]);
    expect(at(4, 5)).toEqual([]);
    expect(at(8, 9)).toEqual([]);
  });
  it('drops what would only flash past, unless it was that short to begin with', () => {
    expect(at(2.95, 5)).toEqual([]);
    expect(at(2, 2.05)).toHaveLength(1);
  });
});

it('finds subtitle streams in FFmpeg output', () => {
  const log = [
    '  Stream #0:0: Video: h264 (High), yuv420p',
    '    Metadata:',
    '      title           : not this',
    '  Stream #0:2(eng): Subtitle: subrip (srt) (default)',
    '    Metadata:',
    '      title           : Signs: all',
    '  Stream #0:3[0x4](und): Subtitle: mov_text (tx3g / 0x67337874), 0 kb/s',
    '  Stream #0:4: Subtitle: hdmv_pgs_subtitle',
  ];
  expect(subtitleStreams(log)).toEqual([
    { index: 2, language: 'eng', codec: 'subrip', title: 'Signs: all' },
    { index: 3, language: 'und', codec: 'mov_text', title: null },
    { index: 4, language: null, codec: 'hdmv_pgs_subtitle', title: null },
  ]);
});
