import { Quality, type VideoCodec } from 'mediabunny';
import type { Container, Quality as QualityLevel } from '../../core/ffmpeg-command';
import type { Size } from '../../core/geometry';

const isFirefox = (userAgent: string) => /\bFirefox\//.test(userAgent);

/**
 * Whether the browser's own codecs keep the colours of HDR videos. Firefox decodes them to ordinary RGB without converting
 * the colours, then labels the result as SDR, so it looks washed out, redrawn or not (seen in 163). Chromium keeps the
 * HDR label, or converts them when it redraws.
 */
export const keepsHdr = (userAgent = navigator.userAgent) => !isFirefox(userAgent);

/** 0 in other browsers. */
const chromiumVersion = (userAgent: string) => Number(/Chrome\/(\d+)/.exec(userAgent)?.[1] ?? 0);

/** Mediabunny's own numbers for these levels, except that it has no very low one. That's one more step down. */
const levels: Record<QualityLevel, number> = { 'very-low': 0, low: 0.25, medium: 0.5, high: 0.75, 'very-high': 1 };

/** Raises a level enough for a bitrate 1.5 times as high. */
const HALF_MORE = 0.16;

/**
 * A bitrate, except where `vp9Limits` applies. Mediabunny prefers a fixed quantizer where the browser says it has one.
 * Firefox says so but ignores the number, so every quality gave the same file (seen in 163;
 * https://bugzilla.mozilla.org/show_bug.cgi?id=1871457).
 *
 * AV1 in Firefox gets as much as VP9 would, since Mediabunny's lower number is too little for its realtime mode.
 */
export function videoQuality(quality: QualityLevel, codec: VideoCodec, size: Size, userAgent = navigator.userAgent): Quality {
  const limits = vp9Limits(quality, codec, size, userAgent);
  // The bitrate is for when there turns out to be no fixed quantizer.
  if (limits) return new Quality({ quantizer: limits.quantizer, bitrate: limits.bitrate });
  const more = codec === 'av1' && isFirefox(userAgent) ? HALF_MORE : 0;
  return new Quality({ quality: levels[quality] + more, preferBitrate: true });
}

/** The quantizers are Mediabunny's for these levels. So are the bitrates, in Mbps at 1080p. */
const vp9: Record<QualityLevel, { quantizer: number; megabits: number }> = {
  'very-low': { quantizer: 208, megabits: 0.54 },
  low: { quantizer: 176, megabits: 1.02 },
  medium: { quantizer: 144, megabits: 1.94 },
  high: { quantizer: 112, megabits: 3.67 },
  'very-high': { quantizer: 80, megabits: 6.94 },
};

/** Rougher than this looks bad. A very complex video then takes about as much as in H.264, which goes over as well. */
const HIGHEST = 215;
/** Very low starts near that, so it would hardly differ from low on complex videos. */
const HIGHEST_VERY_LOW = 230;

/**
 * For Chromium's VP9 encoder, whose own ways of keeping to a bitrate don't suit all videos. A variable one can go to three
 * times the target. A constant one is used up even by still pictures, and looks worse. A fixed quantizer looks best for
 * its size, but a complex video came out at several times the size of the MP4. So it gets one that QuantizerLimiter raises
 * when needed. null for other encoders: Chromium's H.264 one often has no fixed quantizer.
 */
export function vp9Limits(quality: QualityLevel, codec: VideoCodec, { width, height }: Size, userAgent = navigator.userAgent) {
  const version = chromiumVersion(userAgent);
  if (codec !== 'vp9' || !version) return null;
  // Quantizers went up to 63 rather than 255 before version 145.
  const scale = version < 145 ? 1 / 4 : 1;
  const { quantizer, megabits } = vp9[quality];
  return {
    quantizer: Math.round(quantizer * scale),
    highest: Math.round((quality === 'very-low' ? HIGHEST_VERY_LOW : HIGHEST) * scale),
    bitrate: Math.round(megabits * 1e6 * ((width * height) / (1920 * 1080)) ** 0.95),
  };
}

/**
 * The frame rate to tell the encoder. Without it, MP4s from Firefox can start out blurry, above all when its cap on the
 * quantizer is raised. Mediabunny's own way to pass it on also rounds the time of every frame, so that an uneven rate
 * would stutter. undefined in other browsers, as Chromium gives 60 fps videos up to half as much when it knows.
 */
export function frameRateHint(rates: readonly number[], chosen: number | null, userAgent = navigator.userAgent): number | undefined {
  if (!isFirefox(userAgent)) return undefined;
  const known = [chosen ?? rates].flat().filter((rate) => rate > 0 && Number.isFinite(rate));
  return known.length ? Math.max(...known) : undefined;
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
