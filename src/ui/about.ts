import { byId } from './dom';

declare const __COMMIT__: { hash: string; date: string };

/** Runs the menu behind the three dots, which each screen has, and the About dialog it opens. */
export function mountAbout() {
  const menu = byId('more-menu');
  const dialog = byId<HTMLDialogElement>('about-dialog');
  byId('commit').textContent = __COMMIT__.hash;
  byId('commit-date').textContent = __COMMIT__.date;

  for (const button of document.querySelectorAll<HTMLElement>('button.more')) {
    // Before the browser opens the menu, which it does by itself.
    button.addEventListener('click', () => {
      const { left, right, bottom } = button.getBoundingClientRect();
      const { clientWidth } = document.documentElement;
      menu.style.top = `${bottom + scrollY + 4}px`;
      // From whichever side it's on, as the short layout has it on the left.
      const onLeft = right < clientWidth / 2;
      menu.style.left = onLeft ? `${left}px` : 'auto';
      menu.style.right = onLeft ? 'auto' : `${clientWidth - right}px`;
    });
  }
  // The button may have moved.
  addEventListener('resize', () => menu.hidePopover());

  byId('about').addEventListener('click', () => {
    // First, so that closing the dialog returns the focus to the three dots.
    menu.hidePopover();
    dialog.showModal();
  });
  // The editor's shortcuts mustn't work behind it.
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
}
