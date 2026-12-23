import type { Container, Recipe } from '../core/ffmpeg-command';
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
import { moveTrimEdge, type Trim } from '../core/time';
import { Store } from './store';

export type SourceInfo = Size & { squarePixels: boolean; duration: number; frameRate: number };

export type Edit = {
  orientation: Orientation;
  /** In pixels of the picture as shown, after rotation and flipping. */
  crop: Rect;
  ratio: RatioKey;
  resize: Resize;
  trim: Trim;
  /** null keeps the source frame rate. */
  frameRate: number | null;
  container: Container;
};

export const MAX_FRAME_RATE = 120;

function untouched(source: SourceInfo): Edit {
  return {
    orientation: { rotation: 0, mirrored: false },
    crop: { x: 0, y: 0, width: source.width, height: source.height },
    ratio: 'free',
    resize: { mode: 'crop' },
    trim: { start: 0, end: source.duration },
    frameRate: null,
    container: 'mp4',
  };
}

/** All edits to one clip, and the rules that keep them consistent with each other. */
export class Editor extends Store<Edit> {
  constructor(readonly source: SourceInfo) {
    super(untouched(source));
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

  get trimmed(): boolean {
    return this.state.trim.start > 0 || this.state.trim.end < this.source.duration;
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
    this.update({ trim: moveTrimEdge(this.state.trim, edge, time, this.source.duration) });
  }

  /** The whole edit in the form both exporters and the FFmpeg command work from. */
  get recipe(): Recipe {
    const { orientation, crop, trim, frameRate, container } = this.state;
    return {
      source: this.source,
      orientation,
      crop,
      output: this.output,
      trim: this.trimmed ? trim : null,
      frameRate,
      container,
    };
  }

  /** Undoes every edit. The file format isn't an edit, so it stays. */
  reset() {
    this.update({ ...untouched(this.source), container: this.state.container });
  }
}
