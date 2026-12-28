import type { Clip } from '../media/clip';
import { planCopy, type CopyPlan } from '../media/export/copy';
import type { Editor, SourceInfo } from '../state/editor';

/** Long enough to skip most of the steps of a drag, in milliseconds. */
const PAUSE = 150;

/** Calls the listener now and whenever the plan changes. It gets null when not copying, and while a plan is being made. */
export type OnCopyPlan = (listener: (plan: CopyPlan | null) => void) => void;

/** Works out what copying the video would keep, for as long as that is the quality chosen. */
export function mountCopyPlan(clips: ReadonlyMap<SourceInfo, Clip>, editor: Editor, signal: AbortSignal): OnCopyPlan {
  const listeners: ((plan: CopyPlan | null) => void)[] = [];
  let plan: CopyPlan | null = null;
  /** What the plan is for, or is being made for. */
  let wanted = '';
  let timer = 0;
  const show = (next: CopyPlan | null) => {
    if (next === plan) return;
    plan = next;
    for (const listener of listeners) listener(plan);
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
        // Exporting runs into the same problem, and says so.
        if (!signal.aborted) console.error(error);
      }
    }, PAUSE);
  });
  signal.addEventListener('abort', () => clearTimeout(timer));

  return (listener) => {
    listeners.push(listener);
    listener(plan);
  };
}
