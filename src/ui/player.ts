import { clamp } from '../core/geometry';
import { playableTime } from '../core/parts';
import type { Editor } from '../state/editor';

/** Plays the clip, skipping what was removed and looping at the end. */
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
      const time = video.currentTime;
      const next = video.ended ? editor.state.parts[0]!.start : playableTime(editor.state.parts, time);
      // Browsers may land a hair before the time asked for, which mustn't cause another seek.
      if (!video.paused && !video.seeking && Math.abs(next - time) > 0.01) video.currentTime = next;
      this.#notify();
      if (!video.paused) this.#frame = requestAnimationFrame(tick);
    };
    video.addEventListener('play', () => (this.#frame ||= requestAnimationFrame(tick)), { signal });
    video.addEventListener(
      'ended',
      () => {
        video.currentTime = editor.state.parts[0]!.start;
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
    const { parts } = this.editor.state;
    // From the very end of a part, go straight on to the next.
    const next = playableTime(parts, this.time + 0.05);
    if (Math.abs(next - this.time) > 0.051) this.video.currentTime = next;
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
