# Organizing & tagging

## Thumbnails ribbon and grid

While presenting, press <kbd>j</kbd> to display the thumbnail ribbon or <kbd>g</kbd> to see the full grid. There, you can easily sort the frames. Either move them one by one or sort a whole section (by EXIF date or file names). Import new images just by dragging them in.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/grid-overview.webm" title="Opening the grid and dragging a thumbnail to reorder it"></video>

**Reordering thumbnails.** Click and drag a tile to move it, or use Ctrl+Arrow to shift the whole selection as a block.

**Tile shape.** The grid guesses what it is showing: frames that hold nothing but a photo or video get a
photo-shaped 4:3 tile (a landscape phone photo then fits uncropped), while authored frames with a layout of
their own keep the shape of your screen, so the overview resembles what the audience will see. Press
<kbd>Alt+A</kbd> (or the ▭ button) to cycle the tile through **4:3**, **square** and **screen shape** yourself.

**Captions.** <kbd>Alt+F</kbd> cycles the caption laid over each tile: nothing → file name → file name and
capture date. Handy for finding a particular shot without having to recognize it from a cropped thumbnail.

**Show whole frames.** Thumbnails are cropped to fill their tile. <kbd>Alt+C</kbd> switches to showing every
frame whole instead – useful for checking composition or for telling portrait shots from landscape ones at a
glance, though the grid goes ragged, so it works better as a quick look than as a way to browse.

**Density.** <kbd>+</kbd> / <kbd>-</kbd> change how many tiles fit on a row. Your choice is remembered for
next time.

**Video previews.** A video tile shows a shot from 10 % into the video (or into its cut) and a ▶ badge with
its length. <kbd>Alt+I</kbd> cycles how much more it does – the ribbon follows the grid:

| Mode | At rest | Under the mouse |
|---|---|---|
| **auto** (default) | the [`sli-thumb`](images.md#thumbnail-preview-sli-thumb) image, else the shot | the video follows the pointer across the tile; when the mouse rests for a moment, it plays, muted |
| **scrub** | the shot | the video follows the pointer across the tile |
| **play** | the shot | the video plays, muted, in a loop |
| **four shots** | four shots of the video (10, 35, 60 and 85 %), two by two | – |
| **thumbnail** | the `sli-thumb` image, else the shot | – |

The four shots are taken only for the tiles on screen, so scrolling through hundreds of videos stays quick.
On a touch screen, auto just shows the thumbnail; with the [data saver](playback.md#data-saver) on, thumbnail
is the default.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/grid-video-thumbs.webm" title="Video tiles with their length; Alt+I cycling auto, scrub, play and four shots"></video>

All of these are yours alone: the tile shape, captions, cropping and video previews live in the URL and the
column count in your browser, never in the presentation, so browsing someone else's file never changes it.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/grid-sort.webm" title="Sorting a whole section by EXIF date via the grid ribbon's order ▾ menu"></video>

**Sorting by EXIF date or file names.** Each section's ribbon menu has an "order ▾" button for bulk sorting without hand-dragging.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/grid-import.webm" title="Dragging new photos straight onto the grid to import them"></video>

### Multi-selection

The grid supports a file-manager style multi-selection – the current (highlighted) frame doubles as the selection cursor. While a selection exists, a "N frames selected" badge with copy/cut/paste/delete/clear buttons shows at the top.

- <kbd>Shift+Arrow</kbd> stretches or shrinks a range from the cursor; <kbd>Shift+Up</kbd> grabs the whole row above, and a section ribbon in the way is passed over, so the range goes on into the next section. <kbd>Shift+click</kbd> extends to the clicked frame. Ranges **add up**: move on with a plain arrow and <kbd>Shift+Arrow</kbd> again – the first range stays and a second one joins it; shrinking the new range never drops what was picked before. After a plain click, <kbd>Shift+click</kbd> selects just the range, as in a file manager.
- <kbd>Space</kbd> (or <kbd>Ctrl+Space</kbd>) toggles the current frame in/out of the selection; <kbd>Ctrl+click</kbd> does the same for the clicked frame. A <kbd>Shift</kbd>/<kbd>Ctrl</kbd>+drag draws a rubber-band box that adds every frame it covers.
- A plain <kbd>Arrow</kbd> moves the cursor **keeping** the selection – so you can build a scattered pick with just <kbd>Space</kbd>+arrows. <kbd>Escape</kbd> (or a plain click) clears it – the clipboard first, then the selection, then a pinned section, one per press; with nothing left, Escape closes the grid back on the frame you opened it from (<kbd>Enter</kbd> enters the frame under the cursor instead).
- <kbd>Ctrl+Arrow</kbd> moves the whole selection as one block (a single undoable), even across sections, and is symmetric – <kbd>Ctrl+Down</kbd> then <kbd>Ctrl+Up</kbd> returns to the exact layout. Dragging a selected thumbnail moves the whole selection. With nothing selected it moves just the current frame, as before.
- A pinned section ribbon (click it) moves as a whole: <kbd>Ctrl+Up</kbd>/<kbd>Ctrl+Down</kbd> step it past one neighbouring section (with its subsections) at the same level, and it stops at the first/last one of its parent. The ribbon's *move* menu adds *indent* (nest under the section above) and *outdent* (lift out of the parent). Dragging a ribbon onto another one drops it into the gap above that section ("Move before …"); hold it still there for a moment and it nests inside instead (outlined, "Move into …"); the Presentation ribbon drops it at the very end. All of it is undoable.
- <kbd>Alt+PageUp</kbd>/<kbd>Alt+PageDown</kbd> jump to the previous / next section ribbon (the Presentation first, subsections in order, skipping those inside a collapsed section) and pin it; <kbd>Down</kbd>/<kbd>Right</kbd> then enter that section on its first frame. <kbd>Up</kbd>/<kbd>Down</kbd> stop on every section ribbon on their way, as on a row of its own, and pin it too; <kbd>Left</kbd>/<kbd>Right</kbd> and <kbd>PageUp</kbd>/<kbd>PageDown</kbd> pass over it (they stop only on a collapsed or empty section).
- **The section of the cursor** – the one whose ribbon is pinned, else the one the cursor frame is in – is tinted in the grid and has keys of its own: <kbd>F2</kbd> renames it (on the Presentation ribbon or a frame outside any section, the presentation), <kbd>Alt+O</kbd> collapses / expands it and <kbd>Alt+Shift+A</kbd> selects all its frames, subsections included, so a digit then tags them all. On its pinned ribbon the keys act on the whole section, even when frames elsewhere are selected: <kbd>Space</kbd> selects all its frames (again: deselects them), a digit tags them all, <kbd>Delete</kbd> removes it, <kbd>Enter</kbd> collapses / expands it and <kbd>Ctrl+X</kbd> / <kbd>Ctrl+C</kbd> cut / copy it.
- **Putting a cut (or copied) section elsewhere:** move the cursor where it belongs and press <kbd>Ctrl+V</kbd>. On another section's ribbon it goes before that section, on a frame after the frame's section; <kbd>Tab</kbd> / <kbd>Shift+Tab</kbd> switch to *into it as its last subsection* and *after it* (*before it*). On the Presentation ribbon it goes to the end of the presentation, <kbd>Tab</kbd> to its start. Before you press <kbd>Ctrl+V</kbd>, the ribbon shows the spot – a bar above or below it, or a dashed outline for *into* – and the badge on top says it in words, e.g. *Ctrl+V: into »Den 2« as its last subsection*. A section cannot go into itself; <kbd>Ctrl+Alt+Z</kbd> puts a moved section back and onto the clipboard again. The ribbon's menus show the same keys, the command palette lists them too, and all of it is undoable.
- With the selection in place: a digit tags every selected frame at once (bulk-consistent: if they all already carry the tag, it is removed from all), <kbd>0</kbd> untags them, <kbd>Delete</kbd> removes them, and <kbd>Ctrl+C</kbd>/<kbd>Ctrl+X</kbd>/<kbd>Ctrl+V</kbd> (or the classic <kbd>Ctrl+Insert</kbd> / <kbd>Shift+Delete</kbd> / <kbd>Shift+Insert</kbd>) copy / cut / paste them after the cursor – each as one undoable step.
- New sections without the menus: <kbd>Alt+X</kbd> (or the 🗂 button in the selection bar) moves the selection into a new section right after its own one, and while you drag a thumbnail, a *Drop here to put it into a new section* bar appears at the bottom of the grid. <kbd>Alt+Shift+X</kbd> splits the current section at the cursor frame. The new section's name opens for typing right away; a section left with no frame stays, empty, so you can refill or delete it. Each is one undoable step.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/grid-new-section.webm" title="Alt+X, Alt+Shift+X and the Drop here bar making new sections, each named right away"></video>

**New sections without the menus.** Pick frames and press <kbd>Alt+X</kbd>, split a section at the cursor with <kbd>Alt+Shift+X</kbd>, or drop a thumbnail on the bar at the bottom – the new section's name is ready to type.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/grid-section-keys.webm" title="Alt+PageDown jumping between sections, F2 renaming one, Ctrl+Up/Down moving it"></video>

**Keys for a whole section.** <kbd>Alt+PageDown</kbd> jumps to the next section ribbon and pins it; <kbd>F2</kbd> renames it, <kbd>Ctrl+Up</kbd>/<kbd>Ctrl+Down</kbd> move it past a neighbour.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/grid-section-paste.webm" title="Ctrl+X cutting a section, Tab choosing into another section, Ctrl+V putting it there"></video>

**Moving a section by the clipboard.** <kbd>Ctrl+X</kbd> on a pinned ribbon cuts the whole section; the ribbon you go to shows where <kbd>Ctrl+V</kbd> would put it, <kbd>Tab</kbd> switches to *into it*.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/grid-clipboard.webm" title="Cutting two frames, a glowing marker showing where Ctrl+V would put them, pasting and undoing"></video>

**Cut and paste frames.** While frames are on the clipboard, a glowing marker shows where <kbd>Ctrl+V</kbd> would put them; the pasted frames stay selected.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/multiselect-scatter.webm" title="Space+arrows building a scattered multi-selection"></video>

**Building a scattered selection.** Use Space to toggle frames in and out, combined with arrow keys to move the cursor without losing the selection.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/multiselect-move.webm" title="Shift+Arrow extending a range, Ctrl+Arrow moving the whole block"></video>

The selection is a grid-only convenience; it is never saved into the presentation nor exported.

## Auxiliary window

While presenting, you may appraise an auxiliary window on the second monitor that shows you the next frame and presenting notes. Start it with <kbd>Alt+W</kbd>.

The current slide is labelled with the name of its [section](structure.md#frame-group-section) (`sli-title`, else `sli-name`; an unnamed subsection by its path, as in *Petr / Section*), and the next slide with the name of the section it starts, if it is a different one – so you know where you are and who or what comes next.

### Choosing what it shows where

The window is a two-by-two grid of sectors – a top and a bottom one in each column – and each of them may display any of:

| Pane | Shows |
|---|---|
| Current slide | the frame the audience sees, with the not-yet-revealed [steps](steps.md) outlined |
| Next slide | the frame that comes next |
| Notes | the [presenter's notes](structure.md#-presenters-notes-) of the current frame |
| Next notes | the presenter's notes of the *next* frame – a look ahead at what you are about to say |
| (empty) | nothing – does not take up space |

The default layout has the right column's bottom sector empty, so the notes run full height beside the slides.

```
current | notes            current | notes
--------|                 --------|------------
next    |                 next    | next notes

  the default               aux=current,next,notes,next-notes
```

Everything is set from one place: the ⚙ knob in the window's bottom right corner (it fades in on hover, so it does not disturb while presenting), or <kbd>Alt+Shift+W</kbd> in the main window – the same dialog either way. Besides the four panes it also carries the three sliders the window is divided by: the column split, and the row split of either column. Changes are shown live as you drag.

**Video previews.** The window pictures videos in the same modes as the [grid](#thumbnails-ribbon-and-grid)
(auto, scrub, play, four shots, thumbnail), but picks its own: cycle them by the ▶ button next to the ⚙ knob,
or <kbd>Alt+Shift+I</kbd> in either window.

The arrangement is yours, not the presentation's, so it is not exported – it rides in the URL hash and is restored whenever that link is opened:

* `aux=` – the panes, in the order left top, left bottom, right top, right bottom. Trailing sectors left at their default are simply omitted.
* `aux-size=` – the three splits as percentages of the first part (`aux-size=60,67,40` = a 60 : 40 column split, the left column 67 : 33, the right one 40 : 60).
* `aux-video=` – the video previews: `auto`, `scrub`, `play`, `film` (four shots) or `thumb`. Left out while at the default.

Both keys are left out while they hold their default, so the stock arrangement writes no hash at all.

## Large collections

SlideRshow is built for whole photo archives, not for a dozen slides: **10 000 photos totalling
100 GB open as a single presentation.** That is possible because the presentation file holds
only *paths*, never the media:

* an exported presentation of 10 000 files is still a few megabytes of HTML;
* only a window of frames around the current one is ever loaded – 50 ahead and 20 behind – and
  frames leaving that window are unloaded again, so the tab's memory does not grow with the
  album's size;
* the [thumbnails ribbon and the grid](#thumbnails-ribbon-and-grid) load their previews lazily,
  as you scroll.

Two things are worth doing at that scale:

* prepare [thumbnails](images.md#thumbnail-preview-sli-thumb) (`sli-thumb`). Without them, the
  grid has to decode full-size originals to draw a tile. The partner tool
  [slidershow-builder](https://github.com/CZ-NIC/slidershow-builder/) generates them for a whole
  album in one command;
* keep the presentation file next to the media and use relative paths, so the whole tree can be
  moved or copied without breaking a single link.

## Grouping on import

A big drop does not have to land as one long section. In the splash screen's **Append frames → Defaults** panel, the **Group by** select splits every import into sections right away:

* **Folder** – the folder each file came from. Only a whole-folder drop (or the directory picker) tells the browser the original path; a plain multi-file drop has none, so the import stays in one section. The folder is remembered on the frame as `sli-folder`, so you can regroup by it later as well.
* **Day / Month / Year** – the photo's date.
* **Camera** – the make and model that took the photo (`sli-device`).

Folder and the dates are known from the files themselves, so those sections appear the very moment the import finishes. The camera – and an exact date, when the file's modification time lies about when the photo was taken – can only be read from the EXIF, which is loaded in the background: the presentation is usable immediately and re-shuffles itself **once**, when the last photo of the batch has been read. Nothing is regrouped photo by photo.

Your choice is remembered in this browser (like the grid's column count), not in the presentation – so it applies to every presentation you open here, while the sections it produced belong to the file you export.

The same criteria are available afterwards from the grid's **regroup ▾** ribbon menu (<kbd>g</kbd>), together with hours, weeks and tags.

## Tagging

Start tagging mode with <kbd>Alt+T</kbd>. Use the Numpad to tag the images – think of a tag as a number that corresponds to one of your categories. A photo may carry several tags at once: hitting a digit again toggles that tag off, <kbd>0</kbd> clears all of them. While tagging mode is on, the digits are the tags', so video seeking moves behind <kbd>Shift</kbd> (<kbd>Shift+3</kbd> seeks to 30 % of the clip). Text frames (with no photo/video) can be tagged too – their tag rides along in the exported document. Then in the menu, hit <kbd>Alt+Shift+G</kbd> to group the images into `<section>`s according to tags. The resulting sections come out ordered by tag number (1, 2, 3…), with every untagged photo gathered into a single catch-all section at the end. Export with <kbd>Ctrl+S</kbd>. Sorted & ready!

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/tagging.webm" title="Tagging photos, grouping them into sections by tag, and exporting"></video>

To wipe tags again, the grid ribbon has an "untag all" button on each section and on the whole presentation, clearing the tags of every frame inside in one undoable step.

The tag itself is set on the frame's `<img>`/`<video>` as [`sli-tag`](structure.md#sli-tag); display names come from [`sli-tag-names`](structure.md#sli-tag-names) on `<main>`.

### Naming tags

Tags can be named through the "Name tags…" button/command (<kbd>Alt+Shift+T</kbd> while in tagging mode): one row per digit, position corresponds to the digit (first row = tag 1, second = tag 2, …). Named tags then show up everywhere a tag is displayed (HUD, thumbnails, grid) instead of the bare digit.

### Hiding tags

Sometimes you only want to *review* some photos with an audience without deciding yet whether to remove them for good – e.g. you tag the ones you're unsure about, mark that tag (and/or the "untagged" pseudo-tag) hidden, and they get skipped while presenting. If someone then asks to see more, flip the hidden-tag view to "show" and carry on without editing anything.

Each row in "Name tags…" (<kbd>Alt+Shift+T</kbd>) has a 🙈 checkbox – checking it keeps that tag (or, for the pinned "Netagováno" row, every untagged frame) out of the presentation. "Cycle hidden-tag view" (<kbd>Alt+Shift+H</kbd>) then steps through how hidden frames are actually treated:

* **dim** (default) – shown in the grid overview, faded out; skipped during normal playback.
* **hide** – dropped from the grid overview entirely; skipped during normal playback.
* **show** – hiding is suppressed everywhere, hidden frames play and show normally.
* **lock** – like "dim", but the grid overview's own cursor/click navigation also refuses to land on it. A hard exclusion, for when you don't want a hidden frame to be even a stray arrow-key press away.

In "dim"/"hide"/"show" the grid overview is a way in on purpose: its own arrow-key/click navigation always reaches a hidden frame (you can still see and pick a dimmed one, and "hide" only drops it from the *view*, not from being addressable), and closing the grid (<kbd>g</kbd>/Enter) back to the presentation shows whatever frame the cursor was left on (Escape returns to the frame the grid was opened from instead), hidden tag or not. Stepping onward from there (next/previous frame, autoplay, swiping) resumes skipping as normal – the exemption is only for the frame you deliberately navigated to. "lock" is the one mode where hiding really means "not reachable", grid included.

Which tags are hidden ([`sli-tag-hidden`](structure.md#sli-tag-hidden)) is saved with the presentation, like tag names. The view mode ([`sli-tag-hidden-mode`](structure.md#sli-tag-hidden-mode)) is a live viewing preference instead – cycling it does not go through undo, and a link's URL hash can override it for that session without touching the saved file.

The HUD's "N / total" counter (except in "show" mode) counts only what is actually reachable, so a presentation that is mostly hidden right now doesn't look intimidatingly large to whoever is watching that counter. The grid's own frame counts take the opposite approach on purpose – since the grid is where you organize things, "Presentation (1 section, 12 frames, 5 hidden)" keeps telling you the real size while still surfacing how much of it is hidden.

### Filtering by tag

"Filter by tag…" (command palette, tagging group) shows only frames carrying any of the checked tags – a non-destructive preview of one or several tags at once. It applies both to the grid overview and to normal navigation (next/previous frame skip over hidden ones). A small icon appears next to the frame counter while a filter is active; click it to clear the filter, or reopen "Filter by tag…" to change the selection.

### Exporting tags to album folders

"Export tags to folders…" (<kbd>Ctrl+Shift+S</kbd>, Chrome/Edge only) exports one folder per tag — named tags use their name, unnamed ones a `tag-<digit>` folder — alongside a `tags.json` and one `<tag>.txt` per tag. Handy to prepare per-person, overlapping tags (e.g. "everyone" / "parents" / "leaders") for dragging into a photo-sharing upload. The dialog previews a per-tag count table and the total size. Photos are read from the in-memory file (if dropped in), fetched over http(s) (if the presentation — or the given "Base URL" — is on the web), or, failing both, from a source folder you pick (searched recursively). Firefox can't write folders; export the presentation with <kbd>Ctrl+S</kbd> (your tags are saved inside it) and re-run this in Chrome.

!!! note "How tags are stored"
    The tag is stored in the browser ([local storage](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage)) by the file name so that you do not lose the information at a sudden crash. However, in case you import another photo with the same name, it will inherit the tag from the clashing file.

!!! note "How grouping works"
    It iterates over all the frames and, if they are not already in a section having the same name (tag), it creates such a section. A frame with several tags is grouped only by the first one (with a notice); so at the first grouping, frames keep their former order in the new sections. The second time, they get appended to the section's end. You can easily re-order by date etc. in the grid view (<kbd>g</kbd>).
