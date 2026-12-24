import { describe, expect, it } from 'vitest';
import {
  changeCrop,
  changeOrientation,
  dragHandle,
  fitInside,
  fitRatio,
  holdsRatio,
  moveCrop,
  orientedSize,
  ratioSize,
  type Handle,
  type Orientation,
  type OrientationChange,
} from '../src/core/geometry';
import { ratioShape } from '../src/core/ratios';

const bounds = { width: 1920, height: 1080 };
const changes: OrientationChange[] = ['rotate-left', 'rotate-right', 'flip-horizontal', 'flip-vertical'];

/** Where a source pixel ends up on screen: rotate clockwise, then mirror. */
function project(x: number, y: number, o: Orientation) {
  const { width: w, height: h } = bounds;
  const [px, py] = { 0: [x, y], 90: [h - y, x], 180: [w - x, h - y], 270: [y, w - x] }[o.rotation];
  return { x: o.mirrored ? orientedSize(bounds, o).width - px : px, y: py };
}

describe('orientation', () => {
  it('keeps the crop box on the same content through any sequence of changes', () => {
    for (const a of changes) for (const b of changes) for (const c of changes) {
      let o: Orientation = { rotation: 0, mirrored: false };
      let crop = { x: 100, y: 50, width: 300, height: 200 };
      for (const change of [a, b, c]) {
        crop = changeCrop(crop, orientedSize(bounds, o), change);
        o = changeOrientation(o, change);
      }
      // Box centre in the source was (250, 150).
      expect({ x: crop.x + crop.width / 2, y: crop.y + crop.height / 2 }).toEqual(project(250, 150, o));
    }
  });

  it('turns clockwise on screen even when mirrored', () => {
    const o = changeOrientation({ rotation: 0, mirrored: true }, 'rotate-right');
    expect(o).toEqual({ rotation: 270, mirrored: true });
  });
});

describe('crop box', () => {
  const start = { x: 400, y: 300, width: 640, height: 360 };

  it('keeps the opposite corner fixed', () => {
    const crop = dragHandle(start, 'nw', 100, 50, bounds, null);
    expect(crop).toEqual({ x: 500, y: 350, width: 540, height: 310 });
  });

  it('leaves the other axis alone when dragging an edge freely', () => {
    expect(dragHandle(start, 'e', 60, 999, bounds, null)).toEqual({ ...start, width: 700 });
  });

  it('stays in bounds and in ratio for every handle and any drag', () => {
    const handles: Handle[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
    for (const handle of handles) for (const ratio of [null, 1, 16 / 9, 9 / 16])
      for (const dx of [-5000, -77, 0, 130, 5000]) for (const dy of [-5000, -31, 0, 90, 5000]) {
        const from = ratio ? { x: 400, y: 300, width: 320, height: 320 / ratio } : start;
        const c = dragHandle(from, handle, dx, dy, bounds, ratio);
        expect(c.x).toBeGreaterThanOrEqual(0);
        expect(c.y).toBeGreaterThanOrEqual(0);
        expect(c.x + c.width).toBeLessThanOrEqual(bounds.width);
        expect(c.y + c.height).toBeLessThanOrEqual(bounds.height);
        // Whole-pixel rounding allows at most a pixel of drift.
        if (ratio) expect(Math.abs(c.width - c.height * ratio)).toBeLessThanOrEqual(1 + ratio);
      }
  });

  it('cannot be moved outside the picture', () => {
    expect(moveCrop(start, 9999, -9999, bounds)).toEqual({ ...start, x: 1280, y: 0 });
  });

  it('fits a ratio as large as possible', () => {
    expect(fitRatio(start, bounds, 1)).toEqual({ x: 180, y: 0, width: 1080, height: 1080 });
  });

  it('keeps extreme ratios by limiting both sides together', () => {
    expect(ratioSize(200, bounds, 20)).toEqual({ width: 320, height: 16 });
    expect(ratioSize(2, bounds, 1 / 20)).toEqual({ width: 16, height: 320 });
    expect(ratioSize(9999, bounds, 20)).toEqual({ width: 1920, height: 96 });
    expect(holdsRatio({ width: 320, height: 240 }, 20)).toBe(true);
    expect(holdsRatio({ width: 240, height: 320 }, 20)).toBe(false);
  });
});

it('fits one picture inside another, centred', () => {
  expect(fitInside({ width: 640, height: 480 }, { width: 1280, height: 720 })).toEqual({ x: 160, y: 0, width: 960, height: 720 });
  expect(fitInside({ width: 3840, height: 2160 }, { width: 1280, height: 720 })).toEqual({ x: 0, y: 0, width: 1280, height: 720 });
  expect(fitInside({ width: 333, height: 251 }, { width: 333, height: 251 })).toEqual({ x: 0, y: 0, width: 333, height: 251 });
});

describe('ratio outlines', () => {
  const picture = { width: 1080, height: 1920 };
  it('draws the shape with its longer side at the given length', () => {
    expect(ratioShape('16:9', picture, 16)).toEqual({ width: 16, height: 9 });
    expect(ratioShape('9:16', picture, 16)).toEqual({ width: 9, height: 16 });
    expect(ratioShape('1:1', picture, 13)).toEqual({ width: 13, height: 13 });
  });
  it('takes the shape of the picture for the original, and a square for free', () => {
    expect(ratioShape('original', picture, 16)).toEqual({ width: 9, height: 16 });
    expect(ratioShape('free', picture, 13)).toEqual({ width: 13, height: 13 });
  });
});
