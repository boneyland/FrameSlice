# Backlog

Known problems and ideas, none of them fixed. Last updated on 2026-12-25. Most were seen when the appearance redesign was tried on the owner's phone (Redmi Note 13 Pro+, with Firefox and Chrome).

Remove an entry when it's done. "Seen" means that somebody watched it happen. "Read" means that it follows from the code but wasn't tried.

## Smaller faults

- **FFmpeg could still hang at "Starting FFmpeg…"** if its small script (0.1 MB) stalls, as the 30-second limit only covers the large file. Cancel works. Read. `start` in `src/media/export/ffmpeg.ts`.
- **The development server's page is slow to load on a phone** with `npm run dev -- --host`. It does load fully. Seen.
- **Some steps with the arrow keys stay on the same frame**, as rounding lands them just before the next one starts. Seen in Chromium with a 15 fps clip. `step` in `src/ui/player.ts`. `src/media/shown-frame.ts` knows when the frame that is showing starts, which could help.

- **WebM is larger than MP4 for complex videos in Firefox.** Seen. Firefox caps the quantizer ([bug 2096912](https://bugzilla.mozilla.org/show_bug.cgi?id=2096912)). Once that changes, go through "If Mozilla raises the cap" in [encoding.md](encoding.md), as MP4s may then start out blurry.
- **Very complex videos are larger as WebM in Chromium at High and Very high.** Seen, by about a third. The quantizer may need a higher limit there. `HIGHEST` in `src/media/export/encoding.ts`.
- **Edited videos come out as full-range sRGB**, which some players may show with the wrong contrast. Seen in Chromium's WebM. See [encoding.md](encoding.md).

## Ideas

- **Bitrates that follow the frame rate.** Mediabunny's don't, so 60 fps videos may get too little. Only then would passing the frame rate every time make sense. See [encoding.md](encoding.md).
- **Preview in Firefox for Android.** The app says that there is none, as Firefox can't copy frames that the phone's own chip decodes ([Mozilla's bug 1526207](https://bugzilla.mozilla.org/show_bug.cgi?id=1526207)). FFmpeg reads the stills and saved frames there, but is too slow for playback.
  - Seen on the phone, in Firefox 163 beta: H.264, HEVC and VP9 play, but come out empty through `drawImage` and `createImageBitmap`, and as one flat colour through WebGL. For H.264 and VP9, `VideoFrame` and `captureStream` fail too. VP8 works in all of them. Waiting longer, playing first, or having the video in the page makes no difference. There is no `VideoDecoder`, even on a secure page.
  - Turning and cropping the player itself with CSS could show most edits. If Firefox gets better, `canCopyFrame` in `src/media/copyable.ts` notices by itself.
- **Say when a trim time is wrong.** Start and End silently go back to the old time today. Left out of the redesign on purpose.

## Not checked yet

- Safari, on any device. That includes pinch zoom on an iPad, which mustn't change the layout.
- Exporting on a phone over HTTPS, where Chrome should use its own codecs rather than FFmpeg.
- What people who haven't seen the app make of the white Export button, the unfilled buttons and the tabs. See "Least certain" in the [design](superpowers/specs/2026-12-24-appearance-design.md).
