import { copyBlocker } from '../core/copy';
import type { Container, Quality, Recipe, RecipeInput } from '../core/ffmpeg-command';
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

export type SourceInfo = RecipeInput & { duration: number };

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
  /** Whether the frame rate follows the file format, because the user hasn't chosen one. */
  autoRate: boolean;
  container: Container;
  quality: Quality;
  /** Keeps the original quality by copying the video. `quality` stays, for when that ends. */
  copy: boolean;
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
    resize: { mode: 'crop', auto: true },
    parts: fileSpans(files),
    selected: 0,
    frameRate: null,
    autoRate: true,
    container: 'mp4',
    quality: 'high',
    copy: false,
    reduceNoise: false,
    removeSound: false,
  };
}

/**
 * Whether two states hold the same edits. Selecting a part, the file format and its options don't count as edits, and
 * nor do the size and frame rate that came with the format.
 */
function sameEdits(a: Edit, b: Edit): boolean {
  const edits = ({ orientation, crop, ratio, resize, parts, frameRate, autoRate, removeSound }: Edit) =>
    JSON.stringify([orientation, crop, ratio, resize.auto ? 'auto' : resize, parts, autoRate ? 'auto' : frameRate, removeSound]);
  // Different files can have the same properties.
  const sameFiles = a.files.length === b.files.length && a.files.every((file, i) => file === b.files[i]);
  return sameFiles && edits(a) === edits(b);
}

const highestRate = (files: readonly SourceInfo[]) => Math.max(...files.map(({ frameRate }) => frameRate));

/** The frame rate a format starts out with. */
const automaticRate = ({ container, files }: Edit) =>
  container === 'webp' && highestRate(files) > ANIMATION_RATE ? ANIMATION_RATE : null;

/** The size a format starts out with. */
const automaticSize = ({ container }: Edit): Resize =>
  container === 'webp' ? { mode: 'short', side: ANIMATION_SIDE, auto: true } : { mode: 'crop', auto: true };

/** Fits the size and frame rate to the file format, unless the user chose them. */
function withDefaults(edit: Edit): Edit {
  return {
    ...edit,
    frameRate: edit.autoRate ? automaticRate(edit) : edit.frameRate,
    resize: edit.resize.auto ? automaticSize(edit) : edit.resize,
  };
}

/** Puts files at the end of the track, to play last. */
function withFiles(edit: Edit, added: readonly SourceInfo[]): Edit {
  const files = [...edit.files, ...added];
  return { ...edit, files, parts: [...edit.parts, ...fileSpans(files).slice(-added.length)] };
}

/** All edits to the open files, and the rules that keep them consistent with each other. */
export class Editor extends Store<Edit> {
  #past: Edit[] = [];
  #future: Edit[] = [];
  /** The state before the step in progress, such as a drag. */
  #stepStart: Edit | null = null;
  /** The state last exported, or the one started from. */
  #saved: Edit;
  /** The state being exported. */
  #saving: { state: Edit } | null = null;

  /** The first file sets the frame that is turned and cropped. Other files are fitted inside it. */
  constructor(readonly source: SourceInfo, preferences: Partial<Preferences> = {}) {
    super(withDefaults({ ...untouched(source, [source]), ...preferences }));
    this.#saved = this.state;
  }

  /** Whether closing the video would lose edits that no export contains. */
  get hasUnsavedEdits(): boolean {
    return !sameEdits(this.#saved, this.state);
  }

  /** Call when an export begins, and what it returns once that has worked. Edits made in between stay unsaved. */
  beginSave(): () => void {
    const saving = { state: this.state };
    this.#saving = saving;
    return () => {
      this.#saved = saving.state;
    };
  }

  override update(patch: Partial<Edit>) {
    const before = this.state;
    const after = this.#settle({ ...before, ...patch });
    if (!this.#stepStart && !sameEdits(before, after)) this.#record(before);
    super.update(after);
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

  /** Ends a step that changed only the parts, and takes it back. */
  cancelStep() {
    const before = this.#stepStart;
    this.#stepStart = null;
    // Parts from before a file came or went wouldn't fit the track.
    if (before && before.files === this.state.files) super.update({ parts: before.parts, selected: before.selected });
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

  /** Fits whatever depends on the other settings to them. Copying ends with the first edit that rules it out. */
  #settle(edit: Edit): Edit {
    const settled = withDefaults(edit);
    return settled.copy && copyBlocker(this.#recipeOf(settled)) ? { ...settled, copy: false } : settled;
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
    const { container, quality, copy, reduceNoise } = this.state;
    super.update(this.#settle({ ...next, container, quality, copy, reduceNoise }));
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
    return highestRate(this.state.files);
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
    return this.#keptOf(this.state);
  }

  #keptOf({ files, parts }: Edit): Cut[] | null {
    const spans = fileSpans(files);
    const merged = mergeTouching(toCuts(parts, spans));
    const whole = files.length === 1 && merged.length === 1 && merged[0]!.start <= 0 && merged[0]!.end > spans[0]!.end - 0.001;
    return whole ? null : merged;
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

  /**
   * Puts files at the end of the track, to play last, and selects the first of them. `opening` is for files opened
   * together with the first, which don't count as an edit: undo keeps them.
   */
  addFiles(added: SourceInfo[], opening = false) {
    if (added.length === 0) return;
    const after = { ...withFiles(this.state, added), selected: this.state.parts.length };
    if (!opening) return this.update(after);
    const join = (edit: Edit) => withFiles(edit, added);
    this.#saved = join(this.#saved);
    if (this.#saving) this.#saving.state = join(this.#saving.state);
    if (this.#stepStart) this.#stepStart = join(this.#stepStart);
    this.#past = this.#past.map(join);
    this.#future = this.#future.map(join);
    super.update(this.#settle(after));
  }

  /** WebP starts out small and at a low frame rate, unless those were already chosen. Leaving it undoes that. */
  setContainer(container: Container) {
    this.update({ container });
  }

  /** null keeps the source frame rate. */
  setFrameRate(frameRate: number | null) {
    // Asking for what the format does anyway is no choice, unless that is a lower rate.
    this.update({ frameRate, autoRate: frameRate === null && automaticRate(this.state) === null });
  }

  setResize(resize: Resize) {
    const automatic = automaticSize(this.state);
    this.update({ resize: resize.mode === 'crop' && automatic.mode === 'crop' ? automatic : resize });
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
    return this.#recipeOf(this.state);
  }

  #recipeOf(edit: Edit): Recipe {
    const { files, orientation, crop, resize, frameRate, container, quality, copy, reduceNoise, removeSound } = edit;
    return {
      source: { width: this.source.width, height: this.source.height },
      inputs: files,
      orientation,
      crop,
      output: outputSize(crop, resize),
      parts: this.#keptOf(edit),
      frameRate,
      container,
      quality,
      copy,
      reduceNoise,
      removeSound,
    };
  }

  /** Undoes every edit, but keeps the files. The file format and its options aren't edits, so they stay. */
  reset() {
    const { files, container, quality, copy, reduceNoise } = this.state;
    const fresh = { ...untouched(this.source, files), container, quality, copy, reduceNoise };
    this.update(fresh);
  }
}
