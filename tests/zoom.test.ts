import { describe, expect, it } from 'vitest';
import { maxZoom, tilesIn } from '../src/core/zoom';

describe('zoom', () => {
  it('goes further for longer tracks, and never below fitting', () => {
    expect(maxZoom(1, 800)).toBe(1);
    expect(maxZoom(60, 800)).toBe(30);
    expect(maxZoom(3600, 800)).toBe(1800);
    expect(maxZoom(1e6, 800) * 800).toBe(10_000_000);
  });
});

describe('tiles', () => {
  it('cover the view and nothing further', () => {
    const tiles = tilesIn(100, { start: 25, end: 41 }, 10);
    expect(tiles.map(({ index }) => index)).toEqual([2, 3, 4]);
    expect(tiles[0]).toMatchObject({ start: 20, end: 30, count: 10 });
  });
  it('stay inside the file', () => {
    expect(tilesIn(10, { start: -5, end: 50 }, 4).map(({ index }) => index)).toEqual([0, 1, 2]);
    expect(tilesIn(10, { start: 12, end: 50 }, 4)).toEqual([]);
    expect(tilesIn(10, { start: -9, end: -1 }, 4)).toEqual([]);
    expect(tilesIn(1, { start: 0, end: 1 }, 4)).toHaveLength(1);
  });
});
