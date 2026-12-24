import { byId } from './dom';

/** Keeps the video from being edited while it's being exported, or while another is opening. */
export function setLocked(on: boolean) {
  for (const id of ['edit-tools', 'workspace', 'settings', 'open-another', 'add-videos']) byId(id).inert = on;
}
