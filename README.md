# SlideRshow – more than a slideshow

[![Run now!](https://img.shields.io/badge/Run_now!-green.svg)](https://cz-nic.github.io/slidershow/slidershow.html)
[![Docs](https://img.shields.io/badge/Docs-blue.svg)](https://cz-nic.github.io/slidershow/docs/)

Have you ever wanted to show your friends media from holidays? How cumbersome it was to mix photos and videos? Enough of frame transitions? Dreaming about a fully customisable presentation experience? Presentation file size huge? This HTML-based presenter lets you show your contents just the way you desire. Either launch it and drag the files in, or fully define all the properties.

**[▶ Run it now](https://cz-nic.github.io/slidershow/slidershow.html)** · **[📖 Documentation](https://cz-nic.github.io/slidershow/docs/)** · **[✨ Tutorial](https://cz-nic.github.io/slidershow/extra/tutorial.html)**

<!-- MEDIA: hero.webm — drop a mix of photos+videos onto the menu, hit Start, show a few transitions/zoom. Generate via Playwright once demo photos provided. -->

## Why SlideRshow?

* **A media player** that handles photos *and* videos in one ordered playlist and supports video zoom — unlike Nomacs, VLC, Windows Photo Viewer or Google Photos. It scales: **10 000 photos totalling 100 GB** open as a single presentation, because the media is linked, never loaded up front.
* **An organizer** – simply tag photos as you browse them, then regroup them into albums for a screening.
* **Presentation software** with a ridiculously small file size – you link local or online files instead of copying gigabytes of media onto slides. Plus super easy video trimming.

## Quick start

The application **runs in the browser** – open the SlideRshow **[right now](https://cz-nic.github.io/slidershow/slidershow.html)**, drag & drop your media in, and start. Nothing is uploaded anywhere – there is no server.

Or embed it on any page with a single tag:

```html
<script src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow@latest/slidershow/slidershow.js"></script>
```

## Presentation names

Every presentation can have a name, which you set on the splash screen (hover the "Start presenting" label to reveal the editable field), with <kbd>F2</kbd> during playback (in the grid, <kbd>F2</kbd> renames the section of the cursor), via the export dialog (<kbd>Alt+Shift+S</kbd>, or <kbd>Ctrl+S</kbd> when no save target is known yet), or by clicking the "Presentation" title in the grid overview. The name is stored in the document `<title>` (browser tab) and in the `sli-title` attribute on `<main>`, travels with exported files, and – when you export – the name is slugified to become the filename (e.g. *Dovolená 2019* → `dovolena-2019.html` instead of the generic `slidershow.html`). Several differently-named presentations can coexist under the same URL without their cached tag names interfering with each other.

To generate a presentation from a sheet and to prepare thumbnails (`sli-thumb`) and browser-compatible conversions (`sli-fallback`), see the partner tool [slidershow-builder](https://github.com/CZ-NIC/slidershow-builder/). An export that copies the media into a folder (or one file) takes those along.

## Save to the web

SlideRshow has no server part, but it can save a presentation back to any server that speaks this small protocol – so an admin can reorder or remove photos online and press <kbd>Ctrl+S</kbd>:

* The page turns it on with `<main sli-save-url="URL">` (relative or absolute).
* The admin opens the page with `#server-save-token=<token>` in the address. The token stays in the address (SlideRshow keeps it there as the hash changes), so a reload can still save – treat the address as a password. Nothing else stores it: the page may run in a sandbox with no storage. Without the token nothing changes – visitors get the usual export.
* At start, `GET URL` → `200` with the stored HTML and an `ETag` header, or `404` = nothing saved yet.
* <kbd>Ctrl+S</kbd> → `PUT URL` with `Authorization: Bearer <token>`, `Content-Type: text/html; charset=utf-8` and `If-Match: <etag>` as received, weak `W/"…"` included (`If-None-Match: *` for the first save). The body is the same HTML as the export *Referenced where they are now*: media paths and the app's `<script src>` unchanged.
* Answers: `200`/`201` + the new `ETag`; `401`/`403` wrong or missing token; `412` saved by someone else meanwhile (the admin may reload, save a local copy or overwrite); `413` too big; `422` refused, body `{"error": "…", "details": ["…"]}`.
* The page may run in a CSP sandbox with origin `null`, so the server answers CORS: `Access-Control-Allow-Origin: *`, `Allow-Methods: GET, PUT`, `Allow-Headers: Authorization, Content-Type, If-Match, If-None-Match`, `Expose-Headers: ETag`. No cookies – the token is the only authentication.
* Frames whose media exist only in the browser (dropped from disk, or `blob:`/`data:` URLs) can't be saved to the web; a red badge says so as soon as one appears, and Ctrl+S refuses and lists them.

## Documentation

Full docs live at **[cz-nic.github.io/slidershow/docs](https://cz-nic.github.io/slidershow/docs/)**:

* [Playback – controls & start](https://cz-nic.github.io/slidershow/docs/playback/) – shortcuts, splash quick-play modes, URL-hash presets.
* [Organizing & tagging](https://cz-nic.github.io/slidershow/docs/organizing/) – thumbnails, grid multi-selection, additive <kbd>Shift</kbd> ranges, section shortcuts (<kbd>Alt+PageUp/Down</kbd> jump to a section, <kbd>F2</kbd> rename, <kbd>Ctrl+X/C/V</kbd> on a pinned section, <kbd>Alt+Shift+A</kbd> select its frames), tagging, tag export to albums.
* [Structure](https://cz-nic.github.io/slidershow/docs/structure/) – the `<main>`/`<section>`/`<article>` model and how `sli-*` attributes resolve.
* [Steps](https://cz-nic.github.io/slidershow/docs/steps/), [Images](https://cz-nic.github.io/slidershow/docs/images/), [Video](https://cz-nic.github.io/slidershow/docs/video/), [Text & maps](https://cz-nic.github.io/slidershow/docs/text-maps/) – per-content reference.
* [Embedding](https://cz-nic.github.io/slidershow/docs/embedding/) *(experimental)* – running SlideRshow inside an `<iframe>`, driven by `postMessage`.

## License

GNU GPLv3.
