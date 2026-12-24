# Appearance Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Done on 2026-12-24, on the branch `appearance-redesign`. What differs from this plan is under "After building" in the spec, and what is left over is in the [backlog](../../backlog.md).

**Goal:** Rebuild the app's appearance around the picture, with amber marking only the footage that is kept.

**Architecture:** The markup is regrouped (one bar, a notices row, a two-part panel) and the styles are rewritten around new colour tokens. A new `layout.css` owns the editor grid, the bar and both small-screen layouts. Editor logic doesn't change. New wording and shape rules are pure functions in `src/core`, with unit tests; everything visual is checked in a real browser.

**Tech Stack:** TypeScript 7, Vite 8, Vitest 5, plain CSS. No framework.

**Spec:** `docs/superpowers/specs/2026-12-24-appearance-design.md`. Read it in full before any task: it holds the reasons, the rules and the reference pictures.

## Global Constraints

- No new dependencies. Everything works offline.
- Keep every existing element id, label, role, shortcut and tooltip, except the wording changes named in a task.
- Tokens: ground `#141414`, panel `#222222`, control `#333333` (hover `#404040`), pressed `#555555` (hover `#5E5E5E`) with edge `#B0B0B0`, divider `#3A3A3A`, field edge `#7A7A7A`, text `#EDEDED`, muted `#B0B0B0`, keep `#F4B63F`, dark edge black at 65%, error `#FF9385`. Primary button `#EDEDED` with text `#141414`, hover `#FFFFFF`.
- Amber only on the crop frame, kept parts, their handles and numbers, the start frame and the drop frame. Never on buttons, pressed states, focus or checkboxes.
- Amber on footage always has a dark edge.
- Greys have equal red, green and blue.
- Fields and menus use 16 px text under `(pointer: coarse)`.
- Export never moves while a message appears, and Cancel never appears in Export's place.
- Exporting never dims the picture or the track.
- Visual order equals DOM order. No CSS `order`.
- Live regions are never `display: none`. Collapse them when empty.
- Controls: 32 px tall with a mouse, 44 px under `(pointer: coarse)`; Export 42 px and 44 px. Corners 4 px.
- `MARGIN` in `src/ui/zoom.ts` stays 19 and matches the side padding of `#track-scroll`. The stage's padding stays equal on opposite sides.
- Match the code's style: British spelling, short comments that give reasons, 120-column TypeScript.
- Commit messages are lower case and describe the effect, as in `git log`. End each with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- The prototype was throwaway and may be gone. Work from the spec and its pictures.

## Review Focus

1. **Clips over an hour:** `1:02:03.45` must be readable in the clock, Start, End and chips without overlap. Tested in Tasks 6 and 7.
2. **Many parts (12):** chips stay equally wide, so dragging still swaps parts cleanly, and the picture stays larger than the chip list. Tested in Task 7.
3. **A tiny crop (16 × 16):** the box can still be moved from its middle, and the size tag stays inside the picture. Tested in Tasks 5 and 9.
4. **Short landscape windows (863 × 286, the owner's phone):** the picture, the whole track and Export are visible together. Tested in Task 10.
5. **Wider system fonts or enlarged text:** the bar and transport wrap or shorten the file name, and never overlap. Tested in Tasks 2 and 6.
6. **Long messages:** a four-line export error and a 90-character rejected file name never cover a control. Tested in Tasks 2 and 4.

## Files

| File | Responsibility |
| --- | --- |
| `index.html` | Regrouped markup |
| `src/styles/base.css` | Tokens, buttons, fields, focus, start screen, drop frame |
| `src/styles/layout.css` (new, imported last) | Editor grid, bar, notices, locked state, narrow layout, touch sizes |
| `src/styles/landscape.css` (new, imported after `layout.css`) | The short layout |
| `src/core/layout.ts` (new) | `layoutFor`: which layout a window gets |
| `src/ui/layout.ts` (new) | Applies the layout, moves the trim controls, runs the tabs |
| `src/styles/stage.css` | Crop frame, handles, size tag, result |
| `src/styles/timeline.css` | Transport, track, parts, play order |
| `src/styles/settings.css` | Panel rows, ratios, command, export bar |
| `src/core/labels.ts` (new) | `resultSummary`, `cropTag` |
| `src/core/ratios.ts` | Adds `ratioShape` |
| `src/ui/locked.ts` (new) | The one locked state for exporting and opening |
| `src/ui/notices.ts` (new) | Opening and adding messages, and Dismiss |
| `tests/labels.test.ts`, `tests/layout.test.ts` (new), `tests/geometry.test.ts` | Unit tests |

## The browser check

Vitest runs without a DOM, so each visual task is checked by a script kept **outside the repo**, at `$CHECK/ui-check.mjs`, where `CHECK` is a `check` folder in the current session's scratchpad. Task 1 creates it, and later tasks each add a group. If a later session can't find it, recreate it from Task 1 and the groups of the finished tasks. Run one group at a time with `node $CHECK/ui-check.mjs <group>`. It prints a line per assertion and exits 1 if any fails. It needs the Bash sandbox off, because the flatpak browser can't start inside it.

"Overlap" below means the rectangles of two visible controls or texts intersect. "Clean" means nothing overlaps in `header`, `#notices`, `.transport`, `#sequence` or `#export-bar`, and `document.documentElement.scrollWidth <= innerWidth`.

---

### Task 1: Browser check and new controls

**Files:**
- Create: `$CHECK/ui-check.mjs` (not committed), `src/styles/layout.css`
- Modify: `src/styles/base.css`, `src/styles/settings.css`, `src/styles/stage.css`, `src/styles/timeline.css`, `src/main.ts` (imports), `index.html` (`theme-color`), `public/icon.svg`, `public/manifest.webmanifest`

**Interfaces:**
- Produces, in the check script: `open({ width, height, touch })` (an open page), `load(page, ...clips)`, `parts(page, count)` (splits into that many parts), `clean(page)`, `ok(name, condition, detail)`, `shot(page, name)`, and a `groups` object of async functions.
- Produces, in CSS: `--ground --panel --control --control-hover --pressed --pressed-hover --line --edge --text --muted --keep --dark-edge --error --radius --tap`. `--tap` is 32px, and 44px under `(pointer: coarse)`. `--accent` and `--on-accent` are gone.

- [x] **Step 1: Commit the spec and this plan** on the working branch, naming only `docs/superpowers`.

- [x] **Step 2: Write the check script.** It starts `node_modules/.bin/vite --port 5391 --strictPort` in its own process group, launches one Chromium through Playwright, runs the named group, and always closes both. Details that matter:
  - Playwright comes with `@playwright/test`. The browser is the one that the `CHROMIUM` variable points to, as in the README.
  - Every 500 ms it reads `MemAvailable` from `/proc/meminfo`, and stops everything under 2000 MB.
  - Set `window.showSaveFilePicker = undefined` before loading a clip, or exports wait for a dialog.
  - Each group finishes within a minute.
  - Clips, made once with FFmpeg and `libvpx -deadline realtime -cpu-used 8 -pix_fmt yuv420p`: `wide.webm` (1280 × 720, 24 s, with sound), `tall.webm` (720 × 1280, 9 s, pale, silent, file name of 60 characters), `hour.webm` (320 × 180, 3725 s at 1 fps), and `broken.webm` (the text "not a video", 90-character name).

- [x] **Step 3: Add group `controls`**, at 1440 × 900 with `wide.webm`, using computed styles:

```js
ok('body is ground', bg('body') === 'rgb(20, 20, 20)');
ok('panel is neutral', bg('aside') === 'rgb(34, 34, 34)' && bg('#timeline') === 'rgb(34, 34, 34)');
ok('export is light', bg('#export') === 'rgb(237, 237, 237)');
ok('pressed is grey with an edge', bg('#view-edit') === 'rgb(85, 85, 85)' && border('#view-edit') === 'rgb(176, 176, 176)');
ok('pressed stays pressed on hover', hovered('#view-edit') === 'rgb(94, 94, 94)');
ok('fields are wells', bg('#crop-x') === 'rgb(20, 20, 20)' && border('#crop-x') === 'rgb(122, 122, 122)');
ok('controls are 32px', height('#view-edit') === 32 && height('#size-preset') === 32);
ok('focus is white', outlineAfterTab === 'rgb(255, 255, 255)');
```

- [x] **Step 4: Run it.** `node $CHECK/ui-check.mjs controls`. Expected: it exits 1, with the colour, hover, field and focus lines failing.

- [x] **Step 5: Implement.** Replace the tokens and restyle buttons, fields, checkboxes (`accent-color: var(--muted)`) and focus (2 px white, 2 px offset). An active custom ratio gets a white edge, not amber. Move the editor grid, header and `.file` rules, with their media query, from `base.css` to `layout.css` unchanged. Change `#121315` to `#141414` in `index.html` and the manifest, and `#1b1d21` to `#222222` in the icon. The tints over footage are blue too: `rgb(10 11 12 / …)` in `stage.css` becomes `rgb(10 10 10 / …)`, and `rgb(18 19 21 / …)`, twice in `timeline.css`, becomes `rgb(20 20 20 / …)`.

- [x] **Step 6: Verify.** The `controls` group passes, `npm run build` passes, and `grep -rniE "accent\)|#(121315|1b1d20|282b2f|33373c|303338|a3a8af|eceef0|ffc75c|221804)|rgb\((18 19 21|10 11 12)" src/styles` finds nothing.

- [x] **Step 7: Commit** "makes the interface greys neutral and keeps amber for kept footage".

---

### Task 2: One bar, notices and one locked state

**Files:**
- Create: `src/ui/locked.ts`, `src/ui/notices.ts`
- Modify: `index.html`, `src/main.ts`, `src/ui/export-panel.ts`, `src/styles/layout.css`, `src/styles/stage.css` (toolbar rules move out)

**Interfaces:**
- Produces: `setLocked(on: boolean): void` in `locked.ts`. Sets `inert` on `edit-tools`, `workspace`, `settings`, `open-another` and `add-videos`.
- Produces: `notify(id: 'open-status' | 'add-status', text: string, tone?: 'info' | 'error'): void` in `notices.ts`.
- Produces: `#edit-tools` (undo, redo, view switch), `#notices`, `#dismiss-notice`.

- [x] **Step 1: Add group `bar`.**
  - At 1440 × 900: header is 48 px tall, `.toolbar` doesn't exist, `#frame` is at least 1100 px wide.
  - At 1280 × 720 and 900 × 700 with `tall.webm`: clean, `#file-info` isn't cut off (`scrollWidth <= clientWidth`), and `#view-result` can be clicked.
  - The same with `:root { font-size: 17px }` injected: clean.
  - Empty `#notices` is 0 px tall and its computed `display` isn't `none`.
  - After adding `broken.webm`: the error shows in `#notices`, clean, and `#dismiss-notice` is visible. Clicking it empties the row, which returns to 0 px.
  - After adding a second good clip: no Dismiss button.
  - With `setLocked` on (start an export): undo, view switch, Add and Open are inert, and `#frame` and `#track` have an effective opacity of 1.
  - While another file opens: the same, and `#export-bar` is inert and at half opacity. To hold it in that state, make the `src` setter of `HTMLMediaElement.prototype` do nothing. After `#cancel-open`, everything is back.

- [x] **Step 2: Run it** and see it fail.

- [x] **Step 3: Regroup the markup.** Header children, in order: `.file` (name and info only), `#edit-tools`, `.open-buttons` (Add videos, Open another). `#notices` follows the header and holds `#open-status`, `#cancel-open`, `#add-status` and `<button id="dismiss-notice" type="button" hidden>Dismiss</button>`. "Preview result" becomes "Preview". Undo, redo, Add and Open have no fill until hovered.

- [x] **Step 4: Lay out the bar.** Three columns, `minmax(0, 1fr) auto minmax(0, 1fr)`; up to 1000 px wide, `minmax(0, 1fr) auto auto`. Only the file name may shrink. The stage loses the toolbar row and has 18 px padding.

- [x] **Step 5: Implement `notify`.** It sets text and tone, shows Dismiss while either message is an error, and scrolls an error into view if it's off screen. Dismiss clears both error messages. Replace every direct write to these two elements in `main.ts`, including `reportBroken`. On the start screen, opening messages still go to `#message`.

- [x] **Step 6: Use `setLocked`** in `export-panel.ts` in place of its `locked` list, and in `main.ts` for opening, where `#export-bar` and `#cancel-open` are still handled beside it. Style the locked state: `#edit-tools`, `.open-buttons`, `#settings`, `.transport`, `#sequence` and `#export-bar[inert]` at half opacity. Only opening makes the export bar inert, so Cancel stays at full strength during an export. The picture and track aren't dimmed. Hide the crop and trim handles, and give the selected part 4 px amber ends.

- [x] **Step 7: Verify.** `bar` and `controls` pass, then `npm run build`. Check by hand that Ctrl+Z does nothing during an export.

- [x] **Step 8: Commit** "puts the toolbar and header in one bar, and messages in their own row".

---

### Task 3: Settings in two groups

**Files:**
- Modify: `index.html`, `src/core/ratios.ts`, `src/ui/inspector.ts`, `src/ui/subtitles-panel.ts`, `src/ui/command-panel.ts`, `src/styles/settings.css`
- Test: `tests/geometry.test.ts`

**Interfaces:**
- Produces: `ratioShape(key: RatioKey, picture: Size, longest: number): Size` in `ratios.ts`. The size of the outline, with its longer side `longest`. Free gives a square.

- [x] **Step 1: Write the failing test.**

```ts
describe('ratio outlines', () => {
  const picture = { width: 1080, height: 1920 };
  it('draws the shape with its longer side at the given length', () => {
    expect(ratioShape('16:9', picture, 16)).toEqual({ width: 16, height: 9 });
    expect(ratioShape('9:16', picture, 16)).toEqual({ width: 9, height: 16 });
    expect(ratioShape('1:1', picture, 13)).toEqual({ width: 13, height: 13 });
  });
  it('takes the shape of the picture for the original, and a square for free', () => {
    expect(ratioShape('original', picture, 16)).toEqual({ width: 9, height: 16 });
    expect(ratioShape('free', picture, 13)).toEqual({ width: 13, height: 13 });
  });
});
```

- [x] **Step 2: Run** `npx vitest run tests/geometry.test.ts`. Expected: FAIL, `ratioShape` isn't exported.

- [x] **Step 3: Implement `ratioShape`** and run the test again. Expected: PASS.

- [x] **Step 4: Add group `panel`**, at 1440 × 900 with `wide.webm`.
  - `.scroller` content is at most 830 px tall (1450 before).
  - The `h2` texts in `#settings` are exactly "Crop" and "Output".
  - Each ratio button contains one `[aria-hidden="true"]` outline, and its text is unchanged. After rotating, the outline of Original is taller than wide.
  - "Original" has at least 4 px of space inside its button at each side.
  - Within the Output group, `getByLabel` with `exact: true` finds `#size-width` as "Width", `#size-height` as "Height" and `#quality` as "Picture quality". Without that scope it also finds the crop fields.
  - The first frame rate option reads "Original (30 fps)", and isn't cut off.
  - `#reset` comes after `#subtitles-status` in the document.
  - With WebP chosen, `#engine-note` is at least 260 px wide.
  - `#command` is hidden at first. `#copy-command` is visible and copies without opening it. With `navigator.clipboard.writeText` made to reject, the click opens the disclosure and selects the text.

- [x] **Step 5: Run it** and see it fail.

- [x] **Step 6: Regroup the markup.** Two `h2`s, "Crop" and "Output", with a divider between the groups. The other headings become `h3` row labels: "Rotate, flip", "Size", "Frame rate", "Format", "Quality", "Sound", "Subtitles". Rows are a 78 px label column and a control column. Notes, errors and `#subtitles-found` span both. Width and Height under Size show "W" and "H", with `aria-label`s "Width" and "Height".
  The command becomes `#command-section` holding a `<details id="command-details">` with `<summary>FFmpeg command</summary>`, and `#copy-command` beside it, not inside the summary. `#command` gets `aria-label="FFmpeg command"`.

- [x] **Step 7: Update the scripts.** Outlines at 13 px, set on every update from `editor.picture`; Free dashed. "Keep original (…)" becomes "Original (…)", and "Keep originals" becomes "Originals". The subtitles intro becomes "Saves them as an .srt file that matches your cut. Downloads about 35 MB the first time." The copy fallback opens `#command-details` before selecting.

- [x] **Step 8: Verify.** `panel` passes, then `npm test` and `npm run build`.

- [x] **Step 9: Commit** "groups the settings into crop and output, and draws the ratios' shapes".

---

### Task 4: Export bar

**Files:**
- Create: `src/core/labels.ts`, `tests/labels.test.ts`
- Modify: `index.html`, `src/ui/export-panel.ts`, `src/styles/settings.css`

**Interfaces:**
- Produces: `resultSummary(output: Size, length: number): string` and `cropTag(crop: Rect, change: 'move' | 'resize'): string` in `labels.ts`. Task 5 uses `cropTag`.
- Produces: `#summary`.

- [x] **Step 1: Write the failing test.**

```ts
it('sums up the result', () => {
  expect(resultSummary({ width: 720, height: 720 }, 24)).toBe('720 × 720, 0:24.00');
  expect(resultSummary({ width: 1920, height: 1080 }, 3723.45)).toBe('1920 × 1080, 1:02:03.45');
});
it('describes the crop while it changes', () => {
  const crop = { x: 280, y: 0, width: 720, height: 540 };
  expect(cropTag(crop, 'resize')).toBe('720 × 540');
  expect(cropTag(crop, 'move')).toBe('280, 0');
});
```

- [x] **Step 2: Run** `npx vitest run tests/labels.test.ts`. Expected: FAIL. Implement both functions, using `formatTime`. Expected: PASS.

- [x] **Step 3: Add group `export`**, at 1440 × 900.
  - `#summary` reads "1280 × 720, 0:24.00", then "720 × 720, 0:24.00" after choosing 1:1. It changes when a part is removed.
  - Record the top of `#export`. Put a four-line error in `#export-status`: the top is unchanged and the bar is clean.
  - While exporting: the centre of `#progress` is within 2 px of where Export's centre was. `#cancel` covers the place of `#save-frame`, not Export's. The progress bar is 8 px tall.
  - After saving, the message starts with "Saved". Selecting another part and moving the playhead keep it. Choosing WebP clears it. Splitting a part keeps it, as the result is the same.
  - An export that is cancelled says "Export cancelled."

- [x] **Step 4: Run it** and see it fail.

- [x] **Step 5: Implement.** The order in `#export-bar` is `#export-status`, `#summary`, `#export`, `#save-frame`, `#export-running`. An empty status collapses without `display: none`. The summary uses `editor.output` and `totalLength(parts)`. The message is cleared when `JSON.stringify(editor.recipe)` differs from what it was when the message was shown, and never during an export. That one comparison ignores selection and covers format and quality.

- [x] **Step 6: Verify.** `export` passes, then `npm test` and `npm run build`.

- [x] **Step 7: Commit** "shows the result's size and length beside export, which no longer moves".

---

### Task 5: Crop frame and size tag

**Files:**
- Modify: `index.html` (`<span id="crop-tag" aria-hidden="true" hidden></span>` inside `#frame`, after `#crop-box`), `src/ui/crop-box.ts`, `src/styles/stage.css`

**Interfaces:**
- Consumes: `cropTag` from Task 4.

- [x] **Step 1: Add group `crop`**, at 1280 × 720 with `tall.webm`, which is pale.
  - The frame's border is 2 px `rgb(244, 182, 63)`, with dark edges inside and out. Handles have a dark edge.
  - With keyboard focus on the box, its outline is white.
  - Dragging the lower right corner shows a tag matching `/^\d+ × \d+$/`, and the tag is hidden after release.
  - Dragging the middle shows `/^\d+, \d+$/`. Holding an arrow key does the same, and releasing it hides the tag.
  - With the crop set to 16 × 16 at 0, 0, and then in the lower right corner, the tag's rectangle stays inside `#frame` during an arrow key press.

- [x] **Step 2: Run it** and see it fail.

- [x] **Step 3: Implement.** The tag sits inside the lower edge of the box, centred, 14 px up, and is clamped in pixels to the frame. It is ground grey at 88% with tabular numerals, and ignores the pointer. The dark edges are 1 px box shadows inside and out.

- [x] **Step 4: Verify.** `crop` passes, then `npm run build`.

- [x] **Step 5: Commit** "makes the crop frame visible on pale footage and shows its size while it changes".

---

### Task 6: Transport and track

**Files:**
- Modify: `index.html`, `src/styles/timeline.css`, `src/ui/film.ts`

**Interfaces:**
- Produces: `.pair` (a field with its button), `.zoom` (the zoom group). Task 9 lays these out on phones.

- [x] **Step 1: Add group `track`.**
  - At 1280 × 720: `.transport` is one row (40 px tall) and clean. `.length` isn't shown. At 1440 × 900 it is, to the left of `#zoom-out`.
  - At 900 × 700 it has two rows, with Start and End on the first.
  - With `hour.webm` and End at its end: `#trim-end-time` shows `1:02:05.00` with `scrollWidth <= clientWidth`, and clean at 1280 and 900.
  - With `:root { font-size: 17px }` at 1280 × 720: clean.
  - `#track` is 64 px tall. With four parts, all four `.kept` have amber top borders: 2 px, and 4 px on the selected one. Touching parts have at least 1 px of ground between them.
  - With `wide.webm` and `tall.webm` joined, each name starts at least 18 px into its strip. After zooming in twice and scrolling to the middle of the first file, its name's left edge is within 30 px of the left of `#track-scroll`. The stills still fill the whole width of each strip.

- [x] **Step 2: Run it** and see it fail.

- [x] **Step 3: Implement the transport.** Wrap each label, field and mark button in a `.pair`. Move `.length` into the zoom group, before `#zoom-out`, and show it from a container width of 1050 px (`#timeline` is an inline-size container). Clock 18 px. Fields 10.5ch wide with 6 px padding. Split, Add part and Remove part are filled, and the zoom buttons aren't. The timeline's side padding is 19 px.

- [x] **Step 4: Implement the track.** `.kept` as above, with square corners. In `film.ts`, tiles assume a 56 px track: replace that number with a named `TRACK_HEIGHT = 64`. For names that stay in view when zoomed, the strips and film need `overflow: clip`, as `hidden` stops `position: sticky` from working. The name can't stay a `::after` of `.strip`: once sticky it would be a flex item, and take width from the stills. In `film.ts`, give each strip an absolutely positioned layer over its whole area, ignoring the pointer, that holds the sticky name. Keep it above the stills and tiles, which are appended later, and hide it with a single file.

- [x] **Step 5: Verify.** `track` passes, and so does `npm run build`. Drag a part, a trim handle and the playhead by hand while zoomed in.

- [x] **Step 6: Commit** "marks every kept part in amber and fits the transport on one row".

---

### Task 7: Play order

**Files:**
- Modify: `index.html`, `src/ui/sequence.ts`, `src/ui/timeline.ts` (passes `clips`), `src/styles/timeline.css`

**Interfaces:**
- Changes: `mountSequence(clips: ReadonlyMap<SourceInfo, Clip>, editor, player, stills, signal)`.

- [x] **Step 1: Add group `order`.**
  - At 1280 × 720 with four parts: chips are 36 px tall, with the thumbnail beside the text. The text has no "·". The selected chip is `rgb(85, 85, 85)`.
  - At 1280 × 720 with four parts, `#frame` is at least 768 × 432. This needs the smaller chips, so it can't pass before this task.
  - Tabbing at 1280 × 720 with four parts follows the screen: bar, crop box, transport, track, play order, panel, Export. Within each, it goes row by row, left to right.
  - With 12 parts, all chips are equally wide, at most two rows show, the list scrolls, and `#frame` is taller than `#sequence`.
  - Dragging chip 1 onto chip 3 moves that part to third place, and one undo restores the order. With 12 parts of which one is over ten minutes (`hour.webm`), moving it from ninth to tenth place leaves every chip's width unchanged.
  - With `hour.webm` split at 0:30, the second chip reads "2  1:01:35.00" and isn't cut off.
  - `#move-earlier` has the accessible name "Move earlier" and an icon, and is beside the "Play order" label.
  - With two files joined, the second chip's `title` is its file name, and its `aria-label` is `Part 2, 0:09.00 long, from <file name>`. With one file there is no `title`, and the label is unchanged.

- [x] **Step 2: Run it** and see it fail.

- [x] **Step 3: Implement.** Reordering relies on equal widths, as chips change places under the pointer. Put the number and the length in spans of their own. On `#part-list`, set `--digits` to the number of digits in the part count and `--time` to the longest length's characters, and give the spans those widths in `ch`. One width for the whole label would change as a long part moves from ninth to tenth place. Thumbnails keep their 64 × 36 canvas, shown at 50 × 28. The list is capped at two rows.

- [x] **Step 4: Verify.** `order` passes, then `npm test` and `npm run build`.

- [x] **Step 5: Commit** "makes the play order more compact and names the files in it".

---

### Task 8: Start screen and drop frame

**Files:**
- Modify: `index.html`, `src/styles/base.css`

- [x] **Step 1: Add group `start`.**
  - At 1440 × 900 `#drop-frame` is 960 px wide and 16:9 to within 1%, filled `rgb(34, 34, 34)`, with a 2 px amber line. It contains the heading, text, `#open` and `#message`.
  - With `body.dropping` its line is 6 px, and there is no second frame around the window.
  - At 390 × 844, 844 × 390 and 863 × 286 with touch, the frame fits the window without scrolling, and the visible text starts "Choose one". With a mouse it starts "Drop one here".
  - After opening `broken.webm`, the error is inside the frame, and `#open` hasn't moved.
  - In the editor, `body.dropping` shows a solid amber frame, 4 px, around the window.

- [x] **Step 2: Run it** and see it fail.

- [x] **Step 3: Implement.** Copy: "Drop one here, or several to join them. They’re edited in your browser and never uploaded." With `(pointer: coarse)`, "Choose one, or several to join them." replaces the first sentence. The hidden version is `display: none`, so it isn't read out. Reserve room for a two-line message, so the button stays put.

- [x] **Step 4: Verify.** `start` passes, then `npm run build`.

- [x] **Step 5: Commit** "gives the start screen a frame to drop videos in".

---

### Task 9: Upright phones and touch

**Files:**
- Create: `src/core/layout.ts`, `tests/layout.test.ts`, `src/ui/layout.ts`
- Modify: `src/main.ts`, `src/styles/layout.css`, `src/styles/stage.css`, `src/styles/timeline.css`, `src/styles/settings.css`

**Interfaces:**
- Produces: `type Layout = 'wide' | 'narrow' | 'short'` and `layoutFor(width: number, height: number): Layout` in `src/core/layout.ts`.
- Produces: `mountLayout(): void` in `src/ui/layout.ts`, called once in `main.ts` before `mountFilePicker`. It sets `document.body.dataset.layout`. Task 10 adds the tabs to it.
- Styles for a layout go under `body[data-layout='…']`, not in a media query, so that a change of layout can wait. Remove the old `max-width: 860px` blocks.

- [x] **Step 1: Write the failing test, then `layoutFor`.** Run `npx vitest run tests/layout.test.ts` before and after.

```ts
it.each([
  [1440, 900, 'wide'], [861, 500, 'wide'], [860, 500, 'narrow'], [407, 783, 'narrow'], [600, 400, 'narrow'],
  [639, 300, 'narrow'], [640, 260, 'short'], [863, 286, 'short'], [1280, 499, 'short'],
] as const)('gives %i × %i the %s layout', (width, height, layout) => {
  expect(layoutFor(width, height)).toBe(layout);
});
```

- [x] **Step 2: Implement `mountLayout`.** It applies `layoutFor(innerWidth, innerHeight)` at once and on `resize`. While a text or number field or a textarea has focus it does nothing. It tries again after `focusout`, in a `setTimeout`, as focus may be going to another field.

- [x] **Step 3: Add group `narrow`**, with touch.
  - At 390 × 844 with `wide.webm`: the header is at most 110 px tall, `#frame` is about 358 × 201, and `#track` and all of `#export` are on the first screen. Clean.
  - At 407 × 783, the owner's phone: `#track` and all of `#export` are on the first screen too. Clean.
  - Scrolled to the ratios, with `tall.webm`: `#stage` is at the top of the window, `#frame` is 153 × 272, and the 1:1 button and Export are visible together.
  - Scrolled to the end: `#command-section` isn't covered by the export bar.
  - At 360 × 740 with two files joined: clean, and every chip can be scrolled into view.
  - At 600 × 400: the stage doesn't stick.
  - Tabbing from the first control goes row by row, left to right, down to `#zoom-in`. Centres within 12 px of each other vertically count as one row.
  - Tabbing through the whole page and back with Shift+Tab: no focused control is covered by the stage or the export bar, other than those inside them.
  - A rejected file while scrolled down brings its message into view.
  - At 750 × 900, type in `#crop-x`, then resize to 750 × 430: the layout stays narrow and the field keeps its focus and text. After leaving the field, the layout is short.

- [x] **Step 4: Add group `touch`**, at 390 × 844.
  - Every visible button, field, menu and chip is at least 44 px tall.
  - With `document.elementFromPoint`: 8 px inside a crop edge is that edge's handle, and 14 px inside isn't. The trim handles do the same at 8 and 12 px inside the kept part.
  - No crop or trim grab area is under 24 px across.
  - With a 16 × 16 crop, the centre of the box is `#crop-box` itself, not a handle.
  - At 1180 × 820 with touch and 12 parts, the list has at least 44 px free at its right.

- [x] **Step 5: Run both** and see them fail.

- [x] **Step 6: Implement narrow.** `#workspace` and `aside` become `display: contents`, so that the stage and export bar stick within the whole page. The stage is `36dvh` with 16 px padding, sticky at the top, above the content that scrolls beneath it. Set `scroll-padding` on the page to the height of the stage at the top and of the export bar at the bottom, so that focused controls don't end up behind them. In windows where the stage doesn't stick, leave out the top. In windows under 500 px tall it doesn't stick. The bar wraps to two rows: file, undo and redo; then the view switch, Add and Open. Start and End share a row in equal columns, and their fields shrink. Export and Save frame share a row. The locked state must dim `#edit-tools`' children if that element is `display: contents`.

- [x] **Step 7: Implement touch.** Crop corners reach outwards 22 px and inwards `min(22px, 33.3%)`. Edges reach outwards 34 px and inwards `min(10px, 33.3%)`. Trim handles reach inwards 10 px, and outwards as far as the 19 px margin allows. In the narrow layout the chip list has no height limit. On wide touch screens it keeps its limit, and 44 px of padding at the right to swipe on.

- [x] **Step 8: Verify.** Both pass. Run every earlier group again, one at a time, then `npm test` and `npm run build`.

- [x] **Step 9: Commit** "keeps the picture in view on upright phones and enlarges what can be touched".

---

### Task 10: Landscape phones

**Files:**
- Create: `src/styles/landscape.css`
- Modify: `index.html`, `src/main.ts` (import), `src/ui/layout.ts`, `src/ui/sequence.ts`

**Interfaces:**
- Consumes: `body[data-layout]` and `mountLayout` from Task 9.
- Produces: `.playback` (play and clock), `#trim-tools` (the rest of `.transport`), `#panel-tabs` with `#tab-trim`, `#tab-crop` and `#tab-output`, and `#panel-trim`, `#panel-crop` and `#panel-output` inside `#settings`. Outside the short layout the tabs are hidden and the wrappers are `display: contents`, so nothing else changes.

- [x] **Step 1: Add group `short`**, with touch.
  - `#frame` is at least 340 × 190 at 863 × 286, 354 × 199 at 863 × 294, 424 × 238 at 863 × 407, 280 × 157 at 667 × 331, 412 × 231 at 844 × 390 and 486 × 273 at 932 × 430.
  - At those sizes, 740 × 270 and 640 × 260, on each tab: clean, the page doesn't scroll in either direction, and `#frame`, all of `#track` and all of `#export` are visible. Nothing in the header is cut off.
  - At 863 × 286 the same holds with four parts, 12 parts, `hour.webm`, `tall.webm`, two files joined, a rejected file and a four-line export error. Zoomed in, `#frame` is at least 296 × 166.
  - While exporting, `#cancel` isn't where Export was. The chips are at half opacity, not a quarter.
  - A full-size crop has at least 24 px of grab area at each edge.
  - With eight parts, a real touch swipe (CDP `Input.dispatchTouchEvent`) up from the middle of chip 3 scrolls the panel, and changes neither the order nor the selection. A tap selects a chip. `#move-earlier` moves it. With a mouse, dragging still reorders.
  - `#zoom-in` is above `#sequence`.
  - Tabbing goes: left strip, crop box, play, trim handles, chosen tab, its controls, Export. Left, Right, Home and End move between tabs.
  - Type in `#trim-end-time`, then resize to 863 × 110: the field keeps its text and focus, and can be scrolled into view.
  - From 407 × 783 with focus on `#container` to 863 × 286: it keeps focus and Output is chosen. Back again with focus on `#tab-output`: focus goes to `#size-preset`, and the panels have no `role`.
  - With `:root { font-size: 20px }`: labels don't run under their fields.

- [x] **Step 2: Run it** and see it fail.

- [x] **Step 3: Wrap the markup** as under Interfaces. `#reset` goes at the end of `#panel-output`. `#command-section` stays outside `#settings`, so that exporting doesn't lock it, and shows with the Output tab.

- [x] **Step 4: Extend `mountLayout`.**
  - In the short layout, move these into `#panel-trim`, in this order: part buttons, Start and End, zoom, speed, `#sequence`. Otherwise put them back in their usual order and place. Move the elements rather than using CSS `order`, so that Tab follows the screen. Moving them keeps their listeners.
  - Moving an element drops its focus, so give it back. If the focus is inside a panel, choose that panel's tab first. If it was on a tab and the tabs are going, focus the first control of the group that was showing.
  - The tabs are a `tablist`. Set `role="tabpanel"` and `aria-labelledby` on the panels only in the short layout. Only the chosen tab is in the tab order.

- [x] **Step 5: Implement `landscape.css`.**
  - The grid is `auto minmax(0, 1fr) auto / 120px minmax(0, 1fr) clamp(240px, 34vw, 300px)`, at `100dvh`. `#workspace` is `display: contents`. The header spans the first two rows of column 1, `#notices` is above the stage in column 2, `#timeline` spans columns 1 and 2 in the last row, and `aside` spans all rows of column 3.
  - The stage has 10 px padding, and so does `#result`. Crop edges reach inwards `min(14px, 33.3%)`.
  - In the header, 2 px between rows, 12 px text, and two columns of buttons whose text may wrap. The details take two lines at most, and are hidden under 280 px tall.
  - The track is 44 px tall. `film.ts` needs no change, as its stills are cut to fit. The side margins of `#track-scroll` stay 19 px.
  - The swipe strip is 24 px tall, so `#track-scroll[data-zoomed]` has 29 px of padding at the bottom.
  - Text in `#notices` and `#export-status` is at most 60 px tall, then scrolls. Export and Save frame share a row, and their text may wrap.
  - Under 200 px tall, `aside` scrolls and `.scroller` doesn't.
  - The locked state must not dim `#sequence` a second time inside `#settings`.

- [x] **Step 6: Change the chips.** In the short layout they have `touch-action: pan-y`, a touch doesn't start a drag, and the click that follows selects.

- [x] **Step 7: Verify.** `short` passes, then `narrow`, `touch`, `track` and `order` again, then `npm test` and `npm run build`.

- [x] **Step 8: Commit** "fits the picture, track and export on one screen on landscape phones".

---

### Task 11: README and the full check

**Files:**
- Modify: `README.md`

- [x] **Step 1: Update the README.** Mention the size tag under "Custom crop ratios". Where "How exporting works" introduces the FFmpeg command, say that it's folded away at the end of the settings. Add `src/ui/locked.ts` and `src/ui/notices.ts` only if "Structure" lists files at that level. Check that every control it names still has that name.

- [x] **Step 2: Take screenshots** at 1440 × 900, 1280 × 720, 900 × 700, 390 × 844, 407 × 783, 360 × 740, 863 × 286, 863 × 407, 640 × 260, 932 × 430 and 844 × 390, in each of these states: one part, four parts, two files joined, portrait, zoomed in, a rejected file, exporting, saved, and a four-line error. Look at every one, beside the spec's pictures and rules. Fix what is wrong and add an assertion for it to its group.

- [x] **Step 3: Compare** `#frame` sizes with the table under Goals in the spec. Each is within 6 px.

- [x] **Step 4: Check Firefox** with the installed `firefox-devedition`: the groups `bar`, `track`, `narrow`, `short` and `crop`. If Playwright can't drive it, say so and ask the owner to look; don't report it as checked.

- [x] **Step 5: Ask the owner to try their phone**, in Firefox and Chrome, both ways up. Emulation can't show: whether dragging along the track near the bottom of the screen sets off the system's gestures, whether the field in use stays in view above the keyboard, and whether the 24 px swipe strip is easy to hit.

- [x] **Step 6: Run** `npm test` and `npm run build`. Expected: both pass, with the original 95 tests and the new ones.

- [x] **Step 7: Commit** "describes the new layout in the readme".
