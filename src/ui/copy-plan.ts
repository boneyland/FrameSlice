import type { Clip } from '../media/clip';
import { planCopy, type CopyPlan } from '../media/export/copy';
import { ExportError } from '../media/export/types';
import type { Editor, SourceInfo } from '../state/editor';

/** Long enough to skip most of the steps of a drag, in milliseconds. */
const PAUSE = 150;

/**
 * `plan` is null when not copying, while one is being made, and when that failed. `problem` then says why, for showing to
 * the user.
 */
type Listener = (plan: CopyPlan | null, problem: string | null) => void;

/** Calls the listener now and whenever the plan changes. */
export type OnCopyPlan = (listener: Listener) => void;

/** Works out what copying the video would keep, for as long as that is the quality chosen. */
export function mountCopyPlan(clips: ReadonlyMap<SourceInfo, Clip>, editor: Editor, signal: AbortSignal): OnCopyPlan {
  const listeners: Listener[] = [];
  let plan: CopyPlan | null = null;
  let problem: string | null = null;
  /** What the plan is for, or is being made for. */
  let wanted = '';
  let timer = 0;
  const show = (next: CopyPlan | null, why: string | null = null) => {
    if (next === plan && why === problem) return;
    plan = next;
    problem = why;
    for (const listener of listeners) listener(plan, problem);
  };

  editor.subscribe(({ copy, files, removeSound }) => {
    const { parts } = editor.recipe;
    // Copying only works with a single file, which stays the same as long as it's chosen.
    const key = copy ? JSON.stringify([parts, removeSound]) : '';
    if (key === wanted) return;
    wanted = key;
    clearTimeout(timer);
    show(null);
    if (!copy) return;
    const { input, track } = clips.get(files[0]!)!;
    timer = setTimeout(async () => {
      try {
        const sound = removeSound ? null : await input.getPrimaryAudioTrack();
        const made = await planCopy(track, sound, parts);
        if (key === wanted && !signal.aborted) show(made);
      } catch (error) {
        if (signal.aborted) return;
        console.error(error);
        if (key !== wanted) return;
        show(null, error instanceof ExportError ? error.message : 'Couldn’t work out how to copy this video. Choose another quality.');
      }
    }, PAUSE);
  });
  signal.addEventListener('abort', () => clearTimeout(timer));

  return (listener) => {
    listeners.push(listener);
    listener(plan, problem);
  };
}
