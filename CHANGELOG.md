# CHANGELOG

## Unreleased

### Keys
* feat: <kbd>Escape</kbd> closes the innermost open thing, one per press (edited text, palette, menu, properties panel, zoomed photo, grid clipboard/selection/pinned section); with nothing left it opens the grid, and in the grid it returns to the frame it was opened from. <kbd>Enter</kbd> during the presentation opens the grid, in the grid it enters the frame under the cursor
* enh: the menu ☰ moved to <kbd>F10</kbd> and <kbd>Alt+H</kbd>; "Show splashscreen" is <kbd>Alt+Shift+M</kbd>, "Rename presentation…" is <kbd>F2</kbd>
* enh: embed – Escape leads frame → grid → close; picker mode reports a new `cancelled` event on Escape/✕/Back, <kbd>Enter</kbd> confirms
* fix: the splash screen, dialogs and the grid no longer let keys through to the presentation behind them (a frame deleted unseen, a dialog closing the grid)
* fix: arrow keys in a text field, number, drop-down or other form control (e.g. in the properties panel) no longer move a zoomed-in photo
* fix: <kbd>Z</kbd>, <kbd>Shift+Z</kbd> and <kbd>Shift+X</kbd> zoom into the middle of a picture that does not fill the frame (a screenshot below a title) instead of flying off to its corner
* fix: clicking a picture revealed by a step (`sli-step`) zooms into the clicked point instead of flying the picture off the screen
* enh: <kbd>Z</kbd> zooms a picture by as much as its resolution is worth – a photo still 5×, a screenshot only 2–5×; <kbd>Shift+Z</kbd> and <kbd>Shift+X</kbd> step proportionally less too, and no longer slow down to a crawl after scrolling on a touchpad
* fix: a letter key or <kbd>Enter</kbd> on a button, checkbox or drop-down of the properties panel or the points badge belongs to that control – it no longer triggers a presentation shortcut (<kbd>m</kbd> toggling the map, …)
* fix: <kbd>Delete</kbd> in the grid removes the whole selection even when editing mode was switched on with the grid open
* fix: editing – <kbd>Enter</kbd> in a list item inserts the next item again, <kbd>Delete</kbd>/<kbd>Shift+Delete</kbd> remove an emptied/edited element again

### Grid
* feat: new sections without the menus – drag a photo onto the *Drop here to put it into a new section* bar at the bottom of the grid, or press the 🗂 button in the selection bar (<kbd>Alt+X</kbd>); <kbd>Alt+Shift+X</kbd> splits a section at the current photo. The new section lands right after the original one with its name ready to type; a section left empty stays, with its name, to be refilled or deleted by hand
* enh: video thumbnails (grid, ribbon, presenter's window, PDF) show their length in a small ▶ badge; a video without a `sli-thumb` image shows a real shot from 10 % into the video (or into its cut) instead of a camera icon, without loading whole videos and slowing the grid down
* feat: <kbd>Alt+I</kbd> cycles how video thumbnails behave: *auto* (the thumbnail; under the mouse the video follows the pointer, and plays muted once the mouse rests), *scrub*, *play*, *four shots* of each video, or just the *thumbnail* (the default with the data saver on). The presenter's window has its own choice – its ▶ button or <kbd>Alt+Shift+I</kbd>
* feat: frames with presenter's notes show a small 📝 on their thumbnail; hover it to read the first line
* feat: <kbd>Alt+PageUp</kbd> / <kbd>Alt+PageDown</kbd> jump to the previous / next section header (the presentation and subsections included); <kbd>Down</kbd> / <kbd>Right</kbd> then enter that section. The section of the cursor is faintly highlighted and its menus show their shortcuts
* enh: <kbd>Up</kbd> / <kbd>Down</kbd> stop on every section header like on a row, so the section keys work there; <kbd>Left</kbd> / <kbd>Right</kbd> and <kbd>PageUp</kbd> / <kbd>PageDown</kbd> pass over it, and <kbd>Shift+Up</kbd> / <kbd>Shift+Down</kbd> carry the selection on into the next section
* feat: <kbd>F2</kbd> in the grid renames the section of the cursor (on the presentation's header or a frame outside any section, the presentation)
* feat: on a selected section header, the keys act on the whole section: <kbd>Space</kbd> selects all its frames, a digit tags them all, <kbd>Ctrl+Up/Down</kbd> move it and <kbd>Ctrl+X</kbd> / <kbd>Ctrl+C</kbd> cut / copy it. <kbd>Ctrl+V</kbd> then puts it before the section at the cursor, <kbd>Tab</kbd> switches to into it or after it (on the presentation's header: to the end or the start); the header and the bar on top show where it will land before you press it
* feat: <kbd>Alt+Shift+A</kbd> (or *select all* in a section's menu) selects every frame of the section, so a single digit tags them all
* feat: while frames are cut or copied, a glowing marker shows where <kbd>Ctrl+V</kbd> will put them
* enh: pasted frames stay selected, with the cursor on the first of them
* enh: Shift-selections add up – move on with a plain arrow and <kbd>Shift+Arrow</kbd> again to add another range; a plain click starts afresh
* fix: undoing a paste puts the cut frames back on the clipboard, so <kbd>Ctrl+V</kbd> can paste them somewhere else
* enh: dragging a thumbnail in the grid highlights the drop point like importing files does, and the drag is smoother
* fix: dragging over a section header no longer makes the grid below it jump
* enh: dragging a thumbnail to the top or bottom edge of the grid scrolls it smoothly, even with a still mouse
* enh: a dropped thumbnail lands at once instead of after a freeze; scrolling the grid (and dragging in it) no longer stutters while thumbnails load
* fix: the "Import here" label no longer stays stuck on a photo after a cancelled file drag
* enh: a grid of big photos without `sli-thumb` no longer lags on every arrow key – each tile shows a small copy of its photo (a spinner until it is ready), and the full-size originals are freed from memory meanwhile
* fix: in a big grid, tiles still waiting for their turn to download are no longer reported as stuck ("⚠ Retry"), a frame that loads after all leaves the Retry badge, and tiles scrolled far away stop downloading
* fix: holding an arrow key in the grid scrolls along with the cursor instead of letting it run off the screen

### Playback
* feat: the auxiliary (presenter's) window names the section of the current frame above it, and above the next frame the section that is about to start; an unnamed subsection shows as its path, e.g. *Petr / Section*
* feat: `sli-transition="move|fade|none"` – the camera flight (default), a crossfade or an instant jump; `prefers-reduced-motion` turns `move` into `fade`; the 🔁 Kiosk button crossfades by default
* feat: `sli-panorama` replaces `sli-panorama-threshold` – which photos pan (`wide` by default, `tall`, `both`, `always`, `none`), a direction and a duration (e.g. `8s`); Space or a click skips the pan, an arrow goes straight to the next frame, *→ step-points* turns it into editable points; a PDF export no longer waits for the pans
* feat: blurred backdrop fills the letterbox around a photo of a different shape than the screen (`sli-backdrop="auto|blur|none"`, <kbd>Shift+B</kbd>)
* feat: a `<figcaption>` next to a photo/video is shown as a caption over the bottom of the frame
* feat: `sli-spread-frames` accepts `row` and `column`
* fix: zooming between `sli-step-points` points takes 1 s by default (`sli-step-transition-duration`) instead of jumping at once
* fix: opening the grid during auto-forward no longer skips a frame or stops auto-forward for good; a video that cannot be played is passed over after 2 s
* fix: the on-screen controls (☰ ◁ ▷ ▦), the file info, the countdown bar, the loading spinner and the touch arrows sit on a translucent dark background, so they stay readable over a white slide or a bright photo; the controls and the file info drop it when they lie wholly beside the photo (ex: next to a portrait shot)

### Maps
* feat: a map journey (an `<article-map>` and the maps nested in it) flies smoothly from place to place and draws the new part of the way during the flight; going back, a jump from the grid or a reload always show the journey up to the current frame (`sli-map-animate="false"` jumps instead of flying)
* feat: `sli-map-via` replaces `sli-map-geometry-show` and `sli-map-geometry-criterion` – how you got to a place: `car`, `foot`, `hiking`, `bike`, `mtb`, a straight `line` or a `flight` (a dashed arc, the way back bends to the other side); `sli-map-markers` replaces `sli-map-markers-show`; `sli-map-geometry-clear` and `sli-map-markers-clear` are gone
* feat: `sli-map-camera` chooses what the map shows – the last part of the way (default), the whole journey, everything drawn so far, or only the new place; `sli-map-zoom` is now the closest the map may zoom in (default 15), the exact zoom only with `sli-map-camera="target"`
* feat: an `<article-map>` without places shows the whole journey drawn so far

### Properties
* feat: the properties panel lists every property, including those with their own shortcut; enums and yes/no values are drop-downs, a value set on the element has a × to remove it, an inherited one says where it comes from; the panel is fully keyboard-driven (<kbd>Alt+P</kbd>, <kbd>Escape</kbd> gives the keys back to the presentation, the next one closes it)
* enh: rotating (<kbd>r</kbd>, <kbd>Shift+R</kbd>) is undoable
* enh: <kbd>Alt+S</kbd> adds a point to whatever is shown – a step point on a photo, a video point at the current time on a video
* fix: the points strip in editing mode no longer covers the command palette or the menu
* enh: the properties panel also offers a map frame's own properties (`sli-map-zoom`, `sli-map-animate`…) and shows the camera and the import folder of a photo or video

### Grid
* enh: renaming a section, cut/paste, drag and undo/redo no longer reload the grid – thumbnails stay on screen without spinners and the scroll position stays put; the moved frame becomes the highlighted one and is scrolled into view only if it is off-screen
* fix: a photo zoomed in before a cut/paste/move showed up zoomed (a piece of sky) in the grid – thumbnails always show the whole photo
* enh: the menus shown when hovering a section header sit on the header's own line, right of its name (a narrow window wraps the rest just below), so they no longer push the photos down and every item is reachable with the mouse
* fix: moving a section is predictable – with its ribbon pinned, <kbd>Ctrl+Up/Down</kbd> or the ribbon's *move* menu steps it past exactly one neighbouring section; dragging a ribbon drops it as a sibling right above the section it is released on ("Move before …"), and nests it only when held still over that section for a moment ("Move into …")
* enh: every grid ribbon button is searchable in the command palette by a clear name ("Move section up, before the previous one", "Add subsection to the beginning of this section"…) and acts on the pinned section; new "Add section here" (an empty section right after the current frame, ready for <kbd>Ctrl+V</kbd>), "Add section at the beginning / at the end", "Clear tag filter" and retry commands

### Tagging
* fix: switching tagging mode (<kbd>Alt+T</kbd>) shows or hides the tags on grid and ribbon thumbnails at once, without reopening the grid; a long tag name is shortened to fit the thumbnail, the full names are in its tooltip

### Export and sorting
* feat: save to the web – a presentation with `sli-save-url` opened from its admin link (`#server-save-token=…`, kept in the address so a reload can still save) saves back to its server with <kbd>Ctrl+S</kbd>; a conflicting save offers reload, a local copy or overwrite, and photos only on this computer are flagged by a red badge as soon as they are added, and listed instead of being lost
* fix: a presentation served in a sandbox (no access to the browser's storage) no longer stays black
* feat: exporting with the media copied into a folder also copies their previews (`sli-thumb`) and browser-compatible copies (`sli-fallback`), and the single-file export embeds the compatible copies, so an offline copy still shows HEIC photos and plays iPhone videos in Chrome; on by default, a checkbox in the export dialog
* fix: sorting by date put a phone's converted photos/videos before EXIF-dated ones of the same hour; grouping by day/month/hour used UTC instead of local time
* fix: saving while a map frame was shown stored the map itself into the file (on reload a frozen copy covered the live map), and a plain-text frame stopped fitting the screen after a save
* fix: every export of an exported presentation grew the file by blank lines and now and then by another viewport meta tag – re-exporting is byte-stable now and bloated files get cleaned up
* enh: regrouping, sorting and flattening sections is much faster on thousands of frames
* fix: the progress circle while saving shows once in the middle of the screen instead of below the title of every slide
* enh: export to PDF keeps the header and footer the presentation's `<template>` adds to every frame (a checkbox in the dialog turns it off); until now they were missing from the PDF
* enh: <kbd>Ctrl+P</kbd> opens the *Export to PDF* dialog, and prints the pages once they are laid out; printing from the browser's menu without them prints a hint instead of a blank dark page
* fix: export to PDF from a window bigger than the page – slides were cut off at two thirds of their height with a black strip below, and pictures in them were often missing
* fix: saving keeps the `style` attributes you wrote yourself and the attributes of `<html>` (like `lang`), and no longer leaves empty `class=""` behind
* feat: a page can undo its own changes to the presentation before it is saved (a syntax highlighter's coloured spans, a rendered diagram) by listening to the `sli-export` event

## 1.4.0 (2026-09-20)

### Playback
* fix: arriving at a frame is not a step

### Properties
* feat: a frame's step-points / video-points are mirrored as pills in the top-right corner while the properties panel is closed (editing mode only), so it is visible at a glance that a frame carries points – and that <kbd>Alt+S</kbd>/<kbd>Alt+V</kbd> just added one

## 1.3.0 (2026-09-18)

### Tagging
* feat: tags (and the untagged pseudo-tag) can be marked hidden from the "Name tags…" dialog (🙈 checkbox), so they get skipped during playback without deleting or untagging anything; "Cycle hidden-tag view" (<kbd>Alt+Shift+H</kbd>) switches how the grid shows them (dimmed / dropped entirely / hiding suppressed / a hard "lock" that also blocks the grid's own navigation onto them). In the first three modes the grid overview stays a way in: its arrow-key/click navigation always reaches a hidden frame, and closing the grid shows whatever frame the cursor landed on, hidden or not. The HUD's "N / total" counter now counts only non-hidden frames, so a mostly-hidden presentation doesn't read as huge to whoever is watching it; the grid's own frame counts keep the true total but add a separate "N hidden" note
* enh: the digits belong to the tags while tagging mode is on, so the video seeking (<kbd>0</kbd>-<kbd>9</kbd>) steps behind <kbd>Shift</kbd> for as long as it lasts instead of going dead – <kbd>Shift+3</kbd> seeks to 30 %. The menu buttons and the command palette show the moved combination
* fix: stepping backward through a run of hidden frames got stuck bouncing forward instead of continuing back; a grid tile stayed dimmed/hidden after its own tag changed until the next full grid rebuild; the HUD's inner per-section counter still counted every frame in the section, hidden or not

### Export
* feat: on `file://`, a reloaded presentation's `Ctrl+S` now saves back to its own file with no native file picker and no permission prompt beyond a single one-click re-grant – the write target is remembered per presentation (by its on-disk path) across reloads. If the file changed outside the app, or was last saved with a different export mode, a confirmation asks before overwriting; the export dialog shows the remembered filename with a "Forget" action. Never persisted on a hosted origin, where `Ctrl+S` stays a plain export
* feat: `Ctrl+S` skips the export dialog and saves immediately once a target is already known (this session's handle, or a persisted one with permission still granted) – no point re-asking settings that haven't changed. Falls back to the dialog on the first save, in Firefox, on a hosted origin, or for the two folder-based media targets, exactly as before. The dialog itself now also opens via <kbd>Alt+Shift+S</kbd> when you want it explicitly (ex. to change settings or "Save as…" a different file)
* feat: **export to PDF** (<kbd>Alt+Shift+P</kbd>, or `print-pdf` in the URL hash) – the presentation is laid out as one printable page per frame (optionally per [step](https://cz-nic.github.io/slidershow/docs/steps/)) and the browser's own "Save as PDF" writes the file, so the text stays vector-sharp instead of being a screenshot and nothing new is downloaded. Choose the page size (16:9 / 4:3 slide, A4 either way, or this window); the pages are shown on screen for review before printing. A video prints as the frame it was showing, a map as a placeholder; frames hidden by a tag filter are left out

### Embedding
* feat: experimental `?embed` mode for hosting slidershow in an iframe on a foreign page – a `postMessage` bridge (`_load`/`_open`, settled `close`/`destroy`) replaces the presentation and shows/hides the overlay without the splash screen; `close()` in picker mode (`_open({mode:"picker"})`) reports back every frame tagged `1` as `{selected:[{id,tags}]}`
* feat: `_open()` grabs keyboard focus into the iframe (a `postMessage` command carries no user gesture, so hotkeys/arrows previously stayed wherever focus was on the host page); `_open({grid:true})` starts straight in the grid overview; <kbd>Escape</kbd> now reports `close()` instead of toggling the in-app menu, which the embed contract keeps hidden (including from the grid overview's own <kbd>Escape</kbd> binding); the control-icons row (prev/next/grid, top-right) grows its own ✕ close icon in embedded mode instead of the host having to draw one

### Playback
* fix: entering a frame whose image carries three or more `sli-step-points` zoomed straight into the second point instead of standing at the first one – all the step's zooms were applied at once and the last one won
* enh: the aux window bolds the `sli-video-points` cue currently playing right in the points list, instead of flashing a separate message about it; its default layout now also fills the previously empty bottom-right sector with the next frame's notes
* fix: a benign "ResizeObserver loop completed with undelivered notifications" browser warning (ex: after deleting a frame in editing mode) was surfacing as an error toast
* feat: the auxiliary (presenter's) window lists what the frame is about to do on its own under the notes – the image zoom flyover (`sli-step-points`), the video cues (`sli-video-points`, with their jumps, pauses, mute and rate) and the video cut (`#t=start,stop`) – for the current frame as well as for the next one
* feat: <kbd>0</kbd>-<kbd>9</kbd> seek a video to 0 %-90 % of its duration (YouTube-style)
* fix: clicking a video thumbnail in the grid/playlist left the browser focus stuck on that `<video>`, swallowing subsequent playback shortcuts until clicked away with the mouse
* fix: clicking the browser's own video control bar (play, the progress gauge, volume) moved focus inside the `<video>`'s native controls, where Chrome swallows every keystroke – not even <kbd>Escape</kbd> got through and the presentation stayed unreachable from the keyboard. Focus is handed back to the video as soon as the pointer leaves it or shortly after the control was used, so the shortcuts keep working
* feat: **data saver** (<kbd>Alt+B</kbd>, the 🐢 menu button, or `save-data` in the URL hash) – for a metered or slow connection. Full-size photos are not downloaded: where `sli-thumb` thumbnails exist the thumbnail becomes the picture (an album costs megabytes instead of gigabytes), and where none exists nothing is loaded until <kbd>Alt+L</kbd> asks for that one frame. Switches itself on when the browser reports a metered connection (`navigator.connection.saveData`); a manual toggle wins from then on. A 🐢 badge shows the mode and whether the current frame is standing in for something; clicking it (<kbd>Shift+Alt+B</kbd>) reports how much was saved – the bytes really transferred measured exactly, the ones skipped honestly marked as an estimate. In the mode the read-ahead window also shrinks from 50/20 frames to 5/2, a 2G-class connection counts as metered even without the Save-Data flag, and turning it on in a presentation with no `sli-thumb` at all says so upfront
* fix: a media fetch that finished after its frame had been unloaded could still paint itself over whatever the element held by then – every load now carries a token that a later unload invalidates
* fix: the auxiliary window showed the next frame as a black rectangle – its preview was cloned the moment the playback moved, while the media was still queued for download, and nothing ever re-sent it. The preview is sent again once the file lands, and until then the `sli-thumb` thumbnail (where there is one) stands in for both the current and the next frame
* fix: opening the grid overview (<kbd>G</kbd>) left a playing video playing – and sounding – behind it, since opening the grid does not leave the frame. It is paused now, and closing the grid back onto the same frame resumes it (a video already paused stays paused, and one left behind by navigating elsewhere in the grid is not restarted)
* enh: the 50/20-frame read-ahead window now also shrinks (to 10/5) once a presentation grows past 500 frames, even outside data saver mode – a large imported gallery no longer holds 71 full-size media in memory at once around the cursor

### Export
* feat: <kbd>Ctrl+S</kbd> now has a **single Export button** instead of five. What used to be five buttons – each silently governed by a different subset of the radios around it – is a plain "Media:" choice (referenced where they are / one single file / a media folder / folders by tags), and the settings a choice does not reach are visibly greyed out instead of leaving you to remember which button they applied to
* feat: a fourth "App's own code" option – **"Point at a copy I already have"**: give a relative directory (ex: `../lib/slidershow/`) and the exported file loads SlideRshow from there instead of the CDN. Nothing is copied or fetched, so unlike "Inline"/"Copy into a folder" it also works from a `file://` presentation, and several presentations can share one offline copy
* feat: a fifth "App's own code" option – **"Leave as-is"**: keeps the exported bootstrap `<script src>` exactly as this session already has it, instead of force-rewriting it to the CDN. It's now also the default whenever the export looks like it's coming from your own dev machine (`presenter.html` opened via `file://`, or a `localhost` dev server) – exporting from there no longer silently discards a local dev pin. A real self-hosted embed (ex. a WordPress plugin on a live domain) still defaults to the CDN rewrite, so an export opened elsewhere doesn't 404 on a plugin-only relative path
* feat: "Another folder" is no longer a second prompt dialog – the media folder path is a field right in the export dialog, prefilled from `sli-path`. Leaving it empty is what "Same folder" used to be, so the two collapse into one
* fix: exporting one and the same presentation cost a second one time and gigabytes of RAM (up to an "Aw snap", leaving the overwritten file at 0 bytes) the next, depending on how much of the grid overview had been scrolled through meanwhile. The export copy was made by re-parsing `body.outerHTML` in the live document, which instantiates every `<img>`/`<video>` in it – including the hundreds of grid thumbnails the HUD piles up – so the browser fetched and decoded them all just to have them dropped again a moment later. The copy is now cloned into an inert document, which loads nothing and skips building that huge intermediate HTML string too
* fix: the exported file is assembled as a `Blob` of its parts and streamed out in chunks instead of being concatenated into one giant string and written in a single piece – that used to make two extra full copies of the whole presentation, and a big single-file export could even hit the hard ~512M-character ceiling of a JS string
* fix: the export progress bar ran off its scale on any presentation holding a frame with more than one photo/video in it
* fix: "Point at a copy I already have" doubled up into `…/slidershow.js/slidershow.js` if the pasted value was itself a path to `slidershow.js` instead of its directory – that trailing filename is now stripped before appending it back
* fix: after exporting a presentation of dragged-in files, the grid previews (and any media not already painted) went blank in the still-open tab – "unloading the export copy" revoked the `blob:` URLs, which the copy shares with the live elements it was serialized from. Only the copy is stripped now
* fix: a large imported gallery (thousands of path-referenced photos/videos) could "Aw snap" the whole tab on load, and leaked the same media indefinitely in a live editing session – `unload_media()`'s "can this `src` be dropped?" check never actually matched a path-referenced medium (only drag&dropped ones), so every `<img src>`/`<video src>` stayed resident forever, including into the export. There the browser started fetching (and, for video, decoding) every single medium at parse time, before slidershow.js even loaded. `src` is now dropped whenever `sli-src` can re-derive it – unload() actually frees memory, and an export carries only `sli-src`; a video trim mark (`#t=START,STOP`) now lives in `sli-src` itself so it survives that unload/export. Exported `<video>` also gets `preload="none"` as a second line of defense
* fix: every exported `<video>` lost its autoplay for good – `finalize_frames()`'s batch restore of `sli-autoplay-prevented` back to `autoplay` was immediately undone by its own per-medium `unload_media()` call re-marking it prevented again

### Properties
* feat: the video point dialog (<kbd>Alt+V</kbd>) underlines a mnemonic letter in each field's label and wires it as an accesskey, so <kbd>Alt+P</kbd>/<kbd>Alt+J</kbd>/<kbd>Alt+R</kbd>/<kbd>Alt+Z</kbd>/<kbd>Alt+S</kbd>/<kbd>Alt+T</kbd>/<kbd>Alt+N</kbd>/<kbd>Alt+C</kbd> toggle pause/jump-to/rate/zoom/sound/take-current-view/new-point/cut-mode without reaching for the mouse
* feat: <kbd>Alt+V</kbd> asks what the video point should do instead of only snapshotting what the video happens to be doing – it pauses the video, offers `goto` / `rate` / `pause` / `mute`+`unmute` / zoom, and resumes the playback afterwards, so a whole rule set can be marked without ever leaving the video. Rate and sound are pre-filled only where the video differs from what the earlier points already put in effect. Marking a second time offers to fill in the **previous** point's missing `goto` instead of adding a point of its own (that is what cutting a video into excerpts needs, and it is the default when that point carries nothing but its time). <kbd>Shift+Alt+V</kbd> keeps the old dialog-less snapshot; clicking a video point in the properties panel opens the same dialog (with Remove, and "Zoom live" to hand over to the panel's live editing)
* fix: clicking a video point carrying a `goto` in the properties panel jumped the video to the goto target and then silently rewrote the point's own `startTime` to it
* feat: a frame's step-points / video-points are mirrored as read-only pills in the top-right corner while the properties panel is closed (editing mode only), so it is visible at a glance that a frame carries points – and that <kbd>Alt+S</kbd>/<kbd>Alt+V</kbd> just added one. Clicking the badge opens the panel to edit them
* fix: <kbd>Alt+S</kbd> / <kbd>Alt+V</kbd> silently did nothing when the properties panel had never been opened for the frame – the point editor they drive is built by the panel. The rows are now built (still hidden) on demand, and a stale editor left over from a previous frame is dropped instead of being edited by mistake
* fix (ui): the properties panel (<kbd>Alt+P</kbd>) and the <kbd>Escape</kbd> menu both sit in the top-right corner and buried each other; the menu/command-palette column now steps aside for exactly as long as the panel is open (the same dodge HUD notifications already did)
* fix: the per-property documentation was dead ever since the reference moved out of `README.md` into the MkDocs site – the panel fetched the README and found nothing. It now reads the docs/*.md pages and the “→ docs” link points to the property's real published anchor
* enh: that documentation now unfolds inline under the property's own row (a ⓘ next to the label makes the click discoverable) instead of flashing by as a HUD notification over the very field you were reading about
* feat: the properties panel (<kbd>Alt+P</kbd>) is grouped instead of one long flat list – Frame/Section/Main tabs (only shown when they'd actually hold something), each with collapsible Notes/Transform/Video/Timing sections, plus a filter box that jumps straight to a property by name across every tab and group
* feat: <kbd>Alt+V</kbd> adds a video-point at the video's current playback time, the video counterpart to the existing <kbd>Alt+S</kbd> step-point shortcut – both now open the panel first if it was closed, instead of silently doing nothing (or, previously, guessing at a stale button left over from a different frame)
* feat: <kbd>Alt+,</kbd> / <kbd>Alt+.</kbd> mark a video's trim start/end (`sli-video-cut`) at the current playback time without opening the panel at all; both are undoable (changed from <kbd>Alt+[</kbd> / <kbd>Alt+]</kbd> for Czech keyboard compatibility)
* fix: <kbd>Alt+S</kbd> / <kbd>Alt+V</kbd> no longer auto-open the properties panel – the points are created silently, letting you decide when to view them
* feat: step-points and video-points can be dragged to reorder them, instead of only via a full delete-and-re-add
* fix: <kbd>Alt+S</kbd> used to click "whichever + button happens to be second in the DOM" – fragile once a property duplicates across ancestor levels, and wrong outright after switching frames with the panel closed. It now targets the current frame's own point editor directly
* fix: the frame's own `rotate`/`step-points`/`video-points`/`playback-rate`/`video` row only showed a bare ancestor tag ("- ARTICLE:") with no property name, making stacked rows indistinguishable; inactive Section/Main tab buttons were unreadable (black text on near-black)
* fix: `video-cut` always read back empty for a video with `sli-src` set (the common case for imported media) – it was read via `get_filename()`, which prefers `sli-src`, but the trim fragment only ever lives on `src`
* enh: that same duplicate row is now hidden by default when there's only one image/video in the frame and no value set there yet (the case it actually matters – more than one media element per frame – is rare), with a "+ set for the whole frame too" link to reveal it

### Import
* feat: **Group by** – a drop can be split into sections right at the import (folder, day, month, year or camera), instead of landing as one long section to be regrouped afterwards. The folder and the file dates are known from the files themselves, so those sections are built while the frames are, in a single pass; the camera (and a date correction, when the file's modification time lies about the photo) needs EXIF, which is read in the background – the presentation shows up immediately and re-groups itself exactly once, when the whole batch has been read, never photo by photo. The choice is remembered in the browser, and "regroup by folder / by camera" joined the grid's ribbon menu as well
* fix: dropping a big folder in used to freeze the browser and eventually kill the tab – every dropped file was copied into the memory in full (a 45 GB folder meant 45 GB of RAM) and *all* of the frames were preloaded at once, however far away. Files are now referenced where they lie on the disk and only the usual preload window is loaded up front, so thousands of photos and videos are imported without the memory going anywhere. EXIF reading is throttled as well, and building thousands of frames still freezes the tab for a while – a full-screen "Importing…" banner now covers that stretch instead of a corner spinner easy to miss, and the progress circle shows a percentage instead of a raw count so it no longer spills outside the ring on a five-figure import
* fix: a photo whose EXIF data reaches past the header slice we read for it (large embedded thumbnail, verbose MakerNote) made the vendored EXIF reader throw an uncaught error – harmless (that file just falls back to its own file date) but alarming during a big import, since it read like a crash and popped a toast per affected file. Downgraded to one quiet console line

### Performance
* fix: any re-layout of a large presentation (sorting, grouping, renaming, deleting or importing frames – anything that reruns `reset()`) froze the browser for tens of seconds on ten thousand frames, and the more thumbnails the grid held, the longer it took. Every frame looked its preview up by scanning the whole document; previews are kept in a lookup table now, so the pass is linear again (11 000 frames with a fully loaded grid: 4.4 s → 0.1 s)
* fix: deleting frames one by one from the grid (the tile's ✖ button) re-ran the whole `reset()` per click; a burst of consecutive deletes now coalesces into a single reset. `reset()` itself is also leaner – frame repositioning writes styles directly instead of through jQuery, and tags are looked up from one localStorage scan instead of one read per frame (8 000 frames: reset() 300 ms → 130 ms)

### Grid
* feat: sticky section headers – when scrolling through the grid, the current section's header stays pinned to the top, so you always know which section you're in. Ribbons are now built for the whole presentation up front (they carry no media, so this is cheap) instead of streaming in with the frame thumbnails – otherwise the current section's own header could sit outside the lazy-loaded window and never appear at all when the grid opened scrolled deep into it, and the container's true scrollable height would run far past the loaded thumbnails, stalling further loading once scrolled past them
* feat: a section's ▶/▼ toggle (or <kbd>Alt+O</kbd> for the current one) collapses it in place, hiding its frames and any nested subsections behind a single-line ribbon – and "collapse all"/"expand all" on the presentation's or a section's own menu does the same for everything nested under it at once. A collapsed ribbon still stays sticky, so a long album can be scanned section by section without loading a single thumbnail
* fix: a sticky section ribbon spilled past both edges of the grid instead of spanning it – its horizontal margin/padding added on top of an already-100%-wide flex box
* fix: every ribbon reserved space for two rows of hover-only menu buttons whether or not they were showing, making each sticky header far taller than the single line of text it actually needed
* fix: a ribbon's hover-menu dropdown (sort/regroup/…) rendered clipped and unreachable – the single-line collapse trick above hid it with `overflow:hidden`, cutting off the dropdown along with the row it was collapsing
* fix: the "Presentation" ribbon no longer stays stuck to the top alongside the current section's – it isn't a section itself and stacking it as a second sticky row said nothing a section header didn't already
* fix: a ribbon's hover-menu dropdown was cut through by a black band – the sticky ribbon below it painted over it; and a dropdown pushed down to clear the second menu row closed before the pointer could reach it, the gap in between not counting as hover any more
* enh: while the grid is open, thumbnails load nearest-to-the-scroll-position first (until now: nearest to the frame being played), and the grid stops paging further batches in while the tiles already queued are still fetching – scrolling used to leave the section on screen blank while thumbnails for sections far below it were being fetched, the growing grid carrying the presenter far past what they were looking at
* enh: the ribbon menu whose dropdown is showing has its own label marked, so it is clear whether the open list belongs to "sort" or to "order" just below it
* fix: scrolling up through a long presentation could visibly jump backward and seem to loop over the same thumbnails – loading earlier frames re-anchors the scroll position to stay put, but the browser's own CSS scroll anchoring was doing the exact same correction at the same time, so both applied and overshot past the intended spot
* fix: expanding a section far from wherever the grid's lazy-loaded window last was showed nothing – merely un-hiding its frames does nothing when none were ever rendered there to begin with; expanding now also loads that section's own frames and scrolls to them
* feat: "regroup by …" orders sections in either direction now (⇑/⇓ per criterion) – tag/folder/camera/date sections used to only come out in whichever order the regroup happened to build them in
* fix: regrouping by hours/days/weeks/months/years lumped every photo without EXIF into a single "unknown" section – the file's own modification date, which such a photo falls back to, is written in a form the date parser rejected
* fix: the mouse wheel over a video tile scrolls the grid again. The film-camera badge marking a video is sized for the shrunken clone of a whole screen, but a video-only frame's tile is not scaled that way, so the badge landed there unshrunk at 300px – spilling out of the cell and turning it into a scroll box of its own, which swallowed the wheel. It now sizes itself against the tile, and a preview never scrolls at all
* fix: sorting subsections alphabetically re-appended one section at a time, reflowing the whole document per section – a sort spanning thousands of subsections now moves each parent's children in a single batch
* fix: "regroup by tags/date" re-ran a document-wide selector to find each frame's target section – same O(n²) class of freeze as the thumbnail lookup above, now a lookup table built once per regroup
* fix: a long-press on a thumbnail now selects it, the touch equivalent of Ctrl/Shift-click – there was previously no way to build a multi-selection on mobile at all, since both the modified click and the drag-marquee only listen for a mouse
* fix: a ribbon's dropdown menu (add/sort/regroup/…) could still render clipped near the bottom of the screen – a different overflow source than the one already fixed above (the grid's own scroll container, not the ribbon's collapse trick). It now flips upward when there's no room below, and is capped/scrollable as a last resort
* feat: "collapse all"/"expand all" are now one "collapse ▾" dropdown instead of two separate buttons, and <kbd>Alt+Shift+O</kbd> does the same for the current section as the keyboard equivalent of <kbd>Alt+O</kbd>
* fix: Up/Down/PageUp/PageDown/Left/Right navigation ignored collapsed sections, still stepping through their hidden frames one by one instead of passing straight over them – Left/Right in particular used the plain, section-oblivious frame stepping that ordinary (non-grid) playback also relies on, so it never even considered whether a frame sat inside a collapsed section
* fix: a section holding actual frames was still, under the hood, treated by the keyboard-navigation model as if it were empty – jQuery's own `.find()` gives up on a selector shaped "ancestor descendant" when the "ancestor" part is actually an ancestor of the search root rather than inside it, always coming back empty regardless of what's really there. Every section boundary was quietly forcing the cursor to stop on its own name first before entering its frames
* fix: a row-1 ribbon dropdown (add/sort/collapse) opened right on top of the frame-ops row below it, covering "order ▾"/"regroup ▾" – it now clears that row instead
* fix: <kbd>Alt+O</kbd>/<kbd>Alt+Shift+O</kbd> always collapsed the section the actual current frame lives in, even while the keyboard cursor was pinned elsewhere (an arrow-navigated ribbon) – they now follow the cursor
* enh: the section the keyboard cursor is currently at now colors its own ▶/▼ toggle – whether pinned to a ribbon (arrow-navigated there, or Ctrl+V's destination, which also gets the existing dashed outline) or just being browsed frame by frame, so which section it actually is stays obvious at a glance either way
* fix: after Left/Right moved the cursor to a different column, Up/Down kept snapping back to the column it was in before that move – the remembered "aimed-for" column that keeps vertical navigation in a straight line wasn't forgotten on a horizontal step

### Docs
* docs: a "Large collections" section – 10 000 photos / 100 GB in one presentation, why it works (paths, not media; a 50-ahead/20-behind load window; lazy grid previews) and what to prepare for it

## 1.2.0 (2026-08-28)

* feat (notes): presenter's notes can finally be written from the app – a *notes* field at the top of the properties panel (<kbd>Alt+P</kbd>) and a roomier "Presenter's notes…" dialog (<kbd>Alt+Shift+N</kbd> in editing mode). Both land in the very same HTML comment as hand-authored notes, are undoable, and reach an open auxiliary window right away
* feat (aux window): it became a two-by-two grid of configurable sectors – each may show the current slide, the next slide, the notes, the *next frame's notes* or nothing at all, and the three splits dividing the window are adjustable too. An emptied sector takes no room, which is how the familiar layout (slides left, full-height notes right) still comes out of the box. It is all set from one ⚙ knob in the window's corner, or from the main window with "Auxiliary window layout…" (<kbd>Alt+Shift+W</kbd>) – changes preview live, Cancel puts them back. The arrangement is the presenter's, not the presentation's, so it rides in the URL hash (`aux=`, `aux-size=`) instead of being exported
* fix (playback): pressing Home while already on a stepped frame could leave a later step wrongly shown instead of resetting them all to the first step

## 1.1.0 (2026-08-26)

* feat (grid): the grid guesses the tile shape from what the presentation actually holds – photo-only frames get the 4:3 photo tile, authored frames with a layout of their own keep the screen's shape so the overview still resembles what the audience sees. <kbd>Alt+A</kbd> (or the ▭ button) cycles 4:3 → square → screen shape by hand
* feat (grid): "show whole frames" (<kbd>Alt+C</kbd>) stops cropping thumbnails to their tile and letterboxes each frame whole instead – a quick way to check composition or tell portrait shots from landscape ones
* enh (grid): thumbnails crop from slightly above the middle rather than dead centre – a phone photo's subject is nearly always in the upper half, so a centred crop tended to eat it and keep the floor
* feat (grid): tile captions – <kbd>Alt+F</kbd> cycles nothing → file name → file name and capture date, laid over the foot of each thumbnail, so a frame can be found by name instead of having to be recognized from a cropped preview
* enh (grid): the column count (<kbd>+</kbd>/<kbd>-</kbd>) is remembered for next time instead of resetting on every open, and can no longer be stepped down to zero, which used to divide the tile width by it and break the layout
* fix (playback): pressing Home now resets to the first step too

## 1.0.0 (2026-07-25)

* BREAKING: all app-owned attributes moved from `data-*` to a dedicated `sli-*` prefix (ex. `data-duration` → `sli-duration`) – every `sli-*` attribute is now unambiguously ours. Presentations exported before this change are not supported anymore; unless you replace the string manually.

### Grid & UI
* feat (grid): complete redesign with inline renaming of section titles and the top-level "Presentation" ribbon (click to edit, <kbd>Enter</kbd>/click-away commits, <kbd>Escape</kbd> discards, writes `sli-title` only), file-manager style multi-selection (<kbd>Shift+Arrow</kbd>/<kbd>Shift+click</kbd> for ranges, <kbd>Space</kbd>/<kbd>Ctrl+click</kbd> for toggle, <kbd>Ctrl+A</kbd> for all, <kbd>Ctrl+C</kbd>/<kbd>X</kbd>/<kbd>V</kbd> for copy/cut/paste with undoable steps, dragging and rubber-band selection for bulk operations), powerful per-tile and aggregate loading spinners (per-tile shows buffered percentage and queue status, clicking aggregate spinner toggles a plain list of all in-flight files, queue-wait timing decoupled from fetch timing so tiles don't wrongly appear stuck), arrow-key navigation (<kbd>↑</kbd>/<kbd>↓</kbd>/<kbd>PageUp</kbd>/<kbd>PageDown</kbd>) now lands on empty subsection ribbons as paste targets with proper row jumping, unified ribbon menus for both sections and the presentation (order/add/regroup for frames, add/sort/flatten for subsections, with hover tooltips), nested subsections with indentation levels, full "Loose frames" dividers (appear in sections, not just at top level, handle edge cases where subsections insert before loose frames), thumbnail tiles crop to fill their space (`object-fit: cover`) instead of letterboxing, recursive frame counting in section headers, proper `<div>`-wrapper navigation for grouped frames; all rendering and layout bugs fixed (Delete hotkey on ribbon paste-targets, Delete on top-level Presentation ribbon, hash-restore grid visibility and hotkey gate, sort-order swapped labels, grid spinner overlapping main view, tile spinner infinite loops, percentage math/-Infinity% edge case, tile sizing CSS specificity, Presentation header frame count)
* feat (naming): a presentation can now be named – type it into the field on the splash screen (blends in as the "Start presenting" label until hovered/focused, which reveals it's editable), hit <kbd>Alt+N</kbd> during playback, use the field at the top of the export dialog (<kbd>Ctrl+S</kbd>), or click the "Presentation" title directly in the grid overview. The name lives in `sli-title` on `<main>` (the same attribute a `<section>` uses one level up), is mirrored to the document `<title>` (browser tab), and – slugified – becomes the **export filename**, so a presentation named *Dovolená 2019* exports as `dovolena-2019.html` instead of the eternal `slidershow.html`; the `TAG-NAMES` localStorage cache is now keyed by the presentation name (falling back to the file name) instead of the file name alone, so several differently-named presentations dropped into the same generic URL (ex. `slidershow.html`) no longer share – and overwrite – one another's cached tag names, and renaming a presentation migrates its cached entry to the new key instead of orphaning it
* feat (menu): the "Recent" presentations list now shows frame count and photo date range (month granularity) for each saved presentation – e.g. `12 frames · 2019-06 – 2019-08` — helping you find the one you want quickly. Old entries from before this feature lack the dates and just show the count
* feat (menu): quick play-mode buttons next to Start — **⏱ 5 s** / **⏱ 10 s** launch straight into auto-forward, **🔁 Kiosk** auto-forwards and loops back to the first frame at the end; the splash also shows a summary of what's loaded (frames / videos / sections) and a "Recent" list of the last presentations you opened. The now-redundant "Press F1" hint (the command palette replaces it) is gone
* feat (hud): a thin countdown bar at the bottom edge shows the time until the next auto-forward; off by default, toggle with <kbd>Shift+C</kbd>, presettable from the hash (`#&state=progress`)
* feat: command palette
* enh (hud): notification toasts stay up longer for longer messages instead of a fixed 2s, and a new "Notification history" command lists the last 50
* enh (menu): the "Recent" presentations list now falls back to `sessionStorage` when `localStorage` is unavailable (e.g. on `file://`, private browsing mode); session-only entries are marked distinctly (muted, italic) so you know they won't persist after the browser closes; the Append frames panel is collapsible – folded when a presentation is loaded (Start is the primary action), unfolded when empty, auto-unfolds on file drag; the Defaults form folds separately
* enh: script tags are marked `crossorigin` so an uncaught error anywhere in the app (loaded off a CDN) surfaces its real message/file/line in the error toast instead of an opaque "Script error."; unexpected JS errors pop up as a toast instead of dying silently in the console

### Export
* fix (export): offline exports no longer black-screen when opened without network. Leaflet was deliberately left out of the offline bundle ("maps need network for tiles anyway"), but the library loads by default and its failed CDN fetch rejected the boot, blanking the whole app – it's now bundled like every other vendor lib (offline the map just has no tiles). A "Copy into a folder" export opened from `file://` also black-screened, because jQuery (via `document.write`) and textFit/wheel-zoom kept their `integrity`/`crossorigin` on the rewritten local paths, turning each load into a CORS request the `file://` origin blocks; those attributes are now dropped for non-`http(s)` sources
* feat (export): offline export – the Ctrl+S dialog's "Same folder"/"Another folder"/"Pack into one file" buttons now come with an "App's own code" radio (Load from CDN / Inline into the file / Copy into a folder) instead of a separate checkbox+button, since the three are mutually exclusive. "Inline" bundles the app's own code (vendor libs + local `slidershow/*.js` + `style.css`) verbatim into the exported file, so opening it later needs no network for anything but the map (still online-only, tiles need a network regardless). "Copy into a folder" (Chrome only) instead copies that code into `vendor/`/`slidershow/` folders next to the exported file and rewrites the head to the local relative paths – no inlining, so the exported HTML stays as small as a normal export
* feat (export): a new "Media paths" radio next to "Same folder"/"Another folder" can force every relative media path into an absolute URL against this page's own address, or force an already-absolute same-origin path back into a relative one – useful when the presentation is served from a local/dev server whose address won't be the final one, or vice versa
* feat (export): "Export all to a single file" now embeds server-hosted media too, not just drag-dropped files – any photo/video still referenced by an http(s) path is fetched and inlined as a data URI, so the one exported file is genuinely self-contained. Previously only files dropped in from disk (which carry their bytes in memory) got embedded; media loaded from a URL was left as a bare relative link. This is also the only way Firefox – which has no "Download all media to a folder" (that's Chrome/Edge-only) – can bundle server media at all. Media that can't be fetched (a relative path on a `file://` presentation, or a cross-origin URL blocked by CORS) is left as a link and reported, so you see exactly how many made it in
* feat (export): a new "Download all media to a folder" button (Chrome only, next to "Pack into one file") copies every photo/video as a real file into a `media/` folder next to the exported HTML and rewrites `sli-src` to point there – unlike "Pack into one file" the exported HTML itself stays small, and unlike "Same folder"/"Another folder" the export no longer depends on wherever the media used to live. Frames that aren't in memory or fetchable over http fall back to the same "pick a source folder" prompt as "Export tags to folders…"
* feat: "Export tags to folders…" (<kbd>Ctrl+Shift+S</kbd>, Chrome/Edge) copies one folder per named tag, with `tags.json` + `<tag>.txt` alongside; the source folder (for photos not currently loaded in memory) is searched recursively, so a common ancestor of several subfolders works, can be changed at any time via "Change source folder…", and missing files can be retried against a different folder without re-exporting everything
* enh (export tags): "Export tags to folders…" no longer copies every tagged photo again into a redundant catch-all folder (removes redundant catch-all folder copy), now offers "Write tags.json"/"Write a `<tag>.txt` file per tag" checkboxes to skip either manifest, in Firefox provides direct download buttons for `tags.json` and per-tag `.txt` files without the photos, downloads photos served over http(s) instead of only reading in-memory/on-disk files (relative paths resolve against the presentation's URL, or against a "Base URL" field when opened from `file://`), exports *unnamed* tags too into `tag-<digit>` folders, shows a per-tag table (name → count) plus total size (summed from in-memory files, with count of files whose size isn't known without network/disk read)

### Tagging
* feat (tagging): "Filter by tag…" shows only frames carrying any of the checked tags (OR across several), in both the grid and normal navigation; a HUD icon next to the frame counter appears while active and clears it on click
* feat (tagging): tags are now multi-valued – a frame can carry several tags at once, toggled per digit (<kbd>0</kbd> still clears all); tags can be named via a new "Name tags…" command/button (<kbd>Alt+Shift+T</kbd>, `sli-tag-names` on `<main>`), and named tags show wherever a tag is displayed (HUD, thumbnails, grid); tagging is now undoable. "Group frames according to their tag" (<kbd>Alt+Shift+G</kbd>) groups a multi-tagged frame by its first tag only, with a notice listing affected files
* feat (tagging): "untag all" button/command on a section and on the presentation (`<main>`) clears the tags from every frame inside, in one undoable step
* enh (tagging): text frames (those with no `<img>`/`<video>`) are taggable too now — `sli-tag` lands on the `<article>` itself and travels with the exported document (localStorage persistence is still photo-only, keyed by filename)
* enh (tagging): after "Group frames according to their tag" the resulting sections are ordered by tag number (1, 2, 3…) instead of by the order frames happened to appear; the untagged catch-all sinks to the end

### Playback & Media Loading
* feat: `<article sli-src>` – the `<img>`/`<video>` child is created automatically from the file extension
* feat: `sli-thumb` thumbnail preview – shows a lightweight preview while the full-quality file downloads, grid/ribbon uses it exclusively
* feat: auto-forward settable from the hash (`#1&state=duration:5`), round-trips with the auto-forward button
* feat: autostart presentation from URL hash – append `&state=start` to skip the splash screen and begin playback immediately (stackable with other state flags: `#1&state=thumbnails,grid,start`)
* feat: `sli-loop-presentation` on `<main>` — at the last frame, loop back to the first instead of stopping (kiosk / exhibition playback). Toggle live with <kbd>Shift+L</kbd>; presettable from the hash (`#&state=loop-presentation`). Distinct from the narrower-scoped, existing per-frame `sli-loop` (image animation)
* feat: when a file's full-quality download fails outright (ex: a transient network blip), a "↻ Retry" button appears where the loading spinner was (main view, centered) – click it to try again from a clean state. The grid gets an equivalent "⚠ Retry N frames" badge next to its spinner, bulk-retrying every thumbnail that failed the same way
* feat: `sli-fallback` (same template/inheritance as `sli-thumb`) points to a pre-converted alternative file that's loaded automatically when `sli-src` fails to load/decode (ex: HEIC/HEIF photos Chrome on Windows can't render); if the fallback also fails (or none is set), a toast warns about the unsupported file for the frame currently being viewed (the thumbnail, if any, stays visible)
* enh: HUD loading spinner while the current frame's full-quality media downloads
* enh: the loading spinner shows the download percentage while a video's or image's full-quality file is still downloading (video via native `progress`/`buffered`; images via a progress-tracked `fetch()`, falling back to the plain `<img>` load over `file://` or when `Content-Length` is missing)
* enh: preloading throttled & prioritized – current frame's original loads first, thumbnails stay cheap, neighbour originals download a few at a time in order of distance (no longer floods a real server)
* enh: `sli-fallback` accepts several space-separated templates, tried in order until one actually loads/decodes – lets a single `sli-fallback` set on `<main>` cover both photos and videos (which need differently-named/typed replacement files) without the generator having to know which applies to a given file
* enh: `sli-datetime` now resolves through the general `prop()` inheritance (like `sli-thumb`/`sli-fallback`/`sli-rotate`) instead of being read only off the `<img>`/`<video>` element, so it can be set once on `<article>`/`<section>`/`<main>` without a nested media tag

### Mobile
* enh (mobile): touch devices get a proper viewport meta tag with native pinch-zoom of the page disabled (correct scale instead of a shrunk, zoomable-out desktop layout), frames are laid out in a plain horizontal strip instead of the diagonal/spiral canvas (no more visible diagonal travel while swipe-dragging), no spiral fly-through or authored pan/zoom steps between/within frames (plain full-screen photo, finger-following swipe to the next like a photo-strip), the splash screen no longer reacts to swipe gestures and is skipped entirely once a presentation is loaded, the top control icons are replaced by a bottom nav bar (prev/grid/menu/next) that fades in/out on tap and mirrors the ☰ icon's status (play/pause, video rate, …), the toolbar menu shows only the handful of buttons that make sense without a keyboard, bigger grid tiles; the nav's prev/next buttons give immediate tap feedback and show a spinner if the frame doesn't arrive within 200ms; tap gestures (swipe following the finger, second tap on selected photo to enter) are now stable and responsive; pan-only-when-zoomed behavior prevents unwanted panning while not zoomed in; fixed layout bugs (toolbar buttons re-appearing despite visibility group, rotated photos showing unrotated while dragging, swipe desync and crashes, tap press feedback delay, nav button press state not showing during transitions)
* enh (mobile): swipe follows the finger in diagonal layout, ignores gestures started over the HUD, bigger tap targets on touch devices
* feat: <kbd>Alt+r</kbd> 🔄 rotates the whole view 90° – sets the same `sli-rotate` on `<main>` the Properties panel would, so every frame's photo inherits and zoom-compensates it exactly like the per-photo "Rotate right 90°" button does for one photo; handy on mobile when the phone's orientation lock disagrees with the presentation

### Maps & Navigation
* enh (map): lazy loading
* enh (zoom): faster wheel, slower touchpad

### Miscellaneous
* enh: single stylesheet source – `style.css` now uses native CSS nesting & custom properties, the LESS source is gone (needs an evergreen browser, ≳ late 2023)
* feat: grid dynamic loading, powerful grouping, etc.

### Fixes
* fix (append): a frame dropped onto "Append frames" could render blank (image never gets `src`) until you navigated away and back – newly appended frames are now preloaded eagerly instead of relying solely on the background preload queue, which a later navigation could wipe before it got to them
* fix: EXIF metadata (date, camera, GPS) show in the HUD already on the first visit of a frame, not only after returning to it
* fix: video end time `mm:ss` in a media fragment was read as `hh:mm` (60× longer)
* fix: panning the map (shown via <kbd>m</kbd>) before the first GPS frame threw an error
* fix: grouping by a tag with spaces or quotes broke mid-operation
* fix: programmatic `FrameFactory.img`/`video` without a File crashed
* fix: exif correct date format
* fix: map route was fetched and drawn twice when geometry is shown
* fix: local scripts (opened via `file://`, e.g. `presenter.html`/`tutorial_local.html`) failed to load ("source URI is not allowed"/CORS errors) since the CORS-error-visibility fix marked every `<script>` tag `crossorigin="anonymous"` by default – that only makes sense for the CDN vendor scripts, so it's now applied solely to `http(s)://` sources
* fix: a window resize right after loading a presentation (while still on the splash, before any frame is entered) threw `lastFrame is undefined` – the resize handler now repositions only once a frame is actually being presented, with a guard in `goToFrame` as a backstop
* fix: intermittent startup crash (`document.querySelector(...) is null` in `loadjQuery`) – no longer races the parser inserting the jQuery script
* fix (navigation): <kbd>Alt+PageDown</kbd> on the very first (loose, directly under `<main>`) frame jumped straight to the last slide instead of the next section
* fix (tagging): "Group frames according to their tag" now gathers *every* untagged frame (ex. cleared with <kbd>0</kbd>) into a single catch-all section — previously only frames loose under `<main>` were collected, so photos untagged inside an existing section stayed scattered there
* fix: unsaved-changes guard registered one handler per edit
* fix: progress spinner never finished when a dropped file could not be identified
* fix: the URL query string was dropped from the address bar on frame change
* fix: "Saved" could pop up before the exported file finished writing (Chrome rewrite mode)
* fix: never-rotated images no longer get a spurious rotate animation on zoom steps

## 0.9.9 (2026-02-26)
* enh: preblink protection

## 0.9.8 (2026-02-05)
* update: new mapy.com API

## 0.9.7 (2025-10-22)
* feat: mobile swipe support
* enh: shortcuts
* fix: rotation

## 0.9.6 (2024-10-17)
* video pause will not cause frame change
* more intuitive auto-forward button
* fix: video autoplay when going backwards
* video zoom
* rotation
* spare map usage

## 0.9.2
* GUI controls
* grid
* dragging import
* tutorial

## 0.8.0
* auxiliary window to track the presentation pace
* thumbnail ribbon
* support for various media formats
* header and footer template
* stable save
* F5 honours the current frame (hash)
* properties panel
* basic editing mode

## 0.7.0
Every important feature working as expected.