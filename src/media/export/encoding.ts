import { Quality, type VideoCodec } from 'mediabunny';
import type { Container, Quality as QualityLevel } from '../../core/ffmpeg-command';

const isFirefox = (userAgent: string) => /\bFirefox\//.test(userAgent);

const isChromium = (userAgent: string) => /Chrome\//.test(userAgent);

/** Mediabunny's own numbers for these levels. */
const levels: Record<QualityLevel, number> = { low: 0.25, medium: 0.5, high: 0.75, 'very-high': 1 };

/** Raises a level enough for a bitrate 1.5 times as high. */
const HALF_MORE = 0.16;

/**
 * Always a bitrate, never a fixed quantizer, which Mediabunny prefers where it can. Chromium can do that for VP9 but not
 * always for H.264, so a complex WebM came out several times the size of the MP4. Firefox says it can, but ignores the
 * number, so every quality gave the same file (seen in 163; https://bugzilla.mozilla.org/show_bug.cgi?id=1871457).
 *
 * Chromium's VP9 encoder can go to three times a variable bitrate, but keeps to a constant one. AV1 in Firefox gets as
 * much as VP9 would, since Mediabunny's lower number is too little for its realtime mode.
 */
export function videoQuality(quality: QualityLevel, codec: VideoCodec, userAgent = navigator.userAgent): Quality {
  return new Quality({
    quality: levels[quality] + (codec === 'av1' && isFirefox(userAgent) ? HALF_MORE : 0),
    preferBitrate: true,
    bitrateMode: codec === 'vp9' && isChromium(userAgent) ? 'constant' : 'variable',
  });
}

/**
 * Seconds between key frames. The picture gets visibly rougher at each one and takes a second or so to recover, so
 * Mediabunny's 2 seconds made it pulse. Longer gaps make players slower to seek.
 */
export const KEY_FRAME_INTERVAL = 5;

/**
 * The codecs to try, best first. Firefox's VP9 encoder goes far over its bitrate on complex videos, whatever the quality.
 * Its AV1 encoder does so much less and looks better, in about the same time, though some older players can't open it.
 * Both come from a cap on the quantizer that pages can't change (https://bugzilla.mozilla.org/show_bug.cgi?id=2096912).
 */
export function codecOrder(container: Container, codecs: VideoCodec[], userAgent = navigator.userAgent): VideoCodec[] {
  if (container !== 'webm' || !isFirefox(userAgent) || !codecs.includes('av1')) return codecs;
  return ['av1', ...codecs.filter((codec) => codec !== 'av1')];
}

/**
 * Firefox's VP9 encoder takes about three times as long in its default mode, and its AV1 encoder is very slow in it. Its
 * H.264 encoder is slower in realtime mode. undefined leaves the default.
 */
export function latencyMode(codec: VideoCodec, userAgent = navigator.userAgent): 'realtime' | undefined {
  return (codec === 'av1' || codec === 'vp9') && isFirefox(userAgent) ? 'realtime' : undefined;
}
