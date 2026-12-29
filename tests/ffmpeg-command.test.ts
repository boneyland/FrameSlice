import { describe, expect, it } from 'vitest';
import { commandBlocker, ffmpegArgs, ffmpegCommand, openInputs, quote, videoFilters, type Recipe } from '../src/core/ffmpeg-command';

const plain: Recipe = {
  source: { width: 1280, height: 720 },
  inputs: [{ width: 1280, height: 720, squarePixels: true, hasAudio: true, frameRate: 30 }],
  orientation: { rotation: 0, mirrored: false },
  crop: { x: 0, y: 0, width: 1280, height: 720 },
  output: { width: 1280, height: 720 },
  parts: null,
  frameRate: null,
  container: 'mp4',
  quality: 'high',
  reduceNoise: false,
  removeSound: false,
  copy: false,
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
        parts: [{ file: 0, start: 1.5, end: 4 }],
        frameRate: 15,
      },
      ['my clip.mov'],
      'my clip-edited.mp4',
      'posix',
    );
    expect(command).toBe(
      "ffmpeg -ss 1.5 -t 2.5 -i 'my clip.mov' -map 0:V:0 -map '0:a:0?' " +
        "-vf 'fps=15,transpose=clock,hflip,crop=400:800:60:100,scale=360:720,setsar=1' " +
        "-c:v libx264 -crf 18 -preset medium -pix_fmt yuv420p -c:a aac -b:a 192k -movflags +faststart 'my clip-edited.mp4'",
    );
  });
  it('joins parts, with or without sound', () => {
    const parts = [{ file: 0, start: 1, end: 2 }, { file: 0, start: 5, end: 7.5 }];
    expect(ffmpegCommand({ ...plain, parts, frameRate: 15 }, ['a.mov'], 'b.mp4', 'posix')).toContain(
      "ffmpeg -ss 1 -t 6.5 -i a.mov -filter_complex '[0:V:0]split=2[vin0][vin1];" +
        '[vin0]trim=0:1,setpts=PTS-0/TB[v0];[vin1]trim=4:6.5,setpts=PTS-4/TB[v1];' +
        '[0:a:0]asplit=2[ain0][ain1];[ain0]atrim=0:1,asetpts=PTS-0/TB[a0];[ain1]atrim=4:6.5,asetpts=PTS-4/TB[a1];' +
        "[v0][a0][v1][a1]concat=n=2:v=1:a=1[joined][a];[joined]fps=15[v]' -map '[v]' -map '[a]' -c:v",
    );
    const silent = { ...plain, parts, inputs: [{ ...plain.inputs[0]!, hasAudio: false }] };
    expect(ffmpegCommand(silent, ['a.mov'], 'b.mp4', 'posix')).toContain("[v0][v1]concat=n=2:v=1:a=0[v]' -map '[v]' -c:v");
  });
  it('opens each part separately when they play out of order', () => {
    const parts = [{ file: 0, start: 5, end: 7.5 }, { file: 0, start: 1, end: 2 }];
    expect(ffmpegCommand({ ...plain, parts }, ['a.mov'], 'b.mp4', 'posix')).toContain(
      "ffmpeg -ss 5 -t 2.5 -i a.mov -ss 1 -t 1 -i a.mov -filter_complex '[0:V:0][0:a:0][1:V:0][1:a:0]concat=n=2:v=1:a=1[v][a]' -map '[v]' -map '[a]'",
    );
  });
  it('goes by the times in files that don’t start at zero', () => {
    const late: Recipe = { ...plain, inputs: [{ ...plain.inputs[0]!, startTime: 3 }] };
    const [a, b] = [{ file: 0, start: 5, end: 7 }, { file: 0, start: 8, end: 9 }];
    const command = (parts: Recipe['parts'], copy = false) => ffmpegCommand({ ...late, parts, copy }, ['a.mkv'], 'b.mp4', 'posix');
    expect(command(null)).not.toContain('-seek_timestamp');
    expect(command([a])).toContain('ffmpeg -seek_timestamp 1 -ss 5 -t 2 -i a.mkv ');
    expect(command([a], true)).toContain('ffmpeg -seek_timestamp 1 -ss 5 -t 2 -i a.mkv ');
    expect(command([a, b])).toContain('ffmpeg -seek_timestamp 1 -ss 5 -t 4 -i a.mkv ');
    expect(command([b, a])).toContain('ffmpeg -seek_timestamp 1 -ss 8 -t 1 -i a.mkv -seek_timestamp 1 -ss 5 -t 2 -i a.mkv ');
  });
  it('picks the tracks that the app uses, however the parts are opened', () => {
    const inputs = [{ ...plain.inputs[0]!, videoStream: 'V:1', audioStream: 'a:2' }];
    const [a, b] = [{ file: 0, start: 1, end: 2 }, { file: 0, start: 5, end: 7 }];
    const command = (change: Partial<Recipe>) => ffmpegCommand({ ...plain, inputs, ...change }, ['a.mkv', 'c.mkv'], 'b.mp4', 'posix');
    for (const parts of [null, [a]]) for (const copy of [false, true]) {
      expect(command({ parts, copy })).toContain(" -map 0:V:1 -map '0:a:2?' ");
    }
    expect(command({ parts: [b, a], copy: true })).toContain(" -map 0:V:1 -map '0:a:2?' ");
    expect(command({ parts: [a, b] })).toMatch(/\[0:V:1\]split=2.*\[0:a:2\]asplit=2/);
    expect(command({ parts: [b, a] })).toContain('[0:V:1][0:a:2][1:V:1][1:a:2]concat');
    const joined = command({ inputs: [...inputs, plain.inputs[0]!], parts: [a, { ...b, file: 1 }] });
    expect(joined).toMatch(/\[0:V:1\]setsar.*\[1:V:0\]setsar.*\[v0\]\[0:a:2\]\[v1\]\[1:a:0\]concat/);
  });
  it('keeps sound from before the picture, which seeking would lose', () => {
    const inputs = [{ ...plain.inputs[0]!, startTime: 3, pictureStart: 4.5 }];
    const command = (parts: [number, number][], change: Partial<Recipe> = {}) =>
      ffmpegCommand({ ...plain, inputs, parts: parts.map(([start, end]) => ({ file: 0, start, end })), ...change }, ['a.mkv'], 'b.mp4', 'posix');
    for (const copy of [false, true]) {
      expect(command([[3.5, 6]], { copy })).toContain('ffmpeg -i a.mkv -ss 0.5 -t 2.5 -map');
      expect(command([[3, 6]], { copy })).toContain('ffmpeg -i a.mkv -t 3 -map');
      expect(command([[4.5, 6]], { copy })).toContain('ffmpeg -seek_timestamp 1 -ss 4.5 -t 1.5 -i a.mkv ');
    }
    // Copying would lose the first frames when cut between when they're decoded and shown.
    expect(command([[4.4, 6]], { copy: true })).toContain('-ss 4.4 -t 1.6 -i a.mkv ');
    expect(command([[3.5, 4], [5, 6]])).toMatch(/ffmpeg -t 3 -i a\.mkv .*\[vin0\]trim=0\.5:1,.*\[ain1\]atrim=2:3,/);
    expect(command([[5, 6], [3.2, 3.5]])).toContain(
      "ffmpeg -seek_timestamp 1 -ss 5 -t 1 -i a.mkv -t 0.5 -i a.mkv -filter_complex '[1:V:0]trim=0.2:0.5,setpts=PTS-0.2/TB[v1];" +
        "[1:a:0]atrim=0.2:0.5,asetpts=PTS-0.2/TB[a1];[0:V:0][0:a:0][v1][a1]concat",
    );
  });
  it('starts reading early where FFmpeg can’t find key frames', () => {
    const inputs = [{ ...plain.inputs[0]!, startTime: 1.4, pictureStart: 1.5, lacksIndex: true }];
    const command = (parts: [number, number][], change: Partial<Recipe> = {}) =>
      ffmpegCommand({ ...plain, inputs, parts: parts.map(([start, end]) => ({ file: 0, start, end })), ...change }, ['a.ts'], 'b.mp4', 'posix');
    expect(command([[20, 23]])).toContain('ffmpeg -seek_timestamp 1 -ss 10 -i a.ts -ss 10 -t 3 -map');
    expect(command([[5.4, 8]])).toContain('ffmpeg -i a.ts -ss 4 -t 2.6 -map');
    expect(command([[20, 21], [30, 31]])).toMatch(/ffmpeg -seek_timestamp 1 -ss 10 -t 21 -i a\.ts .*trim=10:11,.*trim=20:21,/);
    expect(command([[30, 31], [20, 21]])).toMatch(/-ss 20 -t 11 -i a\.ts -seek_timestamp 1 -ss 10 -t 11 -i a\.ts .*\[0:V:0\]trim=10:11,.*\[1:V:0\]trim=10:11,/);
    // Copies start right at a key frame, which is found but for the first.
    expect(command([[20, 23]], { copy: true })).toContain('ffmpeg -seek_timestamp 1 -ss 20 -t 3 -i a.ts -map');
    expect(command([[1.5, 4.4]], { copy: true })).toContain('ffmpeg -i a.ts -t 3 -map');
    expect(commandBlocker({ ...plain, inputs, copy: true, parts: [{ file: 0, start: 5, end: 6 }, { file: 0, start: 2, end: 3 }] })).toContain('can’t join parts');
  });
  describe('where the picture stands still', () => {
    const fill = { from: 0.96, frameRate: 25 };
    const still = { file: 0, start: 2, end: 3.5, fill };
    const command = (parts: Recipe['parts'], change: Partial<Recipe> = {}) =>
      ffmpegCommand({ ...plain, parts, ...change }, ['a.mov', 'c.mov'], 'b.mp4', 'posix');
    const repeat = 'fps=25,tpad=stop=-1:stop_mode=clone';

    it('opens a part at the frame that is showing, and repeats that', () => {
      expect(command([still])).toContain(
        `ffmpeg -ss 0.96 -t 2.54 -i a.mov -map 0:V:0 -map '0:a:0?' -vf 'setpts=PTS-1.04/TB,${repeat},trim=0:1.5' -af atrim=1.04:2.54,asetpts=PTS-1.04/TB -c:v`.replace(
          'atrim=1.04:2.54,asetpts=PTS-1.04/TB',
          "'atrim=1.04:2.54,asetpts=PTS-1.04/TB'",
        ),
      );
      expect(command([still], { removeSound: true })).not.toContain('atrim');
      // The start needs no cutting here, only the end needs filling.
      const ending = command([{ file: 0, start: 4.2, end: 6, fill: { from: 4.2, frameRate: 25 } }]);
      expect(ending).toContain(`-ss 4.2 -t 1.8 -i a.mov -map 0:V:0 -map '0:a:0?' -vf '${repeat},trim=0:1.8' -c:v`);
    });
    it('changes the frame rate only once', () => {
      expect(command([still], { frameRate: 15 })).toContain("PTS-1.04/TB,fps=15,tpad=stop=-1:stop_mode=clone,trim=0:1.5' -af");
      const webp = command([{ ...still, fill: { ...fill, frameRate: 100 } }], { container: 'webp' });
      expect(webp).toContain("PTS-1.04/TB,fps=60,tpad=stop=-1:stop_mode=clone,trim=0:1.5' -c:v");
    });
    it('does the same for parts that are joined', () => {
      const moving = { file: 0, start: 4.2, end: 4.6 };
      expect(command([still, moving])).toMatch(
        /-ss 0\.96 -t 3\.64 -i a\.mov .*\[vin0\]setpts=PTS-1\.04\/TB,fps=25,tpad=stop=-1:stop_mode=clone,trim=0:1\.5\[v0\];\[vin1\]trim=3\.24:3\.64,.*\[ain0\]atrim=1\.04:2\.54,/,
      );
      expect(command([moving, still])).toMatch(
        /-ss 4\.2 -t 0\.4 -i a\.mov -ss 0\.96 -t 2\.54 -i a\.mov .*'\[1:V:0\]setpts=PTS-1\.04\/TB,fps=25,tpad=stop=-1:stop_mode=clone,trim=0:1\.5\[v1\];\[1:a:0\]atrim=1\.04:2\.54,/,
      );
    });
    it('doesn’t lower the rate again when joining files', () => {
      const inputs = [{ ...plain.inputs[0]!, frameRate: 8 }, { ...plain.inputs[0]!, frameRate: 10 }];
      expect(command([still, { file: 1, start: 0, end: 1 }], { inputs })).toContain('[joined]fps=25[v]');
    });
  });
  it('goes easy on threads when many inputs are open in WebAssembly', () => {
    const parts = [{ file: 0, start: 5, end: 7 }, { file: 0, start: 1, end: 2 }];
    const args = ffmpegArgs({ ...plain, parts }, ['in'], 'out', 'fast');
    expect(args.slice(0, 7)).toEqual(['-threads', '1', '-ss', '5', '-t', '2', '-i']);
    expect(openInputs({ ...plain, parts })).toBe(2);
    expect(openInputs({ ...plain, parts: [parts[1]!, parts[0]!] })).toBe(1);
  });
  it('fits other files into the frame, and makes silence for those without sound', () => {
    const second = { width: 640, height: 480, squarePixels: true, hasAudio: false, frameRate: 60 };
    const parts = [{ file: 0, start: 0, end: 3 }, { file: 1, start: 1, end: 2 }];
    expect(ffmpegCommand({ ...plain, inputs: [...plain.inputs, second], parts }, ['a.mov', 'c.webm'], 'b.mp4', 'posix')).toContain(
      "ffmpeg -ss 0 -t 3 -i a.mov -ss 1 -t 1 -i c.webm -filter_complex '[0:V:0]setsar=1[v0];" +
        '[1:V:0]scale=960:720,pad=1280:720:160:0,setsar=1[v1];anullsrc=r=48000:cl=stereo,atrim=0:1[a1];' +
        "[v0][0:a:0][v1][a1]concat=n=2:v=1:a=1[joined][a];[joined]fps=60[v]'",
    );
  });
  it('lowers the CRF as quality rises', () => {
    for (const container of ['mp4', 'webm'] as const) for (const effort of ['best', 'fast'] as const) {
      const crfs = (['very-low', 'low', 'medium', 'high', 'very-high'] as const).map((quality) => {
        const args = ffmpegArgs({ ...plain, container, quality }, ['in'], 'out', effort);
        return Number(args[args.indexOf('-crf') + 1]);
      });
      expect(crfs).toEqual([...crfs].sort((a, b) => b - a));
      expect(new Set(crfs).size).toBe(5);
    }
  });
  it('makes silent, looping WebP animations', () => {
    const webp: Recipe = { ...plain, container: 'webp', frameRate: 15 };
    expect(ffmpegCommand(webp, ['a.mov'], 'b.webp', 'posix')).toBe(
      'ffmpeg -i a.mov -map 0:V:0 -vf fps=15 -c:v libwebp_anim -quality 75 -compression_level 6 -pix_fmt bgra -loop 0 b.webp',
    );
    const parts = [{ file: 0, start: 1, end: 2 }, { file: 0, start: 5, end: 7 }];
    for (const order of [parts, [...parts].reverse()]) {
      expect(ffmpegArgs({ ...webp, parts: order }, ['in'], 'out', 'fast').join(' ')).not.toMatch(/a=1|\[a\]|0:a/);
    }
  });
  it('leaves sound out when asked, however the parts are opened', () => {
    const muted: Recipe = { ...plain, removeSound: true };
    expect(ffmpegCommand(muted, ['a.mov'], 'b.mp4', 'posix')).toBe(
      'ffmpeg -i a.mov -map 0:V:0 -c:v libx264 -crf 18 -preset medium -pix_fmt yuv420p -movflags +faststart b.mp4',
    );
    const early = { file: 0, start: 1, end: 2 };
    const late = { file: 0, start: 5, end: 7 };
    const two = { inputs: [...plain.inputs, ...plain.inputs], parts: [early, { ...late, file: 1 }] };
    for (const container of ['mp4', 'webm'] as const) for (const effort of ['best', 'fast'] as const) {
      for (const edit of [{ parts: [early] }, { parts: [early, late] }, { parts: [late, early] }, two]) {
        const args = ffmpegArgs({ ...muted, ...edit, container }, ['x', 'y'], 'out', effort).join(' ');
        expect(args).not.toMatch(/a=1|\[a\]|:a:0|anullsrc|-[cb]:a/);
      }
    }
  });
  it('reduces noise after scaling, and only for WebP', () => {
    const output = { width: 640, height: 360 };
    const noisy: Recipe = { ...plain, output, reduceNoise: true };
    expect(videoFilters({ ...noisy, container: 'webp' })).toEqual(['scale=640:360', 'setsar=1', 'hqdn3d=4:3:30:30']);
    expect(videoFilters(noisy)).toEqual(['scale=640:360', 'setsar=1']);
  });
  it('caps the frame rate of WebP', () => {
    const inputs = [{ ...plain.inputs[0]!, frameRate: 120 }];
    expect(videoFilters({ ...plain, inputs, container: 'webp' })).toEqual(['fps=60']);
    expect(videoFilters({ ...plain, inputs })).toEqual([]);
  });
  it('keeps awkward file names safe', () => {
    expect(quote("it's $(x).mp4", 'posix')).toBe(`'it'\\''s $(x).mp4'`);
    expect(quote('a b.mp4', 'windows')).toBe('"a b.mp4"');
    expect(quote('$(x) it’s.mp4', 'windows')).toBe("'$(x) it’’s.mp4'");
    expect(ffmpegCommand(plain, ['-clip.mp4'], 'a:b.mp4', 'posix')).toMatch(/-i \.\/-clip\.mp4 .* \.\/a:b\.mp4$/);
  });
});

describe('copying', () => {
  const copied: Recipe = { ...plain, copy: true };
  const command = (recipe: Recipe, name = 'a.mp4') => ffmpegCommand(recipe, [name], 'b.mp4', 'posix');
  it('leaves everything as it is', () => {
    expect(command(copied)).toBe("ffmpeg -i a.mp4 -map 0:V:0 -map '0:a:0?' -c copy -movflags +faststart b.mp4");
  });
  it('cuts one part', () => {
    expect(command({ ...copied, parts: [{ file: 0, start: 2, end: 5 }], removeSound: true })).toBe(
      'ffmpeg -ss 2 -t 3 -i a.mp4 -map 0:V:0 -c copy -movflags +faststart b.mp4',
    );
  });
  it('gives H.265 the name that Apple’s players know, in MP4', () => {
    const hevc: Recipe = { ...copied, inputs: [{ ...plain.inputs[0]!, codec: 'hevc' }] };
    expect(command(hevc)).toContain('-c copy -tag:v hvc1 ');
    expect(command({ ...hevc, container: 'webm' })).not.toContain('-tag');
    expect(command({ ...hevc, copy: false })).not.toContain('-tag');
  });
  it('can’t join parts of a file with hidden footage before its start', () => {
    const inputs = [{ ...plain.inputs[0]!, pictureStart: -1.5 }];
    const parts = [{ file: 0, start: 4, end: 5 }, { file: 0, start: 0, end: 1 }];
    expect(commandBlocker({ ...copied, inputs, parts })).toContain('can’t join parts');
    expect(commandBlocker({ ...copied, inputs, parts: parts.slice(1) })).toBeNull();
    expect(commandBlocker({ ...copied, inputs, parts: null })).toBeNull();
    expect(commandBlocker({ ...copied, parts })).toBeNull();
    expect(commandBlocker({ ...plain, inputs, parts })).toBeNull();
  });
  it('can’t join parts from before the picture begins, unless that is only a moment', () => {
    const inputs = [{ ...plain.inputs[0]!, pictureStart: 1.5 }];
    const parts = [{ file: 0, start: 2, end: 3 }, { file: 0, start: 0.2, end: 0.5 }];
    expect(commandBlocker({ ...copied, inputs, parts })).toContain('its picture starts later than its sound');
    expect(commandBlocker({ ...copied, inputs, parts: parts.slice(1) })).toBeNull();
    expect(commandBlocker({ ...copied, inputs, parts: [parts[0]!, parts[0]!] })).toBeNull();
    expect(commandBlocker({ ...copied, inputs: [{ ...inputs[0]!, pictureStart: 0.3 }], parts })).toBeNull();
    expect(commandBlocker({ ...plain, inputs, parts })).toBeNull();
  });
  it('can’t join parts of a fragmented file, unless it has no sound', () => {
    const inputs = [{ ...plain.inputs[0]!, hasAudio: true, fragmented: true }];
    const parts = [{ file: 0, start: 4, end: 5 }, { file: 0, start: 0, end: 1 }];
    expect(commandBlocker({ ...copied, inputs, parts })).toContain('it is stored in fragments');
    // FFmpeg still reads the sound, and can lose picture over it.
    expect(commandBlocker({ ...copied, inputs, parts, removeSound: true })).toContain('it is stored in fragments');
    expect(commandBlocker({ ...copied, inputs: [{ ...inputs[0]!, hasAudio: false }], parts })).toBeNull();
    expect(commandBlocker({ ...copied, inputs, parts: parts.slice(1) })).toBeNull();
    expect(commandBlocker({ ...plain, inputs, parts })).toBeNull();
  });
  it('rounds starts up, as the key frame before would be used otherwise', () => {
    expect(command({ ...copied, parts: [{ file: 0, start: 4.0234, end: 6 }] })).toContain('-ss 4.024 -t 1.976 ');
    // Rounding errors aren't worth a millisecond.
    expect(command({ ...copied, parts: [{ file: 0, start: 2.0000000001, end: 6 }] })).toContain('-ss 2 -t 4 ');
  });
  it('joins parts through a list inside the command', () => {
    const parts = [{ file: 0, start: 4, end: 5.6 }, { file: 0, start: 0, end: 1.6 }];
    const text = command({ ...copied, parts }, "it's é.mp4");
    const [, list] = /^ffmpeg -f concat -safe 0 -protocol_whitelist file,data -i 'data:text\/plain;base64,([\w+/=]+)' -map 0:V:0 -map '0:a:0\?' -c copy -movflags \+faststart b.mp4$/.exec(
      text.replace("'file,data'", 'file,data'),
    )!;
    expect(new TextDecoder().decode(Uint8Array.from(atob(list!), (char) => char.charCodeAt(0)))).toBe(
      `ffconcat version 1.0
file 'file:it'\\''s é.mp4'
inpoint 4
outpoint 5.6
duration 1.6
file 'file:it'\\''s é.mp4'
inpoint 0
outpoint 1.6
duration 1.6
`,
    );
  });
});
