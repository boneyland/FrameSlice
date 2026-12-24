# Appearance redesign: "Amber is what you keep"

Status: approved by the owner on 2026-12-24, with approach A. The landscape phone layout was redesigned afterwards, at the owner's request, and approved the same day.

Built on 2026-12-24, on the branch `appearance-redesign`. "After building", at the end, says how that went and what differs. Open problems are in the [backlog](../../backlog.md).

"Amber" is the app's yellow-orange accent colour, `#F4B63F`.

## Intent

Every edit in this app answers one question: which area of the picture, and which stretch of time, survives? The interface should answer it at a glance and otherwise stay out of the picture's way.

Today it works well but doesn't show that. Amber marks seven unrelated things, all controls look alike, and on small windows the controls take more room than the video.

**Audience:** someone with a clip to crop, trim or join, often once and in a hurry, on a laptop or phone.

## How this was made

Two designers (Claude and a sub-agent) critiqued the running app separately, then reviewed each other's proposals over several rounds. A third agent checked that this document can be built from. The app was judged from Chromium screenshots with two synthetic clips (1280 × 720, and a pale 720 × 1280), at window sizes from 360 × 740 to 1440 × 900. The proposal was built as a throwaway copy outside the repo and measured the same way. It wasn't tested in Firefox or Safari, on a real phone, or with users.

The landscape phone layout has its own, later prototype, tried in Chromium with touch emulation at nine sizes from 640 × 260 to 932 × 430, and reviewed by another sub-agent. Its main sizes come from the owner's phone, a Redmi Note 13 Pro+: with the browser's bars showing, it leaves 863 × 286 in Firefox and 863 × 294 in Chrome, and 863 × 407 in full screen. Upright it leaves 407 × 783 and 406 × 791. Other phones will differ.

## Critique of the current app

Worst first. Sizes are CSS pixels.

1. **Phones hide the crop from its controls.** At 390 × 844 the timeline is 317 px tall, with five rows of controls above the track. The ratios start below the first screen, and picking one means scrolling the picture away. Export is off the first screen too. "Add videos" covers the video's frame rate.
2. **Controls take the picture's space.** At 1280 × 720 with two parts, the picture is 549 × 309, or 18% of the window. On a landscape phone (932 × 430) it is 107 × 60. On the owner's phone (863 × 286) **it has no size at all**: 863 px just misses the 860 px breakpoint, so the desktop layout is used and its controls take the whole height. Even at 1440 px wide, the word "Length" alone forces a second row above the track.
3. **What you will export is out of sight.** The settings are 1450 px tall in a 734 px panel at 1440 × 900. Quality, sound and subtitles are below the fold there, and at 1280 × 720 so are frame rate and format. Nothing beside "Export MP4" says how big or long the result will be.
4. **Everything has the same weight.** Buttons, menus and editable fields share one fill, only 1.19:1 against the panel. Before the first edit, seven of the visible controls are disabled.
5. **Amber means too much:** export, pressed, selected, checked, focused, crop handles and trim range. Focusing the crop box draws a second amber frame around the first.
6. **Kept parts don't look kept.** Only the selected part is amber. Other kept parts have a grey edge.
7. **Exporting dims the video** to half strength, as if it were unavailable. Then the "Saved" message pushes the Export button up by 51 px.
8. **The "neutral" greys are blue.** The stylesheet says the greys are neutral so they don't tint the video, but each has 2 to 12 more blue than red.
9. **Amber handles fade on pale footage** (1.81:1 on white), as they have no dark edge.
10. **The start screen is anonymous.** Nothing shows where to drop a file, and phones are told to drop one.
11. **Smaller faults.** Trim handles hide the start of the next part's file name. Zooming in scrolls file names away. "1 · 0:07.20" is a cryptic label.

**Keep:** direct handles on the picture and track, trim handles outside the kept footage, thirds only while the crop box is in use, the ratio grid with portrait under landscape, plain wording, tabular numerals, Export pinned in place, and dark guide edges.

The pictures here come from successive prototypes, so where they differ from the text, such as "Preview result" instead of "Preview", the text wins.

| Before | After |
| --- | --- |
| ![Current app at 1280 × 720](2026-12-24-appearance/before-1280.jpg) | ![Prototype at 1280 × 720](2026-12-24-appearance/after-1280.jpg) |

## Goals

- The picture is larger than today at every size in the table below. The one exception is a portrait clip on an upright phone, which gives up size to stay in view (see Small screens).
- Kept footage is recognisable by colour alone, in space and in time.
- The result's size and length are always visible beside Export.
- On a phone, the picture stays visible while its crop is chosen. In landscape, so do the whole track and Export.

Prototype measurements, which the build should meet within a few pixels:

| Window | Clip | Picture before | Picture after |
| --- | --- | --- | --- |
| 1440 × 900 | One part | 1042 × 586 | 1104 × 621 |
| 1280 × 720 | Several parts | 549 × 309 (two) | 773 × 435 (four) |
| 863 × 286 | One part | 0 × 0 | 345 × 194 |
| 863 × 294 | One part | 0 × 0 | 359 × 202 |
| 863 × 407 | One part | 16 × 9 | 430 × 242 |
| 932 × 430 | One part | 107 × 60 | 492 × 277 |
| 844 × 390 | One part | 290 × 163 | 417 × 235 |
| 390 × 844 | One part, landscape | 350 × 197 | 358 × 201 |
| 390 × 844 | One part, portrait | 224 × 399 | 153 × 272 |

At 1440 × 900 the settings shrink from 1450 px to about 800 px tall, so they still scroll slightly.

## Non-goals

- New editing features, a light theme, a framework, or a bundled font.
- Changes to exporting, codecs or editor logic.
- An error message for bad trim times, which are silently undone today. It's worth doing separately.

**Anti-goals:** tinting or covering the video; hiding a control without another way to reach it; losing a shortcut, label or keyboard path; decoration that carries no information.

## Constraints

- Vanilla TypeScript and CSS, with no new dependencies. It must work offline.
- Element ids are the contract between `index.html` and `src/ui`. Keep them.
- `MARGIN` in `src/ui/zoom.ts` (19 px) must keep matching the padding of `#track-scroll`.
- `src/ui/stage.ts` assumes equal padding on opposite sides of the stage.

## Approaches

| Approach | For | Against |
| --- | --- | --- |
| **A. Restructure around the picture (recommended).** One bar, a two-part panel, amber only for kept footage | Fixes every problem above and keeps the habits people have | Touches the markup, all four stylesheets and a few UI modules |
| **B. Restyle only.** New colours and spacing, same structure | Least work and risk | Leaves problems 1 to 3, the most harmful |
| **C. Floating controls over a full-window picture** | The largest picture | Panels cover the very edges being cropped |

Guided steps (crop, then trim, then export) were also rejected, because people move between crop and trim, and steps hide state.

The designers recommended A, and the owner chose it.

## Rules

These hold everywhere, and a change that breaks one is a bug.

1. **Amber means kept footage:** the crop frame, kept parts, and their handles. Its one other use is the frame that receives a dropped video. It is never used for buttons, pressed states, focus or checkboxes.
2. **Greys are neutral:** equal red, green and blue.
3. **Amber on footage has a dark edge.**
4. **Export is the only light block in the editor, and it never moves.** Messages grow upwards from it.
5. **Cancel never appears where Export was,** so a double-click can't cancel an export.
6. **Fields are dark wells with an edge. Actions are filled.** Pressed has both a lighter fill and an edge, as the fill alone is too faint.
7. **Exporting never dims the picture.**
8. **Tab order matches visual order** at every size. No CSS reordering.
9. **Touch targets are at least 44 px** with a coarse pointer: buttons, fields, menus and play-order chips. Drag handles can't always reach that at the edges of the screen; Small screens says how they behave.
10. **Live regions stay rendered.** Collapse them when empty, never `display: none`, or their first message may not be announced.

## Look

### Colour

| Role | Hex | Contrast |
| --- | --- | --- |
| Ground: window, stage, inside fields | `#141414` | |
| Panel: settings, timeline, notices | `#222222` | |
| Control fill | `#333333` | Hover `#404040` |
| Pressed fill | `#555555` | Hover `#5E5E5E`; white text 7.5:1 |
| Pressed edge | `#B0B0B0` | 7.3:1 on panel |
| Divider | `#3A3A3A` | |
| Field edge | `#7A7A7A` | 3.7:1 on panel |
| Text | `#EDEDED` | 13.6:1 on panel |
| Muted text | `#B0B0B0` | 7.3:1 on panel |
| Keep | `#F4B63F` | Always edged with black at 65% |
| Primary button | `#EDEDED`, text `#141414` | 15.7:1; hover `#FFFFFF` |
| Error text | `#FF9385` | 7.4:1 on panel |

- The focus ring is 2 px white with a 2 px gap.
- Checkboxes use `#B0B0B0` as their accent colour.
- The app icon keeps its amber crop mark on a neutral `#222222` ground. `theme-color` and any manifest colours follow the ground.

### Type

System font, as now. No download is justified for a tool with this little text. Body 14 px; notes 13 px; clock 18 px; summary line 15 px; the two panel headings are 600 weight. Monospace is only for the FFmpeg command. Times and sizes keep tabular numerals.

### Shape

4 px corners on controls. Kept parts have square corners; the trim handles round their outer corners. Controls are 32 px tall with a mouse and 44 px with a coarse pointer. Export stays 42 px (44 px coarse).

## Editor layout

```
┌───────────────────────────────────────────────────────────────────┐
│ harbour-walk.webm  1280 × 720    ↶ ↷ [Edit|Preview]    Add  Open  │ 48
├───────────────────────────────────────────────────────────────────┤
│ Notices: only when there is one                                   │
├──────────────────────────────────────────────┬────────────────────┤
│                                              │ Crop               │
│   shaded  ■━━━━━━━━━━━━━■  shaded            │ [▭ ratios, 3 × 3 ] │
│           ┃    kept     ┃                    │ Custom ratio [   ] │
│           ┃             ┃                    │ Left Top Wid. Hei. │
│           ■━━━━━━━━━━━━━■                    │ Rotate, flip ⟲⟳⇋⇵  │
│                                              ├────────────────────┤
│                                              │ Output             │
├──────────────────────────────────────────────┤ Size     [      ▾] │
│ ▶ 0:14.88 1× Start[ ]⇤ End[ ]⇥ ✂ Add Remove  │ Format   [      ▾] │
│                              Length  − Fit + │ …                  │
│ ═══1═══╪═══2═══╪═══3═══▐█████ 4 █████▌░░░░░░ ├────────────────────┤
│ Play order ← → [▣ 1 0:04.80] [▣ 2 0:04.80]   │ 720 × 720, 0:24.00 │
│                                              │ [   Export MP4   ] │
│                                              │ [Save frame as PNG]│
└──────────────────────────────────────────────┴────────────────────┘
```

(Zoom shares the transport row in a real 1280 px window.)

**Bar.** One 48 px bar replaces the header and toolbar. Left: file name, then video details. Middle: undo, redo and Edit | Preview. Right: Add videos, Open another. The file name shortens first and the details stay whole; below 1000 px the side columns stop being equal. "Preview result" becomes "Preview". Undo, redo, Add and Open have no fill until hovered.

Undo, redo and the view switch leave `#workspace`, which is made inert while exporting and while another file opens. They must still be locked at those times, in both `src/main.ts` and `src/ui/export-panel.ts`.

**Notices.** Opening and adding messages move from the bar to their own row under it, across the full width. When empty it takes no height. "Cancel opening" moves into it, beside the message it belongs to. Errors get a Dismiss button, because they now take height from the picture. Progress messages clear themselves, as today. On a phone that has been scrolled, a new error scrolls into view.

**Panel.** 300 px, in two headed groups:

- **Crop:** ratios, custom ratio, the four numbers, then "Rotate, flip".
- **Output:** Size, Frame rate, Format, Quality, Sound and Subtitles, each a row with its label at the left (78 px) and its control at the right. Size keeps its Width and Height fields, labelled W and H, and "Keep proportions".
- Notes and error messages span both columns.
- "Quality" keeps "Picture quality" as its accessible name, and W and H keep "Width" and "Height". "Keep original (30 fps)" becomes "Original (30 fps)", and "Keep originals" becomes "Originals".
- The first subtitles note becomes "Saves them as an .srt file that matches your cut. Downloads about 35 MB the first time."
- "Reset all edits" stays last, after Output. It resets everything, so it must not sit beside the word "Crop".
- The FFmpeg command folds into a disclosure, closed at first. Its Copy button sits in the heading row, outside the disclosure's `<summary>`, and copies without opening it. When the clipboard is blocked, the fallback selects the text, so it must open the disclosure first. The text and its note come after the Copy button in the document, not inside the `<details>`, so that Tab goes from top to bottom.

**Ratio buttons** show a small neutral outline of their shape (longest side 13 px) before the text. Free is dashed, and Original takes the video's shape after rotation. The outline is hidden from screen readers.

## Picture

- The crop frame is a 2 px amber line with 1 px dark edges inside and out. The handles match.
- Keyboard focus on the crop box shows as the white ring outside the amber frame.
- **Size tag.** While the box is resized, a small dark tag on the picture shows its size ("720 × 720"). While it is moved, by pointer or arrow keys, the tag shows its position ("280, 0"). It disappears on release and stays inside the picture. It is hidden from screen readers, as the box's label already changes. This isn't a new feature: the numbers exist but are far from the hand.

## Timeline

- The track grows from 56 to 64 px, and the area's side padding becomes 19 px.
- **Every kept part has amber top and bottom edges.** Unselected: 2 px. Selected: 4 px, with handles and a filled amber number. A dark gap of at least 1 px separates parts that touch.
- Split, Add part and Remove part are filled, as they are core actions. Zoom isn't, and sits at the right end.
- "Length" sits before the zoom buttons when the row has room (about 1050 px). Below that it is left out, as the summary line always shows it.
- Start and End fields fit `1:02:03.45`. Each field and its button wrap together.
- At 1280 px wide the transport is one row. Below that it wraps between groups, never inside one.
- **File names** start 20 px in, clear of a neighbour's trim handle. When zoomed in, the name of the file in view stays at the left edge.
- **Play order** chips put the thumbnail beside the number and length ("1  0:07.20", without a dot). The selected chip uses the grey pressed style. The move buttons become left and right arrow icons beside the "Play order" label, keeping their names and tooltips. With a mouse, chips show at most two rows, then scroll vertically. Chips can't be swiped, as dragging reorders them, so in the narrow layout all rows show and the page scrolls instead. The short layout has its own rule (see Small screens). On wide touch screens, the two-row list keeps a free strip at its right, at least 44 px wide, to swipe on. With several files, a chip's tooltip and accessible name include its file name.

## Exporting

![Exporting](2026-12-24-appearance/after-exporting.jpg)

From top to bottom, the export bar holds the message, the summary line, Export, and Save frame.

- The **summary** is the output size and the result's length: "720 × 720, 0:24.00". It follows every edit.
- **While exporting,** an 8 px grey progress bar is centred in Export's place, at the same height, and Cancel takes Save frame's place. The message shows the percentage.
- The settings, transport, play order, undo, view switch, Add and Open are dimmed and locked. The picture and track stay at full strength, but the crop and trim handles are hidden, because they can't be used. The kept range stays closed with thin amber ends.
- **Opening another file** locks the editor too. It uses this same locked look, so there is one locked state to build and check. The export bar is locked and dimmed as well then, so that Export doesn't look usable. Its message and Cancel are in the notices row.
- The result or error appears in the message, above the summary. It is cleared by the next change to the edit, format or quality, so "Saved … .mp4" never sits above "Export WebP". Selecting a part or moving the playhead doesn't clear it.

## Start screen

![Start screen](2026-12-24-appearance/after-start.jpg)

- A large frame, up to 960 px wide at 16:9, stands where the picture will be: panel grey inside, a 2 px amber line around it, ground grey outside. The heading, text and button sit in its centre. It has no handles, because it can't be dragged.
- It thickens while a file is dragged over the window. The whole window still accepts drops.
- With a coarse pointer the text says "Choose one, or several to join them." instead of "Drop one here, or several to join them."
- In the editor, dragging a file over the window shows a solid amber frame around the whole window, instead of today's dashed one.
- Error messages stay below the button, inside the frame.

## Small screens

Today, at 390 × 844:

![Current app on a phone](2026-12-24-appearance/before-phone.jpg)

The prototype: at 390 × 844, the same size scrolled to the crop settings with a portrait clip, and at 360 × 740 with two files:

![Prototype on phones](2026-12-24-appearance/after-phones.jpg)

**Narrow** (under 640 px wide at any height, or up to 860 px wide and at least 500 px tall). One scrolling column:

- The bar takes two rows: name, details, undo and redo; then Edit | Preview, Add and Open.
- The stage is 36% of the window height and **sticks to the top** while everything else scrolls.
- In windows under 500 px tall, the stage doesn't stick, as it would leave no room for anything else.
- **The cost:** at 390 × 844 a portrait clip shrinks from 224 × 399 to 153 × 272. In return it stays in view beside the ratios and settings.
- The transport and track follow, then the settings.
- The export bar **sticks to the bottom from the first screen on**, with Export and Save frame side by side. Sticky positioning can't lift it above its container, so that container must be the whole page column, not the settings panel.
- Start and End share a row at 390 px, unless the clip is so long that its times don't fit half a row.

**Short** (at least 640 px wide and under 500 px tall, such as a landscape phone). The editor fits one screen, and only the panel scrolls:

![Landscape phone at 863 × 286](2026-12-24-appearance/after-landscape.jpg)

(Clockwise from the top left: the Trim tab, the Crop tab, zoomed in, and four parts. The crop frame and other details aren't in their final style.)

```
┌──────────┬──────────────────────────┬──────────────────────┐
│ name     │                          │ [Trim | Crop | Output]
│ details  │                          ├──────────────────────┤
│  ↶    ↷  │         picture          │ the chosen group,    │
│ Edit Prev│                          │ which scrolls        │
│ Add  Open│                          │                      │
├──────────┴──────────────────────────┼──────────────────────┤
│  ▶    ═══1═══╪═══2═══▐███ 3 ███▌    │ 720 × 720, 0:24.00   │
│ 0:14.88                             │ [Export] [Save frame]│
└─────────────────────────────────────┴──────────────────────┘
```

- **No bar across the top,** as height is what's scarce. Its contents go in a 120 px strip at the left, where a landscape picture leaves room to spare. Details take at most two lines, and are left out under 280 px tall.
- **Play, clock and the whole track** stay below the picture. The track is 44 px tall here.
- **The panel** is 34% of the width, between 240 and 300 px. The summary, Export and Save frame stay at its foot.
- **Tabs only swap the panel's contents.** The crop frame and trim handles work from every tab, so these aren't the guided steps rejected above. Trim is chosen at first. The choice survives turning the phone.
- **Trim tab,** in order: Split, Add part and Remove part; Start and End; zoom; preview speed; play order. What goes with the playhead comes first, as only about three rows fit. Crop and Output hold the same groups as elsewhere, and the FFmpeg command goes with Output.
- **Play order chips can be swiped across to scroll.** A touch only selects a chip, and the arrow buttons reorder. Otherwise a swipe that starts on a chip silently changes the order. A mouse still drags them.
- **Zoomed in,** the strip to swipe on is 24 px tall, not 32. This is under the 44 px rule, on purpose: it's wide, and every pixel comes off the picture.
- **Notices** sit above the picture only, and message text there and in the export bar is at most three lines, then scrolls.
- **Under 200 px tall,** as when an on-screen keyboard shrinks the window, the panel scrolls as a whole, with its tabs and Export, so the field in use can be seen.

**Changing layout.** The layout never changes while someone types in a field, but waits until they leave it, and until any click that made them leave is over. An on-screen keyboard can shrink the window past a breakpoint, and changing then would close the keyboard and cut the typing short. When it does change, focus stays on the same control, whose tab is chosen. If the tabs themselves had focus, it goes to the first control of the group that was showing.

**Text size.** With a coarse pointer, fields and menus use 16 px text, as Safari on iPhones zooms in on smaller ones.

**Grab areas on touch.** They grow into whatever room there is outside the handle, up to 44 px. Where there is none, as with a full-size crop or a trim handle at the end of the track, they stay narrower rather than covering kept footage. They reach inwards at most 22 px at crop corners and 10 px at crop edges and trim handles (14 px at crop edges in the short layout, where only 10 px lies outside a full-size crop), and are never under 24 px across. If a crop box is so small that its handles would meet, the middle third in each direction still moves it. `MARGIN` stays at 19 px. Where the areas of two things overlap, the selected part's handles win.

## Accessibility

Keep every current label, role, shortcut and tooltip. All text meets 4.5:1 except disabled controls and placeholders. Fields, pressed states and focus meet 3:1. Nothing depends on colour alone: kept parts are also bright against darkened footage, and the selected part also has handles. No new motion is added.

## Checking the result

- `npm test` and `npm run build` pass.
- In a browser, at 1440 × 900, 1280 × 720, 900 × 700, 390 × 844, 360 × 740, 407 × 783, 863 × 286, 863 × 294, 863 × 407, 667 × 331, 640 × 260, 932 × 430 and 844 × 390: nothing overlaps or scrolls sideways, and picture sizes match the table under Goals.
- At those sizes, view: one part, four parts, two joined files with a long name, a portrait clip, pale footage, zoomed in, a rejected file, exporting, saved, and a four-line error.
- Tab through the editor at 1280 and 390 px wide, and check that focus moves in reading order.
- Check Firefox as well as Chromium. The prototype never ran there.

## Left to the builder

Exact gaps, breakpoints within about 20 px, icon drawing, the size tag's exact place, frame thickness on drag, the disclosure marker, how the styles are divided among the existing files, and which logic gets unit tests. Update the README where it describes things that moved. The prototype's code is throwaway and isn't a starting point.

## Least certain

1. **White Export instead of amber.** It was the strongest control in every editor screenshot, but nobody outside this review has used it.
2. **Unfilled undo, zoom, Add and Open buttons.** They read as buttons by position and wording. If people miss them, fill them.
3. **The sticky picture with portrait clips on phones.** A 720 × 1280 clip shows at 153 × 272, so fine cropping relies on the number fields.
4. **Tabs on landscape phones.** They keep the picture and track in view, but hide two of three groups of controls, and at 863 × 286 only about three rows show at once.
5. **Grab areas and the wide-touch chip strip.** These came out of the final review and weren't prototyped as described.

## Calls made while writing

Made by the designers, not the owner, and worth checking: the Dismiss button on errors; shortening "Preview result" and other labels; clearing "Saved…" after the next change; the size tag; folding away the FFmpeg command; and one locked look for opening and exporting.

## After building

Picture sizes match the table under Goals. The layouts were checked in Chromium, and the bar, crop frame, track and phone layouts in Firefox as well, all with emulated touch. The owner then tried the build on their phone, in Firefox and Chrome:

- Dragging along the track near the bottom of the screen doesn't set off system gestures.
- The keyboard covers the field at first, but the page scrolls to show it once typing starts.
- The swipe strip is close enough to the system's gesture or navigation bar to set it off by accident. It has since been replaced by swiping the track itself with two fingers, in every layout.

What came out differently, besides the changes made in the text above:

- The 44 px rule applies to the width of buttons as well as their height. At 390 px wide this puts the zoom buttons on a row of their own. At 407 px they still share one.
- In the short layout, windows up to 840 px wide show the four crop numbers in two columns, and give the output's width and height the full row. Four digits didn't fit otherwise.
- Opening another file clears an old message about adding one. If two messages do show, each gets its own row.
