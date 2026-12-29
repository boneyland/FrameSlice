import { expect, type Page } from '@playwright/test';

declare global {
  interface Window {
    /** Names of files that don't start to load until `release` is called. */
    slow: Set<string>;
    release(name: string): void;
    isWaiting(name: string): boolean;
    /** Hold back the end of an export, or of a saved frame, while true. */
    holdExport: boolean;
    holdFrame: boolean;
  }
}

/** A file to choose: one of the clips, under its own name or another. `broken` isn’t a video. */
type Choice = 'a' | 'b' | 'broken' | { name: string; clip: 'a' | 'gaps' | 'hdr' | 'subtitled' | 'broken' };

/** Opens the app, with a clip in it unless told otherwise. */
export async function openApp(page: Page, clip: Choice | null = 'a') {
  page.on('dialog', (dialog) => dialog.accept());
  await page.addInitScript(() => {
    // Exports would wait for a save dialog, and the buttons for a file dialog.
    (window as { showSaveFilePicker?: unknown }).showSaveFilePicker = undefined;
    HTMLInputElement.prototype.click = () => {};

    const names = new Map<string, string>();
    const waiting = new Map<string, () => void>();
    window.slow = new Set();
    window.release = (name) => (window.slow.delete(name), waiting.get(name)?.(), void waiting.delete(name));
    window.isWaiting = (name) => waiting.has(name);
    const makeUrl = URL.createObjectURL;
    URL.createObjectURL = (object) => {
      const url = makeUrl.call(URL, object);
      if (object instanceof File) names.set(url, object.name);
      return url;
    };
    const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!;
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      ...src,
      set(url: string) {
        const name = names.get(url);
        const load = () => src.set!.call(this, url);
        if (name && window.slow.has(name)) waiting.set(name, load);
        else load();
      },
    });

    const free = async (held: () => boolean) => {
      while (held()) await new Promise((resolve) => setTimeout(resolve, 20));
    };
    const { flush } = VideoEncoder.prototype;
    VideoEncoder.prototype.flush = async function () {
      await free(() => window.holdExport);
      return flush.call(this);
    };
    const { toBlob } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.toBlob = async function (...args) {
      await free(() => window.holdFrame);
      toBlob.apply(this, args);
    };
  });
  await page.goto('/');
  if (!clip) return;
  await choose(page, clip);
  await expect(page.locator('#file-name')).toHaveText('a.webm');
}

/** Hands files to the app, as if chosen in the file dialog. */
export async function choose(page: Page, ...choices: Choice[]) {
  const files = choices.map((choice) => (typeof choice === 'string' ? { name: `${choice}.webm`, clip: choice } : choice));
  await page.evaluate(async (files) => {
    const chosen = new DataTransfer();
    for (const { name, clip } of files) {
      const content = clip === 'broken' ? 'not a video' : await (await fetch(`/tests/browser/clips/${clip}.webm`)).blob();
      chosen.items.add(new File([content], name, { type: 'video/webm' }));
    }
    const input = document.querySelector<HTMLInputElement>('#file')!;
    input.files = chosen.files;
    input.dispatchEvent(new Event('change'));
  }, files);
}

export async function addVideos(page: Page, ...choices: Choice[]) {
  await page.click('#add-videos');
  await choose(page, ...choices);
}

export async function openAnother(page: Page, choice: Choice) {
  await page.click('#open-another');
  await choose(page, choice);
}

/** Keeps files of this name from loading until released. */
export const hold = (page: Page, name: string) => page.evaluate((name) => void window.slow.add(name), name);
export const release = (page: Page, name: string) => page.evaluate((name) => window.release(name), name);
export const waitUntilHeld = (page: Page, name: string) => page.waitForFunction((name) => window.isWaiting(name), name);

export const expectVideos = (page: Page, count: number) =>
  expect(page.locator('#file-name')).toHaveText(`a.webm + ${count - 1} more`);

/** Longer than the app waits before it changes the layout, unless a keyboard may be closing. */
export const settle = (page: Page) => page.waitForTimeout(250);

/**
 * Returns what sends touches. A touchEnd lifts every finger; see liftLast for one. `clock` gives when a touch was made, in
 * milliseconds since 1970, or undefined for when it is sent.
 */
export async function touchscreen(page: Page, clock?: () => number | undefined) {
  const session = await page.context().newCDPSession(page);
  return (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: { x: number; y: number; id: number }[]) => {
    const time = clock?.();
    return session.send('Input.dispatchTouchEvent', { type, touchPoints, ...(time === undefined ? {} : { timestamp: time / 1000 }) });
  };
}

/** Tells the app that the finger that landed last is up, which the protocol can't do for one finger. Call the result to lift it. */
export async function liftLast(page: Page) {
  const last = await page.evaluateHandle(() => {
    const last: { event?: PointerEvent } = {};
    addEventListener('pointerdown', (event) => (last.event = event), { capture: true });
    return last;
  });
  return () =>
    last.evaluate(({ event }) => {
      const { pointerId, pointerType, target } = event!;
      target!.dispatchEvent(new PointerEvent('pointerup', { pointerId, pointerType, bubbles: true }));
    });
}
