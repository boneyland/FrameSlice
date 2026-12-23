import { describe, expect, it } from 'vitest';
import { outputSize } from '../src/core/resize';
import { formatTime, moveTrimEdge, parseTime } from '../src/core/time';
import { Editor } from '../src/state/editor';

const source = { width: 1920, height: 1080, squarePixels: true, duration: 10, frameRate: 30 };

describe('output size', () => {
  it('is always even', () => {
    expect(outputSize({ width: 333, height: 251 }, { mode: 'crop' })).toEqual({ width: 334, height: 252 });
  });
  it('applies presets to the shorter side', () => {
    expect(outputSize({ width: 1080, height: 1920 }, { mode: 'short', side: 720 })).toEqual({ width: 720, height: 1280 });
  });
});

describe('time', () => {
  it('formats and parses', () => {
    expect(formatTime(83.456)).toBe('1:23.46');
    expect(formatTime(59.999)).toBe('1:00.00');
    expect(formatTime(3723)).toBe('1:02:03.00');
    expect(parseTime('1:23.5')).toBe(83.5);
    expect(parseTime('1:02:03')).toBe(3723);
    expect(parseTime('abc')).toBeNull();
    expect(parseTime('')).toBeNull();
  });
  it('never lets the trim edges cross', () => {
    expect(moveTrimEdge({ start: 2, end: 5 }, 'start', 9, 10).start).toBeCloseTo(4.9);
    expect(moveTrimEdge({ start: 2, end: 5 }, 'end', 0, 10).end).toBeCloseTo(2.1);
  });
});

describe('editor', () => {
  it('turns crop, ratio and size together', () => {
    const editor = new Editor(source);
    editor.setRatio('16:9');
    editor.update({ resize: { mode: 'exact', width: 640, height: 360 } });
    editor.reorient('rotate-right');
    expect(editor.state.ratio).toBe('9:16');
    expect(editor.state.crop).toEqual({ x: 0, y: 0, width: 1080, height: 1920 });
    expect(editor.output).toEqual({ width: 360, height: 640 });
  });
  it('resets everything', () => {
    const editor = new Editor(source);
    const before = editor.state;
    editor.reorient('flip-vertical');
    editor.setTrim('start', 3);
    editor.reset();
    expect(editor.state).toEqual(before);
    expect(editor.trimmed).toBe(false);
  });
});
