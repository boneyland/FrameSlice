import { clamp, type Size } from './geometry';

/**
 * How the cropped picture is scaled.
 * - crop:  same size as the crop box
 * - short: shorter side set to a preset such as 720; proportions kept. `auto` means the app chose it, and never enlarges
 * - width / height: one side typed in; proportions kept
 * - exact: both sides typed in; the picture stretches to fit
 */
export type Resize =
  | { mode: 'crop' }
  | { mode: 'short'; side: number; auto?: boolean }
  | { mode: 'width'; width: number }
  | { mode: 'height'; height: number }
  | { mode: 'exact'; width: number; height: number };

export const MAX_SIDE = 7680;

/** Common video codecs only accept even dimensions. */
export const toEven = (value: number) => clamp(Math.round(value / 2) * 2, 2, MAX_SIDE);

export function outputSize(crop: Size, resize: Resize): Size {
  const scaled = (wanted: number): Size => {
    // Limits both sides together, to keep the proportions.
    const scale = Math.min(wanted, MAX_SIDE / Math.max(crop.width, crop.height));
    return { width: toEven(crop.width * scale), height: toEven(crop.height * scale) };
  };
  switch (resize.mode) {
    case 'crop':
      return scaled(1);
    case 'short': {
      const scale = resize.side / Math.min(crop.width, crop.height);
      return scaled(resize.auto ? Math.min(scale, 1) : scale);
    }
    case 'width':
      return scaled(resize.width / crop.width);
    case 'height':
      return scaled(resize.height / crop.height);
    case 'exact':
      return { width: toEven(resize.width), height: toEven(resize.height) };
  }
}

/** Keeps a typed-in size attached to the same side of the picture after a quarter turn. */
export function rotateResize(resize: Resize): Resize {
  switch (resize.mode) {
    case 'width':
      return { mode: 'height', height: resize.width };
    case 'height':
      return { mode: 'width', width: resize.height };
    case 'exact':
      return { mode: 'exact', width: resize.height, height: resize.width };
    default:
      return resize;
  }
}
