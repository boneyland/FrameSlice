import { commandBlocker, ffmpegCommand, type Shell } from '../core/ffmpeg-command';
import { exportName } from '../media/destination';
import type { Clip } from '../media/clip';
import type { Editor, SourceInfo } from '../state/editor';
import type { CopyPlan } from '../media/export/copy';
import type { OnCopyPlan } from './copy-plan';
import { byId } from './dom';

const shell: Shell = /Windows/.test(navigator.userAgent) ? 'windows' : 'posix';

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

  const show = () => {
    const { recipe } = editor;
    const { files, container, copy } = editor.state;
    const names = files.map((file) => clips.get(file)!.file.name);
    // The whole file needs no times.
    const parts = recipe.parts && plan ? plan.parts : recipe.parts;
    const blocker = problem ?? (plan && commandBlocker({ ...recipe, parts }));
    // Until the key frames to start at are known, there is no command to give.
    button.disabled = blocker !== null || (copy && !plan);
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
