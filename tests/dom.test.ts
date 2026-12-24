import { expect, it, vi } from 'vitest';
import { onDrag, onKeyRelease } from '../src/ui/dom';

/** Enough of an element for the listeners, as these tests run without a page. */
function draggable() {
  const element = Object.assign(new EventTarget(), { setPointerCapture() {} }) as unknown as HTMLElement;
  const send = (type: string) => element.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1 }));
  const end = vi.fn();
  const { signal } = new AbortController();
  onDrag(element, signal, () => () => {}, end);
  onKeyRelease(element, signal, end);
  return { send, end };
}

it('ends a step when a key is released or the focus leaves', () => {
  const { send, end } = draggable();
  send('keyup');
  expect(end).toHaveBeenCalledTimes(1);
  send('blur');
  expect(end).toHaveBeenCalledTimes(2);
});

it('doesn’t end a drag when a key is released during it', () => {
  const { send, end } = draggable();
  send('pointerdown');
  send('keyup');
  expect(end).not.toHaveBeenCalled();
  send('pointerup');
  expect(end).toHaveBeenCalledTimes(1);
});

it('listens to keys again after a drag', () => {
  const { send, end } = draggable();
  send('pointerdown');
  send('pointerup');
  send('keyup');
  expect(end).toHaveBeenCalledTimes(2);
});
