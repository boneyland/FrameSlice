# Video Cropper

Crop, trim, cut out and join parts, rotate, flip, resize and change the frame rate of a video in the browser. Nothing is uploaded.

## Run it

Needs Node.js 22 or later.

```
npm install
npm run dev      # development server
npm test         # unit tests
npm run build    # type-check and build to dist/
npm run preview  # serve the build locally
```

## Hosting

`dist/` is a static site and can go on any host. Use HTTPS (or localhost), because browsers only expose their fast video codecs on secure pages.

### Render

`render.yaml` holds all the settings. In the Render dashboard, choose **New > Blueprint** and pick this repository.

If you create a Static Site by hand instead, use `npm ci --include=dev && npm run build` as the build command and `dist` as the publish directory, then copy the headers from `render.yaml` into the site's header settings.

### Other hosts

For multi-threaded FFmpeg, the host must send these headers with every file:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

The dev and preview servers already do. `public/_headers` covers hosts that read that file, such as Netlify and Cloudflare. Without the headers, FFmpeg uses one thread.

The two FFmpeg engines are about 33 MB each, and a browser downloads one only if it needs it. Check your host's limit on file size: Cloudflare Pages, for one, caps files at 25 MB.

## How exporting works

1. **WebCodecs**, the browser's own codecs, whenever they can do the job. Fast, and often uses dedicated hardware.
2. **FFmpeg with threads**, on the CPU through WebAssembly, up to 8 threads.
3. **FFmpeg with one thread**, where threads aren't available.

The choice is made for each export, so a browser that gains WebCodecs starts using it by itself. WebM uses VP8 rather than VP9 in the FFmpeg fallback, because it encodes faster.

The FFmpeg command shown in the app comes from the same code as the fallback (`src/core/ffmpeg-command.ts`), but with slower, higher-quality settings.

## Shortcuts

| Key | Action |
| --- | --- |
| Space | Play or pause |
| Left / Right | Step one frame (Shift: ten) |
| I / O | Start / end the selected part at the playhead |
| S | Split the part at the playhead |
| A | Add a part at the playhead, where footage was removed |
| Delete | Remove the selected part |
| Ctrl+Z (Mac: Cmd+Z) | Undo |
| Ctrl+Shift+Z or Ctrl+Y (Mac: Cmd+Shift+Z) | Redo |
| Arrows, with the crop box focused | Move the crop by 1 px (Shift: 10 px) |

## Structure

```
index.html          Markup
src/main.ts         Opens a file and wires a session together
src/core/           Pure logic: geometry, ratios, sizing, time, parts
src/state/          Observable store and the Editor, which holds every edit
src/media/          Opening files, filmstrip stills, saving
src/media/export/   Export engines and the choice between them
src/ui/             One module per part of the screen
src/styles/         One stylesheet per part of the screen
tests/              Unit tests for core and state
```

The picture quality setting maps to a quality level in WebCodecs and to a CRF in FFmpeg. The same setting gives similar, not identical, results in each. It doesn't affect sound.

Edits are always applied in the same order: rotate, mirror, crop, resize. The crop is stored in pixels of the picture as shown on screen, after rotation and flipping.

## Subtitles

Exports contain picture and sound only. **Find subtitles** reads the text subtitles inside the video, with FFmpeg, and saves one track as an `.srt` file timed to match the cut. Most players load it by themselves when its name matches the video's.

## Limits

- Subtitles stored as pictures, as on DVDs and Blu-rays, can't be saved.
- The preview uses the browser's video player, so the browser must be able to play the file.
- Parts are joined in the order they appear in the video.
- The FFmpeg fallback holds the finished file in memory, and is best for short clips, above all on phones.
- Every export re-encodes the video, so trims are exact but there is a small quality loss.
- Output dimensions are rounded to even numbers, which video codecs require.
- Where the browser has no "save as" file picker, the export is held in memory until it finishes, so very long videos may fail.

## Licences

The FFmpeg WebAssembly builds (`@ffmpeg/core`, `@ffmpeg/core-mt`) are GPL-2.0-or-later, and Mediabunny is MPL-2.0. Check what they ask of you before distributing the app.
