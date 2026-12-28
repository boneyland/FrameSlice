import { expect, it } from 'vitest';
import { cropTag, copyLabel, formatBytes, loadingLabel, resultSummary } from '../src/core/labels';

it('sums up the result', () => {
  expect(resultSummary({ width: 720, height: 720 }, 24)).toBe('720 × 720, 0:24.00');
  expect(resultSummary({ width: 1920, height: 1080 }, 3723.45)).toBe('1920 × 1080, 1:02:03.45');
});

it('adds about how large the result will be, when that is known', () => {
  expect(resultSummary({ width: 720, height: 720 }, 24, 41_240_000)).toBe('720 × 720, 0:24.00, about 41.2 MB');
  expect(resultSummary({ width: 720, height: 720 }, 24, null)).toBe('720 × 720, 0:24.00');
});

it('writes sizes in the unit that suits them', () => {
  expect([10, 57_267, 41_240_000, 2_345_000_000].map(formatBytes)).toEqual(['1 kB', '57 kB', '41.2 MB', '2.35 GB']);
});

it('describes the crop while it changes', () => {
  const crop = { x: 280, y: 0, width: 720, height: 540 };
  expect(cropTag(crop, 'resize')).toBe('720 × 540');
  expect(cropTag(crop, 'move')).toBe('280, 0');
});

it('says how much of FFmpeg has loaded', () => {
  expect(loadingLabel(13_500_000, 33_000_000)).toBe('Loading FFmpeg… 40%');
});

it('says how much a copy adds by starting at key frames', () => {
  expect(copyLabel({ early: 1.8, kept: 0, late: 0 }, 1)).toBe('Starts 1.8 s early, at the nearest key frame.');
  expect(copyLabel({ early: 3.2, kept: 0, late: 0 }, 2)).toBe('Parts start at the nearest key frames, which adds 3.2 s.');
  expect(copyLabel({ early: 0.04, kept: 0.04, late: 0.04 }, 1)).toBe('');
  expect(copyLabel({ early: 0, kept: 0.6, late: 0 }, 1)).toBe('0.6 s of removed footage stays in, as a cut can only end at a key frame.');
  expect(copyLabel({ early: 0, kept: 0, late: 1.063 }, 1)).toBe('Goes on for 1.1 s more, as there is no picture before then.');
  expect(copyLabel({ early: 1.8, kept: 0.6, late: 0 }, 1)).toBe(
    'Starts 1.8 s early, at the nearest key frame. 0.6 s of removed footage stays in, as a cut can only end at a key frame.',
  );
});
