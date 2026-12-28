# Exporting without quality loss

Approved in conversation on 2026-12-28, with one change: the FFmpeg command copies too.

## Why

Every export re-encodes, which costs time and a little quality. For a plain trim that is for nothing, as the compressed video could be copied as it is.

## What people see

- **Quality** gets **Original (no quality loss)**. High stays the default, and Original isn't remembered for the next video.
- When it can't be used it is greyed out, with the reason below the menu, such as "Not available with a crop".
- When an edit rules it out while it's chosen, the previous quality comes back, and the note says so. Undoing the edit doesn't choose it again.
- A copy has to start on a key frame, so parts can start early. A note says so before exporting: "Starts 1.8 s early, at the nearest key frame", or the total added for several parts. The length beside the Export button counts it too.
- Where no key frame follows a cut-out section in time, that section stays in rather than playing part of the footage twice, and the note says how much. (Added after the review.)
- The FFmpeg command copies too, starting at the same key frames. Its note then says that it copies.
- A video needs a picture, so when everything kept ends before the picture begins, the copy goes on to its first frame, and the note says by how much. (Added after the review.)

## When it's possible

- One file, of the size the frame was set by. Trims, cut-out sections and reordered parts are fine. Several files re-encode.
- No crop, turn, flip, resize or chosen frame rate, and not as a WebP animation.
- The format takes the file's video codec and, unless **Remove sound** is on, its sound codec.
- If the file carries rotation metadata, the format has to be able to store it.

It doesn't need the browser to be able to decode or encode the video, nor FFmpeg.

## Approaches

1. **Start early, at the key frame before, and say by how much.** Works for nearly any trim, but keeps some footage that was cut. **Chosen.**
2. **Only offer it when starts are exact.** No surprises, but rarely available.
3. **Hide the extra footage with an MP4 edit list**, as FFmpeg does by itself. Not offered: players that ignore edit lists show it anyway, WebM has none, and it can't hide footage at joins.

For the copying: Mediabunny's packet sinks and sources, rather than its `Conversion`, which handles one range only, or FFmpeg, which is a 35 MB download.

## Limits

- Ends can be a few frames late, as frames are stored out of order and the last one needs those around it.
- Sound is cut between its own packets, about 20 ms each, so joins can click faintly.
- For several parts, the command passes FFmpeg its list of parts inside the command, base64-encoded, so its times can't be read or edited by hand. Videos with B-frames can show a frame or so with the wrong timing at joins. Tried with FFmpeg 8.1: one part comes out clean. For MKV files with B-frames, FFmpeg also stores some footage from before the start, which it marks not to be shown. The app's own export has none of these problems.
- FFmpeg's lists cut files that hide footage before zero in the wrong places, as MP4s trimmed without encoding do. So there is no command for joining parts of those, and the app says why. (Added after the review.)
- Files that hide footage before zero show it when copied, if no key frame comes at zero. The note counts it, and the command gives its times even for a whole file, as FFmpeg would keep it hidden otherwise. (Added after the review.)
- FFmpeg can't seek to sound from before the picture, nor find key frames in MPEG-TS files. Single parts work around that, but there is no command for joining parts there. (Added after the review.)

## Not included

Re-encoding only the frames around each cut ("smart cut"), joining alike files, and turning by metadata alone.
