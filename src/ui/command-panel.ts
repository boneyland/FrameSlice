import { ffmpegCommand, type Shell } from '../core/ffmpeg-command';
import { exportName } from '../media/destination';
import type { Clip } from '../media/clip';
import type { Editor, SourceInfo } from '../state/editor';
import { byId } from './dom';

const shell: Shell = /Windows/.test(navigator.userAgent) ? 'windows' : 'posix';

/** Shows the current edit as a command for the user's own FFmpeg. */
export function mountCommand(clips: ReadonlyMap<SourceInfo, Clip>, editor: Editor, signal: AbortSignal) {
  const field = byId<HTMLTextAreaElement>('command');
  const button = byId<HTMLButtonElement>('copy-command');
  let timer = 0;

  editor.subscribe(({ files, container }) => {
    const names = files.map((file) => clips.get(file)!.file.name);
    field.value = ffmpegCommand(editor.recipe, names, exportName(names[0]!, container), shell);
    button.textContent = 'Copy';
  });

  button.addEventListener(
    'click',
    async () => {
      const copied = await copy(field);
      button.textContent = copied ? 'Copied' : 'Press Ctrl+C';
      clearTimeout(timer);
      timer = setTimeout(() => (button.textContent = 'Copy'), 2000);
    },
    { signal },
  );
}

async function copy(field: HTMLTextAreaElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(field.value);
    return true;
  } catch {
    // The clipboard API is missing on plain http pages and can be blocked elsewhere.
    field.select();
    return document.execCommand('copy');
  }
}
