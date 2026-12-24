# Backlog

Known problems and ideas, none of them started. Last updated on 2026-12-24, after the appearance redesign was tried on the owner's phone (Redmi Note 13 Pro+, with Firefox and Chrome).

Remove an entry when it's done. "Seen" means that somebody watched it happen. "Read" means that it follows from the code but wasn't tried.

## Bugs

### The first FFmpeg download can hang without a message

Seen on the phone in Chrome, over Wi-Fi. Older than the redesign.

- While FFmpeg loads, the app only says "Loading FFmpeg…". The file is about 33 MB, and there is neither progress nor a time limit, so a connection that stalls without failing leaves it waiting for ever. Why it stalled that time isn't known.
- Suggested: show how much has arrived ("Downloading FFmpeg… 40%"), and stop with a clear message when nothing has arrived for about 30 seconds.
- Where: `start` and `loadFfmpeg` in `src/media/export/ffmpeg.ts`. Finding subtitles loads FFmpeg the same way.

### The track is black in Firefox for Android

Seen on the phone. The same page was fine in Chrome. Older than the redesign.

- Without WebCodecs, the stills come from a hidden video that is stepped through the clip (`captured` in `src/media/filmstrip.ts`). Chrome took that path too, as the page was served over plain HTTP, so the path itself works.
- Likely cause, not confirmed: Firefox reports `seeked` before the new frame can be drawn. Waiting for `requestVideoFrameCallback` where it exists may fix it.
- Still to check: whether it also happens over HTTPS.

### The swipe strip is close to the phone's own controls

Seen on the phone, held sideways. The owner finds it acceptable for now.

- The strip under a zoomed-in track is at the bottom edge of the window, next to the gesture or navigation bar. Using it can set off a gesture or press a button by accident.
- Ideas: put it above the track, leave a gap under it, or scroll with two fingers on the track instead. The first two trade against the height of the picture, unless something else gives way.
- Where: `src/styles/landscape.css`.

### The development server gave an incomplete page over the network

Seen once on the phone with `npm run dev -- --host`. Not reproduced from the laptop, over the same address, in Chromium or Firefox. The cause isn't known, and the built app works. The README says to use the build for phones.

## Smaller faults

- **Starting or cancelling an export drops the keyboard focus** too, as the button that had it is hidden. Read. Older than the redesign. `src/ui/export-panel.ts`.
- **The selected part can be out of sight** in a play order that scrolls. Seen with 12 parts.
- **Repeated values in the styles:** `gap: 8px` for `.trim-fields`, and `36dvh` in `scroll-padding-top` where `--stage` holds the same.

## Ideas

- **Say when a trim time is wrong.** Start and End silently go back to the old time today. Left out of the redesign on purpose.

## Not checked yet

- Safari, on any device. That includes pinch zoom on an iPad, which mustn't change the layout.
- Exporting on a phone over HTTPS, where Chrome should use its own codecs rather than FFmpeg.
- What people who haven't seen the app make of the white Export button, the unfilled buttons and the tabs. See "Least certain" in the [design](superpowers/specs/2026-12-24-appearance-design.md).
