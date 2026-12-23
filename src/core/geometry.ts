/** Pure geometry for the crop box and the clip's orientation. No DOM access. */

export type Size = { width: number; height: number };
export type Rect = { x: number; y: number; width: number; height: number };
export type Rotation = 0 | 90 | 180 | 270;

/** The clip is first rotated clockwise, then mirrored left to right. */
export type Orientation = { rotation: Rotation; mirrored: boolean };

export type OrientationChange = 'rotate-left' | 'rotate-right' | 'flip-horizontal' | 'flip-vertical';

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const MIN_CROP = 16;

export const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

const turn = (rotation: Rotation, by: number) => ((((rotation + by) % 360) + 360) % 360) as Rotation;

/** Size of the picture once it has been turned. */
export function orientedSize(source: Size, { rotation }: Orientation): Size {
  return rotation % 180 === 0
    ? { width: source.width, height: source.height }
    : { width: source.height, height: source.width };
}

/** Applies a change as the user sees it on screen, on top of the current orientation. */
export function changeOrientation(current: Orientation, change: OrientationChange): Orientation {
  // Mirroring happens after rotation, so on-screen turns run backwards while mirrored.
  const direction = current.mirrored ? -1 : 1;
  switch (change) {
    case 'rotate-right':
      return { ...current, rotation: turn(current.rotation, 90 * direction) };
    case 'rotate-left':
      return { ...current, rotation: turn(current.rotation, -90 * direction) };
    case 'flip-horizontal':
      return { ...current, mirrored: !current.mirrored };
    case 'flip-vertical':
      // A vertical flip is a horizontal flip plus a half turn.
      return { rotation: turn(current.rotation, 180), mirrored: !current.mirrored };
  }
}

/** Moves the crop box with the picture, so it keeps covering the same content. */
export function changeCrop(crop: Rect, bounds: Size, change: OrientationChange): Rect {
  const right = bounds.width - crop.x - crop.width;
  const bottom = bounds.height - crop.y - crop.height;
  switch (change) {
    case 'rotate-right':
      return { x: bottom, y: crop.x, width: crop.height, height: crop.width };
    case 'rotate-left':
      return { x: crop.y, y: right, width: crop.height, height: crop.width };
    case 'flip-horizontal':
      return { ...crop, x: right };
    case 'flip-vertical':
      return { ...crop, y: bottom };
  }
}

/** Rounds to whole pixels and keeps the box inside the picture. */
export function normaliseCrop(crop: Rect, bounds: Size): Rect {
  const width = clamp(Math.round(crop.width), Math.min(MIN_CROP, bounds.width), bounds.width);
  const height = clamp(Math.round(crop.height), Math.min(MIN_CROP, bounds.height), bounds.height);
  return {
    x: clamp(Math.round(crop.x), 0, bounds.width - width),
    y: clamp(Math.round(crop.y), 0, bounds.height - height),
    width,
    height,
  };
}

/** The narrowest a box of the given ratio can be with neither side below the minimum. */
const smallestWidth = (ratio: number) => Math.max(MIN_CROP, MIN_CROP * ratio);

/** Size of a box of the given ratio, as close to the wanted width as the picture and the minimum allow. */
export function ratioSize(wanted: number, bounds: Size, ratio: number): Size {
  const width = Math.min(Math.max(wanted, smallestWidth(ratio)), bounds.width, bounds.height * ratio);
  return { width, height: width / ratio };
}

/** Whether the picture has room for a box of the given ratio. */
export const holdsRatio = (bounds: Size, ratio: number) =>
  smallestWidth(ratio) <= Math.min(bounds.width, bounds.height * ratio);

/** Largest box of the given ratio that fits the picture, centred on the current box where possible. */
export function fitRatio(crop: Rect, bounds: Size, ratio: number): Rect {
  const { width, height } = ratioSize(Infinity, bounds, ratio);
  const centreX = crop.x + crop.width / 2;
  const centreY = crop.y + crop.height / 2;
  return normaliseCrop({ x: centreX - width / 2, y: centreY - height / 2, width, height }, bounds);
}

/** Result of dragging one handle by (dx, dy). The opposite side or corner stays put. */
export function dragHandle(
  start: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  bounds: Size,
  ratio: number | null,
): Rect {
  const west = handle.includes('w');
  const east = handle.includes('e');
  const north = handle.includes('n');
  const south = handle.includes('s');
  const right = start.x + start.width;
  const bottom = start.y + start.height;

  let width = start.width + (east ? dx : west ? -dx : 0);
  let height = start.height + (south ? dy : north ? -dy : 0);

  const centreX = start.x + start.width / 2;
  const centreY = start.y + start.height / 2;
  let maxWidth = west ? right : bounds.width - start.x;
  let maxHeight = north ? bottom : bounds.height - start.y;

  if (ratio === null) {
    width = clamp(width, MIN_CROP, maxWidth);
    height = clamp(height, MIN_CROP, maxHeight);
  } else {
    const horizontal = east || west;
    const vertical = north || south;
    // An edge handle grows the other dimension evenly around the centre.
    if (!horizontal) maxWidth = 2 * Math.min(centreX, bounds.width - centreX);
    if (!vertical) maxHeight = 2 * Math.min(centreY, bounds.height - centreY);

    const wanted = horizontal && vertical ? Math.max(width, height * ratio) : horizontal ? width : height * ratio;
    const largest = Math.min(maxWidth, maxHeight * ratio);
    width = Math.min(Math.max(wanted, smallestWidth(ratio)), largest);
    height = width / ratio;
  }

  return normaliseCrop(
    {
      x: west ? right - width : east || ratio === null ? start.x : centreX - width / 2,
      y: north ? bottom - height : south || ratio === null ? start.y : centreY - height / 2,
      width,
      height,
    },
    bounds,
  );
}

export function moveCrop(start: Rect, dx: number, dy: number, bounds: Size): Rect {
  return normaliseCrop({ ...start, x: start.x + dx, y: start.y + dy }, bounds);
}

/** The largest box with the shape of `inner` that fits in `outer`, centred. Sides are even, as video scaling prefers. */
export function fitInside(inner: Size, outer: Size): Rect {
  if (inner.width === outer.width && inner.height === outer.height) return { x: 0, y: 0, ...outer };
  const scale = Math.min(outer.width / inner.width, outer.height / inner.height);
  const side = (length: number, room: number) => {
    const wanted = Math.round(length * scale);
    return wanted >= room - 1 ? room : Math.max(2, Math.round(wanted / 2) * 2);
  };
  const width = side(inner.width, outer.width);
  const height = side(inner.height, outer.height);
  return { x: Math.floor((outer.width - width) / 2), y: Math.floor((outer.height - height) / 2), width, height };
}
