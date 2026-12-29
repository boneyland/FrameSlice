import { describe, expect, it } from 'vitest';
import { copyBlocker } from '../src/core/copy';
import type { CopyFit, Recipe } from '../src/core/ffmpeg-command';

const input = { width: 1280, height: 720, squarePixels: true, hasAudio: true, frameRate: 30 };
const fits = (mp4: CopyFit, webm: CopyFit = 'picture') => [{ ...input, copies: { mp4, webm } }];
const plain: Recipe = {
  source: { width: 1280, height: 720 },
  inputs: fits('yes'),
  orientation: { rotation: 0, mirrored: false },
  crop: { x: 0, y: 0, width: 1280, height: 720 },
  output: { width: 1280, height: 720 },
  parts: null,
  frameRate: null,
  container: 'mp4',
  quality: 'high',
  reduceNoise: false,
  removeSound: false,
  copy: false,
};

describe('copying', () => {
  it('is possible for untouched and trimmed videos', () => {
    expect(copyBlocker(plain)).toBeNull();
    expect(copyBlocker({ ...plain, parts: [{ file: 0, start: 4, end: 5 }, { file: 0, start: 1, end: 2 }] })).toBeNull();
  });
  it('is possible for odd sizes, though exports round them', () => {
    const source = { width: 853, height: 481 };
    const recipe = { ...plain, source, inputs: [{ ...fits('yes')[0]!, ...source }], crop: { x: 0, y: 0, ...source }, output: { width: 854, height: 482 } };
    expect(copyBlocker(recipe)).toBeNull();
  });
  it('is possible for videos so large that exports shrink them', () => {
    const source = { width: 8192, height: 4320 };
    const recipe = { ...plain, source, inputs: [{ ...fits('yes')[0]!, ...source }], crop: { x: 0, y: 0, ...source }, output: { width: 7680, height: 4050 } };
    expect(copyBlocker(recipe)).toBeNull();
    expect(copyBlocker({ ...recipe, output: { width: 3840, height: 2026 } })).toBe('Not available with a new size.');
  });
  it.each<[Partial<Recipe>, string]>([
    [{ container: 'webp' }, 'Not available for WebP animations.'],
    [{ inputs: [...fits('yes'), ...fits('yes')] }, 'Not available when joining files.'],
    [{ inputs: [{ ...fits('yes')[0]!, width: 720, height: 1280 }] }, 'Not available when the frame size comes from another video.'],
    [{ inputs: [{ ...fits('yes')[0]!, height: 960 }] }, 'Not available when the frame size comes from another video.'],
    [{ orientation: { rotation: 180, mirrored: false } }, 'Not available with a turn or flip.'],
    [{ orientation: { rotation: 0, mirrored: true } }, 'Not available with a turn or flip.'],
    [{ crop: { x: 0, y: 0, width: 720, height: 720 }, output: { width: 720, height: 720 } }, 'Not available with a crop.'],
    [{ crop: { x: 0, y: 0, width: 1280, height: 540 }, output: { width: 1280, height: 540 } }, 'Not available with a crop.'],
    [{ output: { width: 640, height: 360 } }, 'Not available with a new size.'],
    [{ output: { width: 1280, height: 540 } }, 'Not available with a new size.'],
    [{ frameRate: 15 }, 'Not available with a new frame rate.'],
    [{ inputs: [input] }, 'MP4 can’t hold this file’s video as it is.'],
    [{ inputs: fits('picture') }, 'MP4 can’t hold this file’s video as it is.'],
    [{ container: 'webm' }, 'WebM can’t hold this file’s video as it is.'],
    [{ inputs: fits('sound') }, 'MP4 can’t hold this file’s sound as it is.'],
    [{ container: 'webm', inputs: fits('yes', 'rotation') }, 'WebM can’t store which way up this file’s video goes.'],
  ])('is ruled out by %j', (change, reason) => {
    expect(copyBlocker({ ...plain, ...change })).toBe(reason);
  });
  it('doesn’t mind sound that doesn’t fit when it’s removed', () => {
    expect(copyBlocker({ ...plain, inputs: fits('sound'), removeSound: true })).toBeNull();
  });
});
