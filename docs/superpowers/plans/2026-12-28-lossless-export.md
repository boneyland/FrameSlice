# Lossless Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A quality choice, "Original (no quality loss)", that copies the compressed video when the edits allow it, in the export and in the FFmpeg command.

**Architecture:** `copy: boolean` sits beside `quality` in the edit and the recipe, so the previous quality is never lost. A pure function decides from the recipe whether copying is possible, using codec facts read when the file opens. An async planner moves parts to key frames; the note, the summary, the command and the exporter all use its result.

**Tech Stack:** TypeScript, Mediabunny (`EncodedPacketSink`, `EncodedVideoPacketSource`, `EncodedAudioPacketSource`), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-28-lossless-export-design.md`

## Global Constraints

- Menu text: `Original (no quality loss)`. High stays the default. Original is never saved in preferences.
- No new dependencies, and no FFmpeg download for a copy.
- Work on a branch, not `main`. Commit only if the owner has agreed to commits.
- Interface text uses ’ for apostrophes, like the rest of the app.
- Browser tests run one at a time, with the sandbox off, and `CHROMIUM=/var/lib/flatpak/exports/bin/io.github.ungoogled_software.ungoogled_chromium`.

## Review Focus

- B-frames: a cut among them leaves no missing or repeated frame times. (Task 2)
- A file whose first frame isn't at 0, as MKVs often are: picture and sound stay in step. (Task 2)
- A phone video with rotation metadata plays upright after copying. (Task 2)
- Dragging a trim handle quickly: an older plan never replaces a newer one. (Task 4)
- Cancelling halfway, or a full disk: no "Saved" message, and Export works again. (Task 4)

---

### Task 1: The choice, and when it's allowed

**Files:**
- Create: `src/core/copy.ts`, `tests/copy.test.ts`
- Modify: `src/core/ffmpeg-command.ts` (types only), `src/state/editor.ts`
- Test: `tests/copy.test.ts`, `tests/editor.test.ts`

**Interfaces (produces):**
- In `ffmpeg-command.ts`: `Recipe.copy: boolean`; `type CopyFit = 'yes' | 'picture' | 'sound' | 'rotation'` (what doesn't fit); `RecipeInput.copies?: Partial<Record<Container, CopyFit>>`. Missing means `'picture'`.
- In `copy.ts`: `copyBlocker(recipe: Recipe): string | null`
- `Edit.copy: boolean`, default `false`

- [ ] **Step 1: Write failing tests.** `copyBlocker` returns, checked in this order:

| Recipe | Result |
| --- | --- |
| container `webp` | `Not available for WebP animations.` |
| more than one input | `Not available when joining files.` |
| rotated or mirrored | `Not available with a turn or flip.` |
| crop smaller than the source | `Not available with a crop.` |
| output differs from the source, beyond rounding to even | `Not available with a new size.` |
| `frameRate` set | `Not available with a new frame rate.` |
| fit `picture` | `MP4 can’t hold this file’s video as it is.` (or `WebM …`) |
| fit `sound`, sound kept | `MP4 can’t hold this file’s sound as it is.` |
| fit `sound`, `removeSound` | `null` |
| fit `rotation` | `WebM can’t store which way up this file’s video goes.` |
| untouched, or only `parts` set | `null` |

Include an untouched 853 × 481 source, which gives `null`.

Editor tests:
  - `update({ copy: true })` with no blocker keeps `quality` as it was, and `recipe.copy` is `true`.
  - Then `setCrop(...)` gives `copy === false` and the same `quality`; `undo()` leaves `copy` false.
  - `update({ copy: true })` while blocked leaves it `false`.
  - Choosing `copy` adds no undo step and doesn't set `hasUnsavedEdits`. `reset()` keeps it.

- [ ] **Step 2: Run** `npx vitest run tests/copy.test.ts tests/editor.test.ts`. Expected: the new tests fail.
- [ ] **Step 3: Implement.** Extract the body of `get recipe` into a function of a state, so that `update`, `#travel` and `addFiles` can turn `copy` off through one shared helper when `copyBlocker` gives a reason. `#travel` carries the current `copy` over, as it does `quality`.
- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: all pass.
- [ ] **Step 5: Commit**, if agreed: `lets an edit ask for the original quality`

### Task 2: Planning and copying

**Files:**
- Create: `src/media/export/copy.ts`, `tests/copy-export.test.ts`, small clips in `tests/clips/`
- Modify: `src/media/clip.ts`, `src/media/export/index.ts`

**Interfaces:**
- Consumes: `Recipe.copy`, `CopyFit`
- Produces, in `copy.ts`:
  - `type CopyPlan = { parts: Cut[]; early: number; length: number }`. Starts are key frame times, ends include the last frame's duration, and `early` is the total in seconds.
  - `planCopy(track: InputVideoTrack, parts: readonly Cut[] | null): Promise<CopyPlan>`
  - `copyFits(input: Input, track: InputVideoTrack): Promise<Partial<Record<Container, CopyFit>>>`
  - `exportCopy: RunExport`
- `Engine` gains `{ kind: 'copy' }`. `chooseEngine` returns it first when `recipe.copy`, and `runnerFor` maps it to `exportCopy`.

- [ ] **Step 1: Make the clips** with FFmpeg: 320 × 180, 25 fps, 6 s, a key frame every 2 s. `bframes.mp4` (H.264, `-bf 2`, AAC), `bframes.mkv` (the same, copied; starts at 0.023), `turned.mp4` (the same with 90° rotation metadata), `vp9.webm` (VP9 and Opus). Keep each under 100 kB.
- [ ] **Step 2: Write failing tests.** They run in Node, as copying needs no WebCodecs. Give `exportCopy` a `BufferTarget`, then read the result back with Mediabunny.
  - `planCopy` with `bframes.mp4` and 3.5–5: start `2`, `early` `1.5`. A start of exactly `2` gives `early` `0`.
  - Parts `null`: the whole file, `early` `0`.
  - Parts 4.1–5 then 0.3–1.5, from both `bframes` files: sorted video times are one frame (0.04 s ± 1 ms) apart throughout, starting at 0. Sound ends within 0.03 s of the picture.
  - Every copied packet's bytes equal those in the source.
  - `turned.mp4`: the result's `getRotation()` equals the source's.
  - `removeSound`: no sound track.
  - `copyFits`: `bframes.mp4` gives `{ mp4: 'yes', webm: 'picture' }`, and `vp9.webm` gives `webm: 'yes'`.
  - An already aborted signal rejects.
- [ ] **Step 3: Run** `npx vitest run tests/copy-export.test.ts`. Expected: FAIL, no such module.
- [ ] **Step 4: Implement.** The parts the tests don't settle:
  - Start: `getKeyPacket(start, { verifyKeyPackets: true })`, else the first key packet. Skip packets timed before it.
  - End: walk in decode order from the key frame at or before `end`, with `metadataOnly`. The last packet to keep is the last one timed before `end`. Then keep extending while a later packet, up to 32 on, is timed before the highest time kept so far, or B-frames go missing.
  - Sound: keep packets whose midpoint lies in the planned part. Shift by the same amount as the picture, and never below 0.
  - Add whichever of picture and sound is behind, so that streaming to disk needn't hold much back. Pass each track's decoder config with its packets, plus rotation, flip and `canBeTransparent`.
  - `copyFits` compares codecs with `outputFormat(container, false)`'s supported lists. Video with transparency doesn't fit MP4. Metadata tags are treated as in `exportFrames`.
  - Progress is output time over `length`. On an error, cancel the output as `join.ts` does.
- [ ] **Step 5: Run** `npm test && npm run typecheck`. Expected: all pass.
- [ ] **Step 6: Commit**, if agreed: `copies video without encoding it`

### Task 3: The FFmpeg command

**Files:**
- Modify: `src/core/ffmpeg-command.ts`
- Test: `tests/ffmpeg-command.test.ts`

**Interfaces:**
- Consumes: `Recipe.copy`. The caller has already replaced `recipe.parts` with `CopyPlan.parts`.
- Produces: `ffmpegArgs` and `ffmpegCommand` handle `copy: true`, with unchanged signatures.

- [ ] **Step 1: Write failing tests** for the exact commands:
  - Whole file: `ffmpeg -i a.mp4 -map 0:v:0 -map '0:a:0?' -c copy -movflags +faststart b.mp4`
  - One part, 2–5: the same, with `-ss 2 -t 3` before `-i`.
  - `removeSound`: no `-map '0:a:0?'`.
  - A start of `4.0234` gives `-ss 4.024`. Rounding down would land on the key frame before.
  - Several parts: `-f concat -safe 0 -protocol_whitelist file,data -i data:text/plain;base64,…`. Decoded, for a file called `it's é.mp4`:

```
ffconcat version 1.0
file 'file:it'\''s é.mp4'
inpoint 4
outpoint 5.6
duration 1.6
file 'file:it'\''s é.mp4'
inpoint 0
outpoint 1.6
duration 1.6
```

- [ ] **Step 2: Run** `npx vitest run tests/ffmpeg-command.test.ts`. Expected: the new tests fail.
- [ ] **Step 3: Implement.** Starts round up to 3 decimals. Encode the list as UTF-8 before base64, as `btoa` alone fails on `é`. The `data:` address needs quoting for its `;`.
- [ ] **Step 4: Run the tests**, then run the one-part and several-part commands for `bframes.mp4` and `it's é.mp4` with the installed FFmpeg. Expected: both files play. Several parts may give timestamp warnings at the join, as the spec says.
- [ ] **Step 5: Commit**, if agreed: `makes the FFmpeg command copy too`

### Task 4: The interface

**Files:**
- Modify: `index.html`, `src/ui/inspector.ts`, `src/ui/export-panel.ts`, `src/ui/command-panel.ts`, `src/main.ts`, `src/core/labels.ts`, `README.md`
- Create: `src/ui/copy-plan.ts`, `tests/browser/original-quality.pw.ts`
- Test: also `tests/labels.test.ts`

**Interfaces:**
- Consumes: `copyBlocker`, `planCopy`, `CopyPlan`
- Produces:
  - `watchCopyPlan(clips, editor, signal, show: (plan: CopyPlan | null) => void)` in `copy-plan.ts`. Shows `null` at once when not copying or while a new plan is being made. Waits 150 ms after the last change, and drops outdated plans.
  - `earlyLabel(early: number, parts: number): string` in `labels.ts`

- [ ] **Step 1: Write failing tests.**
  - `earlyLabel(1.8, 1)` is `Starts 1.8 s early, at the nearest key frame.`; `earlyLabel(3.2, 2)` is `Parts start at the nearest key frames, which adds 3.2 s.`; under 0.05 it is empty.
  - Browser, with `a.webm`, whose only key frame is at 0, and WebM as the format:
    - Choose Original, export: `Saved` appears, and `VideoEncoder` was never constructed.
    - Trim the start to 1 s: `#quality-note` says `Starts 1.0 s early, at the nearest key frame.`, and `#summary` shows the longer length.
    - Crop: the menu is back on High, the option is disabled, and the note reads `Not available with a crop. Quality is back to High.`
    - MP4 as the format: the option is disabled, with a reason, if the file's codec doesn't fit.
    - The command contains `-c copy`, and `#command-note` changes. **Copy** is disabled until the plan is ready.
    - Change the trim twice in a row: only the second plan is shown.
    - Cancel during a copy (hold its first packet back): `Export cancelled.`, and Export is enabled again.
    - Make the destination fail: an error is shown, not `Saved`.
- [ ] **Step 2: Run** `npx vitest run tests/labels.test.ts` and `npm run test:browser -- original-quality`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The menu's value is `original` when `copy` is on, and otherwise `quality`. Choosing another quality sets `copy: false`. `Original` goes last in the menu.
  - `<p id="quality-note" class="note" role="status" hidden>` goes below the menu. It shows, in this order: the reason, followed by `Quality is back to High.` (or whichever) if `copy` was just turned off by an edit; then `earlyLabel`.
  - The engine note is empty for a copy, and its key includes `copy`.
  - `#command-note` for a copy: `Copies the video without compressing it again, like Export. Run it in the folder that holds the video.` For several parts, add: `Joins may stutter for a frame.`
- [ ] **Step 4: README.** Replace the "Every export re-encodes" limit with when Original is available and that its cuts start on key frames. Add copying to "How exporting works", and to the Structure list if needed.
- [ ] **Step 5: Run** `npm test && npm run build && npm run test:browser`. Expected: all pass.
- [ ] **Step 6: Look at it** in the browser at 1280 × 900 and at phone size: the note wraps, and nothing overlaps.
- [ ] **Step 7: Commit**, if agreed: `offers the original quality when nothing needs encoding`
