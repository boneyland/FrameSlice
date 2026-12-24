import { fitInside, type Size } from '../core/geometry';
import { resultTime } from '../core/parts';
import { canCopyFrame } from '../media/copyable';
import type { Editor, SourceInfo } from '../state/editor';
import { byId } from './dom';
import type { Player } from './player';

const MAX_PREVIEW_SIDE = 1280;

/** The edits that show in a single frame. */
export type Look = Pick<Editor, 'source' | 'picture' | 'output'> & Pick<Editor['state'], 'crop' | 'orientation'>;

export const lookOf = ({ source, picture, output, state: { crop, orientation } }: Editor): Look => ({
  source,
  picture,
  output,
  crop,
  orientation,
});

/** Draws a frame of a file as it will be exported, onto a canvas set to the given size. */
function drawResult(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  look: Look,
  file: SourceInfo,
  frame: HTMLVideoElement | HTMLCanvasElement,
  size: Size,
) {
  const { source, picture, crop, orientation } = look;
  canvas.width = size.width;
  canvas.height = size.height;

  // Shows around files that don't fill the frame.
  context.fillStyle = '#000';
  context.fillRect(0, 0, canvas.width, canvas.height);
  const fitted = fitInside(file, source);

  // Reads bottom to top: turn the source, mirror it, move the crop to the origin, scale to size.
  context.imageSmoothingQuality = 'high';
  context.scale(canvas.width / crop.width, canvas.height / crop.height);
  context.translate(-crop.x, -crop.y);
  context.translate(picture.width / 2, picture.height / 2);
  if (orientation.mirrored) context.scale(-1, 1);
  context.rotate((orientation.rotation * Math.PI) / 180);
  context.drawImage(frame, -fitted.width / 2, -fitted.height / 2, fitted.width, fitted.height);
}

const unreadable = () => new Error('the video can’t be read.');

/** Thrown when the browser plays a video but can't read its picture. */
export class PictureError extends Error {}

/** The frame being shown, as a PNG with the given edits applied, at the full size of the export. */
export async function captureFrame(look: Look, player: Player, signal: AbortSignal): Promise<Blob> {
  // Drawn before any wait when possible, so a playing video can't move on first.
  while (player.video.seeking || player.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    // Once it has failed, there may be no more events to wait for.
    if (player.video.error) throw unreadable();
    await frameReady(player.video, signal);
  }
  if (!canCopyFrame(player.video)) throw new PictureError('this browser can’t read the picture of this video.');
  return pngOf(look, player.file, player.video);
}

/** A frame of a file as a PNG, like `captureFrame`. */
export async function pngOf(look: Look, file: SourceInfo, frame: HTMLVideoElement | HTMLCanvasElement): Promise<Blob> {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('the browser is out of memory.');
  drawResult(canvas, context, look, file, frame, look.output);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  // Frees the pixels at once: a large frame takes hundreds of megabytes.
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error('the picture is too large for this browser. Try a smaller size.');
  return blob;
}

/** Waits for a video to finish a seek or load, or to fail. */
function frameReady(video: HTMLVideoElement, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const done = new AbortController();
    const options = { signal: done.signal };
    const settle = (finish: () => void) => () => {
      done.abort();
      finish();
    };
    for (const type of ['seeked', 'loadeddata', 'canplay']) video.addEventListener(type, settle(resolve), options);
    video.addEventListener('error', settle(() => reject(unreadable())), options);
    signal.addEventListener('abort', settle(() => reject(signal.reason)), options);
  });
}

/** Draws what the export will look like: turned, cropped, resized, and at the chosen frame rate. */
export function mountResult(editor: Editor, player: Player) {
  const canvas = byId<HTMLCanvasElement>('result');
  const context = canvas.getContext('2d')!;
  const note = byId('result-note');
  let active = false;
  let shownFrame = NaN;

  const draw = () => {
    const { output } = editor;
    const shrink = Math.min(1, MAX_PREVIEW_SIDE / Math.max(output.width, output.height));
    drawResult(canvas, context, lookOf(editor), player.file, player.video, {
      width: Math.max(1, Math.round(output.width * shrink)),
      height: Math.max(1, Math.round(output.height * shrink)),
    });
    const { video } = player;
    // While it loads there is nothing to copy yet, which says nothing about the browser.
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) note.hidden = canCopyFrame(video);
  };

  player.onTick(() => {
    if (!active) return;
    const { frameRate, parts } = editor.state;
    // While playing, hold each frame for as long as the chosen rate would.
    const frame = frameRate && player.playing ? Math.floor(resultTime(parts, player.time) * frameRate + 1e-3) : NaN;
    if (frame === shownFrame) return;
    shownFrame = frame;
    draw();
  });
  editor.subscribe(() => active && draw());

  return {
    setActive(value: boolean) {
      active = value;
      note.hidden = true;
      if (active) draw();
    },
  };
}
