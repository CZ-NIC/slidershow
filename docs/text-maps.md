# Text & maps

## Text

You can place arbitrary content inside an `<article>`.

* `sli-fit=auto`
    * `true|false`: Fit the text size to the screen width.
    * `auto`: Fit if there is no tag inside an `<article>`.

## Map

These map-related attributes help you display the HUD / fullscreen map.

* `sli-places`: Pipe-delimited list of place names. Ex: `"Prague | Brno"`. To include a literal pipe in a place name, escape it with backslash: `"Amsterdam | New\|York | London"`
* `sli-gps`: Pipe-delimited list of coordinates (latitude, longitude pairs). Ex: `"50.0884647, 14.4707590 | 48.8566, 2.3522"`. To include a literal pipe, escape it with backslash.

    ```html
    <!-- these are equivalent -->
    <img sli-gps='50.0884647, 14.4707590' />
    <img sli-places='Prague' />
    
    <!-- Multiple places/coordinates -->
    <img sli-gps='50.0884647, 14.4707590 | 48.8566, 2.3522' />
    <img sli-places='Prague | Paris' />
    ```

* `sli-places` and `sli-gps` belong to the very frame (or its photo) – unlike the other attributes, a nested `<article-map>` does not inherit them from its parent.

### A journey

A frame and the frames nested in it are one journey: the map shows the way from its first place up to the current frame. The map is always drawn from the position – going back removes the last part of the way, a jump from the grid or a reload in the middle shows everything that leads there.

<video autoplay controls muted loop playsinline width="640" src="https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow-assets@main/map-journey.webm" title="The journey below: by car to Munich, flights to Lisbon and Cape Verde, the whole way at the end"></video>

```html
<article-map sli-places="Prague" sli-map-via="car" sli-map-markers sli-map-zoom="6">
    <article-map sli-places="Munich"></article-map>
    <article-map sli-places="Lisbon" sli-map-via="flight"></article-map>
    <!-- after a long flight, look closely at the airport -->
    <article-map sli-gps="16.7388, -22.95113" sli-map-via="flight" sli-map-camera="target" sli-map-zoom="11"></article-map>
    <article-map sli-gps="16.60076, -22.90349" sli-map-zoom="14"></article-map>
    <!-- an empty map: the whole journey so far -->
    <article-map></article-map>
</article-map>
```

#### `sli-map-via`

How we got to the frame's place from the previous one: `none` (default), `car`, `foot`, `hiking`, `bike`, `mtb`, `line`, `flight`. Set it on the place you arrive at; the nested frames inherit it.

* `none` No line.
* `car`, `foot`, `hiking`, `bike`, `mtb` The route by road, on foot, along hiking trails, by bike or by mountain bike.
* `line` A straight line.
* `flight` A dashed arc. The flight back bends to the other side.

A frame with several places connects them one after another the same way.

#### `sli-map-camera`

What the map shows: `segment` (default), `trip`, `drawn`, `target`. The nested frames inherit it.

* `segment` The previous place and the new one, with the way between them.
* `trip` All places of the journey, even those still to come; the map stands still.
* `drawn` Everything drawn so far.
* `target` Only the new place, at exactly `sli-map-zoom`.

#### `sli-map-zoom`

The closest zoom the map may use (default 15; world 1, country 5, street 13); with `sli-map-camera=target` the exact zoom.

The map zooms out as needed to fit what it shows, but never closer than this – a short way does not zoom in to a street. Ex: `17` for street detail even on a short way, `12` to keep the surroundings in view.

#### `sli-map-animate`

Fly to the new view and draw the new line meanwhile (`true`, default) or jump at once (`false`).

A jump from the grid or a reload never animates.

#### `sli-map-markers`

Mark the places with a pin (default `false`).

#### An empty `<article-map>`

An `<article-map>` without places shows the whole journey drawn so far – put it last to look back at the way without giving it away at the start.

### `<article-map>` frame

Normally any map command will cause a small HUD map to appear in the corner. Should you wish to display the fullscreen map, use the `<article-map>` tag.

Nest `<article-map>` tags to make a journey (see above). Frames that are not nested start a journey of their own.

Note that no content is displayed within the `<article-map>` at the moment.

### Animate a GPX file

You can easily convert a GPX file (exported from map software) into an interactive route. Just launch this Python script on a GPX file and copy the `<article-map>` tags to the presentation HTML.

```python
from pathlib import Path
import re
FILENAME = "export.gpx"

tag_end = "</article-map>"
if matches:=re.findall('<trkpt lat="([^"]+)" lon="([^"]+)">', Path(FILENAME).read_text()):
    # convert coordinates to pipe-delimited sli-gps
    # use all points or sample them: limited = matches[::10] for every 10th point
    coords = " | ".join([f"{x[0]}, {x[1]}" for x in matches])
    html = f'<article-map sli-gps="{coords}">{tag_end}'
    print(html)
```
