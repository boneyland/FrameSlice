import { clamp } from '../core/geometry';
import type { Editor } from '../state/editor';

/** Plays the clip, looping inside the trimmed range. */
export class Player {
  #tickers = new Set<() => void>();
  #frame = 0;

  constructor(
    readonly video: HTMLVideoElement,
    readonly editor: Editor,
    signal: AbortSignal,
  ) {
    const tick = () => {
      this.#frame = 0;
      const { start, end } = editor.state.trim;
      if (!video.paused && (video.currentTime >= end || video.ended)) video.currentTime = start;
      this.#notify();
      if (!video.paused) this.#frame = requestAnimationFrame(tick);
    };
    video.addEventListener('play', () => (this.#frame ||= requestAnimationFrame(tick)), { signal });
    video.addEventListener(
      'ended',
      () => {
        video.currentTime = editor.state.trim.start;
        void video.play();
      },
      { signal },
    );
    for (const type of ['pause', 'seeked', 'seeking', 'loadeddata']) {
      video.addEventListener(type, () => this.#notify(), { signal });
    }
    signal.addEventListener('abort', () => {
      cancelAnimationFrame(this.#frame);
      this.#tickers.clear();
    });
  }

  get time() {
    return this.video.currentTime;
  }

  get playing() {
    return !this.video.paused;
  }

  /** Runs whenever the shown frame or the play state may have changed. */
  onTick(ticker: () => void) {
    this.#tickers.add(ticker);
  }

  toggle() {
    if (this.playing) return this.video.pause();
    const { start, end } = this.editor.state.trim;
    if (this.time < start || this.time >= end - 0.05) this.video.currentTime = start;
    // Rejects harmlessly if paused again before playback begins.
    this.video.play().catch(() => {});
  }

  pause() {
    this.video.pause();
  }

  seek(time: number) {
    this.video.currentTime = clamp(time, 0, this.editor.source.duration);
  }

  step(frames: number) {
    this.pause();
    this.seek(this.time + frames / (this.editor.source.frameRate || 30));
  }

  #notify() {
    for (const ticker of this.#tickers) ticker();
  }
}
