# FrameSlice

Crop, trim, cut out, reorder and join parts of one or more videos, and rotate, flip, resize and change the frame rate, in the browser. Nothing is uploaded.

![The editor, with a square crop box on the picture, four parts on the track and the export settings beside it](docs/editor.jpg)

## Run it

Needs Node.js 22 or later.

```
npm install
npm run dev      # development server
npm test         # unit tests
npm run build    # type-check and build to dist/
npm run preview  # serve the build locally
```

`npm run test:browser` tries the interface in Chromium. Run `npx playwright install chromium` once before it, or point it at a Chromium you already have:

```
CHROMIUM=/path/to/chromium npm run test:browser
```

Most of these tests use the development server. Those in `tests/browser/built-site.pw.ts` build the site to `dist/` first and test that, offline use included.

### On a phone

Over USB, with [adb](https://developer.android.com/tools/adb) and USB debugging turned on:

```
npm run build && npm run preview -- --host 127.0.0.1
adb reverse tcp:4173 tcp:4173   # in a second terminal
```

Then open `http://localhost:4173` on the phone. Browsers treat that address as secure, so their fast codecs can be used.

Without a cable, run `npm run build && npm run preview -- --host` and open the "Network" address it prints, on the same Wi-Fi. That page isn't secure, so every export uses FFmpeg with one thread, and offline use isn't available. Anyone on the network can open it.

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

Browsers that have saved the app for offline use also keep the headers its files came with. After changing headers in a host's own settings, raise `version` in `package.json` and deploy a new build, so that they fetch the files again. Changes to `public/_headers` and `render.yaml` only need the new build.

The two FFmpeg engines are about 33 MB each, and a browser downloads one only if it needs it. Check your host's limit on file size: Cloudflare Pages, for one, caps files at 25 MB.

## Offline use

After one visit, the built app opens without a connection, and browsers that support it offer to install it. This needs HTTPS or localhost, and isn't part of the development server.

The two FFmpeg engines are too large to save up front. Each is saved the first time it's used, so WebP animations, subtitles, stills in Firefox for Android and anything else that needs FFmpeg only work offline after that. Browsers may clear saved files when space runs low.

With a connection, the page itself always comes from the host, so a new version shows up on the next visit. `src/service-worker.js` does the saving, and `vite.config.ts` lists the files for it during the build.

## How exporting works

With **Original** as the quality, the compressed video is copied as it is, which is fast and loses nothing. See [Original quality](#original-quality). Otherwise, the video is encoded again with the first of these that works:

1. **WebCodecs**, the browser's own codecs, whenever they can do the job. Fast, and often uses dedicated hardware.
2. **FFmpeg with threads**, on the CPU through WebAssembly, up to 8 threads.
3. **FFmpeg with one thread**, where threads aren't available.

The choice is made for each export, so a browser that gains WebCodecs starts using it by itself. WebM uses VP8 rather than VP9 in the FFmpeg fallback, because it encodes faster.

Animated WebP always uses FFmpeg, because browsers have no encoder for it.

The FFmpeg command shown in the app, folded away at the end of the settings, comes from the same code as the fallback (`src/core/ffmpeg-command.ts`), but with slower, higher-quality settings. It makes the same edits as an export, but not the same file: size and quality differ, and so can the codec. For WebM it always uses VP9.

## Original quality

**Original (no quality loss)**, in the quality menu, copies the video instead of compressing it again. It works in every browser that can open the file, without FFmpeg.

- It's for trimming, cutting out and reordering parts of a single file. Crops, turns, flips, a new size or frame rate, and joining files all need encoding. The file format also has to hold the codecs in the file: H.264 fits in MP4, but not in WebM. A note below the menu says what rules it out.
- Copied video can only start at a key frame, a picture stored whole, which most videos have every few seconds. So parts can start early, and the note says by how much. Where no key frame follows a cut-out section in time, that section stays in, and the note says so. Ends can be a few frames late. With the sound removed, parts from after the picture ends are left out.
- About how large the file will be is shown above the export button, by adding up what will be copied. Other qualities show no size, as it depends too much on the picture to tell without encoding it.
- Sound can only be cut about every 20 ms, so joins can click faintly.
- The FFmpeg command copies too. For several parts, the list of them is encoded inside the command, so its times can't be edited by hand, and joins may stutter for a frame. There is no command for joining parts of a file that was itself trimmed without encoding, as FFmpeg would repeat footage. The same goes for files whose picture starts well after their sound, for MPEG-TS files, and for fragmented MP4 files with sound, as some screen recorders and browsers make. For MKV files with B-frames, FFmpeg also stores some footage from before the start, marked not to be shown. A few players show it anyway.

## Animated WebP

**WebP animation** makes a silent, looping picture for use like a GIF. Each frame stores only what changed since the one before, so clips with a still background come out much smaller than shaky or grainy ones.

- Choosing it sets 15 fps and 360p, unless you had already chosen a frame rate or size. Both can be changed. Switching back to a video format restores them, unless you have chosen your own by then. Switching formats isn't a step for undo.
- **Reduce noise** evens out grain, so that still areas stay the same between frames and aren't stored again. It isn't shown in the preview.
- Frame rates above 60 are lowered to 60, because browsers slow down animations with very short frames.

## Removing sound

**Remove sound** leaves the sound out of MP4 and WebM exports and the FFmpeg command, and mutes the preview. It counts as an edit, so undo and reset apply to it. WebP animations are always silent.

## Preview speed

The menu beside the clock plays the preview at 0.25× to 4×. It isn't an edit: exports and the FFmpeg command keep the original speed, and opening another video sets it back to 1×.

## Unsaved edits

Closing or reloading the page, or opening another video, asks first if there are edits that haven't been exported. The file format, the size and frame rate that come with it, and joining files by opening them together, don't count as edits. Edits aren't stored, so they can't be brought back after that. Some browsers, mostly on phones, close pages without asking.

## Custom crop ratios

Type any shape up to 20:1 into **Custom ratio**, such as `21:9`, `4/5` or `2.35`. The crop box then keeps it, like the ratios on the buttons. Neither side goes below 16 px, so very small pictures can't hold the longest shapes. Clearing the field makes the box free again.

While the box is resized or moved, a tag on the picture shows its size or position.

## Saving a frame

**Save frame as PNG** saves the frame at the playhead with the crop, turns and flips applied, at the size the video would export at. It's taken from the browser's video player, not from an exported file, so it has no compression loss from exporting.

## Shortcuts

| Key | Action |
| --- | --- |
| Space | Play or pause |
| Left / Right | Step one frame (Shift: ten) |
| I / O | Start / end the selected part at the playhead |
| S | Split the part at the playhead |
| A | Add a part at the playhead, where footage was removed |
| [ / ] | Play the selected part earlier / later |
| + / - | Zoom the track in / out |
| 0 | Show the whole track |
| Delete | Remove the selected part |
| Ctrl+Z (Mac: Cmd+Z) | Undo |
| Ctrl+Shift+Z or Ctrl+Y (Mac: Cmd+Shift+Z) | Redo |
| Arrows, with the crop box focused | Move the crop by 1 px (Shift: 10 px) |

## Zooming the track

Use the buttons above the track (on phones held sideways, in the **Trim** tab), the `+` and `-` keys, or Ctrl (Mac: Cmd) and the mouse wheel, to stretch the track for finer trims. The buttons and keys zoom in on the playhead, and the wheel on the pointer. Scroll sideways to look around. On touch screens, swipe the track with two fingers (a quick swipe glides on), as one finger moves parts and the playhead. The view follows the playhead as it moves.

## Moving a part

Drag a part on the track to keep a different stretch of the same length. It moves within the removed footage around it, and stops at the parts beside it and the ends of its file. Click to place the playhead, or drag the playhead by its knob.

## Joining and reordering

Choose or drop several files to join them, or use **Add videos** once one is open. Dropping files on an open video adds them too. All the files lie end to end on the track. With more than one part, a **Play order** row appears below it: drag the parts there into the order you want, or use the arrows beside it. On phones held sideways, it's in the **Trim** tab, where only the arrows move parts, as swipes scroll.

- The first file opened sets the frame size. Other files are fitted inside it, with black bars if their shape differs. The crop, turns and size apply to everything.
- Files without sound are silent in the result.
- Removing the last part of a file takes the file off the track. Undo brings it back.

## Structure

```
index.html          Markup
src/main.ts         Opens a file and wires a session together
src/service-worker.js  Saves the app for offline use
src/core/           Pure logic: geometry, ratios, sizing, time, parts
src/state/          Observable store and the Editor, which holds every edit
src/media/          Opening files, filmstrip stills, saving
src/media/export/   Export engines and the choice between them
src/ui/             One module per part of the screen
src/styles/         One stylesheet per part of the screen
tests/              Unit tests, mostly for core and state
tests/browser/      Tests of the interface in a browser
scripts/encoding/   Measures the size and quality of exports
docs/               Backlog and how exports are encoded
audits/             Audit reports, and STATUS.md with the latest of each area
```

In WebCodecs, the picture quality setting maps to a bitrate, which also depends on the codec and the exported resolution (total number of pixels). For WebM in Chromium, it maps to a quantizer, which rises while a video runs over that bitrate. In FFmpeg, it maps to a CRF. The same setting gives similar, not identical, results in each. It doesn't affect sound.

In Firefox, WebM uses AV1 where it can, and VP9 otherwise. Some older players can't open AV1. Complex videos can still come out larger as WebM than as MP4 there.

[docs/encoding.md](docs/encoding.md) has the reasons, the measurements and what else was tried.

The file format and picture quality are remembered in the browser's local storage for the next video or visit.

Edits are always applied in the same order: rotate, mirror, crop, resize. The crop is stored in pixels of the picture as shown on screen, after rotation and flipping.

## Subtitles

Exports contain picture and sound only. **Find subtitles** reads the text subtitles inside the videos, with FFmpeg, and saves one track as an `.srt` file timed to match the cut, or what is really kept with **Original** as the quality. Tracks in the same language are combined across files. Most players load it by themselves when its name matches the video's.

## Limits

These are by design or can't be helped. Known bugs are in the [backlog](docs/backlog.md) and in the open findings of the [audits](audits/STATUS.md).

- Subtitles stored as pictures, as on DVDs and Blu-rays, can't be saved.
- The preview uses the browser's video player, so the browser must be able to play the file.
- Firefox for Android can't read the picture of most videos, though it plays them. There, **Preview** doesn't work, and the app offers to download FFmpeg (about 33 MB) for the stills on the track and for **Save frame**. Zooming in doesn't bring closer stills then. Exports aren't affected.
- In Firefox, **Very low**, **Low** and **Medium** picture quality often give files of nearly the same size, above all as WebM, as Firefox [limits how much it compresses](https://bugzilla.mozilla.org/show_bug.cgi?id=2096912). Chromium does the same for MP4 with **Very low** and **Low**. Very simple videos can come out alike at higher levels too, as they can't get any better. Choose a smaller size or frame rate for a smaller file.
- HDR videos are exported with FFmpeg in Firefox, which is slower, as Firefox's own codecs wash out their colours.
- When files have different frame rates and none is chosen, the FFmpeg versions use the highest, while WebCodecs keeps each file's own.
- Where the picture stands still at the start or end of a part, as in screen recordings that only store changes, the FFmpeg versions repeat frames at a steady rate in that part, while WebCodecs keeps the times of the original ones.
- The FFmpeg fallback uses one thread when it has to open more than 12 parts separately, as it does for several files or a changed order.
- The FFmpeg fallback holds the finished file in memory, and is best for short clips, above all on phones.
- Every quality but **Original** encodes the video again, so trims are exact but there is a small quality loss.
- Output dimensions are rounded to even numbers, which video codecs require.
- Where the browser has no "save as" file picker, the export is held in memory until it finishes, so very long videos may fail.

## Licences

FrameSlice is free software under the [GNU General Public License](LICENSE), version 3 or, at your option, any later version (GPL-3.0-or-later).

The FFmpeg WebAssembly builds (`@ffmpeg/core`, `@ffmpeg/core-mt`) are GPL-2.0-or-later, and Mediabunny is MPL-2.0. Check what they ask of you before distributing the app.
