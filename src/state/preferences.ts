import type { Container, Quality } from '../core/ffmpeg-command';

/** What is remembered between visits. */
export type Preferences = { container: Container; quality: Quality };

const KEY = 'frameslice:preferences';

// Records, so that the compiler notices when a new choice is missing here.
const containers: Record<Container, true> = { mp4: true, webm: true, webp: true };
const qualities: Record<Quality, true> = { 'very-low': true, low: true, medium: true, high: true, 'very-high': true };

const isOneOf = <T extends string>(choices: Record<T, true>, value: unknown): value is T =>
  typeof value === 'string' && Object.hasOwn(choices, value);

/** Leaves out anything missing or no longer valid. */
export function loadPreferences(): Partial<Preferences> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return {
      ...(isOneOf(containers, saved?.container) && { container: saved.container }),
      ...(isOneOf(qualities, saved?.quality) && { quality: saved.quality }),
    };
  } catch {
    // Storage can be blocked, or hold something else.
    return {};
  }
}

export function savePreferences({ container, quality }: Preferences) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ container, quality }));
  } catch {
    // Storage can be blocked or full. The choice then only lasts for this visit.
  }
}
