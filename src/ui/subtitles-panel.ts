import { formatSrt, joinTracks, retimeCues, type CueTrack } from '../core/subtitles';
import type { Clip } from '../media/clip';
import { chooseDestination } from '../media/destination';
import type { CopyPlan } from '../media/export/copy';
import { ExportError } from '../media/export/types';
import { urgently } from '../media/priority';
import type { Editor, SourceInfo } from '../state/editor';
import type { OnCopyPlan } from './copy-plan';
import { byId } from './dom';

/** Saves the video's own subtitles as a separate file, timed to match the edit. */
export function mountSubtitles(clips: ReadonlyMap<SourceInfo, Clip>, editor: Editor, onCopyPlan: OnCopyPlan, signal: AbortSignal) {
  const find = byId<HTMLButtonElement>('find-subtitles');
  const found = byId('subtitles-found');
  const select = byId<HTMLSelectElement>('subtitle-track');
  const save = byId<HTMLButtonElement>('save-subtitles');
  const status = byId('subtitles-status');
  /** What has been read so far. Reading is slow, so it's kept when files come and go. */
  const known = new Map<SourceInfo, { tracks: CueTrack[]; images: number }>();
  let tracks: CueTrack[] = [];
  let reading: AbortController | null = null;
  let writing = false;
  /** Copies can start early and keep more than was asked for, so their lines are timed to this instead. */
  let plan: CopyPlan | null = null;

  /** Until it's known what a copy keeps, its lines can't be timed. */
  const updateSave = () => (save.disabled = writing || (editor.state.copy && !plan));

  const say = (text: string, tone: 'info' | 'error' = 'info') => {
    status.textContent = text;
    status.dataset.tone = tone;
  };
  const intro = 'Saves them as an .srt file that matches your cut. Downloads about 35 MB the first time.';
  find.textContent = 'Find subtitles';

  /** Offers the tracks once every file has been read. */
  const show = () => {
    const { files } = editor.state;
    const results = files.map((file) => known.get(file));
    const complete = results.every((result) => result !== undefined);
    tracks = complete ? joinTracks(results.map((result) => result.tracks), editor.spans) : [];
    find.hidden = tracks.length > 0;
    found.hidden = tracks.length === 0;
    if (!complete) return say(intro);
    if (tracks.length === 0) {
      return say(
        results.some(({ images }) => images)
          ? 'These subtitles are stored as pictures, so they can’t be saved as text.'
          : `${files.length > 1 ? 'These videos have' : 'This video has'} no subtitles inside.`,
      );
    }
    const chosen = select.value;
    select.replaceChildren(...tracks.map((track, i) => new Option(describe(track, i), String(i))));
    if (tracks[Number(chosen)]) select.value = chosen || '0';
    say('Save it with the same name as the video, and most players will load it.');
  };
  show();
  editor.subscribe(({ files }, previous) => {
    if (!reading && files !== previous.files) show();
  });

  onCopyPlan((next) => {
    plan = next;
    updateSave();
  });
  editor.subscribe(updateSave);

  const read = async () => {
    const job = new AbortController();
    reading = job;
    find.textContent = 'Cancel';
    say('Reading subtitles…');
    try {
      const { readSubtitles } = await import('../media/subtitles');
      for (const file of editor.state.files) {
        if (known.has(file)) continue;
        const result = await urgently(() => readSubtitles(clips.get(file)!.file, AbortSignal.any([job.signal, signal]), say));
        known.set(file, { ...result, tracks: result.tracks.filter(({ cues }) => cues.length > 0) });
      }
      show();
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
    const cues = retimeCues(tracks[Number(select.value)]!.cues, plan?.parts ?? editor.state.parts);
    if (cues.length === 0) return say('No subtitles fall inside the parts you’re keeping.');
    writing = true;
    updateSave();
    try {
      const destination = await chooseDestination(clips.get(editor.state.files[0]!)!.file.name, 'srt');
      if (!destination) return;
      try {
        await destination.write(new TextEncoder().encode(formatSrt(cues)));
        await destination.finish();
      } catch (error) {
        await destination.discard();
        throw error;
      }
      if (!signal.aborted) say(`Saved ${destination.name} (${cues.length} ${cues.length === 1 ? 'line' : 'lines'}). If you change the cut or switch to or from Original quality, save it again.`);
    } catch (error) {
      console.error(error);
      if (!signal.aborted) say(`Couldn’t save the subtitles: ${(error as Error).message}`, 'error');
    } finally {
      writing = false;
      // Otherwise the button belongs to another video by now.
      if (!signal.aborted) updateSave();
    }
  };

  find.addEventListener('click', () => (reading ? reading.abort() : void read()), { signal });
  save.addEventListener('click', write, { signal });
}

function describe({ language, title }: CueTrack, index: number): string {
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
