import type { Container, Quality, Recipe } from '../core/ffmpeg-command';
import {
  changeCrop,
  changeOrientation,
  fitRatio,
  normaliseCrop,
  orientedSize,
  type Orientation,
  type OrientationChange,
  type Rect,
  type Size,
} from '../core/geometry';
import { ratioValue, rotateRatio, type RatioKey } from '../core/ratios';
import { outputSize, rotateResize, type Resize } from '../core/resize';
import {
  addPart,
  fileAt,
  fileOf,
  fileSpans,
  fromCuts,
  mergeTouching,
  movePart,
  partLimits,
  replaceParts,
  splitPart,
  toCuts,
  type Cut,
  type Parts,
} from '../core/parts';
import { moveTrimEdge, shiftTrim, type Trim } from '../core/time';
import type { Preferences } from './preferences';
import { Store } from './store';

export type SourceInfo = Size & { squarePixels: boolean; hasAudio: boolean; duration: number; frameRate: number };

export type Edit = {
  /** The files on the track, end to end. Each has at least one part. */
  files: readonly SourceInfo[];
  orientation: Orientation;
  /** In pixels of the picture as shown, after rotation and flipping. */
  crop: Rect;
  ratio: RatioKey;
  resize: Resize;
  /** What to keep, in the order it plays. */
  parts: Parts;
  /** Index of the part being edited. */
  selected: number;
  /** null keeps the source frame rate. */
  frameRate: number | null;
  /** Whether the frame rate was lowered by choosing WebP, not by the user. */
  autoRate: boolean;
  container: Container;
  quality: Quality;
  /** Only affects WebP. */
  reduceNoise: boolean;
  /** Leaves the sound out of the result. */
  removeSound: boolean;
};

export const MAX_FRAME_RATE = 120;

/** What animations start out with, as they grow large quickly. */
const ANIMATION_RATE = 15;
const ANIMATION_SIDE = 360;

function untouched(source: SourceInfo, files: readonly SourceInfo[]): Edit {
  return {
    files,
    orientation: { rotation: 0, mirrored: false },
    crop: { x: 0, y: 0, width: source.width, height: source.height },
    ratio: 'free',
    resize: { mode: 'crop' },
    parts: fileSpans(files),
    selected: 0,
    frameRate: null,
    autoRate: false,
    container: 'mp4',
    quality: 'high',
    reduceNoise: false,
    removeSound: false,
  };
}

/** Whether two states hold the same edits. Selecting a part, the file format and its options don't count as edits. */
function sameEdits(a: Edit, b: Edit): boolean {
  const edits = ({ orientation, crop, ratio, resize, parts, frameRate, removeSound }: Edit) =>
    JSON.stringify([orientation, crop, ratio, resize, parts, frameRate, removeSound]);
  // Different files can have the same properties.
  const sameFiles = a.files.length === b.files.length && a.files.every((file, i) => file === b.files[i]);
  return sameFiles && edits(a) === edits(b);
}

/** Leaves out the size and frame rate that came with choosing WebP. */
function withoutDefaults(edit: Edit): Edit {
  const { frameRate, autoRate, resize } = edit;
  return {
    ...edit,
    frameRate: autoRate && frameRate === ANIMATION_RATE ? null : frameRate,
    resize: resize.mode === 'short' && resize.auto ? { mode: 'crop' } : resize,
  };
}

/** All edits to the open files, and the rules that keep them consistent with each other. */
export class Editor extends Store<Edit> {
  #past: Edit[] = [];
  #future: Edit[] = [];
  /** The state before the step in progress, such as a drag. */
  #stepStart: Edit | null = null;
  /** The state last exported, or the one started from. */
  #saved: Edit;

  /** The first file sets the frame that is turned and cropped. Other files are fitted inside it. */
  constructor(readonly source: SourceInfo, preferences: Partial<Preferences> = {}) {
    super({ ...untouched(source, [source]), ...preferences });
    // Not through this class's own update, as there is nothing to undo yet.
    if (this.state.container === 'webp') super.update(this.#animationDefaults(this.state));
    this.#saved = this.state;
  }

  /** Whether closing the video would lose edits that no export contains. */
  get hasUnsavedEdits(): boolean {
    return !sameEdits(withoutDefaults(this.#saved), withoutDefaults(this.state));
  }

  markSaved(state: Edit = this.state) {
    this.#saved = state;
  }

  override update(patch: Partial<Edit>) {
    const before = this.state;
    if (!this.#stepStart && !sameEdits(before, { ...before, ...patch })) this.#record(before);
    super.update(patch);
  }

  /** Until endStep, all changes count as one for undo. Does nothing if a step is already in progress. */
  beginStep() {
    this.#stepStart ??= this.state;
  }

  endStep() {
    const before = this.#stepStart;
    this.#stepStart = null;
    if (!before || sameEdits(before, this.state)) return;
    this.#record(before);
    // Nothing else changed, but whoever shows canUndo needs to know.
    super.update({});
  }

  get canUndo(): boolean {
    return this.#past.length > 0;
  }

  get canRedo(): boolean {
    return this.#future.length > 0;
  }

  undo() {
    this.#travel(this.#past, this.#future);
  }

  redo() {
    this.#travel(this.#future, this.#past);
  }

  #record(before: Edit) {
    this.#past.push(before);
    this.#future = [];
  }

  /** Swaps the current state for the latest in `from`. Ignored in the middle of a step. */
  #travel(from: Edit[], to: Edit[]) {
    if (this.#stepStart) return;
    const next = from.pop();
    if (!next) return;
    to.push(this.state);
    const { container, quality, reduceNoise } = this.state;
    super.update({ ...next, container, quality, reduceNoise });
  }

  /** Size of the whole picture as currently turned. */
  get picture(): Size {
    return orientedSize(this.source, this.state.orientation);
  }

  get lockedRatio(): number | null {
    return ratioValue(this.state.ratio, this.picture);
  }

  get output(): Size {
    return outputSize(this.state.crop, this.state.resize);
  }

  /** Where each file lies on the track. */
  get spans(): Trim[] {
    return fileSpans(this.state.files);
  }

  /** Length of the track: all the footage, kept or not. */
  get duration(): number {
    return this.spans.at(-1)!.end;
  }

  /** The highest frame rate among the files. */
  get frameRate(): number {
    return Math.max(...this.state.files.map(({ frameRate }) => frameRate));
  }

  /** The selected part. */
  get trim(): Trim {
    return this.state.parts[this.state.selected]!;
  }

  /** How far the selected part can stretch. */
  get trimLimits(): Trim {
    return this.#limitsOf(this.state.selected);
  }

  #limitsOf(index: number): Trim {
    const { parts } = this.state;
    return partLimits(parts, index, this.spans[fileOf(this.spans, parts[index]!)]!);
  }

  /** The parts to export, or null for the whole of a single file. */
  get kept(): Cut[] | null {
    const parts = mergeTouching(toCuts(this.state.parts, this.spans));
    const whole = this.state.files.length === 1 && parts.length === 1 && parts[0]!.start <= 0 && parts[0]!.end > this.duration - 0.001;
    return whole ? null : parts;
  }

  reorient(change: OrientationChange) {
    const { orientation, crop, ratio, resize } = this.state;
    const quarterTurn = change.startsWith('rotate');
    this.update({
      orientation: changeOrientation(orientation, change),
      crop: changeCrop(crop, this.picture, change),
      ratio: quarterTurn ? rotateRatio(ratio) : ratio,
      resize: quarterTurn ? rotateResize(resize) : resize,
    });
  }

  setCrop(crop: Rect) {
    this.update({ crop: normaliseCrop(crop, this.picture) });
  }

  setRatio(ratio: RatioKey) {
    const value = ratioValue(ratio, this.picture);
    this.update({ ratio, crop: value === null ? this.state.crop : fitRatio(this.state.crop, this.picture, value) });
  }

  /** Puts files at the end of the track, to play last, and selects the first of them. */
  addFiles(added: SourceInfo[]) {
    if (added.length === 0) return;
    const files = [...this.state.files, ...added];
    const parts = [...this.state.parts, ...fileSpans(files).slice(-added.length)];
    this.update({ files, parts, selected: this.state.parts.length });
  }

  /** WebP starts out small and at a low frame rate, unless those were already chosen. Leaving it undoes that. */
  setContainer(container: Container) {
    if (container === this.state.container) return;
    if (container === 'webp') {
      this.update({ container, ...this.#animationDefaults(this.state) });
    } else {
      const { frameRate, resize } = withoutDefaults(this.state);
      this.update({ container, frameRate, resize, autoRate: false });
    }
  }

  #animationDefaults({ frameRate, autoRate, resize }: Edit): Pick<Edit, 'frameRate' | 'autoRate' | 'resize'> {
    const lower = frameRate === null && this.frameRate > ANIMATION_RATE;
    return {
      frameRate: lower ? ANIMATION_RATE : frameRate,
      autoRate: lower || autoRate,
      resize: resize.mode === 'crop' ? { mode: 'short', side: ANIMATION_SIDE, auto: true } : resize,
    };
  }

  setTrim(edge: keyof Trim, time: number) {
    const { parts, selected } = this.state;
    this.update({ parts: replaceParts(parts, selected, 1, moveTrimEdge(this.trim, edge, time, this.trimLimits)) });
  }

  /** Whether there is removed footage beside the part for it to shift into. */
  canShift(index: number): boolean {
    const part = this.state.parts[index];
    if (!part) return false;
    const limits = this.#limitsOf(index);
    return part.start - limits.start > 0.001 || limits.end - part.end > 0.001;
  }

  /** Shifts the selected part along the track to begin at `start`, keeping its length. */
  shiftPart(start: number) {
    const { parts, selected } = this.state;
    this.update({ parts: replaceParts(parts, selected, 1, shiftTrim(this.trim, start, this.trimLimits)) });
  }

  selectPart(index: number) {
    if (index !== this.state.selected && this.state.parts[index]) this.update({ selected: index });
  }

  canSplit(time: number): boolean {
    return splitPart(this.state.parts, time) !== null;
  }

  /** Cuts the part at `time` in two and selects the later piece. */
  split(time: number) {
    this.#replaceParts(splitPart(this.state.parts, time), time);
  }

  canAdd(time: number): boolean {
    return this.#withPartAt(time) !== null;
  }

  /** Brings back removed footage from `time` on, as a new part. */
  add(time: number) {
    this.#replaceParts(this.#withPartAt(time), time);
  }

  #withPartAt(time: number): Trim[] | null {
    return addPart(this.state.parts, time, this.spans[fileAt(this.spans, time)]!);
  }

  /** Changes when the selected part plays. */
  movePart(to: number) {
    const { parts, selected } = this.state;
    if (to === selected || !parts[to]) return;
    this.update({ parts: movePart(parts, selected, to), selected: to });
  }

  /** Removes the selected part, unless it is the only one. A file leaves the track with the last of its parts. */
  removePart() {
    const { files, parts, selected } = this.state;
    if (parts.length < 2) return;
    const cuts = toCuts(parts, this.spans);
    const [{ file }] = cuts.splice(selected, 1) as [Cut];
    const next = Math.min(selected, cuts.length - 1);
    if (cuts.some((cut) => cut.file === file)) {
      this.update({ parts: replaceParts(parts, selected, 1), selected: next });
      return;
    }
    const left = files.filter((_, i) => i !== file);
    const moved = cuts.map((cut) => ({ ...cut, file: cut.file > file ? cut.file - 1 : cut.file }));
    this.update({ files: left, parts: fromCuts(moved, fileSpans(left)), selected: next });
  }

  #replaceParts(parts: Trim[] | null, startingAt: number) {
    if (parts) this.update({ parts, selected: parts.findIndex(({ start }) => start === startingAt) });
  }

  /** The whole edit in the form both exporters and the FFmpeg command work from. */
  get recipe(): Recipe {
    const { orientation, crop, frameRate, container, quality, reduceNoise, removeSound } = this.state;
    return {
      source: { width: this.source.width, height: this.source.height },
      inputs: this.state.files,
      orientation,
      crop,
      output: this.output,
      parts: this.kept,
      frameRate,
      container,
      quality,
      reduceNoise,
      removeSound,
    };
  }

  /** Undoes every edit, but keeps the files. The file format and its options aren't edits, so they stay. */
  reset() {
    const { files, container, quality, reduceNoise } = this.state;
    const fresh = { ...untouched(this.source, files), container, quality, reduceNoise };
    this.update(container === 'webp' ? { ...fresh, ...this.#animationDefaults(fresh) } : fresh);
  }
}
