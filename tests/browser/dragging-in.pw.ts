import { expect, test, type Page } from '@playwright/test';
import { openApp } from './app';

/** Drags something over an element. Returns whether the app took charge of it, and whether the frame for files showed. */
const dragOver = (page: Page, kind: 'text' | 'file', on: string) =>
  page.evaluate(
    ({ kind, on }) => {
      const dataTransfer = new DataTransfer();
      if (kind === 'file') dataTransfer.items.add(new File(['x'], 'x.webm'));
      else dataTransfer.setData('text/plain', '0:01');
      const send = (type: string) =>
        !document.querySelector(on)!.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
      send('dragenter');
      const framed = document.body.classList.contains('dropping');
      const taken = send('dragover');
      send('dragleave');
      return { framed, taken, left: !document.body.classList.contains('dropping') };
    },
    { kind, on },
  );

test('only files show the frame for dropping videos', async ({ page }) => {
  await openApp(page);
  expect(await dragOver(page, 'file', '#stage')).toEqual({ framed: true, taken: true, left: true });
  // Taken, so that the browser doesn't open a link in place of the app.
  expect(await dragOver(page, 'text', '#stage')).toEqual({ framed: false, taken: true, left: true });
  expect(await dragOver(page, 'text', '#trim-start-time')).toEqual({ framed: false, taken: false, left: true });
});
