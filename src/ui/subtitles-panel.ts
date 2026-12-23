import { formatSrt, retimeCues, type SubtitleStream } from '../core/subtitles';
import type { Clip } from '../media/clip';
import { chooseDestination } from '../media/destination';
import { ExportError } from '../media/export/types';
import type { SubtitleTrack } from '../media/subtitles';
import type { Editor } from '../state/editor';
import { byId } from './dom';

/** Saves the video's own subtitles as a separate file, timed to match the edit. */
export function mountSubtitles(clip: Clip, editor: Editor, signal: AbortSignal) {
  const find = byId<HTMLButtonElement>('find-subtitles');
  const found = byId('subtitles-found');
  const select = byId<HTMLSelectElement>('subtitle-track');
  const save = byId<HTMLButtonElement>('save-subtitles');
  const status = byId('subtitles-status');
  let tracks: SubtitleTrack[] = [];
  let reading: AbortController | null = null;

  const say = (text: string, tone: 'info' | 'error' = 'info') => {
    status.textContent = text;
    status.dataset.tone = tone;
  };
  const intro = 'Saves the video’s own subtitles as an .srt file that matches your cut. Downloads about 35 MB first.';
  find.hidden = false;
  find.textContent = 'Find subtitles';
  found.hidden = true;
  say(intro);

  const read = async () => {
    const job = new AbortController();
    reading = job;
    find.textContent = 'Cancel';
    say('Reading subtitles…');
    try {
      const { readSubtitles } = await import('../media/subtitles');
      const result = await readSubtitles(clip.file, AbortSignal.any([job.signal, signal]));
      if (signal.aborted) return;
      tracks = result.tracks.filter(({ cues }) => cues.length > 0);
      if (tracks.length === 0) {
        return say(result.images ? 'These subtitles are stored as pictures, so they can’t be saved as text.' : 'This video has no subtitles inside it.');
      }
      select.replaceChildren(...tracks.map((track, i) => new Option(describe(track, i), String(i))));
      find.hidden = true;
      found.hidden = false;
      say('Save it with the same name as the video, and most players will load it.');
    } catch (error) {
      if (signal.aborted) return;
      if (job.signal.aborted) return say(intro);
      console.error(error);
      say(error instanceof ExportError ? error.message : 'Couldn’t read this video’s subtitles.', 'error');
    } finally {
      reading = null;
      if (!signal.aborted) find.textContent = 'Find subtitles';
    }
  };

  const write = async () => {
    const cues = retimeCues(tracks[Number(select.value)]!.cues, editor.state.parts);
    if (cues.length === 0) return say('No subtitles fall inside the parts you’re keeping.');
    save.disabled = true;
    try {
      const destination = await chooseDestination(clip.file.name, 'srt');
      if (!destination) return;
      try {
        await destination.write(new TextEncoder().encode(formatSrt(cues)));
        await destination.finish();
      } catch (error) {
        await destination.discard();
        throw error;
      }
      if (!signal.aborted) say(`Saved ${destination.name} (${cues.length} ${cues.length === 1 ? 'line' : 'lines'}). If you change the cut, save it again.`);
    } catch (error) {
      console.error(error);
      if (!signal.aborted) say(`Couldn’t save the subtitles: ${(error as Error).message}`, 'error');
    } finally {
      save.disabled = false;
    }
  };

  find.addEventListener('click', () => (reading ? reading.abort() : void read()), { signal });
  save.addEventListener('click', write, { signal });
}

function describe({ language, title }: SubtitleStream, index: number): string {
  const name = language && language !== 'und' ? languageName(language) : null;
  return [name, title].filter((part, i, all) => part && all.indexOf(part) === i).join(', ') || `Track ${index + 1}`;
}

function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}
