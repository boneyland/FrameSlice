/** Keeps FFmpeg from running twice at once, which phones have too little memory for. */

let urgent = 0;
/** What is running in the background, to stop when something urgent starts. */
const background = new Set<AbortController>();
/** Those waiting for the urgent work to end. */
let waiting: (() => void)[] = [];

/** Runs work that the user is waiting for, such as an export. Anything in the background makes way until it's done. */
export async function urgently<T>(work: () => Promise<T>): Promise<T> {
  urgent++;
  for (const job of background) job.abort();
  try {
    return await work();
  } finally {
    urgent--;
    if (urgent === 0) {
      for (const go of waiting) go();
      waiting = [];
    }
  }
}

/** Runs work that can wait. It's stopped when something urgent starts, and called again after that, to carry on. */
export async function inBackground<T>(work: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
  for (;;) {
    while (urgent > 0) {
      signal.throwIfAborted();
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
    }
    signal.throwIfAborted();
    const job = new AbortController();
    background.add(job);
    try {
      return await work(AbortSignal.any([job.signal, signal]));
    } catch (error) {
      signal.throwIfAborted();
      if (!job.signal.aborted) throw error;
    } finally {
      background.delete(job);
    }
  }
}
