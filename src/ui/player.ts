import { clamp } from '../core/geometry';
import { fileAt, fileOf, playFrom } from '../core/parts';
import type { Editor, SourceInfo } from '../state/editor';

/** Closer than this, in seconds, two moments count as the same. */
const NEAR = 0.01;

/**
 * Plays the parts in order and loops at the end. Each file has a video element of its own, and only the one being
 * played is shown. Times are on the track, where the files lie end to end.
 */
export class Player {
  #tickers = new Set<() => void>();
  #videos = new Map<SourceInfo, HTMLVideoElement>();
  #file: SourceInfo;
  #frame = 0;
  #playing = false;
  #speed = 1;
  /** The part being played. -1 when that has to be worked out from the time. */
  #part = -1;

  constructor(
    readonly editor: Editor,
    video: HTMLVideoElement,
    readonly signal: AbortSignal,
  ) {
    this.#file = editor.source;
    this.addVideo(editor.source, video);
    video.toggleAttribute('data-active', true);
    signal.addEventListener('abort', () => {
      cancelAnimationFrame(this.#frame);
      this.#tickers.clear();
    });
    editor.subscribe((state, previous) => {
      for (const each of this.#videos.values()) each.muted = state.removeSound;
      if (state.parts !== previous.parts) this.#part = -1;
      // Undo or removal can take away the file being shown.
      if (!state.files.includes(this.#file)) {
        this.pause();
        this.seek(editor.trim.start);
      }
    });
  }

  addVideo(file: SourceInfo, video: HTMLVideoElement) {
    const { signal } = this;
    this.#videos.set(file, video);
    video.muted = this.editor.state.removeSound;
    video.playbackRate = this.#speed;
    video.addEventListener('ended', () => video === this.video && this.#playing && this.#advance(), { signal });
    video.addEventListener(
      'error',
      () => {
        if (video !== this.video) return;
        this.pause();
        this.#notify();
      },
      { signal },
    );
    for (const type of ['play', 'pause', 'seeked', 'seeking', 'loadeddata']) {
      video.addEventListener(
        type,
        () => {
          if (video !== this.video) return;
          // Something else, such as a media key, can pause it too.
          if (type === 'pause' && video.paused && !video.ended) this.#playing = false;
          this.#notify();
        },
        { signal },
      );
    }
  }

  /** The video being shown. */
  get video(): HTMLVideoElement {
    return this.#videos.get(this.#file)!;
  }

  /** The file being shown. */
  get file(): SourceInfo {
    return this.#file;
  }

  /** Every file's video, including files taken off the track. */
  get videos(): ReadonlyMap<SourceInfo, HTMLVideoElement> {
    return this.#videos;
  }

  get time(): number {
    const { state, spans } = this.editor;
    return (spans[state.files.indexOf(this.#file)]?.start ?? 0) + this.video.currentTime;
  }

  get playing(): boolean {
    return this.#playing;
  }

  /** How fast the preview plays, where 1 is normal. Not an edit, so exports ignore it. */
  get speed(): number {
    return this.#speed;
  }

  set speed(speed: number) {
    this.#speed = speed;
    for (const video of this.#videos.values()) video.playbackRate = speed;
  }

  /** Runs whenever the shown frame or the play state may have changed. */
  onTick(ticker: () => void) {
    this.#tickers.add(ticker);
  }

  toggle() {
    if (this.#playing) return this.pause();
    this.#playing = true;
    this.#resume();
    this.#frame ||= requestAnimationFrame(this.#tick);
  }

  pause() {
    this.#playing = false;
    this.video.pause();
  }

  /** Give the file when `time` could be the end of one or the start of the next. */
  seek(time: number, file?: number) {
    const { spans, duration } = this.editor;
    const target = clamp(time, 0, duration);
    this.#part = -1;
    this.#show(target, file ?? fileAt(spans, target));
  }

  step(frames: number) {
    this.pause();
    this.seek(this.time + frames / (this.#file.frameRate || 30));
  }

  #tick = () => {
    this.#frame = 0;
    if (!this.#playing) return;
    const { video, time } = this;
    if (!video.seeking && !video.ended) {
      const part = this.editor.state.parts[this.#part];
      // Browsers may land a hair before the time asked for, which mustn't cause another seek.
      if (!part || time < part.start - NEAR) this.#resume();
      else if (time >= part.end) this.#advance();
    }
    this.#notify();
    this.#frame = requestAnimationFrame(this.#tick);
  };

  /** Plays on from wherever the playhead is. */
  #resume() {
    const { index, time } = playFrom(this.editor.state.parts, this.time);
    this.#enter(index, time);
  }

  /** Goes from the end of one part to the next. */
  #advance() {
    const { parts } = this.editor.state;
    const ending = parts[this.#part];
    if (!ending) return this.#resume();
    const index = (this.#part + 1) % parts.length;
    const { spans } = this.editor;
    const next = parts[index]!;
    // Footage that simply runs on needs no seek.
    const runsOn = fileOf(spans, next) === fileOf(spans, ending) && Math.abs(next.start - ending.end) < 0.001;
    this.#enter(index, runsOn && !this.video.ended ? this.time : next.start);
  }

  #enter(index: number, time: number) {
    const { state, spans } = this.editor;
    this.#part = index;
    this.#show(time, fileOf(spans, state.parts[index]!));
    const { video } = this;
    // Rejects harmlessly if paused again before playback begins.
    video.play().catch(() => {
      if (video === this.video && video.paused) this.#playing = false;
      this.#notify();
    });

    // Gets the next file ready, so that it can start without a wait.
    const next = state.parts[(index + 1) % state.parts.length]!;
    const file = fileOf(spans, next);
    const waiting = this.#videos.get(state.files[file]!)!;
    const start = next.start - spans[file]!.start;
    if (waiting !== video && Math.abs(waiting.currentTime - start) > NEAR) waiting.currentTime = start;
  }

  #show(time: number, index: number) {
    const file = this.editor.state.files[index]!;
    const target = Math.max(0, time - this.editor.spans[index]!.start);
    const switching = file !== this.#file;
    if (switching) {
      const old = this.video;
      this.#file = file;
      old.pause();
      old.toggleAttribute('data-active', false);
      this.video.toggleAttribute('data-active', true);
    }
    const { video } = this;
    if (Math.abs(video.currentTime - target) > (switching ? NEAR : 0.0005)) video.currentTime = target;
    if (switching) this.#notify();
  }

  #notify() {
    for (const ticker of this.#tickers) ticker();
  }
}
