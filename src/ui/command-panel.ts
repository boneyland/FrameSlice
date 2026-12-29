import { commandBlocker, ffmpegCommand, type Recipe, type Shell } from '../core/ffmpeg-command';
import { exportName } from '../media/destination';
import type { Clip } from '../media/clip';
import type { Editor, SourceInfo } from '../state/editor';
import { commandParts, type CopyPlan } from '../media/export/copy';
import { fillGaps } from '../media/export/gaps';
import type { OnCopyPlan } from './copy-plan';
import { byId } from './dom';

const shell: Shell = /Windows/.test(navigator.userAgent) ? 'windows' : 'posix';

/** Long enough to skip most of the steps of a drag, in milliseconds. */
const PAUSE = 150;

/** Shows the current edit as a command for the user's own FFmpeg. */
export function mountCommand(clips: ReadonlyMap<SourceInfo, Clip>, editor: Editor, onCopyPlan: OnCopyPlan, signal: AbortSignal) {
  const field = byId<HTMLTextAreaElement>('command');
  const button = byId<HTMLButtonElement>('copy-command');
  const note = byId('command-note');
  const encodes =
    'Applies the same edits with your own FFmpeg, but compresses the video differently. File size and quality won’t match Export, and the codec may differ too. Run it in the folder that holds the video.';
  let timer = 0;
  let plan: CopyPlan | null = null;
  let problem: string | null = null;

  /** The parts, with what FFmpeg has to know about where the picture stands still. undefined while that is looked up. */
  let filled: Recipe['parts'] | undefined;
  /** What `filled` is for, or is being looked up for. */
  let wanted: { files: readonly SourceInfo[]; parts: string } | null = null;
  let lookup = 0;
  signal.addEventListener('abort', () => clearTimeout(lookup));

  const fill = (recipe: Recipe, files: readonly SourceInfo[]) => {
    const parts = JSON.stringify(recipe.parts);
    if (wanted?.files === files && wanted.parts === parts) return;
    const current = { files, parts };
    wanted = current;
    clearTimeout(lookup);
    // The whole of a single file has no cuts.
    filled = recipe.parts ? undefined : null;
    if (!recipe.parts) return;
    lookup = setTimeout(async () => {
      const found = await fillGaps(files.map((file) => clips.get(file)!.track), recipe);
      if (signal.aborted || wanted !== current) return;
      filled = found.parts;
      show();
    }, PAUSE);
  };

  const show = () => {
    const { recipe } = editor;
    const { files, container, copy } = editor.state;
    const names = files.map((file) => clips.get(file)!.file.name);
    if (!copy) fill(recipe, files);
    const parts = copy ? commandParts(recipe.parts, plan) : (filled ?? null);
    const blocker = problem ?? (plan && commandBlocker({ ...recipe, parts }));
    // Until the frames to start at are known, there is no command to give.
    button.disabled = blocker !== null || (copy ? !plan : filled === undefined);
    field.value = button.disabled ? '' : ffmpegCommand({ ...recipe, parts }, names, exportName(names[0]!, container), shell);
    const joins = copy && (parts?.length ?? 1) > 1 ? ' Joins may stutter for a frame.' : '';
    const copies = `Copies the video without compressing it again, like Export. Run it in the folder that holds the video.${joins}`;
    note.textContent = blocker ?? (copy ? copies : encodes);
    button.textContent = 'Copy';
  };
  onCopyPlan((next, why) => {
    plan = next;
    problem = why;
    show();
  });
  editor.subscribe(show);

  button.addEventListener(
    'click',
    async () => {
      const copied = await copy(field, button);
      button.textContent = copied ? 'Copied' : 'Press Ctrl+C';
      clearTimeout(timer);
      timer = setTimeout(() => (button.textContent = 'Copy'), 2000);
    },
    { signal },
  );
}

async function copy(field: HTMLTextAreaElement, button: HTMLElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(field.value);
    return true;
  } catch {
    // The clipboard API is missing on plain http pages and can be blocked elsewhere. Only text on show can be selected.
    const details = byId<HTMLDetailsElement>('command-details');
    const wasOpen = details.open;
    details.open = true;
    field.select();
    const copied = document.execCommand('copy');
    // Otherwise it stays, to be copied by hand.
    if (copied && !wasOpen) {
      button.focus();
      details.open = false;
    }
    return copied;
  }
}
