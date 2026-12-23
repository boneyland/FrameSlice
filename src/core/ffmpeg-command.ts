import type { Orientation, Rect, Size } from './geometry';
import type { Parts } from './parts';

export type Container = 'mp4' | 'webm';

/** How the picture trades detail against file size. The names match Mediabunny's quality levels. */
export type Quality = 'low' | 'medium' | 'high' | 'very-high';

/** Everything FFmpeg needs to know to repeat an edit. */
export type Recipe = {
  /** Size as displayed, with square pixels. */
  source: Size & { squarePixels: boolean; hasAudio: boolean };
  orientation: Orientation;
  crop: Rect;
  output: Size;
  /** What to keep, joined in order. null when that is the whole clip. */
  parts: Parts | null;
  frameRate: number | null;
  container: Container;
  quality: Quality;
};

/** `best` suits a desktop FFmpeg; `fast` keeps encoding bearable in WebAssembly. */
export type Effort = 'best' | 'fast';

/** Lower CRFs keep more detail, on a different scale for each encoder. */
const encoders: Record<Container, Record<Effort, (quality: Quality) => string[]>> = {
  mp4: {
    best: (quality) => ['-c:v', 'libx264', '-crf', { low: '28', medium: '23', high: '18', 'very-high': '14' }[quality], '-preset', 'medium'],
    fast: (quality) => ['-c:v', 'libx264', '-crf', { low: '31', medium: '26', high: '21', 'very-high': '17' }[quality], '-preset', 'veryfast'],
  },
  webm: {
    best: (quality) => ['-c:v', 'libvpx-vp9', '-crf', { low: '44', medium: '36', high: '28', 'very-high': '20' }[quality], '-b:v', '0', '-row-mt', '1'],
    fast: (quality) => {
      // VP8 treats the bitrate as a ceiling, so it has to rise along with the quality.
      const [crf, ceiling] = { low: ['30', '1500k'], medium: ['20', '3M'], high: ['12', '6M'], 'very-high': ['6', '12M'] }[quality] as [string, string];
      return ['-c:v', 'libvpx', '-crf', crf, '-b:v', ceiling, '-deadline', 'realtime', '-cpu-used', '5'];
    },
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

/** Cuts the parts out of one input and joins them. Times count from the start of the first part. */
function joinGraph(recipe: Recipe, parts: Parts): string {
  const { hasAudio } = recipe.source;
  const origin = parts[0]!.start;
  const cut = (kind: 'v' | 'a') => {
    const prefix = kind === 'a' ? 'a' : '';
    const copies = parts.map((_, i) => `[${kind}in${i}]`).join('');
    return [
      `[0:${kind}:0]${prefix}split=${parts.length}${copies}`,
      ...parts.map(({ start, end }, i) => {
        const from = number(start - origin);
        // Subtracting the cut time, not the first timestamp, keeps sound and picture in step.
        return `[${kind}in${i}]${prefix}trim=${from}:${number(end - origin)},${prefix}setpts=PTS-${from}/TB[${kind}${i}]`;
      }),
    ];
  };
  const filters = videoFilters(recipe);
  const pads = parts.map((_, i) => `[v${i}]${hasAudio ? `[a${i}]` : ''}`).join('');
  return [
    ...cut('v'),
    ...(hasAudio ? cut('a') : []),
    `${pads}concat=n=${parts.length}:v=1:a=${hasAudio ? 1 : 0}${filters.length ? '[joined]' : '[v]'}${hasAudio ? '[a]' : ''}`,
    ...(filters.length ? [`[joined]${filters.join(',')}[v]`] : []),
  ].join(';');
}

/** Picks the streams and filters them. */
function streamArgs(recipe: Recipe): string[] {
  const { parts, source } = recipe;
  if (parts && parts.length > 1) {
    return ['-filter_complex', joinGraph(recipe, parts), '-map', '[v]', ...(source.hasAudio ? ['-map', '[a]'] : [])];
  }
  const filters = videoFilters(recipe);
  return ['-map', '0:v:0', '-map', '0:a:0?', ...(filters.length ? ['-vf', filters.join(',')] : [])];
}

export function ffmpegArgs(recipe: Recipe, input: string, output: string, effort: Effort): string[] {
  const { parts, container, quality } = recipe;
  const start = parts?.[0]?.start ?? 0;
  const end = parts?.at(-1)?.end ?? 0;
  return [
    // Before -i, so FFmpeg jumps to the start rather than decoding up to it. Still frame-exact when encoding.
    ...(parts ? ['-ss', number(start), '-t', number(end - start)] : []),
    ...['-i', input],
    ...streamArgs(recipe),
    ...encoders[container][effort](quality),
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
