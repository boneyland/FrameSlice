/** Finds an element that index.html is known to contain. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
}

/** Sets an input's value unless the user is typing in it. */
export function showValue(input: HTMLInputElement, value: string | number) {
  if (document.activeElement !== input) input.value = String(value);
}

/** Runs the handler with the number typed into the field, and restores the field when it isn't usable. */
export function onNumber(
  input: HTMLInputElement,
  signal: AbortSignal,
  handler: (value: number) => void,
  restore: () => void,
) {
  input.addEventListener(
    'change',
    () => {
      const value = input.valueAsNumber;
      if (Number.isFinite(value) && value >= Number(input.min || 0)) handler(value);
      restore();
    },
    { signal },
  );
}

/** Tracks a drag from pointerdown to release, even when the pointer leaves the element. `end` runs on release. */
export function onDrag(
  element: HTMLElement,
  signal: AbortSignal,
  begin: (event: PointerEvent) => ((event: PointerEvent) => void) | null,
  end?: () => void,
) {
  element.addEventListener(
    'pointerdown',
    (down) => {
      if (down.button !== 0) return;
      const move = begin(down);
      if (!move) return;
      down.preventDefault();
      element.setPointerCapture(down.pointerId);
      const stop = new AbortController();
      if (end) stop.signal.addEventListener('abort', end);
      element.addEventListener('pointermove', move, { signal: stop.signal });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        element.addEventListener(type, () => stop.abort(), { signal: stop.signal });
      }
    },
    { signal },
  );
}

/** Runs `end` when a key held on the element is released, or focus leaves before that. */
export function onKeyRelease(element: HTMLElement, signal: AbortSignal, end: () => void) {
  for (const type of ['keyup', 'blur']) element.addEventListener(type, end, { signal });
}

/** Fills the canvas with the still, cutting off whatever doesn't fit. */
export function cover(canvas: HTMLCanvasElement, still: HTMLCanvasElement) {
  const scale = Math.max(canvas.width / still.width, canvas.height / still.height);
  const width = still.width * scale;
  const height = still.height * scale;
  canvas.getContext('2d')!.drawImage(still, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
}
