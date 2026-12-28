import { copyBlocker } from '../core/copy';
import type { Container, Quality } from '../core/ffmpeg-command';
import { holdsRatio, ratioSize, type OrientationChange, type Rect } from '../core/geometry';
import { copyLabel } from '../core/labels';
import { isCustomRatio, MAX_RATIO, parseRatio, ratioShape, ratioValue, RATIOS, type RatioKey } from '../core/ratios';
import { toEven, type Resize } from '../core/resize';
import { MAX_FRAME_RATE, type Editor } from '../state/editor';
import type { OnCopyPlan } from './copy-plan';
import { byId, onNumber, showValue } from './dom';

const FRAME_RATES = [60, 50, 30, 25, 24, 15, 12];

/** The longer side, in pixels, of the outlines on the ratio buttons. */
const OUTLINE = 13;

const ratioLabels: Partial<Record<RatioKey, string>> = { free: 'Free', original: 'Original' };

export function mountInspector(editor: Editor, onCopyPlan: OnCopyPlan, signal: AbortSignal) {
  mountCropFields(editor, signal);
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-orient]')) {
    button.addEventListener('click', () => editor.reorient(button.dataset.orient as OrientationChange), { signal });
  }
  mountSize(editor, signal);
  mountFrameRate(editor, signal);
  mountFormat(editor, signal);
  mountQuality(editor, onCopyPlan, signal);
  mountSound(editor, signal);
  byId('reset').addEventListener('click', () => editor.reset(), { signal });
}

function mountCropFields(editor: Editor, signal: AbortSignal) {
  const ratios = byId('ratios');
  const buttons = RATIOS.map((key) => {
    const button = document.createElement('button');
    button.type = 'button';
    const outline = document.createElement('span');
    outline.className = 'outline';
    outline.dataset.ratio = key;
    outline.setAttribute('aria-hidden', 'true');
    button.append(outline, ratioLabels[key] ?? key);
    button.addEventListener('click', () => editor.setRatio(key), { signal });
    return { key, button, outline };
  });
  ratios.replaceChildren(...buttons.map(({ button }) => button));

  const custom = byId<HTMLInputElement>('ratio-custom');
  const customNote = byId('ratio-note');
  const refuse = (reason: string) => {
    customNote.textContent = reason;
    customNote.hidden = false;
  };
  const customText = () => (isCustomRatio(editor.state.ratio) ? editor.state.ratio : '');
  custom.addEventListener(
    'change',
    () => {
      const text = custom.value.trim();
      const ratio = parseRatio(text);
      customNote.hidden = true;
      if (ratio && holdsRatio(editor.picture, ratioValue(ratio, editor.picture)!)) editor.setRatio(ratio);
      else if (ratio) refuse(`This picture is too small for a ${ratio} crop.`);
      else if (text) refuse(`Can’t use “${text}”. Type a shape such as 21:9 or 2.35, up to ${MAX_RATIO}:1.`);
      // Clearing the field lets go of the ratio.
      else if (customText()) editor.setRatio('free');
      custom.value = customText();
    },
    { signal },
  );

  const fields = (['x', 'y', 'width', 'height'] as const).map((side) => ({
    side,
    input: byId<HTMLInputElement>(`crop-${side}`),
  }));

  for (const { side, input } of fields) {
    onNumber(
      input,
      signal,
      (value) => {
        const crop: Rect = { ...editor.state.crop, [side]: value };
        const ratio = editor.lockedRatio;
        if (ratio && (side === 'width' || side === 'height')) {
          Object.assign(crop, ratioSize(side === 'width' ? value : value * ratio, editor.picture, ratio));
        }
        editor.setCrop(crop);
      },
      () => (input.value = String(editor.state.crop[side])),
    );
  }

  editor.subscribe(({ crop, ratio }) => {
    customNote.hidden = true;
    for (const { key, button, outline } of buttons) {
      button.setAttribute('aria-pressed', String(key === ratio));
      const { width, height } = ratioShape(key, editor.picture, OUTLINE);
      Object.assign(outline.style, { width: `${width}px`, height: `${height}px` });
    }
    showValue(custom, customText());
    custom.toggleAttribute('data-active', isCustomRatio(ratio));
    for (const { side, input } of fields) showValue(input, crop[side]);
  });
}

function mountSize(editor: Editor, signal: AbortSignal) {
  const preset = byId<HTMLSelectElement>('size-preset');
  const width = byId<HTMLInputElement>('size-width');
  const height = byId<HTMLInputElement>('size-height');
  const lock = byId<HTMLInputElement>('size-lock');
  const custom = preset.querySelector<HTMLOptionElement>('option[value="custom"]')!;
  const setResize = (resize: Resize) => editor.setResize(resize);

  preset.addEventListener(
    'change',
    () => setResize(preset.value === 'crop' ? { mode: 'crop' } : { mode: 'short', side: Number(preset.value) }),
    { signal },
  );
  onNumber(
    width,
    signal,
    (value) => setResize(lock.checked ? { mode: 'width', width: value } : { mode: 'exact', width: value, height: editor.output.height }),
    () => (width.value = String(editor.output.width)),
  );
  onNumber(
    height,
    signal,
    (value) => setResize(lock.checked ? { mode: 'height', height: value } : { mode: 'exact', width: editor.output.width, height: value }),
    () => (height.value = String(editor.output.height)),
  );
  lock.addEventListener(
    'change',
    () => {
      const { output } = editor;
      setResize(lock.checked ? { mode: 'width', width: output.width } : { mode: 'exact', ...output });
    },
    { signal },
  );

  editor.subscribe(({ resize, crop }) => {
    const { output } = editor;
    showValue(width, output.width);
    showValue(height, output.height);
    lock.checked = resize.mode !== 'exact';
    const isPreset = resize.mode === 'crop' || resize.mode === 'short';
    const unscaled = output.width === toEven(crop.width) && output.height === toEven(crop.height);
    const asCrop = resize.mode === 'crop' || (resize.mode === 'short' && resize.auto && unscaled);
    custom.hidden = isPreset;
    preset.value = asCrop ? 'crop' : resize.mode === 'short' ? String(resize.side) : 'custom';
  });
}

function mountFrameRate(editor: Editor, signal: AbortSignal) {
  const select = byId<HTMLSelectElement>('rate-preset');
  const customField = byId('rate-custom-field');
  const input = byId<HTMLInputElement>('rate-custom');
  const note = byId('rate-note');
  const original = new Option('', 'source');
  let custom = false;

  select.replaceChildren(
    original,
    ...FRAME_RATES.map((rate) => new Option(`${rate} fps`, String(rate))),
    new Option('Custom', 'custom'),
  );

  select.addEventListener(
    'change',
    () => {
      custom = select.value === 'custom';
      const rate = custom ? Math.min(Math.round(editor.frameRate) || 30, MAX_FRAME_RATE) : Number(select.value);
      editor.setFrameRate(select.value === 'source' ? null : rate);
      if (custom) input.select();
    },
    { signal },
  );
  onNumber(
    input,
    signal,
    (value) => editor.setFrameRate(Math.min(value, MAX_FRAME_RATE)),
    () => (input.value = String(editor.state.frameRate ?? '')),
  );

  editor.subscribe(({ files, frameRate, autoRate }) => {
    const rates = new Set(files.map((file) => Number(file.frameRate.toFixed(2))));
    original.textContent = rates.size > 1 ? 'Originals' : `Original (${[...rates][0]} fps)`;
    if (frameRate === null || autoRate) custom = false;
    // Undo can bring back a rate that isn't in the list.
    else if (!FRAME_RATES.includes(frameRate)) custom = true;
    select.value = custom ? 'custom' : frameRate === null ? 'source' : String(frameRate);
    customField.hidden = !custom;
    showValue(input, frameRate ?? '');
    note.hidden = frameRate === null || frameRate <= editor.frameRate + 0.5;
  });
}

function mountFormat(editor: Editor, signal: AbortSignal) {
  const select = byId<HTMLSelectElement>('container');
  select.addEventListener('change', () => editor.setContainer(select.value as Container), { signal });
  const reduceNoise = byId<HTMLInputElement>('reduce-noise');
  reduceNoise.addEventListener('change', () => editor.update({ reduceNoise: reduceNoise.checked }), { signal });
  editor.subscribe(({ container, reduceNoise: reduced }) => {
    byId('webp-options').hidden = container !== 'webp';
    reduceNoise.checked = reduced;
    select.value = container;
  });
}

/** What copying the video is called in the menu, where it's one more quality. */
const ORIGINAL = 'original';

function mountQuality(editor: Editor, onCopyPlan: OnCopyPlan, signal: AbortSignal) {
  const select = byId<HTMLSelectElement>('quality');
  const original = select.querySelector<HTMLOptionElement>(`[value=${ORIGINAL}]`)!;
  const note = byId('quality-note');
  /** Whether an edit has just ended copying, as opposed to the user. */
  let ended = false;
  let added = '';

  const show = () => {
    const { copy, quality } = editor.state;
    const reason = copyBlocker(editor.recipe);
    original.disabled = reason !== null;
    select.value = copy ? ORIGINAL : quality;
    if (!reason) ended = false;
    // Without what's in brackets.
    const name = select.selectedOptions[0]!.text.replace(/ \(.*/, '');
    const text = reason ? `${reason}${ended ? ` Quality is back to ${name}.` : ''}` : added;
    // Setting it again could have it read out again.
    if (note.textContent !== text) note.textContent = text;
    note.hidden = !text;
  };

  select.addEventListener(
    'change',
    () => {
      ended = false;
      editor.update(select.value === ORIGINAL ? { copy: true } : { copy: false, quality: select.value as Quality });
    },
    { signal },
  );
  editor.subscribe(({ copy }, previous) => {
    if (previous.copy && !copy) ended = true;
    show();
  });
  onCopyPlan((plan, problem) => {
    added = plan ? copyLabel(plan, plan.parts.length) : (problem ?? '');
    show();
  });
}

function mountSound(editor: Editor, signal: AbortSignal) {
  const remove = byId<HTMLInputElement>('remove-sound');
  remove.addEventListener('change', () => editor.update({ removeSound: remove.checked }), { signal });
  editor.subscribe(({ files, container, removeSound }) => {
    // Nothing to remove otherwise.
    byId('sound-section').hidden = container === 'webp' || !files.some(({ hasAudio }) => hasAudio);
    remove.checked = removeSound;
  });
}
