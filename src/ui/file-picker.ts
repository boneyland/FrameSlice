import { byId } from './dom';

/** Lets the user choose a file with the buttons or by dropping it anywhere on the page. */
export function mountFilePicker(onFile: (file: File) => void) {
  const input = byId<HTMLInputElement>('file');
  for (const id of ['open', 'open-another']) byId(id).addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (file) onFile(file);
  });

  let depth = 0;
  const mark = () => document.body.classList.toggle('dropping', depth > 0);
  const blocked = () => byId('open-another').inert;
  addEventListener('dragenter', () => (depth++, mark()));
  addEventListener('dragleave', () => (depth--, mark()));
  addEventListener('dragover', (event) => event.preventDefault());
  addEventListener('drop', (event) => {
    event.preventDefault();
    depth = 0;
    mark();
    const file = event.dataTransfer?.files[0];
    if (file && !blocked()) onFile(file);
  });
}
