import type { Orientation, Rect, Size } from './geometry';
import type { Trim } from './time';

export type Container = 'mp4' | 'webm';

/** Everything FFmpeg needs to know to repeat an edit. */
export type Recipe = {
  /** Size as displayed, with square pixels. */
  source: Size & { squarePixels: boolean };
  orientation: Orientation;
  crop: Rect;
  output: Size;
  /** null when the whole clip is kept. */
  trim: Trim | null;
  frameRate: number | null;
  container: Container;
};

/** `best` suits a desktop FFmpeg; `fast` keeps encoding bearable in WebAssembly. */
export type Effort = 'best' | 'fast';

const encoders: Record<Container, Record<Effort, string[]>> = {
  mp4: {
    best: ['-c:v', 'libx264', '-crf', '18', '-preset', 'medium'],
    fast: ['-c:v', 'libx264', '-crf', '21', '-preset', 'veryfast'],
  },
  webm: {
    best: ['-c:v', 'libvpx-vp9', '-crf', '28', '-b:v', '0', '-row-mt', '1'],
    fast: ['-c:v', 'libvpx', '-crf', '12', '-b:v', '6M', '-deadline', 'realtime', '-cpu-used', '5'],
  },
};

const audio: Record<Container, string[]> = {
  mp4: ['-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'],
  webm: ['-c:a', 'libopus', '-b:a', '160k'],
};

const number = (value: number) => String(Number(value.toFixed(3)));

/** Same order as everywhere else in the app: rotate, mirror, crop, resize. FFmpeg applies rotation metadata itself. */
export function videoFilters({ source, orientation, crop, output, frameRate }: Recipe): string[] {
  const filters: string[] = [];
  if (frameRate !== null) filters.push(`fps=${number(frameRate)}`);
  if (!source.squarePixels) filters.push(`scale=${source.width}:${source.height}`);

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
  return filters;
}

export function ffmpegArgs(recipe: Recipe, input: string, output: string, effort: Effort): string[] {
  const { trim, container } = recipe;
  const filters = videoFilters(recipe);
  return [
    // Before -i, so FFmpeg jumps to the start rather than decoding up to it. Still frame-exact when encoding.
    ...(trim ? ['-ss', number(trim.start), '-t', number(trim.end - trim.start)] : []),
    ...['-i', input],
    ...['-map', '0:v:0', '-map', '0:a:0?'],
    ...(filters.length ? ['-vf', filters.join(',')] : []),
    ...encoders[container][effort],
    ...['-pix_fmt', 'yuv420p'],
    ...audio[container],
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

export function ffmpegCommand(recipe: Recipe, input: string, output: string, shell: Shell): string {
  const args = ffmpegArgs(recipe, asPath(input), asPath(output), 'best');
  return ['ffmpeg', ...args.map((arg) => quote(arg, shell))].join(' ');
}
