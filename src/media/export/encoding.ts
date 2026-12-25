import { Quality, type VideoCodec } from 'mediabunny';
import type { Container, Quality as QualityLevel } from '../../core/ffmpeg-command';

const isFirefox = (userAgent: string) => /\bFirefox\//.test(userAgent);

/**
 * Always a bitrate, never a fixed quantizer, which Mediabunny prefers where it can. Chromium can do that for VP9 but not
 * always for H.264, so a complex WebM came out several times the size of the MP4. Firefox says it can, but ignores the
 * number, so every quality gave the same file (seen in 163; https://bugzilla.mozilla.org/show_bug.cgi?id=1871457).
 */
export function videoQuality(quality: QualityLevel): Quality {
  return new Quality({ quality, preferBitrate: true });
}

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
