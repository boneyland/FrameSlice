import { byId } from './dom';

/** What the user said since the page loaded. */
let answer: boolean | null = null;

/** For a button that says what it does, which needs no question. */
export const allowFfmpeg = () => void (answer = true);

/**
 * Whether FFmpeg may be downloaded to read a video's picture. Asks first, unless it's already on the device. After a no,
 * `again` is whether to ask once more.
 */
export async function mayUseFfmpeg(signal: AbortSignal, again = false): Promise<boolean> {
  if (answer) return true;
  const { engineSize, isEngineSaved } = await import('../media/export/ffmpeg');
  if (await isEngineSaved()) return true;
  signal.throwIfAborted();
  if (answer === false && !again) return false;
  answer = await ask(engineSize(), signal);
  return answer;
}

function ask(size: number, signal: AbortSignal): Promise<boolean> {
  const dialog = byId<HTMLDialogElement>('ffmpeg-dialog');
  byId('ffmpeg-size').textContent = `${Math.round(size / 1e6)} MB`;
  return new Promise((resolve, reject) => {
    const done = new AbortController();
    const options = { signal: done.signal };
    // The editor's shortcuts mustn't work behind it.
    dialog.addEventListener('keydown', (event) => event.stopPropagation(), options);
    dialog.addEventListener(
      'close',
      () => {
        done.abort();
        if (signal.aborted) reject(signal.reason);
        else resolve(dialog.returnValue === 'yes');
      },
      options,
    );
    signal.addEventListener('abort', () => dialog.close(), options);
    // Escape closes it without a value.
    dialog.returnValue = '';
    dialog.showModal();
  });
}
