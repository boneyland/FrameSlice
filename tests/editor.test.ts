import { describe, expect, it } from 'vitest';
import { playableTime, resultTime } from '../src/core/parts';
import { outputSize } from '../src/core/resize';
import { formatTime, moveTrimEdge, parseTime } from '../src/core/time';
import { Editor } from '../src/state/editor';

const source = { width: 1920, height: 1080, squarePixels: true, hasAudio: true, duration: 10, frameRate: 30 };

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
    expect(moveTrimEdge({ start: 2, end: 5 }, 'start', 9, { start: 0, end: 10 }).start).toBeCloseTo(4.9);
    expect(moveTrimEdge({ start: 2, end: 5 }, 'end', 0, { start: 0, end: 10 }).end).toBeCloseTo(2.1);
  });
});

describe('parts', () => {
  const parts = [{ start: 1, end: 3 }, { start: 6, end: 8 }];
  it('skips gaps in playback and loops', () => {
    expect([0, 2, 3, 7, 8].map((time) => playableTime(parts, time))).toEqual([1, 2, 6, 7, 1]);
  });
  it('maps source time to result time', () => {
    expect([0, 2, 5, 7, 9].map((time) => resultTime(parts, time))).toEqual([0, 1, 2, 3, 4]);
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
    expect(editor.kept).toBeNull();
  });
  it('keeps the format and quality on reset', () => {
    const editor = new Editor(source);
    editor.update({ container: 'webm', quality: 'low' });
    editor.reset();
    expect(editor.recipe).toMatchObject({ container: 'webm', quality: 'low' });
  });
  it('cuts out the middle', () => {
    const editor = new Editor(source);
    editor.split(3);
    editor.split(6);
    expect(editor.state.selected).toBe(2);
    // Splitting alone removes nothing.
    expect(editor.kept).toBeNull();
    editor.selectPart(1);
    editor.removePart();
    expect(editor.kept).toEqual([{ start: 0, end: 3 }, { start: 6, end: 10 }]);
    editor.setTrim('start', 1);
    expect(editor.trim).toEqual({ start: 3, end: 10 });
    expect(editor.kept).toBeNull();
  });
  it('adds parts only where footage was removed', () => {
    const editor = new Editor(source);
    expect(editor.canAdd(5)).toBe(false);
    editor.setTrim('start', 4);
    editor.setTrim('end', 6);
    editor.add(8);
    editor.add(1);
    expect(editor.state.parts).toEqual([{ start: 1, end: 4 }, { start: 4, end: 6 }, { start: 8, end: 10 }]);
    expect(editor.state.selected).toBe(0);
    expect(editor.canSplit(7)).toBe(false);
  });
  it('always keeps one part', () => {
    const editor = new Editor(source);
    editor.removePart();
    expect(editor.state.parts).toHaveLength(1);
  });
});

describe('undo and redo', () => {
  it('goes back and forward', () => {
    const editor = new Editor(source);
    const states = [editor.state];
    editor.setRatio('1:1');
    states.push(editor.state);
    editor.split(4);
    states.push(editor.state);
    editor.undo();
    expect(editor.state).toEqual(states[1]);
    editor.undo();
    expect(editor.state).toEqual(states[0]);
    expect(editor.canUndo).toBe(false);
    editor.redo();
    editor.redo();
    expect(editor.state).toEqual(states[2]);
    expect(editor.canRedo).toBe(false);
  });
  it('drops what was undone once something else is changed', () => {
    const editor = new Editor(source);
    editor.setRatio('1:1');
    editor.undo();
    editor.split(4);
    expect(editor.canRedo).toBe(false);
  });
  it('treats a drag as one step', () => {
    const editor = new Editor(source);
    editor.beginStep();
    for (const time of [1, 2, 3]) editor.setTrim('start', time);
    editor.undo();
    expect(editor.trim.start).toBe(3);
    editor.endStep();
    editor.undo();
    expect(editor.trim.start).toBe(0);
    expect(editor.canUndo).toBe(false);
    editor.redo();
    expect(editor.trim.start).toBe(3);
  });
  it('announces the end of a step, so the buttons can update', () => {
    const editor = new Editor(source);
    let canUndo = false;
    editor.subscribe(() => (canUndo = editor.canUndo));
    editor.beginStep();
    editor.setTrim('start', 1);
    editor.endStep();
    expect(canUndo).toBe(true);
  });
  it('ignores changes that change nothing', () => {
    const editor = new Editor(source);
    editor.setRatio('1:1');
    editor.undo();
    editor.setTrim('start', 0);
    editor.beginStep();
    editor.setTrim('start', 2);
    editor.setTrim('start', 0);
    editor.endStep();
    expect(editor.canUndo).toBe(false);
    expect(editor.canRedo).toBe(true);
  });
  it('leaves the format, quality and selection out of the history', () => {
    const editor = new Editor(source);
    editor.split(4);
    editor.update({ container: 'webm', quality: 'low' });
    editor.selectPart(0);
    editor.undo();
    expect(editor.canUndo).toBe(false);
    expect(editor.state).toMatchObject({ container: 'webm', quality: 'low', selected: 0 });
    expect(editor.state.parts).toHaveLength(1);
  });
  it('can undo a reset', () => {
    const editor = new Editor(source);
    editor.setTrim('start', 3);
    editor.reset();
    editor.undo();
    expect(editor.trim.start).toBe(3);
  });
});
