# Audit, 2026-12-29

Commit `9d37724`. Areas: Export engines (`src/core/ffmpeg-command.ts`, `src/media/export/`, and the preview in `src/ui/result.ts` and `stage.ts`), Edits and undo (`src/state/`, and the drags that use it). Not reached: none

## Checks

| Check | Result |
| --- | --- |
| `npm test` | 267 passed |
| `npm run build` | Works |
| `npm audit` | No vulnerabilities |
| `npm outdated` | Vite 8.4.5, 8.4.6 is out |
| `npm run test:browser` | 110 passed |

Browser tests and exports ran in Chrome, and commands with the installed FFmpeg, on Linux.

## Fix plan

In this order, bugs first. Each item is one pull request, or a commit to `main` if it only changes documents. Tick it, with the number of its pull request, when it's done.

- [x] 1. **Keep the picture that is showing when a part starts, in everything FFmpeg makes** (finding 1), #16
- [ ] 2. **Keep all channels when joining files with surround sound** (finding 2): 3, 5 and 8 channels done in PR NN; 7 waits on whether decoders give 6.1 or 7.0
- [ ] 3. **Make WebM work with 5.1 sound from AC-3 files** (finding 3)
- [ ] 4. **End or hold on to a drag when a file joins or its button goes away** (findings 4, 5 and 6)
- [ ] 5. **Test that exports turn, flip and fit the picture** (finding 7)

## Findings

### 1. With FFmpeg, a part that starts while the picture stands still loses that picture, and can show footage from after its end

**High** · Seen · `src/core/ffmpeg-command.ts:271`, `openPart`, `splitGraph` and `inputsGraph`

- **When:** frames are far apart, as in screen recordings that only store changes, and a part starts between two of them. This goes for everything FFmpeg makes: WebP animations in every browser, the shown command, and MP4 and WebM where the browser's own codecs can't be used. Exports with WebCodecs are right.
- **Result:** the frame that is showing at the start is dropped, as it began earlier. The picture then begins at the next frame, even if that one comes after the part's end.
- **Evidence:** a clip of 9 seconds that moves for the first second of every four, and stands still in between, cut to 2 to 3.5 s:

  | | Length | Picture |
  | --- | --- | --- |
  | WebCodecs | 1.5 s | The still one, throughout |
  | FFmpeg fallback and command, MP4 | 3 s | None for 2 s, then what the clip shows from 4 to 5 s |
  | FFmpeg fallback, WebP | 1 s | Only what the clip shows from 4 to 5 s |

  Cut to 2 to 5 s, the MP4 has no picture for its first 2 seconds. With three parts joined, the still one shows the last frame of the part before instead. `-t` before `-i` seems to count from the first frame that is left, which would explain the footage from after the end.
- **Fix:** start reading at or before the frame that is showing, repeat frames with `fps`, and only then cut with `trim`. Tried by hand on this clip, `-t 3.5 -i … -vf "fps=25,trim=2:3.5,setpts=PTS-2/TB"` gave a picture from the start, 1.52 s long. Long files need a start close to the part, which Mediabunny can look up. Test it with a small clip like this one in `tests/clips/`.

### 2. Joining a 7.1 or 5.0 file to another drops its centre channel, which holds the speech

**High** · Seen · `src/media/export/retime.ts:82` and `:114`

- **When:** files whose sound differs are joined with WebCodecs, and one has 3, 5, 7 or 8 channels.
- **Result:** only its front left and right are kept. Films have nearly all speech in the centre. Nothing warns of it. The FFmpeg fallback and the command keep it.
- **Evidence:** a mono clip joined to a 7.1 clip with a tone in the centre only. The second half came out at -91 dB, which is silence, against -21 dB from the fallback and the command. By itself, the same 7.1 clip exports with its sound. `convertedAudio`, given each channel in turn, returned silence for every one past the second with 3, 5, 7 and 8 channels. With 6 it only leaves out the bass, as usual.
- **Fix:** add 3, 5, 7 and 8 channels to `speakers`. Test that each channel but the bass can be heard.

### 3. WebM fails in FFmpeg for files with 5.1 sound of the "side" kind, as AC-3 has

**Medium** · Seen · `src/core/ffmpeg-command.ts:95`

- **When:** the file has AC-3 sound in 5.1, as many MKV files do, and the format is WebM.
- **Result:** the command stops with an error and makes no usable file. So does the FFmpeg fallback. In Chrome, which can't decode AC-3, the export has no sound and says "The FFmpeg command will keep it", which sends people to the command that fails.
- **Evidence:** `Invalid channel layout 5.1(side) for specified mapping family -1`, for the whole file, for two parts and for a join. MP4 works.
- **Fix:** convert to a layout that Opus takes. `-af "aformat=channel_layouts=7.1|6.1|5.1|5.0|quad|3.0|stereo|mono"` made a 5.1 file from the same sound. With `-filter_complex` it has to go into the graph. Test that the command for WebM has it.

### 4. A trim drag jumps to a file that joins during it, and trims that one

**Medium** · Seen · `src/state/editor.ts:303`, `src/ui/timeline.ts`, the `drag` of the trim handles

- **When:** somebody opens or adds several videos, and starts to trim while the others are still loading.
- **Result:** the file that joins becomes the selected part. The next move of the pointer trims that one, though the handle that was grabbed belonged to another. Undo then takes back both the drag and the damage in one step, and for **Add videos** also takes the new file away.
- **Evidence:** the end of `a.webm` was dragged from 4 to 3.15 s, then `b.webm` joined, and the pointer moved 5 px. `b.webm` went from 3 s to 1.5 s. The same happened for files opened together and for **Add videos**.
- **Fix:** hold back joining files until the step ends, or keep the selection while one is in progress. Test it in `tests/browser/steps.pw.ts`.

### 5. Undo stops working when the button being dragged in the play order goes away

**Medium** · Seen · `src/ui/sequence.ts:100`, `src/ui/dom.ts`, `onDrag`

- **When:** a part is held in the play order while a file joins, or while Delete is pressed. The row is then rebuilt, and the button being dragged is removed.
- **Result:** no release ever reaches it, so the step never ends. The Undo button does nothing when it's pressed. Everything done until the next drag counts as one step, so undoing that takes back all of it.
- **Evidence:** after a file joined during such a drag, a turn stayed when Undo was pressed. After Delete during a drag, two parts were left, and Undo didn't bring the third back.
- **Fix:** call `endDrags(list)` before the row is rebuilt. Test it in `tests/browser/steps.pw.ts`.

### 6. Steps get mixed up when two things are dragged at once, or a cancelled one had other changes

**Low** · Seen · `src/state/editor.ts:164` and `:178`

- **When:** one finger drags the crop box and another a trim handle, or a step is cancelled after something other than the parts has changed.
- **Result:** once the first finger is lifted, every move of the other is a step of its own. `cancelStep` leaves changes to the crop, and files that joined, in place without a step for undo.
- **Evidence:** in Chrome, two drags, with four moves after the first was lifted, took 5 undos. In the editor by itself, a cancelled step with a crop, and one with a new file, both left `canUndo` false and `hasUnsavedEdits` true.
- **Fix:** ignore a second drag while a step is in progress, and let `cancelStep` record whatever it doesn't take back.

### 7. No test notices when an export isn't turned, flipped or fitted

**Medium** · Seen · `src/media/export/webcodecs.ts:71` and `:126`, `src/media/export/index.ts:29`, `src/media/export/join.ts:109`

- **When:** somebody breaks one of these rules by mistake.
- **Result:** exports would be wrong, and all tests pass.
- **Evidence:** each was broken by itself in a copy of the project, and all unit tests still passed. The browser tests that export with edits, or use FFmpeg, ran with the rules of the first table broken together, and passed too. For the turn and the flip, both were gone.

  | Rule | Where |
  | --- | --- |
  | The picture is turned and flipped, for one range | `exportWithWebCodecs` |
  | The same, frame by frame | `frameEncoder` |
  | Turned or flipped pictures are redrawn | `needsRedraw` |
  | A file that is left after the first was removed is fitted inside the frame | `runnerFor` |
  | Files of another shape get black bars | `frameReader` in `join.ts` |
  | The centre of 5.1 sound goes to both sides | `speakers` in `retime.ts` |
  | A turn to the left, in the command | `videoFilters` |
  | Odd frame sizes survive padding, in the command | `fitFilters` |
  | One thread for more than 12 inputs | `threadCount` |

  Three more were only tried with the unit tests: **Reduce noise** stays after undo, and after reset, and `cancelStep` leaves the parts alone when files have changed.
- **Fix:** one browser test that exports a turned, flipped and cropped clip, as one range and joined, and checks the colours of the corners. The rest can be unit tests.

## Earlier findings

All four from [the audit of copying](2026-12-29-copying.md) are fixed (#11, #13, #14 and #15).

## Looked at and fine

- **The same edit from every engine.** Nine edits were exported with WebCodecs, the FFmpeg fallback and the command: turns and flips with crops and typed sizes, odd crops, turned files, pixels that aren't square, two files in a changed order, a new frame rate, and a frame from a file that was removed. Sizes and numbers of frames were equal, and the pictures matched.
- **Preview.** Read: it applies the edits in the same order.
- **Files that start late, and MPEG-TS.** Trimmed and joined, they have the same length and gap at the start with every engine. The command then has negative times, which FFmpeg accepts.
- **Sound that runs on after the picture, and joining a still.** Right with every engine, though the still here had several frames.
- **Fields of `Edit`.** Each is handled on purpose in `sameEdits`, `#travel`, `reset` and `#recipeOf`.
- **Saving.** Edits made and files that join during an export are treated as the README says.
- **Release.** Read: frames, sound and FFmpeg are let go when an export fails or is cancelled.

## Not checked

- Firefox, Safari and phones, FFmpeg on Windows, and computers where Chrome encodes with the graphics card.
- HDR videos, and real recordings, as the clips were generated.
- Memory use with long 4K videos.
- Cancelling in the middle of each engine, which was only read.
- Four leads were dropped: negative times in commands, the frame rate of a file with a single frame, a missing test for trims that a browser test turned out to cover, and the ratio in `sameEdits`, whose loss did no harm that could be shown.
