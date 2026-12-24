import { byId, passFocus } from './dom';

type NoticeId = 'open-status' | 'add-status';

const ids: NoticeId[] = ['open-status', 'add-status'];

const failed = () => ids.map((id) => byId(id)).filter((status) => status.textContent && status.dataset.tone === 'error');

/** Shows a message above the picture, or takes it away when `text` is empty. Errors stay until dismissed. */
export function notify(id: NoticeId, text: string, tone: 'info' | 'error' = 'info') {
  const status = byId(id);
  status.dataset.tone = tone;
  status.textContent = text;
  const dismiss = byId('dismiss-notice');
  const done = failed().length === 0;
  // The others take the place of Add videos while it's locked.
  if (done) passFocus(dismiss, 'add-videos', 'cancel-open', 'cancel');
  dismiss.hidden = done;
  // The page may have been scrolled away from it.
  if (text && tone === 'error') byId('notices').scrollIntoView({ block: 'nearest' });
}

export function mountNotices() {
  byId('dismiss-notice').addEventListener('click', () => {
    for (const { id } of failed()) notify(id as NoticeId, '');
  });
}
