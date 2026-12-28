import { fitInside, type Orientation, type Rect, type Size } from './geometry';
import type { Cut } from './parts';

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
  /** Which of the file's video tracks to use, and which of its audio tracks, counting from zero. Left out for the first. */
  videoTrack?: number;
  audioTrack?: number;
  frameRate: number;
  /** When the first sound or picture comes, in seconds. Left out when that is zero. */
  startTime?: number;
  /** Whether there is picture from before zero, which isn't meant to be shown. Trimming without encoding leaves some. */
  hidesStart?: boolean;
  /** As Mediabunny calls it. */
  codec?: string | null;
  /** Formats left out can't hold the picture. */
  copies?: Partial<Record<Container, CopyFit>>;
};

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
  parts: readonly Cut[] | null;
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
export const pictureOf = ({ videoTrack = 0 }: RecipeInput, index = 0) => `${index}:v:${videoTrack}`;
const soundOf = ({ audioTrack = 0 }: RecipeInput, index = 0) => `${index}:a:${audioTrack}`;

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

/** Same order as everywhere else in the app: rotate, mirror, crop, resize. FFmpeg applies rotation metadata itself. */
export function videoFilters(job: Job): string[] {
  const { source, inputs, orientation, crop, output, frameRate, container } = job;
  const filters: string[] = [];
  // Joining files with different rates leaves FFmpeg without one, and it would guess.
  const highest = Math.max(...inputs.map((input) => input.frameRate));
  let rate = frameRate ?? (inputs.length > 1 ? highest : null);
  if (container === 'webp' && (rate ?? highest) > MAX_WEBP_RATE) rate = MAX_WEBP_RATE;
  if (rate !== null) filters.push(`fps=${number(rate)}`);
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

/** Cuts the parts out of one input and joins them. Times count from the start of the first part. */
function splitGraph(recipe: Job, parts: readonly Cut[]): string {
  const input = recipe.inputs[0]!;
  const { hasAudio } = input;
  const origin = parts[0]!.start;
  const cut = (kind: 'v' | 'a') => {
    const prefix = kind === 'a' ? 'a' : '';
    const copies = parts.map((_, i) => `[${kind}in${i}]`).join('');
    return [
      `[${kind === 'a' ? soundOf(input) : pictureOf(input)}]${prefix}split=${parts.length}${copies}`,
      ...parts.map(({ start, end }, i) => {
        const from = number(start - origin);
        // Subtracting the cut time, not the first timestamp, keeps sound and picture in step.
        return `[${kind}in${i}]${prefix}trim=${from}:${number(end - origin)},${prefix}setpts=PTS-${from}/TB[${kind}${i}]`;
      }),
    ];
  };
  const pads = parts.map((_, i) => `[v${i}]${hasAudio ? `[a${i}]` : ''}`);
  return [...cut('v'), ...(hasAudio ? cut('a') : []), ...concat(recipe, pads, hasAudio)].join(';');
}

/** Joins parts that are each an input of their own, already cut to length. */
function inputsGraph(recipe: Job, parts: readonly Cut[]): string {
  const { inputs, source } = recipe;
  const hasAudio = inputs.some((input) => input.hasAudio);
  const prepared: string[] = [];
  const pads = parts.map(({ file, start, end }, i) => {
    const input = inputs[file]!;
    let picture = `[${pictureOf(input, i)}]`;
    if (inputs.length > 1) {
      prepared.push(`${picture}${[...fitFilters(input, source), 'setsar=1'].join(',')}[v${i}]`);
      picture = `[v${i}]`;
    }
    if (!hasAudio) return picture;
    if (input.hasAudio) return `${picture}[${soundOf(input, i)}]`;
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

const seek = (input: RecipeInput, start: number, end: number) => [
  ...seekMode(input),
  ...['-ss', number(start), '-t', number(end - start)],
];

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
    const filters = videoFilters(recipe);
    return [
      ...(cut ? seek(inputs[file]!, cut.start, cut.end) : []),
      ...['-i', names[file]!],
      ...mapTracks(recipe, inputs[file]!),
      ...(filters.length ? ['-vf', filters.join(',')] : []),
    ];
  }
  const joined = (graph: string, hasAudio: boolean) => ['-filter_complex', graph, '-map', '[v]', ...(hasAudio ? ['-map', '[a]'] : [])];
  const hasAudio = inputs.some((input) => input.hasAudio);
  if (!opensEachPart(recipe)) {
    return [...seek(inputs[0]!, parts[0]!.start, parts.at(-1)!.end), '-i', names[0]!, ...joined(splitGraph(recipe, parts), hasAudio)];
  }
  // WebAssembly has a fixed number of threads, which decoders for every part would soon use up.
  const thrifty = effort === 'fast';
  const opened = parts.flatMap(({ file, start, end }) => [
    ...(thrifty ? ['-threads', '1'] : []),
    ...seek(inputs[file]!, start, end),
    ...['-i', names[file]!],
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
  // FFmpeg's lists don't cut such files where they're told to, so footage would play twice.
  return copy && parts && parts.length > 1 && inputs[0]!.hidesStart
    ? 'FFmpeg can’t join parts of this file without encoding, as it was trimmed that way before. Use Export, or choose another quality.'
    : null;
}

/** Copies the compressed video as it is. Every part has to start at a key frame. */
function copyArgs(recipe: Recipe, name: string, output: string): string[] {
  const { inputs, parts, container } = recipe;
  const [source] = inputs;
  const [first] = parts ?? [];
  const input =
    parts && parts.length > 1
      ? ['-f', 'concat', '-safe', '0', '-protocol_whitelist', 'file,data', '-i', partList(parts, name)]
      : [...(first ? seek(source!, roundUp(first.start), first.end) : []), '-i', name];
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
