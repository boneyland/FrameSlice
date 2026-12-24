/**
 * - wide: the settings beside the picture.
 * - narrow: one column that scrolls, for upright phones.
 * - short: everything on one screen with the controls in tabs, for phones on their side.
 */
export type Layout = 'wide' | 'narrow' | 'short';

/** The layout for the window that `matches` tests media queries on. Unlike innerWidth, those never vary with pinch zoom. */
export function layoutFor(matches: (query: string) => boolean): Layout {
  if (matches('(min-width: 640px)') && matches('(max-height: 499.98px)')) return 'short';
  return matches('(max-width: 860px)') ? 'narrow' : 'wide';
}
