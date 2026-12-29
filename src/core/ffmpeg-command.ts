import { fitInside, type Orientation, type Rect, type Size } from './geometry';
import type { Cut } from './parts';
import type { Trim } from './time';

/** WebP is an animation without sound, for use like a GIF. */
export type Container = 'mp4' | 'webm' | 'webp';

/** How the picture trades detail against file size. */
export type Quality = 'very-low' | 'low' | 'medium' | 'high' | 'very-high';

/** Whether a file format can hold what is in a file without encoding it again, or else what it can't hold. */
export type CopyFit = 'yes' | 'picture' | 'sound' | 'rotation';

/** What the exporters need to know about a file. Its size is as displayed, with square pixels. */
export type RecipeInput = Size & {
  squarePixels: boolean;
  hasAudio: boolean;
  /** What FFmpeg calls the tracks to use, within the file. Left out for the first of each kind. */
  videoStream?: string;
  audioStream?: string;
  frameRate: number;
  /** When the first sound or picture comes, in seconds. Left out when that is zero. */
  startTime?: number;
  /**
   * When the first picture comes, in seconds. Left out when that is zero. Pictures from before zero aren't meant to be
   * shown. Trimming without encoding leaves some.
   */
  pictureStart?: number;
  /** Whether the format doesn't say where the key frames are, as MPEG-TS doesn't. FFmpeg then doesn't start at one. */
  lacksIndex?: boolean;
  /** Whether it is an MP4 or MOV file stored in fragments, each with its own index. */
  fragmented?: boolean;
  /** As Mediabunny calls it. */
  codec?: string | null;
  /** Formats left out can't hold the picture. */
  copies?: Partial<Record<Container, CopyFit>>;
};

/**
 * For a part that starts or ends while the picture stands still, with no new frame for a while, as in recordings of a
 * screen. FFmpeg would drop the frame that is showing, as that began earlier. See gaps.ts.
 */
export type Fill = {
  /** When the frame that is showing at the start of the part began, in seconds. */
  from: number;
  /** How often to repeat frames, which keeps all of the movement. */
  frameRate: number;
};

/** A part to export. `fill` is only for FFmpeg. */
export type RecipePart = Cut & { fill?: Fill };

/** Everything FFmpeg needs to know to repeat an edit. */
export type Recipe = {
  /** The frame every edit applies to. Files of another size are fitted inside it. */
  source: Size;
  /** The files, each used by at least one part. */
  inputs: readonly RecipeInput[];
  orientation: Orientation;
  crop: Rect;
  output: Size;
  /** What to keep, joined in order. null when that is the whole of a single file. */
  parts: readonly RecipePart[] | null;
  frameRate: number | null;
  container: Container;
  quality: Quality;
  /** Smooths grain so that still areas stay identical between frames, which WebP then doesn't store again. */
  reduceNoise: boolean;
  /** Leaves the sound out. WebP never has any. */
  removeSound: boolean;
  /** Copies the compressed video as it is, instead of encoding it with `quality`. Only when nothing rules it out; see copy.ts. */
  copy: boolean;
};

/** `best` suits a desktop FFmpeg; `fast` keeps encoding bearable in WebAssembly. */
export type Effort = 'best' | 'fast';

/** `reportFrames` logs the time of every frame, for encoders that write nothing until the end. */
type Job = Recipe & { reportFrames?: boolean };

/** Browsers slow down animations whose frames are very short. */
const MAX_WEBP_RATE = 60;

const webpQuality: Record<Quality, string> = { 'very-low': '20', low: '40', medium: '60', high: '75', 'very-high': '90' };

/** Lower CRFs keep more detail, on a different scale for each encoder. */
const encoders: Record<Container, Record<Effort, (quality: Quality) => string[]>> = {
  mp4: {
    best: (quality) => ['-c:v', 'libx264', '-crf', { 'very-low': '33', low: '28', medium: '23', high: '18', 'very-high': '14' }[quality], '-preset', 'medium'],
    fast: (quality) => ['-c:v', 'libx264', '-crf', { 'very-low': '36', low: '31', medium: '26', high: '21', 'very-high': '17' }[quality], '-preset', 'veryfast'],
  },
  webm: {
    best: (quality) => ['-c:v', 'libvpx-vp9', '-crf', { 'very-low': '52', low: '44', medium: '36', high: '28', 'very-high': '20' }[quality], '-b:v', '0', '-row-mt', '1'],
    fast: (quality) => {
      // VP8 treats the bitrate as a ceiling, so it has to rise along with the quality.
      const [crf, ceiling] = { 'very-low': ['40', '800k'], low: ['30', '1500k'], medium: ['20', '3M'], high: ['12', '6M'], 'very-high': ['6', '12M'] }[quality] as [string, string];
      return ['-c:v', 'libvpx', '-crf', crf, '-b:v', ceiling, '-deadline', 'realtime', '-cpu-used', '5'];
    },
  },
  // Unlike plain libwebp, libwebp_anim only stores what changed since the frame before.
  webp: {
    best: (quality) => ['-c:v', 'libwebp_anim', '-quality', webpQuality[quality], '-compression_level', '6'],
    fast: (quality) => ['-c:v', 'libwebp_anim', '-quality', webpQuality[quality], '-compression_level', '4'],
  },
};

const soundEncoders: Record<Container, string[]> = {
  mp4: ['-c:a', 'aac', '-b:a', '192k'],
  webm: ['-c:a', 'libopus', '-b:a', '160k'],
  webp: [],
};

/** Anything else particular to the file format. */
const wrapping: Record<Container, string[]> = {
  mp4: ['-movflags', '+faststart'],
  webm: [],
  webp: ['-loop', '0'],
};

const isSilent = ({ container, removeSound }: Recipe) => removeSound || container === 'webp';

const number = (value: number) => String(Number(value.toFixed(3)));

/** What FFmpeg calls the picture and sound to use of a file, where `index` is its place among the inputs. */
export const pictureOf = ({ videoStream = 'V:0' }: RecipeInput, index = 0) => `${index}:${videoStream}`;
const soundOf = ({ audioStream = 'a:0' }: RecipeInput, index = 0) => `${index}:${audioStream}`;

/** Picks the tracks of a single input. */
const mapTracks = (recipe: Recipe, input: RecipeInput) => [
  ...['-map', pictureOf(input)],
  ...(isSilent(recipe) ? [] : ['-map', `${soundOf(input)}?`]),
];

/** What to scale a file by so that it fills, or sits centred in, the frame. Empty when it already matches. */
function fitFilters(input: RecipeInput, frame: Size): string[] {
  const { x, y, width, height } = fitInside(input, frame);
  const resized = width !== input.width || height !== input.height || !input.squarePixels;
  const padded = width !== frame.width || height !== frame.height;
  // Colour is stored at half size, so padding would quietly round an odd frame down.
  const odd = frame.width % 2 || frame.height % 2 ? ['format=yuv444p'] : [];
  return [
    ...(resized ? [`scale=${width}:${height}`] : []),
    ...(padded ? [...odd, `pad=${frame.width}:${frame.height}:${x}:${y}`] : []),
  ];
}

/** The frame rate that was chosen, or `rate` within what the format can take. */
const rateFor = ({ frameRate, container }: Recipe, rate: number) =>
  container === 'webp' ? Math.min(frameRate ?? rate, MAX_WEBP_RATE) : (frameRate ?? rate);

/** Same order as everywhere else in the app: rotate, mirror, crop, resize. FFmpeg applies rotation metadata itself. */
export function videoFilters(job: Job): string[] {
  const { source, inputs, parts, orientation, crop, output, frameRate, container } = job;
  const filters: string[] = [];
  // Joining files with different rates leaves FFmpeg without one, and it would guess.
  const highest = Math.max(...inputs.map((input) => input.frameRate), ...(parts ?? []).map(({ fill }) => fill?.frameRate ?? 0));
  const rate = rateFor(job, highest);
  const changesRate = frameRate !== null || inputs.length > 1 || rate < highest;
  // Filling a single part has already done it.
  const filled = parts?.length === 1 && parts[0]!.fill;
  if (changesRate && !filled) filters.push(`fps=${number(rate)}`);
  // Several files have to match before they can be joined, so that's done by then.
  if (inputs.length === 1) filters.push(...fitFilters(inputs[0]!, source));

  const { rotation, mirrored } = orientation;
  if (rotation === 90) filters.push('transpose=clock');
  if (rotation === 270) filters.push('transpose=cclock');
  // A half turn is both flips, so a mirrored half turn is just the vertical one.
  if ((rotation === 180) !== mirrored) filters.push('hflip');
  if (rotation === 180) filters.push('vflip');

  const picture = rotation % 180 === 0 ? source : { width: source.height, height: source.width };
  if (crop.width !== picture.width || crop.height !== picture.height) {
    const { width, height, x, y } = crop;
    // Without "exact", FFmpeg quietly rounds odd numbers down.
    const exact = [width, height, x, y].some((n) => n % 2) ? ':exact=1' : '';
    filters.push(`crop=${width}:${height}:${x}:${y}${exact}`);
  }
  if (output.width !== crop.width || output.height !== crop.height) {
    filters.push(`scale=${output.width}:${output.height}`);
  }
  // Otherwise scaling records a pixel shape that undoes any stretching on playback.
  if (filters.some((filter) => filter.startsWith('scale'))) filters.push('setsar=1');
  // Last, as scaling afterwards would make still areas differ again. The high numbers steady them over time.
  if (container === 'webp' && job.reduceNoise) filters.push('hqdn3d=4:3:30:30');
  if (job.reportFrames) filters.push('showinfo=checksum=0');
  return filters;
}

/** Joins cuts whose streams have been prepared, given the label of each, then applies the picture edits. */
function concat(recipe: Job, pads: string[], hasAudio: boolean): string[] {
  const filters = videoFilters(recipe);
  return [
    `${pads.join('')}concat=n=${recipe.parts!.length}:v=1:a=${hasAudio ? 1 : 0}${filters.length ? '[joined]' : '[v]'}${hasAudio ? '[a]' : ''}`,
    ...(filters.length ? [`[joined]${filters.join(',')}[v]`] : []),
  ];
}

/** When the first frame that a part needs begins. */
const firstFrame = ({ start, fill }: RecipePart) => fill?.from ?? start;

/** Cuts a part's picture or sound out of an input that was opened at `origin`. Its times then count from its start. */
function cutFilters(recipe: Recipe, { start, end, fill }: RecipePart, origin: number, kind: 'v' | 'a'): string[] {
  const from = number(start - origin);
  // Subtracting the cut time, not the first timestamp, keeps sound and picture in step.
  if (kind === 'a') return [`atrim=${from}:${number(end - origin)}`, `asetpts=PTS-${from}/TB`];
  if (!fill) return [`trim=${from}:${number(end - origin)}`, `setpts=PTS-${from}/TB`];
  return [
    ...(from === '0' ? [] : [`setpts=PTS-${from}/TB`]),
    // Repeats the frame that is showing up to the start and beyond, so that only then it can be cut there.
    `fps=${number(rateFor(recipe, fill.frameRate))}`,
    // The file may have been read no further than the last frame.
    'tpad=stop=-1:stop_mode=clone',
    `trim=0:${number(end - start)}`,
  ];
}

/** Cuts the parts out of one input and joins them. Times count from the start of the first part. */
function splitGraph(recipe: Job, parts: readonly RecipePart[]): string {
  const input = recipe.inputs[0]!;
  const { hasAudio } = input;
  const origin = originOf(input, firstFrame(parts[0]!));
  const cut = (kind: 'v' | 'a') => {
    const prefix = kind === 'a' ? 'a' : '';
    const copies = parts.map((_, i) => `[${kind}in${i}]`).join('');
    return [
      `[${kind === 'a' ? soundOf(input) : pictureOf(input)}]${prefix}split=${parts.length}${copies}`,
      ...parts.map((part, i) => `[${kind}in${i}]${cutFilters(recipe, part, origin, kind).join(',')}[${kind}${i}]`),
    ];
  };
  const pads = parts.map((_, i) => `[v${i}]${hasAudio ? `[a${i}]` : ''}`);
  return [...cut('v'), ...(hasAudio ? cut('a') : []), ...concat(recipe, pads, hasAudio)].join(';');
}

/** Joins parts that are each an input of their own, already cut to length. */
function inputsGraph(recipe: Job, parts: readonly RecipePart[]): string {
  const { inputs, source } = recipe;
  const hasAudio = inputs.some((input) => input.hasAudio);
  const prepared: string[] = [];
  const pads = parts.map((part, i) => {
    const { file, start, end, fill } = part;
    const input = inputs[file]!;
    let picture = `[${pictureOf(input, i)}]`;
    let sound = `[${soundOf(input, i)}]`;
    // Those couldn't be cut on opening.
    const origin = originOf(input, firstFrame(part));
    const cut = (kind: 'v' | 'a') => (origin !== start || (fill && kind === 'v') ? cutFilters(recipe, part, origin, kind) : []);
    const filters = [...cut('v'), ...(inputs.length > 1 ? [...fitFilters(input, source), 'setsar=1'] : [])];
    if (filters.length) {
      prepared.push(`${picture}${filters.join(',')}[v${i}]`);
      picture = `[v${i}]`;
    }
    if (!hasAudio) return picture;
    if (input.hasAudio) {
      const cuts = cut('a');
      if (cuts.length) {
        prepared.push(`${sound}${cuts.join(',')}[a${i}]`);
        sound = `[a${i}]`;
      }
      return `${picture}${sound}`;
    }
    prepared.push(`anullsrc=r=48000:cl=stereo,atrim=0:${number(end - start)}[a${i}]`);
    return `${picture}[a${i}]`;
  });
  return [...prepared, ...concat(recipe, pads, hasAudio)].join(';');
}

/**
 * FFmpeg counts from when a file starts, unlike the rest of the app, which goes by the times in it. This goes before -ss
 * to change that. Files that start before zero don't need it, as FFmpeg counts from zero there.
 */
export const seekMode = ({ startTime = 0 }: RecipeInput) => (startTime > 0 ? ['-seek_timestamp', '1'] : []);

/**
 * How long before the picture a part has to start, in seconds, for copying to keep its sound from there on. Frames are
 * decoded a little before they're shown, and FFmpeg would drop the first ones if a cut came in between.
 */
const COPY_MARGIN = 0.2;

/** Whether a part starts with only sound. FFmpeg would jump on to the first picture and lose that, so it mustn't seek there. */
const startsBeforePicture = ({ pictureStart = 0 }: RecipeInput, start: number, margin = 0.0005) => start < pictureStart - margin;

/** How much earlier to start reading files where FFmpeg can't find key frames, in seconds. They rarely lie further apart. */
const RUN_UP = 10;

/** When a file begins, as FFmpeg sees it. */
const beginningOf = ({ startTime = 0 }: RecipeInput) => Math.max(0, startTime);

/** Whether to read a file from its beginning to play it from `start`, without seeking. */
const readsAll = (input: RecipeInput, start: number) =>
  startsBeforePicture(input, start) || (!!input.lacksIndex && start - RUN_UP <= beginningOf(input));

/** Where to open a file to play it from `start`. Whatever comes in between has to be cut off afterwards. */
function originOf(input: RecipeInput, start: number): number {
  if (readsAll(input, start)) return beginningOf(input);
  return input.lacksIndex ? start - RUN_UP : start;
}

/** Goes to where a file is to be opened. */
const seek = (input: RecipeInput, start: number) =>
  readsAll(input, start) ? [] : [...seekMode(input), '-ss', number(originOf(input, start))];

/** Opens a file up to `end`. */
const open = (input: RecipeInput, name: string, { start, end }: Trim) => [
  ...seek(input, start),
  ...['-t', number(end - originOf(input, start)), '-i', name],
];

/** The same for a part. */
const openAtFrame = (input: RecipeInput, name: string, part: RecipePart) =>
  open(input, name, { start: firstFrame(part), end: part.end });

/** Opens a file for a single part of it, or for all of it. */
function openPart(input: RecipeInput, name: string, part: Trim | undefined): string[] {
  if (!part) return ['-i', name];
  const { start, end } = part;
  if (!readsAll(input, start) && !input.lacksIndex) return open(input, name, part);
  const skipped = number(start - originOf(input, start));
  // After -i, FFmpeg drops what comes before.
  return [...seek(input, start), '-i', name, ...(skipped === '0' ? [] : ['-ss', skipped]), '-t', number(end - start)];
}

/** The same for copying, where FFmpeg can only drop what comes before if that is all sound. */
function openCopy(input: RecipeInput, name: string, part: Trim | undefined): string[] {
  if (!part) return ['-i', name];
  const { start, end } = part;
  const { pictureStart = 0 } = input;
  const beginning = beginningOf(input);
  const atBeginning = startsBeforePicture(input, start) && start - beginning < 0.0005;
  // Without an index, FFmpeg misses the very first key frame when it seeks there.
  const atFirstPicture = input.lacksIndex && start < pictureStart + 0.002 && pictureStart - beginning < COPY_MARGIN;
  if (atBeginning || atFirstPicture) return ['-i', name, '-t', number(end - beginning)];
  if (startsBeforePicture(input, start, COPY_MARGIN)) return openPart(input, name, part);
  return [...seekMode(input), '-ss', number(start), '-t', number(end - start), '-i', name];
}

/**
 * Whether every part opens its file separately. Splitting one input would hold everything that plays later in memory,
 * uncompressed, so that only suits parts that play in the order they were filmed.
 */
function opensEachPart({ inputs, parts }: Recipe): boolean {
  if (!parts || parts.length === 1) return false;
  return inputs.length > 1 || parts.some(({ start }, i) => i > 0 && start < parts[i - 1]!.end);
}

/** How many inputs FFmpeg has open at once. */
export const openInputs = (recipe: Recipe) => (opensEachPart(recipe) ? recipe.parts!.length : 1);

/** Opens the files, picks their streams and filters them. */
function inputArgs(recipe: Job, names: string[], effort: Effort): string[] {
  const { parts, inputs } = recipe;
  // Before -i, so FFmpeg jumps to the start rather than decoding up to it. Still frame-exact when encoding.
  if (!parts || parts.length === 1) {
    const cut = parts?.[0];
    const file = cut?.file ?? 0;
    const input = inputs[file]!;
    const origin = cut?.fill && originOf(input, firstFrame(cut));
    const filters = [...(origin === undefined ? [] : cutFilters(recipe, cut!, origin, 'v')), ...videoFilters(recipe)];
    const cutsSound = origin !== undefined && origin !== cut!.start && input.hasAudio;
    return [
      ...(origin === undefined ? openPart(input, names[file]!, cut) : openAtFrame(input, names[file]!, cut!)),
      ...mapTracks(recipe, input),
      ...(filters.length ? ['-vf', filters.join(',')] : []),
      ...(cutsSound ? ['-af', cutFilters(recipe, cut!, origin, 'a').join(',')] : []),
    ];
  }
  const joined = (graph: string, hasAudio: boolean) => ['-filter_complex', graph, '-map', '[v]', ...(hasAudio ? ['-map', '[a]'] : [])];
  const hasAudio = inputs.some((input) => input.hasAudio);
  if (!opensEachPart(recipe)) {
    return [...openAtFrame(inputs[0]!, names[0]!, { ...parts[0]!, end: parts.at(-1)!.end }), ...joined(splitGraph(recipe, parts), hasAudio)];
  }
  // WebAssembly has a fixed number of threads, which decoders for every part would soon use up.
  const thrifty = effort === 'fast';
  const opened = parts.flatMap((part) => [
    ...(thrifty ? ['-threads', '1'] : []),
    ...openAtFrame(inputs[part.file]!, names[part.file]!, part),
  ]);
  return [...opened, ...(thrifty ? ['-filter_complex_threads', '1'] : []), ...joined(inputsGraph(recipe, parts), hasAudio)];
}

/** Rounded up, as FFmpeg goes back to the key frame before if a time is even slightly too early. */
const roundUp = (value: number) => Math.ceil(Number((value * 1000).toFixed(3))) / 1000;

/** The parts of a file as a list for FFmpeg to join, inside an address so that no other file is needed. */
function partList(parts: readonly Cut[], name: string): string {
  // Without "file:", FFmpeg would look for the file inside the address.
  const file = `file 'file:${name.replaceAll("'", `'\\''`)}'`;
  const lines = parts.flatMap(({ start, end }) => {
    const from = roundUp(start);
    return [file, `inpoint ${number(from)}`, `outpoint ${number(end)}`, `duration ${number(end - from)}`];
  });
  const bytes = new TextEncoder().encode(['ffconcat version 1.0', ...lines, ''].join('\n'));
  return `data:text/plain;base64,${btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))}`;
}

/** Why there is no command that makes this edit, or null when there is. */
export function commandBlocker({ copy, inputs, parts }: Recipe): string | null {
  if (!copy || !parts || parts.length === 1) return null;
  const input = inputs[0]!;
  const blocked = (reason: string) => `FFmpeg can’t join parts of this file without encoding, as ${reason}. Use Export, or choose another quality.`;
  // FFmpeg's lists don't cut such files where they're told to, so footage would play twice.
  if ((input.pictureStart ?? 0) < -0.0005) return blocked('it was trimmed that way before');
  if (input.lacksIndex) return blocked('its format doesn’t say where the key frames are');
  // A list leaves a part at the first packet past its end. That can come long before the rest of the part, as a fragment
  // holds all of its picture and then all of its sound, or the other way around. Not using the sound doesn't help.
  if (input.fragmented && input.hasAudio) return blocked('it is stored in fragments, and sound or picture would go missing');
  // Lists always seek, which loses that sound. A moment of it isn't worth going without a command.
  if (parts.some(({ start }) => startsBeforePicture(input, start, COPY_MARGIN))) return blocked('its picture starts later than its sound');
  return null;
}

/** Copies the compressed video as it is. Every part has to start at a key frame. */
function copyArgs(recipe: Recipe, name: string, output: string): string[] {
  const { inputs, parts, container } = recipe;
  const [source] = inputs;
  const [first] = parts ?? [];
  const input =
    parts && parts.length > 1
      ? ['-f', 'concat', '-safe', '0', '-protocol_whitelist', 'file,data', '-i', partList(parts, name)]
      : openCopy(source!, name, first && { ...first, start: roundUp(first.start) });
  return [
    ...input,
    ...mapTracks(recipe, source!),
    ...['-c', 'copy'],
    // Apple's players refuse H.265 under the name FFmpeg gives it.
    ...(container === 'mp4' && source!.codec === 'hevc' ? ['-tag:v', 'hvc1'] : []),
    ...wrapping[container],
    output,
  ];
}

/** `names` are the paths of the recipe's inputs. */
export function ffmpegArgs(recipe: Recipe, names: string[], output: string, effort: Effort): string[] {
  if (recipe.copy) return copyArgs(recipe, names[0]!, output);
  const { container, quality } = recipe;
  const animation = container === 'webp';
  const silent = isSilent(recipe);
  const job: Job = {
    ...recipe,
    inputs: silent ? recipe.inputs.map((input) => ({ ...input, hasAudio: false })) : recipe.inputs,
    reportFrames: animation && effort === 'fast',
  };
  return [
    ...inputArgs(job, names, effort),
    ...encoders[container][effort](quality),
    // WebP assumes the colours of old standard-definition video, so it gets RGB, which can't be misread.
    ...['-pix_fmt', animation ? 'bgra' : 'yuv420p'],
    ...(silent ? [] : soundEncoders[container]),
    ...wrapping[container],
    output,
  ];
}

export type Shell = 'posix' | 'windows';

/** Quotes anything a shell might interpret, including the commas and "?" that PowerShell and zsh trip over. */
export function quote(arg: string, shell: Shell): string {
  if (/^[\w./:=+-]+$/.test(arg)) return arg;
  if (shell === 'posix') return `'${arg.replaceAll("'", `'\\''`)}'`;
  // Double quotes suit both cmd and PowerShell, but PowerShell runs $(...) inside them and ends them at curly
  // quotes. Names containing those get PowerShell's literal single quotes, where every kind of ' is doubled.
  if (/[$`\u201c-\u201e]/.test(arg)) return `'${arg.replace(/['\u2018-\u201b]/g, '$&$&')}'`;
  return `"${arg}"`;
}

/** Stops FFmpeg reading a file name as an option ("-clip.mp4") or a protocol ("a:b.mp4"). */
const asPath = (name: string) => (/^-|:/.test(name) ? `./${name}` : name);

export function ffmpegCommand(recipe: Recipe, inputs: string[], output: string, shell: Shell): string {
  const args = ffmpegArgs(recipe, inputs.map(asPath), asPath(output), 'best');
  return ['ffmpeg', ...args.map((arg) => quote(arg, shell))].join(' ');
}
