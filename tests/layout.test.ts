import { expect, it } from 'vitest';
import { layoutFor } from '../src/core/layout';

/** Stands in for the media queries of a window. */
const windowOf = (width: number, height: number) => (query: string) => {
  const [, limit, side, size] = /^\((min|max)-(width|height): ([\d.]+)px\)$/.exec(query)!;
  const actual = side === 'width' ? width : height;
  return limit === 'min' ? actual >= Number(size) : actual <= Number(size);
};

it.each([
  [1440, 900, 'wide'], [861, 500, 'wide'], [860, 500, 'narrow'], [407, 783, 'narrow'], [600, 400, 'narrow'],
  [639, 300, 'narrow'], [640, 260, 'short'], [863, 286, 'short'], [1280, 499, 'short'],
] as const)('gives %i × %i the %s layout', (width, height, layout) => {
  expect(layoutFor(windowOf(width, height))).toBe(layout);
});
