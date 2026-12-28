import { describe, expect, it } from 'vitest';
import { playFrom, resultTime } from '../src/core/parts';
import { parseRatio } from '../src/core/ratios';
import { outputSize } from '../src/core/resize';
import { formatTime, moveTrimEdge, parseTime, shiftTrim } from '../src/core/time';
import { Editor } from '../src/state/editor';

const source = { width: 1920, height: 1080, squarePixels: true, hasAudio: true, duration: 10, frameRate: 30 };

describe('output size', () => {
  it('is always even', () => {
    expect(outputSize({ width: 333, height: 251 }, { mode: 'crop' })).toEqual({ width: 334, height: 252 });
  });
  it('applies presets to the shorter side', () => {
    expect(outputSize({ width: 1080, height: 1920 }, { mode: 'short', side: 720 })).toEqual({ width: 720, height: 1280 });
  });
  it('keeps the proportions at the size limit', () => {
    expect(outputSize({ width: 1920, height: 480 }, { mode: 'short', side: 2160 })).toEqual({ width: 7680, height: 1920 });
    expect(outputSize({ width: 480, height: 1920 }, { mode: 'width', width: 4000 })).toEqual({ width: 1920, height: 7680 });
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

describe('shifting a part', () => {
  it('keeps the length and stops at the limits', () => {
    const limits = { start: 1, end: 8 };
    expect(shiftTrim({ start: 2, end: 5 }, 4, limits)).toEqual({ start: 4, end: 7 });
    expect(shiftTrim({ start: 2, end: 5 }, -3, limits)).toEqual({ start: 1, end: 4 });
    expect(shiftTrim({ start: 2, end: 5 }, 99, limits)).toEqual({ start: 5, end: 8 });
  });
  it('never ends past the limit through rounding', () => {
    for (let i = 1; i < 200; i++) {
      const limits = { start: 0, end: i / 7 + 1 };
      expect(shiftTrim({ start: 0.1, end: 0.1 + i / 11 }, 99, limits).end).toBeLessThanOrEqual(limits.end);
    }
  });
  it('stays between its neighbours, as one step for undo', () => {
    const editor = new Editor(source);
    editor.split(3);
    editor.split(6);
    editor.selectPart(1);
    expect(editor.canShift(1)).toBe(false);
    editor.setTrim('end', 5);
    expect([0, 1, 2, -1].map((i) => editor.canShift(i))).toEqual([false, true, true, false]);
    editor.beginStep();
    for (const start of [3.5, 9, 3.7]) editor.shiftPart(start);
    editor.shiftPart(9);
    editor.endStep();
    expect(editor.trim).toEqual({ start: 4, end: 6 });
    editor.undo();
    expect(editor.trim).toEqual({ start: 3, end: 5 });
  });
});

describe('parts', () => {
  const parts = [{ start: 1, end: 3 }, { start: 6, end: 8 }];
  it('skips gaps in playback and loops', () => {
    expect([0, 2, 3, 7, 8].map((time) => playFrom(parts, time).time)).toEqual([1, 2, 6, 7, 1]);
  });
  it('plays and measures in play order, not track order', () => {
    const shuffled = [{ start: 6, end: 8 }, { start: 0, end: 3 }, { start: 3, end: 5 }];
    expect([8, 2.99, 5, 5.5].map((time) => playFrom(shuffled, time).index)).toEqual([1, 2, 0, 0]);
    expect([6, 1, 4, 5.5, 9].map((time) => resultTime(shuffled, time))).toEqual([0, 3, 6, 0, 7]);
  });
  it('maps source time to result time', () => {
    expect([0, 2, 5, 7, 9].map((time) => resultTime(parts, time))).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('choosing WebP', () => {
  it('starts small, and goes back when left', () => {
    const editor = new Editor(source);
    editor.setContainer('webp');
    expect(editor.recipe).toMatchObject({ frameRate: 15, output: { width: 640, height: 360 } });
    editor.reset();
    expect(editor.recipe).toMatchObject({ frameRate: 15, output: { width: 640, height: 360 } });
    editor.setContainer('mp4');
    expect(editor.recipe).toMatchObject({ frameRate: null, output: { width: 1920, height: 1080 } });
  });
  it('starts the same way when remembered, with nothing to undo', () => {
    const editor = new Editor(source, { container: 'webp', quality: 'low' });
    expect(editor.recipe).toMatchObject({ container: 'webp', quality: 'low', frameRate: 15, output: { width: 640, height: 360 } });
    expect(editor.canUndo).toBe(false);
    editor.setContainer('mp4');
    expect(editor.recipe).toMatchObject({ frameRate: null, output: { width: 1920, height: 1080 } });
  });
  it('never enlarges a small crop by itself', () => {
    const editor = new Editor(source);
    editor.setContainer('webp');
    editor.setCrop({ x: 0, y: 0, width: 200, height: 100 });
    expect(editor.output).toEqual({ width: 200, height: 100 });
  });
  it('keeps what was already chosen', () => {
    const editor = new Editor(source);
    editor.setFrameRate(15);
    editor.setResize({ mode: 'short', side: 720 });
    editor.setContainer('webp');
    editor.setContainer('webm');
    expect(editor.recipe).toMatchObject({ frameRate: 15, output: { width: 1280, height: 720 } });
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
    expect(editor.kept).toEqual([{ file: 0, start: 0, end: 3 }, { file: 0, start: 6, end: 10 }]);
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

describe('play order', () => {
  const shuffled = () => {
    const editor = new Editor(source);
    editor.split(3);
    editor.split(6);
    editor.movePart(0);
    return editor;
  };
  it('moves the selected part', () => {
    const editor = shuffled();
    expect(editor.kept).toEqual([{ file: 0, start: 6, end: 10 }, { file: 0, start: 0, end: 6 }]);
    expect(editor.state.selected).toBe(0);
    editor.movePart(-1);
    editor.movePart(3);
    expect(editor.state.selected).toBe(0);
    editor.undo();
    expect(editor.kept).toBeNull();
  });
  it('still stops parts at their neighbours on the track', () => {
    const editor = shuffled();
    editor.setTrim('start', 1);
    expect(editor.trim).toEqual({ start: 6, end: 10 });
    editor.setTrim('start', 8);
    editor.selectPart(2);
    editor.setTrim('end', 9);
    expect(editor.trim).toEqual({ start: 3, end: 8 });
  });
  it('plays restored footage after the part it follows', () => {
    const editor = shuffled();
    editor.selectPart(1);
    editor.setTrim('end', 2);
    editor.add(2);
    expect(editor.state.parts.map(({ start }) => start)).toEqual([6, 0, 2, 3]);
  });
});

describe('several files', () => {
  const small = { ...source, width: 640, height: 480, duration: 4.1, hasAudio: false };
  const last = { ...source, duration: 5 };
  const joined = () => {
    const editor = new Editor(source);
    editor.addFiles([small, last]);
    return editor;
  };
  it('lays them end to end and plays them in turn', () => {
    const editor = joined();
    expect(editor.duration).toBeCloseTo(19.1);
    expect(editor.state.selected).toBe(1);
    expect(editor.kept!.map(({ file }) => file)).toEqual([0, 1, 2]);
    expect(editor.recipe).toMatchObject({ source: { width: 1920, height: 1080 }, inputs: [source, small, last] });
  });
  it('keeps parts within their file', () => {
    const editor = joined();
    editor.setTrim('start', 2);
    editor.setTrim('end', 99);
    expect(editor.trim).toEqual({ start: 10, end: 14.1 });
    editor.setTrim('end', 12);
    expect(editor.canAdd(11)).toBe(false);
    editor.add(13);
    expect(editor.trim).toEqual({ start: 13, end: 14.1 });
  });
  it('takes a file off the track with its last part, even the first', () => {
    const editor = joined();
    editor.split(12);
    editor.selectPart(0);
    editor.removePart();
    expect(editor.state.files).toEqual([small, last]);
    const [a, b, c] = editor.kept!;
    // The split alone removed nothing.
    expect([a!.file, b!.file, c]).toEqual([0, 1, undefined]);
    expect(a!.end).toBeCloseTo(4.1);
    expect(editor.recipe.source).toEqual({ width: 1920, height: 1080 });
    editor.selectPart(2);
    editor.removePart();
    expect(editor.kept).toBeNull();
    editor.undo();
    editor.undo();
    expect(editor.state.files).toHaveLength(3);
  });
  it('keeps the files on reset, and undoes adding them', () => {
    const editor = joined();
    editor.movePart(0);
    editor.reset();
    expect(editor.kept!.map(({ file }) => file)).toEqual([0, 1, 2]);
    editor.undo();
    editor.undo();
    editor.undo();
    expect(editor.state.files).toEqual([source]);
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
  it('can take a step back, without a trace in the history', () => {
    const editor = new Editor(source);
    editor.split(4);
    editor.beginStep();
    editor.setTrim('end', 6);
    editor.selectPart(0);
    editor.cancelStep();
    expect(editor.trim).toEqual({ start: 4, end: source.duration });
    editor.setTrim('end', 7);
    editor.undo();
    expect(editor.trim.end).toBe(source.duration);
    editor.undo();
    expect(editor.canUndo).toBe(false);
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
  it('treats removing sound as an edit', () => {
    const editor = new Editor(source);
    editor.update({ removeSound: true });
    expect(editor.recipe.removeSound).toBe(true);
    editor.undo();
    expect(editor.recipe.removeSound).toBe(false);
    editor.redo();
    editor.reset();
    expect(editor.recipe.removeSound).toBe(false);
  });
  it('can undo a reset', () => {
    const editor = new Editor(source);
    editor.setTrim('start', 3);
    editor.reset();
    editor.undo();
    expect(editor.trim.start).toBe(3);
  });
});

describe('unsaved edits', () => {
  it('are those made since opening or the last export', () => {
    const editor = new Editor(source);
    expect(editor.hasUnsavedEdits).toBe(false);
    editor.setTrim('end', 5);
    expect(editor.hasUnsavedEdits).toBe(true);
    editor.beginSave()();
    expect(editor.hasUnsavedEdits).toBe(false);
    editor.undo();
    expect(editor.hasUnsavedEdits).toBe(true);
    editor.redo();
    expect(editor.hasUnsavedEdits).toBe(false);
  });
  it('leave out the defaults for animations, and the format', () => {
    const editor = new Editor(source, { container: 'webp' });
    expect(editor.hasUnsavedEdits).toBe(false);
    editor.update({ quality: 'low' });
    editor.split(5);
    editor.undo();
    expect(editor.hasUnsavedEdits).toBe(false);
  });
});

describe('what counts as unsaved', () => {
  it('leaves out switching the format, either way', () => {
    const editor = new Editor(source);
    editor.setContainer('webp');
    expect(editor.hasUnsavedEdits).toBe(false);
    editor.setFrameRate(24);
    expect(editor.hasUnsavedEdits).toBe(true);
    const remembered = new Editor(source, { container: 'webp' });
    remembered.setContainer('mp4');
    expect(remembered.hasUnsavedEdits).toBe(false);
    remembered.setTrim('end', 5);
    remembered.setContainer('webp');
    expect(remembered.hasUnsavedEdits).toBe(true);
  });
  it('tells apart files with the same properties', () => {
    const editor = new Editor(source);
    editor.addFiles([{ ...source }]);
    editor.beginSave()();
    editor.removePart();
    editor.addFiles([{ ...source }]);
    expect(editor.hasUnsavedEdits).toBe(true);
  });
  it('includes files that joined after the exported state', () => {
    const editor = new Editor(source);
    const markSaved = editor.beginSave();
    editor.addFiles([{ ...source }]);
    markSaved();
    expect(editor.hasUnsavedEdits).toBe(true);
  });
});

describe('choices made in WebP', () => {
  it('count as unsaved, even when they match a default', () => {
    const change = (make: (editor: Editor) => void) => {
      const editor = new Editor(source, { container: 'webp' });
      make(editor);
      return editor;
    };
    const rate = change((editor) => (editor.setFrameRate(24), editor.setFrameRate(15)));
    expect(rate.hasUnsavedEdits).toBe(true);
    rate.setContainer('mp4');
    expect(rate.recipe.frameRate).toBe(15);
    const original = change((editor) => editor.setFrameRate(null));
    expect(original.hasUnsavedEdits).toBe(true);
    expect(original.recipe.frameRate).toBeNull();
    const full = change((editor) => editor.setResize({ mode: 'crop' }));
    expect(full.hasUnsavedEdits).toBe(true);
    expect(full.output).toEqual({ width: 1920, height: 1080 });
    full.beginSave()();
    full.setContainer('mp4');
    expect(full.hasUnsavedEdits).toBe(false);
    full.setContainer('webp');
    expect(full.output).toEqual({ width: 1920, height: 1080 });
  });
  it('do not include going back to the defaults of a video format', () => {
    const editor = new Editor(source);
    editor.setFrameRate(24);
    editor.setResize({ mode: 'short', side: 720 });
    editor.setFrameRate(null);
    editor.setResize({ mode: 'crop' });
    expect(editor.hasUnsavedEdits).toBe(false);
  });
});

describe('undo across formats', () => {
  it('keeps the defaults of the format that is kept', () => {
    const editor = new Editor(source, { container: 'webp' });
    editor.split(5);
    editor.setContainer('mp4');
    editor.undo();
    expect(editor.recipe).toMatchObject({ container: 'mp4', frameRate: null, output: { width: 1920, height: 1080 } });
    expect(editor.canUndo).toBe(false);
    editor.setContainer('webp');
    editor.redo();
    expect(editor.recipe).toMatchObject({ container: 'webp', frameRate: 15, output: { width: 640, height: 360 } });
    expect(editor.state.parts).toHaveLength(2);
  });
});

describe('files opened together', () => {
  it('are no edit, even when they join late', () => {
    const editor = new Editor(source);
    editor.setTrim('end', 5);
    editor.addFiles([{ ...source }], true);
    expect(editor.hasUnsavedEdits).toBe(true);
    editor.reset();
    expect(editor.hasUnsavedEdits).toBe(false);
  });
  it('stay when undoing and redoing', () => {
    const editor = new Editor(source);
    editor.addFiles([{ ...source }], true);
    expect(editor.canUndo).toBe(false);
    editor.split(5);
    editor.setTrim('end', 7);
    editor.undo();
    editor.addFiles([{ ...source }], true);
    expect(editor.canRedo).toBe(true);
    editor.redo();
    expect(editor.state.files).toHaveLength(3);
    expect(editor.state.parts).toHaveLength(4);
    editor.undo();
    editor.undo();
    expect(editor.state.files).toHaveLength(3);
    expect(editor.canUndo).toBe(false);
    expect(editor.hasUnsavedEdits).toBe(false);
  });
  it('stay when they join in the middle of a drag', () => {
    const editor = new Editor(source);
    editor.beginStep();
    editor.setTrim('end', 5);
    editor.addFiles([{ ...source }], true);
    editor.endStep();
    editor.undo();
    expect(editor.state.files).toHaveLength(2);
    expect(editor.hasUnsavedEdits).toBe(false);
  });
  it('are no edit when they join during an export', () => {
    const editor = new Editor(source);
    editor.setTrim('end', 5);
    const markSaved = editor.beginSave();
    editor.addFiles([{ ...source }], true);
    markSaved();
    expect(editor.hasUnsavedEdits).toBe(false);
  });
});

describe('custom ratios', () => {
  it('are read in the usual ways of writing them', () => {
    expect(['21:9', ' 21 / 9 ', '21x9', '2.35', '2,35', '.5', '16:9'].map(parseRatio)).toEqual(['21:9', '21:9', '21:9', '2.35:1', '2.35:1', '0.5:1', '16:9']);
    for (const text of ['', 'wide', '0:1', '1:0', '0', '-2:1', '1:2:3', '21:', '100:1', '1:21']) expect(parseRatio(text)).toBeNull();
  });
  it('shape the crop, and turn with the picture', () => {
    const editor = new Editor(source);
    editor.setRatio('2:1');
    expect(editor.state.crop).toEqual({ x: 0, y: 60, width: 1920, height: 960 });
    editor.reorient('rotate-right');
    expect(editor.state.ratio).toBe('1:2');
    expect(editor.state.crop).toMatchObject({ width: 960, height: 1920 });
    editor.undo();
    editor.undo();
    expect(editor.state.ratio).toBe('free');
  });
});

describe('original quality', () => {
  const copyable = { ...source, copies: { mp4: 'yes' } } as const;
  it('leaves the chosen quality alone', () => {
    const editor = new Editor(copyable, { quality: 'low' });
    editor.update({ copy: true });
    expect(editor.recipe).toMatchObject({ copy: true, quality: 'low' });
    expect(editor.canUndo).toBe(false);
    expect(editor.hasUnsavedEdits).toBe(false);
    editor.reset();
    expect(editor.state.copy).toBe(true);
  });
  it('ends with an edit that needs encoding, and undo doesn’t bring it back', () => {
    const editor = new Editor(copyable, { quality: 'low' });
    editor.update({ copy: true });
    editor.setCrop({ x: 0, y: 0, width: 1000, height: 1000 });
    expect(editor.state).toMatchObject({ copy: false, quality: 'low' });
    editor.undo();
    expect(editor.state.copy).toBe(false);
  });
  it('ends when redo brings back such an edit, or a file joins', () => {
    const editor = new Editor(copyable);
    editor.setCrop({ x: 0, y: 0, width: 1000, height: 1000 });
    editor.undo();
    editor.update({ copy: true });
    editor.redo();
    expect(editor.state.copy).toBe(false);
    editor.undo();
    editor.update({ copy: true });
    editor.addFiles([{ ...copyable }], true);
    expect(editor.state.copy).toBe(false);
  });
  it('can’t be chosen when it isn’t possible', () => {
    const editor = new Editor(source);
    editor.update({ copy: true });
    expect(editor.state.copy).toBe(false);
  });
});
