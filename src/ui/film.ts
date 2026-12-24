import { tilesIn, type Tile } from '../core/zoom';
import type { Clip } from '../media/clip';
import { evenTimes, filmstrip } from '../media/filmstrip';
import type { Editor, SourceInfo } from '../state/editor';
import { byId, cover } from './dom';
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

/** Says why a strip is empty. */
function noStills() {
  const note = document.createElement('div');
  note.className = 'no-stills';
  const text = document.createElement('span');
  const where = document.createElement('i');
  where.textContent = ' in this browser';
  text.append('No stills', where);
  note.append(text);
  return note;
}

/**
 * One strip of stills for each file, as wide as the file is long. `onStill` runs as each still becomes ready. Zooming in
 * replaces them with closer ones, only for the stretch on screen.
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
    const note = noStills();
    queue(async () => {
      for await (const still of filmstrip(clip, evenTimes(file.duration, STILLS), STILL_HEIGHT, signal)) {
        if (signal.aborted) return;
        if (!still) {
          // At once, as the rest can take a while.
          if (made.stills.length === 0) element.append(note);
          continue;
        }
        note.remove();
        element.append(still);
        made.stills.push(still);
        onStill();
      }
    }, signal);
    return made;
  };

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
      const nearest = ready[Math.min(Math.floor((middle(tile) / file.duration) * STILLS), ready.length - 1)];
      if (nearest) cover(canvas, nearest);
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
      if (tiles.length) missing.push({ file, tiles });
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
