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
import { addPart, mergeTouching, partLimits, replaceParts, splitPart, type Parts } from '../core/parts';
import { moveTrimEdge, type Trim } from '../core/time';
import { Store } from './store';

export type SourceInfo = Size & { squarePixels: boolean; hasAudio: boolean; duration: number; frameRate: number };

export type Edit = {
  orientation: Orientation;
  /** In pixels of the picture as shown, after rotation and flipping. */
  crop: Rect;
  ratio: RatioKey;
  resize: Resize;
  /** What to keep, in source order. */
  parts: Parts;
  /** Index of the part being edited. */
  selected: number;
  /** null keeps the source frame rate. */
  frameRate: number | null;
  container: Container;
  quality: Quality;
};

export const MAX_FRAME_RATE = 120;

function untouched(source: SourceInfo): Edit {
  return {
    orientation: { rotation: 0, mirrored: false },
    crop: { x: 0, y: 0, width: source.width, height: source.height },
    ratio: 'free',
    resize: { mode: 'crop' },
    parts: [{ start: 0, end: source.duration }],
    selected: 0,
    frameRate: null,
    container: 'mp4',
    quality: 'high',
  };
}

/** Whether two states hold the same edits. Selecting a part, the file format and quality don't count as edits. */
function sameEdits(a: Edit, b: Edit): boolean {
  const edits = ({ orientation, crop, ratio, resize, parts, frameRate }: Edit) =>
    JSON.stringify([orientation, crop, ratio, resize, parts, frameRate]);
  return edits(a) === edits(b);
}

/** All edits to one clip, and the rules that keep them consistent with each other. */
export class Editor extends Store<Edit> {
  #past: Edit[] = [];
  #future: Edit[] = [];
  /** The state before the step in progress, such as a drag. */
  #stepStart: Edit | null = null;

  constructor(readonly source: SourceInfo) {
    super(untouched(source));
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
    const { container, quality } = this.state;
    super.update({ ...next, container, quality });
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

  /** The selected part. */
  get trim(): Trim {
    return this.state.parts[this.state.selected]!;
  }

  /** How far the selected part can stretch. */
  get trimLimits(): Trim {
    return partLimits(this.state.parts, this.state.selected, this.source.duration);
  }

  /** The parts to export, or null when nothing has been removed. */
  get kept(): Trim[] | null {
    const parts = mergeTouching(this.state.parts);
    const whole = parts.length === 1 && parts[0]!.start <= 0 && parts[0]!.end >= this.source.duration;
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

  setTrim(edge: keyof Trim, time: number) {
    const { parts, selected } = this.state;
    this.update({ parts: replaceParts(parts, selected, 1, moveTrimEdge(this.trim, edge, time, this.trimLimits)) });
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
    return addPart(this.state.parts, time, this.source.duration) !== null;
  }

  /** Brings back removed footage from `time` on, as a new part. */
  add(time: number) {
    this.#replaceParts(addPart(this.state.parts, time, this.source.duration), time);
  }

  /** Removes the selected part, unless it is the only one. */
  removePart() {
    const { parts, selected } = this.state;
    if (parts.length < 2) return;
    this.update({ parts: replaceParts(parts, selected, 1), selected: Math.min(selected, parts.length - 2) });
  }

  #replaceParts(parts: Trim[] | null, startingAt: number) {
    if (parts) this.update({ parts, selected: parts.findIndex(({ start }) => start === startingAt) });
  }

  /** The whole edit in the form both exporters and the FFmpeg command work from. */
  get recipe(): Recipe {
    const { orientation, crop, frameRate, container, quality } = this.state;
    return {
      source: this.source,
      orientation,
      crop,
      output: this.output,
      parts: this.kept,
      frameRate,
      container,
      quality,
    };
  }

  /** Undoes every edit. The file format and quality aren't edits, so they stay. */
  reset() {
    const { container, quality } = this.state;
    this.update({ ...untouched(this.source), container, quality });
  }
}
