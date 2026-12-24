/** Finds an element that index.html is known to contain. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
}

/** Before hiding an element: if it has the focus, passes that on to the first of the others that can take it. */
export function passFocus(from: HTMLElement, ...ids: string[]) {
  if (document.activeElement !== from) return;
  ids.map((id) => byId(id)).find((element) => element.checkVisibility() && !element.closest('[inert]'))?.focus();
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

/** What is being dragged, and what ends that. */
const dragged = new Map<HTMLElement, AbortController>();

export const isDragging = (within: HTMLElement) => [...dragged.keys()].some((element) => within.contains(element));

/** Ends every drag in an element, as if released. */
export function endDrags(within: HTMLElement) {
  for (const [element, stop] of [...dragged]) if (within.contains(element)) stop.abort();
}

/**
 * Tracks a drag from pointerdown to release, even when the pointer leaves the element. `end` runs on release. Other
 * fingers are ignored until then.
 */
export function onDrag(
  element: HTMLElement,
  signal: AbortSignal,
  begin: (event: PointerEvent) => ((event: PointerEvent) => void) | null,
  end?: () => void,
) {
  element.addEventListener(
    'pointerdown',
    (down) => {
      if (down.button !== 0 || dragged.has(element)) return;
      const move = begin(down);
      if (!move) return;
      down.preventDefault();
      element.setPointerCapture(down.pointerId);
      const stop = new AbortController();
      dragged.set(element, stop);
      stop.signal.addEventListener('abort', () => dragged.delete(element));
      if (end) stop.signal.addEventListener('abort', end);
      const on = (type: 'pointermove' | 'pointerup' | 'pointercancel' | 'lostpointercapture', then: typeof move) =>
        element.addEventListener(type, (event) => event.pointerId === down.pointerId && then(event), { signal: stop.signal });
      on('pointermove', move);
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        on(type, () => stop.abort());
      }
    },
    { signal },
  );
}

/**
 * Runs `end` when a key held on the element is released, or focus leaves before that. Not during a drag, which has an end
 * of its own.
 */
export function onKeyRelease(element: HTMLElement, signal: AbortSignal, end: () => void) {
  for (const type of ['keyup', 'blur']) element.addEventListener(type, () => dragged.has(element) || end(), { signal });
}

/** Fills the canvas with the still, cutting off whatever doesn't fit. */
export function cover(canvas: HTMLCanvasElement, still: HTMLCanvasElement) {
  const scale = Math.max(canvas.width / still.width, canvas.height / still.height);
  const width = still.width * scale;
  const height = still.height * scale;
  canvas.getContext('2d')!.drawImage(still, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
}
