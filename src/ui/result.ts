import { fitInside } from '../core/geometry';
import { resultTime } from '../core/parts';
import type { Editor } from '../state/editor';
import { byId } from './dom';
import type { Player } from './player';

const MAX_PREVIEW_SIDE = 1280;

/** Draws what the export will look like: turned, cropped, resized, and at the chosen frame rate. */
export function mountResult(editor: Editor, player: Player) {
  const canvas = byId<HTMLCanvasElement>('result');
  const context = canvas.getContext('2d')!;
  let active = false;
  let shownFrame = NaN;

  const draw = () => {
    const { crop, orientation } = editor.state;
    const { source, picture, output } = editor;
    const shrink = Math.min(1, MAX_PREVIEW_SIDE / Math.max(output.width, output.height));
    canvas.width = Math.max(1, Math.round(output.width * shrink));
    canvas.height = Math.max(1, Math.round(output.height * shrink));

    // Shows around files that don't fill the frame.
    context.fillStyle = '#000';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const fitted = fitInside(player.file, source);

    // Reads bottom to top: turn the source, mirror it, move the crop to the origin, scale to size.
    context.scale(canvas.width / crop.width, canvas.height / crop.height);
    context.translate(-crop.x, -crop.y);
    context.translate(picture.width / 2, picture.height / 2);
    if (orientation.mirrored) context.scale(-1, 1);
    context.rotate((orientation.rotation * Math.PI) / 180);
    context.drawImage(player.video, -fitted.width / 2, -fitted.height / 2, fitted.width, fitted.height);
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
      if (active) draw();
    },
  };
}
