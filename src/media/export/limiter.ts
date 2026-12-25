/** How far over the bitrate a video may get, in seconds' worth of it, before the quantizer rises. */
const ALLOWANCE = 1;
/** How much of the way to the highest quantizer each further second's worth takes it. */
const STEEPNESS = 0.85;

type Limits = { quantizer: number; highest: number; bitrate: number };

/**
 * Picks the quantizer for each frame. It stays at the one asked for, which suits most videos, and only rises while a video
 * runs over the bitrate. It stops at the highest one, so very complex videos go over instead of turning to mush.
 */
export class QuantizerLimiter {
  /** Bits spent beyond the bitrate so far. Time that passes pays them back. */
  private over = 0;
  private time = 0;
  /** Frames the encoder still holds, and what the last ordinary one took, to guess at theirs. */
  private held = 0;
  private usual = 0;

  constructor(private readonly limits: Limits) {}

  get quantizer(): number {
    const { quantizer, highest, bitrate } = this.limits;
    const excess = (this.over + this.held * this.usual) / bitrate - ALLOWANCE;
    const share = Math.min(1, Math.max(0, excess * STEEPNESS));
    return Math.round(quantizer + share * (highest - quantizer));
  }

  /** Call when a frame goes to the encoder. */
  sent() {
    this.held++;
  }

  /** Call when a frame comes out of it, with its time in seconds. */
  encoded(bytes: number, time: number, isKey: boolean) {
    const { bitrate } = this.limits;
    this.held--;
    this.over = Math.max(0, this.over - (time - this.time) * bitrate) + bytes * 8;
    // More than this changes nothing now, and would keep the picture rough long after a complex stretch.
    this.over = Math.min(this.over, (ALLOWANCE + 1 / STEEPNESS) * bitrate);
    this.time = time;
    if (!isKey) this.usual = bytes * 8;
  }
}
