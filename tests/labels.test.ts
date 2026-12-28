import { expect, it } from 'vitest';
import { cropTag, earlyLabel, loadingLabel, resultSummary } from '../src/core/labels';

it('sums up the result', () => {
  expect(resultSummary({ width: 720, height: 720 }, 24)).toBe('720 × 720, 0:24.00');
  expect(resultSummary({ width: 1920, height: 1080 }, 3723.45)).toBe('1920 × 1080, 1:02:03.45');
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
  expect(earlyLabel(1.8, 1)).toBe('Starts 1.8 s early, at the nearest key frame.');
  expect(earlyLabel(3.2, 2)).toBe('Parts start at the nearest key frames, which adds 3.2 s.');
  expect(earlyLabel(0.04, 1)).toBe('');
});
