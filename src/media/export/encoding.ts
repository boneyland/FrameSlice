import { Quality, type VideoCodec } from 'mediabunny';
import type { Quality as QualityLevel } from '../../core/ffmpeg-command';

const isFirefox = (userAgent: string) => /\bFirefox\//.test(userAgent);

/**
 * Firefox says it can encode at a fixed quantizer, which Mediabunny prefers, but then ignores the number, so every
 * quality gives the same file (seen in 163; https://bugzilla.mozilla.org/show_bug.cgi?id=1871457). It does follow a
 * bitrate. Elsewhere quantizers work, and look better.
 */
export function videoQuality(quality: QualityLevel, userAgent = navigator.userAgent): Quality {
  return new Quality({ quality, preferBitrate: isFirefox(userAgent) });
}

/**
 * Firefox's VP9 encoder takes three times as long in its default mode, for a file about a sixth smaller. Its H.264
 * encoder is slower in realtime mode. undefined leaves the default.
 */
export function latencyMode(codec: VideoCodec, userAgent = navigator.userAgent): 'realtime' | undefined {
  return codec === 'vp9' && isFirefox(userAgent) ? 'realtime' : undefined;
}
