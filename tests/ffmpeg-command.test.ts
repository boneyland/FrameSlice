import { describe, expect, it } from 'vitest';
import { ffmpegArgs, ffmpegCommand, quote, videoFilters, type Recipe } from '../src/core/ffmpeg-command';

const plain: Recipe = {
  source: { width: 1280, height: 720, squarePixels: true, hasAudio: true },
  orientation: { rotation: 0, mirrored: false },
  crop: { x: 0, y: 0, width: 1280, height: 720 },
  output: { width: 1280, height: 720 },
  parts: null,
  frameRate: null,
  container: 'mp4',
  quality: 'high',
};

describe('filters', () => {
  it('adds none for an untouched clip', () => {
    expect(videoFilters(plain)).toEqual([]);
  });
  it('reduces half turns to flips', () => {
    expect(videoFilters({ ...plain, orientation: { rotation: 180, mirrored: false } })).toEqual(['hflip', 'vflip']);
    expect(videoFilters({ ...plain, orientation: { rotation: 180, mirrored: true } })).toEqual(['vflip']);
  });
  it('asks for exact cropping only with odd numbers', () => {
    const crop = { x: 11, y: 0, width: 100, height: 100 };
    const output = { width: 100, height: 100 };
    expect(videoFilters({ ...plain, crop, output })).toEqual(['crop=100:100:11:0:exact=1']);
    expect(videoFilters({ ...plain, crop: { ...crop, x: 10 }, output })).toEqual(['crop=100:100:10:0']);
  });
});

describe('command', () => {
  it('puts everything in order', () => {
    const command = ffmpegCommand(
      {
        ...plain,
        orientation: { rotation: 90, mirrored: true },
        crop: { x: 60, y: 100, width: 400, height: 800 },
        output: { width: 360, height: 720 },
        parts: [{ start: 1.5, end: 4 }],
        frameRate: 15,
      },
      'my clip.mov',
      'my clip-edited.mp4',
      'posix',
    );
    expect(command).toBe(
      "ffmpeg -ss 1.5 -t 2.5 -i 'my clip.mov' -map 0:v:0 -map '0:a:0?' " +
        "-vf 'fps=15,transpose=clock,hflip,crop=400:800:60:100,scale=360:720,setsar=1' " +
        "-c:v libx264 -crf 18 -preset medium -pix_fmt yuv420p -c:a aac -b:a 192k -movflags +faststart 'my clip-edited.mp4'",
    );
  });
  it('joins parts, with or without sound', () => {
    const parts = [{ start: 1, end: 2 }, { start: 5, end: 7.5 }];
    expect(ffmpegCommand({ ...plain, parts, frameRate: 15 }, 'a.mov', 'b.mp4', 'posix')).toContain(
      "ffmpeg -ss 1 -t 6.5 -i a.mov -filter_complex '[0:v:0]split=2[vin0][vin1];" +
        '[vin0]trim=0:1,setpts=PTS-0/TB[v0];[vin1]trim=4:6.5,setpts=PTS-4/TB[v1];' +
        '[0:a:0]asplit=2[ain0][ain1];[ain0]atrim=0:1,asetpts=PTS-0/TB[a0];[ain1]atrim=4:6.5,asetpts=PTS-4/TB[a1];' +
        "[v0][a0][v1][a1]concat=n=2:v=1:a=1[joined][a];[joined]fps=15[v]' -map '[v]' -map '[a]' -c:v",
    );
    const silent = { ...plain, parts, source: { ...plain.source, hasAudio: false } };
    expect(ffmpegCommand(silent, 'a.mov', 'b.mp4', 'posix')).toContain("[v0][v1]concat=n=2:v=1:a=0[v]' -map '[v]' -c:v");
  });
  it('lowers the CRF as quality rises', () => {
    for (const container of ['mp4', 'webm'] as const) for (const effort of ['best', 'fast'] as const) {
      const crfs = (['low', 'medium', 'high', 'very-high'] as const).map((quality) => {
        const args = ffmpegArgs({ ...plain, container, quality }, 'in', 'out', effort);
        return Number(args[args.indexOf('-crf') + 1]);
      });
      expect(crfs).toEqual([...crfs].sort((a, b) => b - a));
      expect(new Set(crfs).size).toBe(4);
    }
  });
  it('keeps awkward file names safe', () => {
    expect(quote("it's $(x).mp4", 'posix')).toBe(`'it'\\''s $(x).mp4'`);
    expect(quote('a b.mp4', 'windows')).toBe('"a b.mp4"');
    expect(quote('$(x) it’s.mp4', 'windows')).toBe("'$(x) it’’s.mp4'");
    expect(ffmpegCommand(plain, '-clip.mp4', 'a:b.mp4', 'posix')).toMatch(/-i \.\/-clip\.mp4 .* \.\/a:b\.mp4$/);
  });
});
