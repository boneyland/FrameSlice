import { tilesIn, type Tile } from '../core/zoom';
import type { Clip } from '../media/clip';
import { ExportError } from '../media/export/types';
import { evenTimes, filmstrip } from '../media/filmstrip';
import { inBackground } from '../media/priority';
import type { Editor, SourceInfo } from '../state/editor';
import { byId, cover, passFocus } from './dom';
import { allowFfmpeg, mayUseFfmpeg } from './ffmpeg-consent';
import { STILLS } from './sequence';
import type { TrackView } from './zoom';

const STILL_HEIGHT = 96;
/** Of the track on screen, in pixels. Matches timeline.css. */
const TRACK_HEIGHT = 64;
/** Width in pixels of each still when zoomed in. */
const TILE_WIDTH = 100;
/** How long the view must rest, in milliseconds, before frames are read for it. */
const REST = 150;

type Strip = { element: HTMLElement; stills: HTMLCanvasElement[]; tiles: Map<string, HTMLCanvasElement> };

/**
 * One strip of stills for each file, as wide as the file is long. `onStill` runs as each still becomes ready. Zooming in
 * replaces them with closer ones, only for the stretch on screen.
 * Where the browser can't read the picture, FFmpeg does, if the user agrees. It's too slow for closer ones.
 */
export function mountFilm(
  clips: ReadonlyMap<SourceInfo, Clip>,
  editor: Editor,
  view: TrackView,
  stills: Map<SourceInfo, HTMLCanvasElement[]>,
  onStill: () => void,
  signal: AbortSignal,
) {
  const film = byId('film');
  const strips = new Map<SourceInfo, Strip>();
  /** Tiles that show the frame they should, not just the nearest still. */
  const exact = new WeakSet<HTMLCanvasElement>();
  // One file at a time, to go easy on memory.
  let drawing = Promise.resolve();
  let job = new AbortController();
  signal.addEventListener('abort', () => job.abort());

  /** Files that need FFmpeg, and how many of their stills it has tried. */
  const unreadable = new Map<SourceInfo, number>();

  const queue = (work: () => Promise<void>, stop: AbortSignal) => {
    drawing = drawing.then(async () => {
      try {
        if (!stop.aborted) await work();
      } catch (error) {
        // The strip is decoration; trimming works without it.
        if (!stop.aborted) console.warn('Could not draw the filmstrip', error);
      }
    });
  };

  const strip = (file: SourceInfo): Strip => {
    const known = strips.get(file);
    if (known) return known;
    const clip = clips.get(file)!;
    const element = document.createElement('div');
    element.className = 'strip';
    // Shares below 1 in total wouldn't fill the track.
    element.style.flexGrow = String(file.duration * 1000);
    // In a layer of its own, so that it takes no room from the stills.
    const layer = document.createElement('div');
    layer.className = 'name';
    const name = document.createElement('span');
    name.textContent = clip.file.name;
    layer.append(name);
    element.append(layer);
    const made: Strip = { element, stills: [], tiles: new Map() };
    strips.set(file, made);
    stills.set(file, made.stills);
    queue(async () => {
      for await (const still of filmstrip(clip, evenTimes(file.duration, STILLS), STILL_HEIGHT, signal)) {
        if (signal.aborted) return;
        if (still) addStill(file, made, still);
        else if (!clip.decodable) {
          unreadable.set(file, 0);
          void readStills();
          return;
        }
      }
    }, signal);
    return made;
  };

  const addStill = (file: SourceInfo, { element, stills: ready, tiles }: Strip, still: HTMLCanvasElement) => {
    element.append(still);
    ready.push(still);
    if (unreadable.has(file)) {
      for (const [key, tile] of tiles) {
        const [count, index] = key.split(':').map(Number) as [number, number];
        cover(tile, nearest(ready, (index + 0.5) / count)!);
      }
    }
    onStill();
  };

  /** `at` is how far into the file, from 0 to 1. */
  const nearest = (ready: HTMLCanvasElement[], at: number) => ready[Math.min(Math.floor(at * STILLS), ready.length - 1)];

  const panel = byId('stills');
  const status = byId('stills-status');
  const get = byId<HTMLButtonElement>('get-stills');
  const cancel = byId<HTMLButtonElement>('cancel-stills');
  let reading: AbortController | null = null;

  /** `button` is what can be done about it. */
  const say = (text: string, button: HTMLButtonElement, tone: 'info' | 'error' = 'info') => {
    panel.hidden = false;
    // The words make way when the track also has names on it.
    const [, words, amount] = /^(\D+)(.*)$/.exec(text)!;
    const long = document.createElement('i');
    long.textContent = words!;
    status.replaceChildren(long, amount!);
    status.dataset.tone = tone;
    const other = button === get ? cancel : get;
    button.hidden = false;
    passFocus(other, button.id);
    other.hidden = true;
  };
  const sayMissing = () => say('No stills in this browser', get);
  panel.hidden = true;

  /** Has FFmpeg read the stills that are missing, one file at a time. Files found meanwhile get their turn too. */
  const readStills = async () => {
    if (reading) return;
    const stop = new AbortController();
    reading = stop;
    sayMissing();
    try {
      await inBackground(async (signal) => {
        if (!(await mayUseFfmpeg(signal))) return sayMissing();
        say('Loading FFmpeg…', cancel);
        const ffmpeg = await import('../media/ffmpeg-frames');
        for (;;) {
          const next = [...unreadable].find(([, tried]) => tried < STILLS);
          if (!next) break;
          const [file, tried] = next;
          const made = strips.get(file)!;
          const times = evenTimes(file.duration, STILLS).slice(tried);
          for await (const still of ffmpeg.readStills(clips.get(file)!, times, STILL_HEIGHT, signal, (text) => say(text, cancel))) {
            const done = unreadable.get(file)! + 1;
            unreadable.set(file, done);
            say(`Reading stills… ${done} of ${STILLS}`, cancel);
            if (still) addStill(file, made, still);
          }
          if (made.stills.length === 0) {
            // For another try.
            unreadable.set(file, 0);
            throw new ExportError('FFmpeg couldn’t read this video.');
          }
        }
        passFocus(cancel, 'play');
        panel.hidden = true;
      }, AbortSignal.any([signal, stop.signal]));
    } catch (error) {
      if (signal.aborted) return;
      if (stop.signal.aborted) sayMissing();
      else {
        console.error(error);
        say(error instanceof ExportError ? error.message : 'Couldn’t read the stills.', get, 'error');
      }
    } finally {
      reading = null;
    }
  };
  get.addEventListener(
    'click',
    () => {
      allowFfmpeg();
      void readStills();
    },
    { signal },
  );
  cancel.addEventListener('click', () => reading?.abort(), { signal });

  const middle = ({ start, end }: Tile) => (start + end) / 2;

  /** Keeps the tiles still on screen, and starts new ones off with the nearest still. */
  const placeTiles = (file: SourceInfo, { element, stills: ready, tiles }: Strip, wanted: Tile[]) => {
    const keys = new Set(wanted.map(({ index, count }) => `${count}:${index}`));
    for (const [key, tile] of tiles) {
      if (keys.has(key)) continue;
      tile.remove();
      tiles.delete(key);
    }
    for (const tile of wanted) {
      const key = `${tile.count}:${tile.index}`;
      if (tiles.has(key)) continue;
      const canvas = document.createElement('canvas');
      canvas.className = 'tile';
      canvas.width = Math.round((TILE_WIDTH * STILL_HEIGHT) / TRACK_HEIGHT);
      canvas.height = STILL_HEIGHT;
      canvas.style.left = `${(tile.index / tile.count) * 100}%`;
      canvas.style.width = `${100 / tile.count}%`;
      const still = nearest(ready, middle(tile) / file.duration);
      if (still) cover(canvas, still);
      element.append(canvas);
      tiles.set(key, canvas);
    }
  };

  const drawTiles = () => {
    job.abort();
    const zoomed = view.zoom > 1;
    film.toggleAttribute('data-zoomed', zoomed);
    const { visible, secondsPerPixel } = view;
    const missing: { file: SourceInfo; tiles: { time: number; canvas: HTMLCanvasElement }[] }[] = [];
    editor.state.files.forEach((file, i) => {
      const made = strip(file);
      const from = editor.spans[i]!.start;
      const inFile = { start: visible.start - from, end: visible.end - from };
      const wanted = zoomed ? tilesIn(file.duration, inFile, TILE_WIDTH * secondsPerPixel) : [];
      placeTiles(file, made, wanted);
      const tiles = wanted
        .map((tile) => ({ time: middle(tile), canvas: made.tiles.get(`${tile.count}:${tile.index}`)! }))
        .filter(({ canvas }) => !exact.has(canvas));
      if (tiles.length && !unreadable.has(file)) missing.push({ file, tiles });
    });
    if (missing.length === 0 || signal.aborted) return;

    job = new AbortController();
    const stop = job.signal;
    const timer = setTimeout(() => {
      for (const { file, tiles } of missing) queue(() => sharpen(file, tiles, stop), stop);
    }, REST);
    stop.addEventListener('abort', () => clearTimeout(timer));
  };

  const sharpen = async (file: SourceInfo, tiles: { time: number; canvas: HTMLCanvasElement }[], stop: AbortSignal) => {
    let next = 0;
    for await (const still of filmstrip(clips.get(file)!, tiles.map(({ time }) => time), STILL_HEIGHT, stop)) {
      if (stop.aborted) return;
      const { canvas } = tiles[next++]!;
      if (!still) continue;
      cover(canvas, still);
      exact.add(canvas);
    }
  };

  editor.subscribe(({ files }, previous) => {
    if (files === previous.files && film.contains(strips.get(files[0]!)?.element ?? null)) return;
    film.replaceChildren(...files.map((file) => strip(file).element));
    film.toggleAttribute('data-named', files.length > 1);
    drawTiles();
  });
  view.onChange(drawTiles);
}
