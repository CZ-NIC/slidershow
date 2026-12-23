# Images `<img>`

## Exif info
We try to fetch Exif data for images.

* `sli-device`: maker and model
* `sli-datetime`: picture time stamp (or fallback to file modification time)
* `sli-gps`: point on the map (the HUD map will be automatically displayed in the corner)
* `sli-folder`: the folder the file was imported from (not EXIF – it comes from the drop itself, see [grouping on import](organizing.md#grouping-on-import))

However, this is a non-trivial task since the browser protects your photos' privacy. This works for images you drag and drop inside, and images from the web (with a permissive CORS policy). Reading the Exif of local images you merely mention in the document works only with the browser [CORS disabled](https://stackoverflow.com/questions/4819060/allow-google-chrome-to-use-xmlhttprequest-to-load-a-url-from-a-local-file) – do that only if you know what you are doing.

## Zoomable

Zoomable on click / mouse wheel or via a button from the menu. You can zoom either an image or a video. Use <kbd>arrows</kbd> to crawl over the picture when zoomed. Even multiple arrows work at once. If you need the arrows to control the video playthrough, use <kbd>Ctrl+arrows</kbd> (works for both Firefox and Chrome).

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/zoom.webm" title="Wheel-zooming into a photo and arrow-crawling around it"></video>

### `sli-step-points`

An array of points an image should pass through. The first is the initial image position. Works for the image itself or any contained image.

Point: `[left = 0, top = 0, scale = 1, transition_duration = sli-step-transition-duration | sli-transition-duration, duration = sli-step-duration | sli-duration, sli-rotate ]`

The first point is a state, not a step – the frame simply appears in it, with no animation, even when
it is zoomed in. (The same goes for entering a frame backwards: you land on its last point at once.)
Want the frame to start unzoomed and only then zoom in? Prepend the neutral point `[]` and make the
zoom a regular step – that way you also control how long the whole image is held: `[[], [100,10,2]]`.
Alternatively, fill in `transition_duration` on the first point; there is nothing to transition from,
so that slot means "zoom in from the neutral position when the frame opens".

In this example, the image starts at `[100, 10, 2]`, then zooms out `[]` (instantly, no delay), then goes slowly (note the delay parameter) to `[150,10,3,3]`. Next, while using the default `transition_duration` (note the `null` -> becomes `1.5`), we set `duration` to 0.5 second for this step only `[200,10,4,null,.5]`.

```html
<article sli-transition-duration=1.5>
    <img sli-step-points="[[100,10,2], [], [150,10,3,3], [200,10,4,null,1] , [250,10,5] , [300,10,6] , [350,10,7]]" src="..."/>
</article>
```

Position `0,0` is at the image centre. Its real dimension is taken into account so the value remains stable while changing the browser size (different displays). We recommend using the property panel (<kbd>Alt+P</kbd>) to determine the coordinates – <kbd>Alt+S</kbd> adds a point at the image's current position without even opening the panel first (on a video, the same key marks a [video point](video.md#marking-points-while-watching) at the current time). Drag a point onto another one in the panel to reorder them.

!!! tip "Seeing the points without the panel"
    In [editing mode](playback.md) (<kbd>Alt+E</kbd>), a frame that carries points shows them as
    pills in the top-right corner whenever the property panel is closed – 📸 for `sli-step-points`,
    🎬 for [`sli-video-points`](video.md#sli-video-points). So it is visible at a glance that a
    frame has points at all, and that <kbd>Alt+S</kbd> / <kbd>Alt+V</kbd> just added one. The pills
    are fully interactive without the panel: click one to edit that point (a step-point follows
    whatever you zoom/pan to, a video point shows [its rules](video.md#editing-a-point-afterwards)),
    double-click to remove it, and use the trailing **+** to add one. The point being edited, or one
    just added, gets a row of its own fields below it – for a step-point the two number inputs
    (<kbd>Alt+I</kbd> / <kbd>Alt+U</kbd>) setting its `transition_duration`/`duration`.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/points-badge.webm" title="Adding step-points from the corner badge in editing mode"></video>

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/step-points.webm" title="Composing sli-step-points in the property panel and stepping through them"></video>

Every image in the sections slowly zooms out from the centre. (Images in header and footer are ignored.)

```html
<section sli-step-points="[[0,0,15], [0,0,1,5]]">
    <article><img src="..."/></article>
    <article><img src="..."/></article>
    <article><img src="..."/></article>
</section>
```

## Caption

Put a `<figcaption>` next to the image (or video) to show a caption over the bottom of the frame – white text on a dark fade. It does not take part in the frame's layout: the photo still fills the whole frame exactly as if it were alone, the caption is not zoomed with it, and it arrives and leaves together with its frame. Any HTML goes inside; restyle it with `article > figcaption` in your own CSS.

```html
<article sli-src="flower.jpg">
    <figcaption><i>Greetings from the garden!</i><br><b>— Jane</b></figcaption>
</article>
```

The [clip in the next section](#blurred-backdrop-sli-backdrop) ends with a caption.

In the grid overview, a photo's tile does not show its caption (it would bury the tile); a frame with further content is previewed as a whole, caption included.

## Blurred backdrop (`sli-backdrop`)

A photo whose shape differs from the screen's – typically a portrait photo on a landscape projector – does not sit between black bars: the empty space is filled with a blurred, darkened copy of the photo. It belongs to the frame, so it moves and fades together with it.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/backdrop.webm" title="A portrait photo with a blurred backdrop, Shift+B switching it off and on, then a figcaption"></video>

* `auto` (default) – behind every photo frame (a frame holding just its photo, a [caption](#caption) aside), not behind a slide of your own layout, a video or a map
* `blur` – behind any frame with an image, slides of your own layout too
* `none` – plain black

Set it on `<main>` for the whole presentation or on a single `<article>`/`<section>`; cycle it live with <kbd>Shift+B</kbd>, or preset it with `backdrop=none` in the [URL hash](playback.md#url-hash-presets).

It costs next to nothing: the photo (its [thumbnail](#thumbnail-preview-sli-thumb), if there is one) is drawn once into a 64px picture which the browser merely stretches – nothing more is downloaded (see below for the exception), and no blur is computed while the frames move. A photo from another domain cannot be read like that unless its server allows it (`Access-Control-Allow-Origin`): then the photo is fetched once more as a CORS request and painted cheaply too. Otherwise CSS blurs the photo itself, which looks the same but costs more on a slow machine. The [data saver](playback.md#data-saver) skips that extra download.

```html
<main sli-backdrop="none"> <!-- the whole presentation in plain black … -->
    <article sli-src="portrait.jpg" sli-backdrop="auto"></article> <!-- … but this frame -->
</main>
```

## Panoramic images

### `sli-panorama`
A photo much wider than the screen is first shown filling the screen and slowly panned along, then zoomed out to the whole of it. A tall photo can be panned from top to bottom the same way, on request. This delays the `<article>`'s [`sli-duration`](structure.md#sli-duration). The panorama is not a step: Space or a click on the photo skips it, an arrow goes straight on to the next frame. It is planned for the current window, so a window resize plans it anew; a PDF export shows the whole photo.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/panorama.webm" title="A wide photo panned along and then shown whole; a tall one panned top to bottom"></video>

The value is a list of tokens, each optional, in any order:

| token | meaning |
|---|---|
| `wide` (default) / `tall` / `both` | only wide photos / only tall photos / both |
| `always` | wide and tall photos alike, as soon as they are larger than the screen and of other proportions – the threshold is ignored |
| `none` | never |
| a number, ex. `1.6` (default) | the threshold: how many times the photo's proportion has to exceed the **screen's** one. A 2.17:1 phone photo on a 16:9 screen is 1.22 times wider – no panorama; a 5:1 panorama is 2.8 times wider. Beware that on a landscape screen an ordinary portrait photo is tall enough: a 3:4 one is 2.4 times taller than 16:9 – so `tall` and `both` pan most portrait photos. |
| `right` / `left` | where the camera travels along a wide photo. Default: `right` (starts at its left edge). |
| `down` / `up` | where the camera travels along a tall photo. Default: `down` (starts at its top edge). |
| a duration, ex. `8s` | how long the pan takes; default about 100 px of the screen per second, at most 15 s |

Tokens are inherited one by one: `<section sli-panorama="none">` switches the panoramas of a whole section off, an image inside it with `sli-panorama="always"` keeps them, while `sli-panorama="left"` on an image only changes the direction, keeping the mode and the threshold from above. A direction only says where the camera goes, it never switches a panorama on: to pan a tall photo, give it `tall` (or `both`), ex. `<img sli-panorama="tall up">`.

```html
<main sli-panorama="both 2"> <!-- wide and tall photos, only those twice as wide/tall as the screen -->
    <article><img src="beach.jpg" sli-panorama="left 8s" /></article>
    <article><img src="tower.jpg" sli-panorama="up" /></article> <!-- tall photos pan, `both` above -->
</main>
```

The panorama is played by the same engine as [`sli-step-points`](#sli-step-points), and an image with step-points has no panorama. To fine-tune one, click *→ step-points* next to `panorama` in the properties panel (<kbd>Alt+P</kbd>): the panorama is written as three step-points (start, end, the whole photo) and the image gets `sli-panorama="none"`. Undoable.

## Preload
When you have thousands of images, your browser may choke. Use `sli-src` instead of `src` as a preload.

```html
<img sli-src="flower.jpg" /> <!-- becomes <img src="flower.jpg"> when needed -->
```

A generator may not even know the file type. Put `sli-src` directly on an empty `<article>` and the right element is created from the file extension.

```html
<article sli-src="flower.jpg"></article> <!-- becomes <article><img sli-src="flower.jpg"></article> -->
<article sli-src="clip.mp4"></article> <!-- becomes <article><video sli-src="clip.mp4"></article> -->
```

Attributes like `sli-datetime` are inherited from the `<article>` too, so a generator can put them directly there without knowing whether it will become an `<img>` or `<video>`:

```html
<article sli-src="foto.jpg" sli-datetime="2024-01-02T10:00:00"></article>
```

## Thumbnail preview (`sli-thumb`)

If your originals are large (multi-MB photos over a slow connection), let SlideRshow show a small preview first and swap in the full file only once it has fully downloaded. Set `sli-thumb` on `<main>` (or a `<section>`, or a single `<img>`/`<video>`) to a template resolved against that element's `sli-src`:

* `{dir}` – directory of the original (`photos/2024/`)
* `{file}` – full original file name (`flower.jpg`)
* `{name}` – file name without extension (`flower`)
* `{ext}` – original extension (`jpg`)

```html
<main sli-thumb="thumbs/{name}.webp"> <!-- same folder tree, different name/extension -->
```

SlideRshow itself never generates the thumbnails. The partner tool [slidershow-builder](https://github.com/CZ-NIC/slidershow-builder/) does: its `previews` subcommand writes a 320 px WebP for every photo and video frame (re-running it only touches what changed and prunes thumbnails of deleted files):

```bash
pip install slidershow-builder
slidershow-builder previews photos --preview-dir thumbs
```

```html
<main sli-thumb="thumbs/{file}.webp"> <!-- photos/flower.jpg → thumbs/flower.jpg.webp -->
```

Subfolders are mirrored (`photos/2024/a.jpg` → `thumbs/2024/a.jpg.webp`), so for a nested tree set the template per `<section>` (`sli-thumb="thumbs/2024/{file}.webp"`). You may of course prepare the thumbnails any other way (`ffmpeg`, `imagemagick`) and point the template at them. If a thumbnail is missing or fails to load for a particular file, that file is silently loaded the usual way, no error is shown. A `sli-thumb` without any `{}` placeholder is used verbatim, so you may also override it on a single element for an irregular file:

```html
<img sli-src="photos/oddball.jpg" sli-thumb="thumbs/oddball-special.jpg" />
```

### What the stand-in looks like

While the full file downloads, the preview occupies the frame exactly like the original would –
it is scaled up to the same size, so a 300 px thumbnail does fill the whole screen. To keep that
from being mistaken for the real photo, it is rendered blurred (`filter: blur(12px)` on
`[sli-thumb-shown]`); the blur fades away over 0.3 s the moment the full-quality file is swapped
in. Restyle it in your own CSS if you prefer a sharper stand-in:

```css
[sli-thumb-shown] { filter: blur(4px); }
```

For a `<video>`, the thumbnail becomes the `poster` instead – the browser replaces it on its own
once the first frame is decodable, and it is not blurred.

The grid/ribbon overview (<kbd>g</kbd>/<kbd>j</kbd>) uses the thumbnail exclusively and never downloads the full file just to show a preview.

## Fallback source (`sli-fallback`)

Some formats do not play in every browser (e.g. HEIC/HEIF photos are decoded by Safari but not by Chrome on Windows). Set `sli-fallback` – same placeholder syntax and inheritance as `sli-thumb` – to a pre-converted alternative that is loaded automatically if `sli-src` fails to load or decode:

```html
<main sli-fallback="converted/{name}.jpg">
```

Several space-separated templates may be given – useful when a single `sli-fallback` set high up (e.g. on `<main>`) has to cover both photos and videos, which convert to different containers/extensions. Each candidate is tried in order; the first that actually loads/decodes wins:

```html
<main sli-fallback="converted/{name}.jpg converted/{name}.mp4">
```

SlideRshow never converts the files itself. [slidershow-builder](https://github.com/CZ-NIC/slidershow-builder/) does – HEIC/HEIF → JPEG and videos in codecs browsers do not play (e.g. HEVC) → H.264 MP4, in the same pass that creates the thumbnails:

```bash
slidershow-builder previews photos --preview-dir thumbs --fallback-dir fb
```

```html
<main sli-thumb="thumbs/{file}.webp" sli-fallback="fb/{file}.jpg fb/{file}.mp4">
```

An export with the media copied or embedded takes these files along – see
[Exporting](structure.md#exporting) (*Also carry previews and browser-compatible copies*).

If none of the candidates loads (or `sli-fallback` is empty/missing), a toast warns about the unsupported file for the frame currently being viewed (a visible thumbnail, if any, stays on screen).
