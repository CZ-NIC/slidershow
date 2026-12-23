# Structure

Put the presentation content into the `<main>` tag, which contains `<article>` tags (~ frames).

```mermaid
graph TD
    main["&lt;main&gt;<br/>top-level container"]
    section1["&lt;section&gt;<br/>group 1"]
    section2["&lt;section&gt;<br/>group 2"]
    
    article1["&lt;article&gt;<br/>frame 1"]
    article2["&lt;article&gt;<br/>frame 2"]
    article3["&lt;article&gt;<br/>frame 3"]
    article4["&lt;article&gt;<br/>frame 4"]
    
    img1["&lt;img&gt; or &lt;video&gt;<br/>media"]
    img2["&lt;img&gt; or &lt;video&gt;<br/>media"]
    img3["&lt;img&gt; or &lt;video&gt;<br/>media"]
    img4["&lt;img&gt; or &lt;video&gt;<br/>media"]
    
    main --> section1
    main --> section2
    main -.-> article3["&lt;article&gt;<br/>loose frame"]
    
    section1 --> article1
    section1 --> article2
    section2 --> article4
    
    article1 --> img1
    article2 --> img2
    article4 --> img4
    article3 --> img3
    
    style main fill:#e1f5ff
    style section1 fill:#b3e5fc
    style section2 fill:#b3e5fc
    style article1 fill:#81d4fa
    style article2 fill:#81d4fa
    style article3 fill:#81d4fa
    style article4 fill:#81d4fa
    style img1 fill:#4fc3f7
    style img2 fill:#4fc3f7
    style img3 fill:#4fc3f7
    style img4 fill:#4fc3f7
```

## How attributes resolve

To control the presentation flow, we use many attributes. These are resolved in the following way:

* `<div sli-attribute>` → true
* `<div sli-attribute=''>` → true
* `<div sli-attribute='true'>` → true
* `<div sli-attribute='false'>` → false
* `<div sli-attribute='1'>` → 1 (also true)
* `<div sli-attribute='0'>` → 0 (also false)
* `<div sli-attribute='value'>` → value
* `<div>` → default

An element affected by an attribute searches for it amongst its own or its ancestors' attributes.

```html
<main sli-attribute="1" >
    <img /> <!-- → value=1 -->
    <img sli-attribute="2" />  <!-- → value=2 -->
</main>
```

### The properties panel

<kbd>Alt+P</kbd> (editing mode) opens a panel listing every `sli-*` property of the current frame – its media, the `<article>`, each `<section>` around it and the `<main>`, one tab per level (switch them with <kbd>Alt+PageUp</kbd>/<kbd>Alt+PageDown</kbd>). An empty field shows the inherited value as its placeholder; a value set right on the element is outlined, the × next to it removes it. Every edit is one undoable step (<kbd>Ctrl+Alt+Z</kbd>).

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/properties.webm" title="The properties panel: filtering, a drop-down switching the backdrop off live, the × removing it"></video>

* The filter at the top is focused when the panel opens: type to find a property, <kbd>↓</kbd> or <kbd>Enter</kbd> goes to the first one.
* <kbd>↑</kbd>/<kbd>↓</kbd> move between the fields (<kbd>Ctrl+↑</kbd>/<kbd>Ctrl+↓</kbd> from a list or a textarea). <kbd>Space</kbd> and <kbd>Enter</kbd> act on the focused button, group heading or list – they never move the presentation on.
* A property with its own shortcut carries it as a badge – click it to run the shortcut (ex. <kbd>r</kbd> rotates, <kbd>Shift+B</kbd> cycles the backdrop). Changes made by a shortcut show in the panel at once.
* Properties that only change how *you* view the presentation (`sli-loop-presentation`, `sli-tag-hidden-mode`) are not undo steps; they are kept in the URL hash.

## Naming the presentation

Give the whole presentation a name with `sli-title` on `<main>` – the same attribute a `<section>`
uses for its own display name, one level up. Four places to set it: the field on the splash screen
(blends in as the "Start presenting" label until hovered/focused), <kbd>F2</kbd> during playback,
the field at the top of the export dialog (<kbd>Ctrl+S</kbd>), or clicking the "Presentation" title
directly in the grid overview (<kbd>G</kbd>) – section titles there are click-to-rename the same way.
The name is mirrored to the document `<title>` (browser tab), shown in the splash **Recent** list, and
– slugified – becomes the **export filename** (so a presentation named *Dovolená 2019* exports as
`dovolena-2019.html` instead of the default `slidershow.html`).

```html
<main sli-title="Dovolená 2019"> … </main>
```

## Exporting

<kbd>Ctrl+S</kbd> opens one dialog with a single **Export** button; everything above it says what
kind of export it will be.

**Media** – what happens to the photos and videos:

* **Referenced where they are now** (default) – writes just the presentation file, a few
  megabytes even for [ten thousand photos](organizing.md#large-collections). The **Media folder
  path** field below it says where the exported file should look for them: leave it empty for
  "right next to me", or give a path (relative to the export, or absolute) such as `media/` or
  `../shared-photos/`. It is remembered as `sli-path` on `<main>`.
    * **Media paths** – whether an already-referenced path is rewritten on the way out: kept as it
      is, forced relative (strips this server's origin off, for hosting the export elsewhere with
      the same layout), or forced absolute (resolved against this page's address, for a
      presentation served from a dev server whose URL won't be the final one). Files dropped in
      from disk carry their own bytes and are never touched by this.
* **All inside one single file** – every photo/video embedded as a data URI. One self-contained
  file, at the price of its size and a lot of memory while exporting.
* **Copied into a media/ folder next to the file** (Chrome/Edge) – self-contained like the single
  file, but the media stay real files, so the HTML stays small.

**Also carry previews and browser-compatible copies** (on by default, applies to the two options
above) – the files [`sli-thumb`](images.md#thumbnail-preview-sli-thumb) and
[`sli-fallback`](images.md#fallback-source-sli-fallback) point to travel with the media, so an
offline copy still shows HEIC photos and plays HEVC videos in Chrome and its grid stays fast. In a
media/ folder the previews go to `media/thumb/`, the compatible copies to `media/fallback/`, and the
exported templates point there (`sli-thumb="{dir}thumb/{file}.webp"`). In a single file only the
compatible copies are embedded. Fallback candidates that do not exist are skipped.
* **Split into folders by tags** (Chrome/Edge) – an album export rather than a presentation one;
  see [Exporting tags to album folders](organizing.md#exporting-tags-to-album-folders).

**App's own code** – where the exported file gets SlideRshow itself from:

* **Load from CDN** (default) – fetched again on next open, so the export needs network.
* **Inline into the file** – embedded verbatim; opening it later needs no network at all.
* **Copy into a folder** (Chrome/Edge) – written as `slidershow/` + `vendor/` folders next to the
  export, which is pointed at them.
* **Point at a copy I already have** – give a directory relative to the exported file (ex:
  `slidershow/`, `../lib/slidershow/`) or an absolute URL, and the export loads SlideRshow from
  there. Nothing is copied, so several presentations can share a single offline copy made once with
  the previous option.

The middle two have to re-read this presentation's own files, which Chrome refuses under `file://` –
host the presentation over http(s) to use them. The last one copies nothing, so it works anywhere.

### What is saved

The export is the presentation as it is now – frames, sections and `sli-*` attributes, including your
edits – without what SlideRshow adds while playing (the HUD, step classes, zoom and other inline
styles). The `style` attributes you wrote yourself and the attributes of `<html>` (`lang`…) are kept
as written.

A script of your own that changes the page after load (a syntax highlighter, a diagram renderer) would
get its output saved too. To prevent that, listen to the `sli-export` event: it is fired on `document`
just before saving, with `detail.body` and `detail.head` – an inert copy of `<body>` and `<head>` that
is about to be written. Change the copy, the live presentation stays as it is. For highlight.js:

```js
document.addEventListener("sli-export", e => e.detail.body.querySelectorAll("code.hljs").forEach(el => {
    el.textContent = el.textContent  // drop the highlighting spans
    el.classList.remove("hljs", ...[...el.classList].filter(c => c.startsWith("language-")))
    delete el.dataset.highlighted
}))
```

### Saving to the web

A presentation served with `<main sli-save-url="…">` and opened from its admin link
(`…#server-save-token=…`) saves straight back to the server: <kbd>Ctrl+S</kbd> stores it there
without asking, and the export dialog (<kbd>Alt+Shift+S</kbd>) offers **Save to: On the web** above
the file settings. If someone else saved in the meantime, you choose between reloading their
version, saving yours to a local file to merge by hand, or overwriting theirs. Frames with photos
dropped in from disk can't go to the web – a red badge in the corner warns as soon as one is
added (click it to go there), and the save lists them. The server side is up to you; see the
[protocol](https://github.com/CZ-NIC/slidershow/#save-to-the-web).

### Exporting to PDF

<kbd>Alt+Shift+P</kbd> ("Export to PDF…"), or simply <kbd>Ctrl+P</kbd>, turns the presentation into printable pages and lets the
browser write the PDF – there is no separate PDF file to download, you print to one. Pick the page
size (a 16:9 / 4:3 slide, A4 either way round, or whatever this window currently is) and whether
every [step](steps.md) gets a page of its own or the frame is shown with all of its steps at once.

SlideRshow then walks the whole presentation to load every photo, so a big album takes a while. The
pages are laid out on screen when it finishes: scroll through them, then hit **Print** (or <kbd>Ctrl+P</kbd>) and choose
"Save as PDF" in the browser's dialog, with margins set to none (the page is already exactly the
size it should be). **Close** puts the presentation back where you left it.

Each page is the frame as it really looks – same proportions, same zoom, letterboxed onto the paper
– with text staying vector-sharp rather than a screenshot. A video prints as the frame it was
showing; a map prints as a 🗺 placeholder. Frames hidden by a [tag filter](organizing.md#filtering-by-tag)
are left out, so the PDF matches what the presentation currently plays.

The same thing is reachable from a link: `presentation.html#1?print-pdf` lays the pages out on open
(`print-pdf=0` flattens the steps instead of giving each one a page).

## Frame `<article>`

Every frame is represented by an `<article>` tag.

```html
<article><img src="flower.jpg" /></article>
```

It contains arbitrary HTML code, such as images or videos (by default, one per slide). Use control attributes:

### `sli-duration`
(default `0`) How many seconds a frame step will last. By default, indefinitely (waiting for a user action).

```html
<article sli-duration="0.5">Short frame</article>
<article>You have to click to get further</article>
<article sli-duration="0.5">Short frame</article>
```

Note a video frame is an exception: it will hold till the video finishes and then change frame.

Auto-forward can also be set live with <kbd>Shift+Alt+f</kbd>, and a thin **countdown bar** at the bottom edge (toggle <kbd>Shift+c</kbd>, off by default) shows how long until the next frame.

### `sli-loop-presentation`
(default off, set on `<main>`) When the presentation reaches its last frame, loop back to the first one instead of stopping – for kiosk / exhibition playback (pair it with `sli-duration` for a hands-free loop). Toggle live with <kbd>Shift+L</kbd>, or use the **🔁 Kiosk** splash button. The narrower-scoped [`sli-loop`](#sli-loop) is a different feature – it loops several images *within* one frame.

### `sli-transition`
(default `move`) How the next frame comes in.

* `move` – the camera flies over the canvas to the frame (the whole way, even on a long jump from the grid or <kbd>Home</kbd>/<kbd>End</kbd>).
* `fade` – a crossfade: the old frame fades into the new one, regardless of where the frames lie on the canvas ([`sli-spread-frames`](#sli-spread-frames) is a separate thing – the layout). The HUD does not fade. The crossfade waits for the new frame's photo (and its [blurred backdrop](images.md#blurred-backdrop-sli-backdrop)) to be loaded, at most 0.3 s.
* `none` – an instant jump.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/transition.webm" title="A section crossfading its frames, the next one flying over the canvas"></video>

Like any property it is inherited `<main>` → `<section>` → `<article>`, and it is the **target** frame's value that counts – going back as well as forward. An unknown value means `move`; the deprecated `scroll-down` means `none`.

```html
<main sli-transition-duration="0.8">
    <section sli-transition="fade">
        <article>Fades in</article>
        <article sli-transition="move">Flies in</article>
    </section>
</main>
```

* The duration is [`sli-transition-duration`](#sli-transition-duration); while it is `0` (the default), every transition is instant.
* A step arriving before the previous transition finished (ex. holding an arrow key) is instant.
* With the system setting *reduce motion* (`prefers-reduced-motion`), `move` becomes `fade`.
* `fade` needs the browser's [View Transitions](https://developer.mozilla.org/docs/Web/API/View_Transition_API); without them it is instant.
* On a phone (touch device), `move` is instant – frames are laid as a photo strip there; `fade` crossfades after a swipe.
* The **🔁 Kiosk** splash button uses `fade` for 1.2 s, unless `<main>` sets `sli-transition` / `sli-transition-duration` itself.
* Preset from the URL hash: `#1?transition=fade&transition-duration=1`.

### `sli-transition-duration`
(default `0`) How many seconds it will take to change a frame – applies to every [`sli-transition`](#sli-transition) type.

### `sli-spread-frames`
(default `spiral`) A viewport stands for a chessboard field. This is how the frames are positioned on the chessboard.

* `spiral` (`true`)
* `diagonal` – every frame sits where [`sli-x`, `sli-y`](#sli-x-sli-y) say
* `row` – one horizontal strip, frame after frame to the right
* `column` – one vertical strip, frame after frame downwards; on touch devices a swipe up goes to the next frame

On touch devices the frames are always a plain strip: `column` stays `column`, any other value becomes `row`.

### `sli-x`, `sli-y`
Valid only for `sli-spread-frames=diagonal`. Overrides the default position. Attention: do not let frames share the same position.

### `sli-loop`
If present, images in the body will rapidly loop, creating a funny animation. (Currently only the `true` value is allowed, for an infinite loop.)

```html
<article sli-loop>
    <img src="pic1.jpg" />
    <img src="pic2.jpg" />
</article>
```

### `id`
Standard HTML ID serves for navigation.

```html
<article>
    <a href="#my_frame">go to a specific frame</a>
    <a href="#my_section">go to the first frame in a specific section</a>
    <a href="#2">go to the second frame (number may change if you add frames later)</a>
</article>
<section id=my_section>
    <article>...</article>
    <article id=my_frame>...</article>
</section>
```

### `sli-tag`
Set by the [tagging feature](organizing.md#tagging) on the frame's `<img>`/`<video>`, not hand-authored. Space-separated list of digit tokens, e.g. `sli-tag="1 2"` for a frame in both tag 1 and tag 2.

### `sli-tag-names`
On `<main>`: pipe-delimited display names for tags, position = digit (`sli-tag-names="rodiče | vedoucí"` names tag 1 "rodiče" and tag 2 "vedoucí"). Backslash-escape for literal pipes: `sli-tag-names="role\|with\|pipes | other"`. Digits past the list still work, shown as bare numbers.

### `sli-tag-hidden`
On `<main>`: space-separated digit tokens of [tags](organizing.md#hiding-tags) marked hidden, e.g. `sli-tag-hidden="0 2"`. `0` is a sentinel meaning "frames carrying no tag at all" (the digit `0` can never be a real tag – it clears a frame's tags instead). Set from the "Name tags…" dialog, not hand-authored.

### `sli-tag-hidden-mode`
On `<main>`: one of `dim` (default), `hide`, `show` or `lock` – how frames matched by `sli-tag-hidden` are treated, see [Hiding tags](organizing.md#hiding-tags). Written directly (not undoable) by the "Cycle hidden-tag view" command; overridable per-session via the URL hash.

### `sli-rotate`
**(number in degrees)** Any content can easily be rotated. Use the buttons in the menu to rotate live, or <kbd>r</kbd> / <kbd>Shift+R</kbd> – undoable like any other edit.

### `<!-- presenter's notes -->`
You may use HTML comments just before the frame or as the first frame child. Markdown syntax is supported. These will be displayed in the [auxiliary window](organizing.md#auxiliary-window) while presenting.

Notes can be written from the app too, no hand-editing needed: the *notes* field at the top of the properties panel (<kbd>Alt+P</kbd>), or the roomier "Presenter's notes…" dialog (<kbd>Alt+Shift+N</kbd> in editing mode, <kbd>Alt+E</kbd>). Either way the text ends up in the very same HTML comment, so it survives an export. Emptying the field removes the comment. A frame with notes shows a small 📝 in the bottom-left corner of its tile in the grid and the thumbnail ribbon; hover it to read the notes' first line.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/notes.webm" title="Writing presenter's notes with Alt+Shift+N and finding them by the notes badge in the grid"></video>

Before the frame:

```html
<!-- I should talk about cats. -->
<article><img src='cat.jpg' /></article>
```

Inside the frame:

```html
<article>
    <!-- I should talk about cats. -->
    <img src='cat.jpg' />
</article>
```

## Frame group `<section>`
`<article>` tags may be encapsulated into (nested) `<section>` groups. A `<section>` has the same attributes as an `<article>`.

```html
<section sli-duration='0.5'>
    <article>Short frame (inherits 0.5)</article>
    <article sli-duration='0'>You have to click to get further.</article>
    <article>Short frame (inherits 0.5)</article>
</section>
```

As the ultimate default, the `<main>` tag may be used.

```html
<main sli-duration='0.5'>
    <article>Short frame (inherits 0.5)</article>
</main>
```

### Nested `<article>` tags

You may nest an `<article>` beneath another one, which causes the children to be hidden and shown on top of the parent when their time comes.

```html
<article>
    <img src="flower.jpg" />
    <article>That is a flower!</article>
</article>
```

## Template

### Header and footer

`<header>` and `<footer>` tags used within a `<template>` are automatically inserted into frames that do not yet contain such tags. (Put the `<template>` outside `<main>`.)

```html
<template>
    <footer>This is the default footer</footer>
</template>

<main>
    <article>
        Here we get an automatic footer
        <!-- Inserted: <footer>This is the default footer</footer> -->
    </article>

    <article>
        No footer will be appended here
        <footer></footer>
    </article>
</main>
```
