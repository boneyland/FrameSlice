import type { Editor } from '../state/editor';
import { byId } from './dom';

const TEXT_FIELDS = 'input:not([type="checkbox"])';

/** The undo and redo buttons, and their shortcuts. */
export function mountHistory(editor: Editor, signal: AbortSignal) {
  const undo = byId<HTMLButtonElement>('undo');
  const redo = byId<HTMLButtonElement>('redo');
  undo.addEventListener('click', () => editor.undo(), { signal });
  redo.addEventListener('click', () => editor.redo(), { signal });
  editor.subscribe(() => {
    undo.disabled = !editor.canUndo;
    redo.disabled = !editor.canRedo;
  });

  /** Whether a field holds typing that hasn't been applied yet. */
  let typing = false;
  document.addEventListener('input', (event) => (typing = (event.target as HTMLElement).matches(TEXT_FIELDS)), { signal });
  for (const type of ['change', 'focusout']) document.addEventListener(type, () => (typing = false), { signal });

  document.addEventListener(
    'keydown',
    (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const back = key === 'z' && !event.shiftKey;
      const forward = (key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey);
      // Leaves unapplied typing to the browser's own undo.
      if ((!back && !forward) || typing || byId('workspace').inert) return;
      event.preventDefault();
      // Fields don't show new values while focused.
      const focused = document.activeElement as HTMLElement | null;
      if (focused?.matches(TEXT_FIELDS)) focused.blur();
      if (back) editor.undo();
      else editor.redo();
    },
    { signal },
  );
}
