import { byId } from './dom';

/**
 * Lets the user choose files with the buttons or by dropping them anywhere on the page. With a video open, dropped files
 * are added to it.
 */
export function mountFilePicker(onOpen: (files: File[]) => void, onAdd: (files: File[]) => void) {
  const input = byId<HTMLInputElement>('file');
  let chosen = onOpen;
  const choose = (then: typeof onOpen) => () => {
    chosen = then;
    input.click();
  };
  for (const id of ['open', 'open-another']) byId(id).addEventListener('click', choose(onOpen));
  byId('add-videos').addEventListener('click', choose(onAdd));
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length && !blocked()) chosen(files);
  });

  const blocked = () => byId('add-videos').inert;
  let depth = 0;
  const mark = () => document.body.classList.toggle('dropping', depth > 0);
  /** Text and links can be dragged too. */
  const hasFiles = ({ dataTransfer }: DragEvent) => !!dataTransfer?.types.includes('Files');
  /** Fields take text by themselves. Elsewhere, the browser might open a dropped link in place of the app. */
  const refuse = (event: DragEvent) => {
    if (event.target instanceof Element && event.target.closest('input, textarea')) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
  };
  addEventListener('dragenter', (event) => hasFiles(event) && (depth++, mark()));
  addEventListener('dragleave', (event) => hasFiles(event) && (depth--, mark()));
  addEventListener('dragover', (event) => (hasFiles(event) ? event.preventDefault() : refuse(event)));
  addEventListener('drop', (event) => {
    if (!hasFiles(event)) return refuse(event);
    event.preventDefault();
    depth = 0;
    mark();
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length === 0 || blocked()) return;
    if (document.body.dataset.screen === 'editor') onAdd(files);
    else onOpen(files);
  });
}
