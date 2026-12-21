const EDITABLE_ELEMENTS = "h1,h2,h3,h4,h5,h6,p,li"
// EXIF (APP1) lives at the very start of a JPEG, so this leading slice is enough to read metadata for
// most photos – but not all: a large embedded thumbnail or verbose MakerNote can push an IFD pointer
// past this slice, which is the one failure mode below is about.
const EXIF_HEADER_BYTES = 256 * 1024
/** Give up waiting for an EXIF read (ms) and free its concurrency slot. */
const EXIF_TIMEOUT = 30 * 1000

// exif-js throws a bare RangeError from inside its own FileReader.onload when a tag's offset falls
// outside EXIF_HEADER_BYTES's slice (see Frame.exif) – there is nothing of ours on the call stack at
// that point, so it can only be caught here, at window level, not around our EXIF.getData() call.
// It is harmless: EXIF_TIMEOUT above already frees that file's concurrency slot, and the photo just
// keeps its lastModified-derived date instead of the EXIF one. Left alone it both prints as a scary
// "Uncaught" and (via launch.js's own window "error" listener, registered after this one) pops a
// "Error: ..." toast on every affected file during a big import – stopImmediatePropagation() heads
// that listener off too, so a quiet console line is all that is left of it.
window.addEventListener("error", (e) => {
    if (e.filename?.includes("exif-js") && e.error instanceof RangeError) {
        e.preventDefault()
        e.stopImmediatePropagation()
        console.warn("EXIF read gave up on a file whose metadata reaches past the header slice we read – its capture date/GPS/device will be missing.", e.error)
    }
})

class Frame {
    /**
     *
     * Frame lifecycle is as follows:
     *  – preload
     *  – preblink
     *  – prepare (might run multiple times)
     *  – enter (might run multiple times)
     *  – leave
     *  – left (not guaranteed to run)
     *  – unload
     *
     * Why some of them run multiple times without calling .leave()?
     * After calling playback.reset(), ex: moving another frames in the grid.
     * Or after window resize. Or after frame import. To handle this, we use ._entered check.
     * XX But if we identify what has to be restored after size change (textFit, new frame size?),
     * this might solve some future bugs.
     * (After import, at least HUD refresh is needed so that is it seen in the thumbnails.)
     *
     * @param {JQuery} $el
     * @param {Playback} playback
     */
    constructor($el, playback) {
        this.$frame = $el
        /** @type Playback */
        this.playback = playback
        this.$video_pause_listener = null
        /**  @type {JQuery} Main media element of the frame. Might be empty if there is none, just text. */
        this.$actor = this.$frame.find("video, img").not("figcaption *").first() // an icon in the caption is not the medium
        /** @type {?{start: number[], end: number[], duration: number}} The panorama planned in `prepare()`, played in `enter()`. */
        this.panorama_plan = null
        this.loop_interval = new Interval()
        this.zoom = new FrameZoom(this)

        /**
         * If set, this frame is a subframe.
         * @type {?Frame}
         */
        this.parent = null
        /**
         * Subframes
         * @type {Frame[]}
         */
        this.children = []

        /**
         * @type {Number} Frame counter, starting with 0. Set by the playback.
         */
        this.index

        /**
        * @type {Number} Frame grouped by slides, starting with 0. (Frames nested under a parent frame has the same slide index). Set by the playback.
         */
        this.slide_index

        this.shortcuts = []

        /** @type {boolean} True once Frame._load_media gives up on the full-quality file entirely (ex: a
         * transient network failure) – checked by Hud.loading()/assureThumbnail() to offer a retry. */
        this.load_failed = false

        /** @type {Promise[]} All the effects that should hold playback. Await this.loaded first.*/
        this.effects = []

        /** @type {?Promise} */
        this.video_finished = null

        /** @type {Array<Array<HTMLElement>>} Which elements are to be showed progressivelly.
         * They are grouped by the same data-set: [ [sli-step=2, 2], [4], [5,5,5], [12]]
         */
        this.steps = []
        /** Element in this.steps that is going to be shown in the next step. Elements with lower index are already shown. */
        this.step_index = 0
        /** Index into this actor's step-/video-points currently in effect, or -1 if none – drives
         * the "current" (state 1) highlight in Hud.refresh_points_badge(). */
        this.currentPointIndex = -1
        /** @type {number|null} How long the last active step should last. */
        this.step_duration = null
        /** Check the lifecycle. The .enter passed but not yet .leave.
         * It would be better to solve lifecycle issues (see the constructor comment,
         * enter called twice) than using this var.
         */
        this._entered = false
        /** Resolves loaded */
        this._loaded = null

        /**
         * @type {Promise} Fulfilled on all media loaded.
        */
        // Apart from all the standard media loaded we await the signal from .preload method that all re-srced media are loaded.
        // "error" must be awaited too, not just the success event – a plain <img src> (one baked into the
        // HTML outright, never templated through sli-src/_load_media) that fails to load only ever fires
        // "error", so listening for "load" alone left this (and so frame.loaded, and so any grid thumbnail
        // awaiting it) pending forever once such an image 404s/errors out.
        this.loaded = Promise.all([
            new Promise(r => this._loaded = r),
            ...this.$frame.find("img").map((_, el) => el.complete || new Promise(r => $(el).one("load error", r))),
            ...this.$frame.find("video").map((_, el) => el.readyState >= 2 || new Promise(r => $(el).one("loadeddata error", r)))
        ])
    }

    register_parent(frame) {
        this.parent = frame
        this.parent.children.push(this)
    }

    /**
     * Return closest prop, defined in the DOM.
     * (Zero aware, you can safely set `sli-prop=0`.)
     * @param {string} property
     * @param {JQuery|null} $actor What element to check the prop of. If null, frame is checked.
     * @param {{def?: any, fallback?: ?string, css?: boolean}} options See the global `prop()`.
     * @returns
     */
    prop(property, $actor = null, options = {}) {
        const $el = $actor?.length ? $actor : this.$frame
        return prop(property, $el, options)
    }

    /**
     * Frame is going to be entered right now but is not visible yet.
     * (Might run multiple times before leave.)
     * @param {?Frame} lastFrame The frame we are coming from. (If not set, it means eg. window/font size change.) It's never set to this frame.
     * @param {boolean} resetSteps Force the step to reset to the first one, regardless of lastFrame (ex: Home key)
     */
    prepare(lastFrame = null, resetSteps = false) {
        // Read now, not in the `loaded.then` below – `enter()` may well have run by then.
        const first_entry = !this._entered
        this.children.forEach(f => f.$frame.hide())
        if (this.parent) { // this is a child frame
            this.$frame.show(0) // it was hidden before
        }

        // main media action
        this.loaded.then(() => {
            if (this.$actor.prop("tagName") === "IMG") {
                this.panorama_prepare()
            }
        })

        // File name
        // XX We might come here twice. Sometimes, it's not good, sometimes, it is-
        // What would vanish when second refresh? Video shortcuts that were added.
        // But we need to refresh ex: thumbnails after frame import.
        this.playback.hud.refresh(this, Boolean(lastFrame))

        // Map
        this.map_prepare(lastFrame)

        // Insert templated header and footer
        // If such template exists, insert it to the current frame if needed (it does not yet contain it)
        const check = (tag, method) => $(/** @type {HTMLTemplateElement|undefined} */ ($("template")[0])?.content).find(tag).clone().attr("sli-templated", 1)[method](this.$frame.not(`:has(${tag})`))
        check("header", "prependTo")
        check("footer", "appendTo")

        this.loaded.then(() => {
            this.refresh_actor()
            if (!this.playback.step_disabled) {
                this.steps_prepare(lastFrame, resetSteps, first_entry)
            }
        })
    }

    /**
     * @param {boolean|string} propertyName
     * @param {*} oldVal If this is a user direct change, we might use the old value to compensate the change.
     */
    refresh_actor(propertyName = true, oldVal = null) {
        prop_invalidate() // a raw sli-* write (not through prop_write) may precede a refresh – re-read fresh
        const $actor = this.$actor
        if (!$actor.length || (propertyName !== true && propertyName !== "rotate")) {
            return
        }
        const rotate = this.prop("rotate", $actor)
        const position = this.zoom.position($actor)
        if (oldVal !== null && !FrameZoom.isDefault(position)) {
            // A user's direct change: the media rotates around its centre, yet the viewer should keep looking
            // at the same spot (ex: a face) – turn the translation along.
            const angle = (rotate - oldVal) * (Math.PI / 180) // deg → rad
            const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
            const [horiz, vertic] = position
            position[0] = cos * horiz + -sin * vertic
            position[1] = cos * vertic + sin * horiz
        }
        // instant – entering a frame, or the user turning the photo, is not a step to animate
        this.zoom.moveTo($actor, position, { transition: 0, rotate })
        $actor.trigger('actor.slidershow', { rotate: rotate })
    }

    /**
     * Sort elements to be stepped through. Some of them might have `sli-step=number` (which we honour),
     * those with `sli-step` are to be filled around.
     *
     * @param {?Frame} last_frame
     * @param {boolean} resetSteps Force the step to reset to the first one, regardless of last_frame (ex: Home key)
     * @param {boolean} first_entry Are we arriving at the frame, as opposed to rebuilding the one we are in?
     */
    steps_prepare(last_frame = null, resetSteps = false, first_entry = false) {
        // Prepare the elements eligible for being step through
        const $steppable = $("[sli-step]", this.$frame)
            // [sli-step-li] affects all <li>
            .add($("li", this.$frame)
                .filter((_, el) => this.prop("step-li", $(el))))
            // [sli-step-points] affects all <img>
            .add(this.getImagesWithStepPoints()
                .map((_, el) => {
                    // generate multiple steps (dummy <img-temp-animation-step>) for points
                    const $el = $(el)
                    const points = this.prop("step-points", $(el))
                    /**
                     * Zoom the image to a point.
                     * @param {PointPosition} point
                     * @param {boolean} immediate Entering a frame is not a step, hence we land on the point
                     *  without animating. (Otherwise the viewer would see the unzoomed image first and only
                     *  then a `sli-step-transition-duration` long zoom into the initial position.)
                     * @param {boolean} initial Is this the very first point, i.e. the initial image position?
                     *  There is nothing to transition from, so its `transition_duration` slot is free to mean
                     *  something else: when the author fills it in, they ask for an intro zoom on frame enter.
                     * @returns {number} After zoom step duration.
                     */
                    const zoom_to = (point, immediate, initial = false) => {
                        this.zoom.step($el, point, immediate && !(initial && point[3] != null))
                        return FrameZoom.step_duration($el, point)
                    }
                    if (points.length === 1) {
                        // There is an image with a single step.
                        // Normally, the first step is already active. However, the author defined only a single one.
                        // Let's assume they wanted just one frame state, not multiple steps.
                        // When the user proceeds to the next step, they end up in a different frame.
                        zoom_to(points[0], true, true)
                        this.currentPointIndex = points.length ? 0 : -1
                        return []
                    } else {
                        this.currentPointIndex = 0
                        return $.map(points.slice(1), // the init point will already be zoomed into (thanks to the data(callback)), slice it out
                            (point, /** @type {number} */ index) => $("<img-temp-animation-step/>")
                                // show the next or the previous animation step (we sliced the points due to the init point)
                                .data("callback", (shown, immediate) => {
                                    this.currentPointIndex = shown ? index + 1 : index
                                    this.playback.hud.refresh_points_badge()
                                    return shown ?
                                        zoom_to(point, immediate) :
                                        zoom_to(points[index], immediate, index === 0)
                                })
                            [0])
                    }
                }))

        // Finalize [sli-step]
        let index = 0
        let [last_step, pointer] = [null, null]
        this.steps = []
        $steppable
            .attr("sli-step", function (_, /** @type {string|number} */ step) {
                // Conserve the original.
                // Why null? This helps to restore the value through .attr later, having .attr(..., undefined) would be same as reading.
                $(this).data("step-original", step === undefined ? null : step)
                // adds a class, unless step-shown is set
                $(this).addClass(prop("step-shown", $(this)) ? null : prop("step-class", $(this)))
                if (step === '' || step === undefined) { // this element has not its sli-step set yet
                    while ($steppable.filter(`[sli-step=${++index}]`).length) {
                        // find first free position
                    }
                    step = index
                }
                return step
            })
            .sort((a, b) => Number($(a).attr("sli-step")) - Number($(b).attr("sli-step")))
            .map((_, el) => {
                const $el = $(el)
                const step = Number($el.attr("sli-step"))
                if (step > last_step) {
                    pointer = []
                    this.steps.push(pointer)
                }
                pointer.push(el)
                last_step = step

                // check if the element should be hidden at the beginning
                if (!$el.is("img-temp-animation-step")) {
                    this.step_process($el, this.steps.length <= this.step_index, true)
                }
            })

        // Adjust initial step (either the first or the last).
        // Why `immediate` everywhere here? Arriving at a frame is not a step. Whatever state the frame
        // starts in – the first point, the last one, hidden step elements – has to be there already when
        // the frame appears, not fade or zoom in front of the viewer.
        if (resetSteps) { // ex: Home key – reset to the first step, whatever the previous position was
            this.step_index = Math.min(1, this.steps.length)
            // Reset every group, not just the first – a stale (e.g. mid-way) step_index from before
            // this rebuild might have left later groups marked shown by the loop above.
            this.step_process($(this.steps.flat()), false, true)
            this.step_process($(this.steps.slice(0, 1).flat()), true, true)
        } else if (last_frame) {
            // last_frame might not be set. Eg. when no frame change happened on window resize or font size change
            if (last_frame.index < this.index) { // went forward to the frame (or direct entry)
                this.step_index = 0
                this.step_process($(this.steps.flat()), false, true)
            } else { // went backwards to the frame
                this.step_index = this.steps.length
                this.step_process($(this.steps.flat()), true, true)
            }
        } else if (first_entry) {
            // There is no last frame, yet we are arriving – this is the very first frame of the
            // presentation (Playback sees it as `sameFrame`, having started on it). Nothing has put
            // the frame into its initial state, so an image whose first point is zoomed in would
            // just stay unzoomed. Re-entering a frame we are already in (window resize, font size
            // change) goes the other way: keep whatever the viewer is looking at, even a manual zoom.
            this.step_process($(this.steps.flat()), false, true)
            this.step_process($(this.steps.slice(0, this.step_index).flat()), true, true)
        }
    }

    getImagesWithStepPoints() {
        return $("img", this.$frame)
            .filter((_, el) => !$(el).closest("header, footer").length) // filter out images in header/footer
            .filter((_, el) => this.prop("step-points", $(el))?.length) // only elements with (inherited) step-points
    }

    /**
     * Show the frame's place on the map: the fullscreen map of an `<article-map>`, the small corner map otherwise.
     * @param {?Frame} lastFrame The frame we are coming from (null: a resize, a refresh – no animation).
     */
    map_prepare(lastFrame = null) {
        /** @type {MapWidget} */
        let map
        // which map to use?
        const is_map = this.$frame.prop("tagName") === "ARTICLE-MAP"
        if (is_map) {
            map = this.playback.map
            if (!MAP_ENABLE) {
                this.playback.hud.info("Map disabled in the URL")
                return
            }
            map.adapt(this)
        } else {
            map = this.playback.hud_map
        }

        // The journey = the outermost frame and the frames nested in it (of the same kind: maps, or the photos'
        // corner map), in order. The map is drawn from its start up to this frame, whichever way we came.
        /** @type {Frame} */
        let root = this
        while (root.parent) {
            root = root.parent
        }
        const tag = this.$frame.prop("tagName").toLowerCase()
        /** @type {Frame[]} */
        const frames = root.$frame.find(tag).addBack(tag).get().map(el => $(el).data("frame")).filter(Boolean)
        const stops = frames.map(frame => ({
            places: get_places(frame),
            via: frame.prop("map-via"),
            markers: Boolean(frame.prop("map-markers")),
        }))
        const at = frames.indexOf(this)
        // An `<article-map>` without places shows the journey so far; a photo without places has no map.
        if (at < 0 || !(is_map ? stops.slice(0, at + 1).some(s => s.places.length) : stops[at].places.length)) {
            return
        }
        const step = lastFrame ? this.index - lastFrame.index : 0
        map.engage({
            stops,
            at,
            camera: this.prop("map-camera"),
            zoom: this.prop("map-zoom"),
            animate: this.prop("map-animate"),
            move: step === 1 ? "forward" : step === -1 ? "back" : "jump",
        })

        /**
         * Own places only, never inherited: a nested <article-map sli-gps> must not pick up its parent's
         * `sli-places` too.
         * @param {Frame} frame
         * @returns {Place[]}
         */
        function get_places(frame) {
            const places = []
            const own = (/** @type {string} */ name) => frame.$actor.attr(`sli-${name}`) ?? frame.$frame.attr(`sli-${name}`)
            const gps = own("gps")
            if (gps) {
                // gps = "50.08, 14.47 | 48.85, 2.35" (pipe-delimited coordinates, each "lat, lon")
                parsePipeList(gps).forEach(coord => {
                    const [lat, lon] = coord.split(",").map(s => s.trim())
                    if (lat && lon) {
                        places.push(Place.from_coordinates(lat, lon))
                    }
                })
            }

            const names = own("places")
            if (names) {
                places.push(...parsePipeList(names).map(name => new Place(name)))
            }
            return places
        }
    }

    /**
     * Prevent blinking.
     * When going forward, a big image will blink, a black frame will appear for a moment before the image is loaded.
     * To prevent this, we load the image to a hidden placeholder before the frame is entered so that the browser is forced to decompile it on schedule.
     */
    async preblink() {
        if (this.playback.hud.grid_visible || this.playback.hud.thumbnails_visible) {
            // Thumbnails already display the image, so no need to do it again.
            this.playback.$preblink_prevention.hide()
        }
        else if (this.$actor.length) {
            const $placeholder = this.playback.$preblink_prevention
            if ($placeholder.data('preblinking')) {
                return
            }
            $placeholder.data('preblinking', true)
            $placeholder.attr("src", this.$actor.attr("src")).show()
        }
    }

    /**
     *  Preload media; for the case of several thousands file, the perfomarce is important.
     *
     * * data("read-src"): If present, this is the method to re-read the dragged media from the disk.
     * * sli-src: Optional attribute for <img>, <video>, holds the original file name.
     * * sli-thumb: Optional inherited template for a lightweight preview, shown while sli-src downloads. See Frame.get_thumb_src.
     *
     * @returns {Promise} Fulfilled when src loaded from the memory.
     */
    async preload() {
        const $frame = this.$frame
        if ($frame.attr("sli-preloaded")) {
            // When we call playback.reset() (ex: after frame duplication, which clones the attribute along
            // with the DOM but gets a brand new Frame object), we get here with sli-preloaded already true
            // but this particular Frame instance possibly never added to playback.preloaded yet – fix that up.
            this.playback.preloaded.add(this)
            return [this.loaded] // might be already done (or might be still running when preload called twice at the same moment)
        }
        $frame.attr("sli-preloaded", 1) // prevent another preload
        this.playback.preloaded.add(this)
        this.backdrop_prepare()

        // Process media
        const loaded = $frame.find("img[sli-src], video[sli-src]").map((_, el) => {
            const $el = $(el)
            if ($el.attr("src") && !$el.attr("sli-thumb-shown") && !$el.attr("sli-data-saved")) { // src already fully set, nothing to do
                return null
            }
            return Frame._load_media($el, /** @type {HTMLImageElement|HTMLVideoElement} */ (el), this)
        }).get().filter(Boolean)

        // Process markdown
        // XX Not used right now. + Check XSS risk if used.
        if (this.prop("markdown")) {
            // What to take care of: html entities `&lt;`, html tags `<b>`, non-tags at hash lines `# <class>` (just text, not tag)
            // I think the only chance here is to register a new element <article-md> (inherited from <textarea>).
            // Code editor must not format lines.
            // String `# <class '__main__.Kocicka'>` must not add a pairing `</class>`
            // String `# &#x3C;class &#x27;__main__.Kocicka&#x27;&#x3E;` must be displayed correctly.
            // A wild tag `<b>bold</b>` must remain.
            // <pre>
            // <code>
            // const md = this.$frame.find("pre").html()
            // this.$frame.data("md", md)
            // this.$frame.find("pre").html(this.playback.menu.md(md))
            // Article may begin with a HTML comment. I presume these must not be taken into markdown.
        }

        const current_loaded = this._loaded // Why storing it outside? Might be unloaded before finish.
        Promise.all(loaded).then(() => current_loaded())
        return loaded
    }

    /** @type {boolean} Whether this frame gets a blurred backdrop at all (`sli-backdrop`, see backdrop_prepare()). */
    get backdrop_wanted() {
        const mode = this.prop("backdrop")
        return this.$actor.is("img") && (mode === "blur" || (mode === "auto" && is_media_only(this.$frame)))
    }

    /**
     * Paint a blurred, darkened copy of the photo behind it, so that the letterbox of a photo whose shape
     * differs from the screen's is not plain black (`sli-backdrop`). Waits for the photo's first `src`
     * (the thumbnail, if any – it is just as good for a blur) and never downloads anything of its own.
     * A frame whose photo fills the screen gets one too; it is cheap and simply stays hidden behind it.
     */
    backdrop_prepare() {
        const $actor = this.$actor
        if (!this.backdrop_wanted) {
            Frame.backdrop_clear(this.$frame)
            return
        }
        if (this.$frame[0].style.getPropertyValue("--sli-backdrop")) {
            return // already painted (it outlives unload(), being a few hundred bytes)
        }
        const el = /** @type {HTMLImageElement} */ ($actor[0])
        const paint = () => { el.naturalWidth && Frame.backdrop_paint(this.$frame, el) }
        if (el.complete && el.naturalWidth) {
            paint()
        } else {
            $actor.off("load.slidershow-backdrop").one("load.slidershow-backdrop", paint)
        }
    }

    /**
     * Render the backdrop once into a tiny canvas and hand it to CSS as a data URL (`article::before`).
     * A live `filter: blur()` over the whole screen would be recomputed on every repaint – during every
     * frame-to-frame move – which a weak projector laptop or a phone cannot keep up with; a 64px picture
     * stretched by the browser costs nothing and the stretching itself does most of the blurring.
     * @param {JQuery} $frame
     * @param {HTMLImageElement} img
     */
    static backdrop_paint($frame, img) {
        const url = Frame.backdrop_data_url(img)
        const shown = (url || img.currentSrc || img.src).replaceAll('"', "%22")
        $frame[0].style.setProperty("--sli-backdrop", `url("${shown}")`)
        $frame.attr("sli-backdrop-shown", url ? "painted" : "live")
        if (!url) {
            Frame.backdrop_paint_cors($frame, img.currentSrc || img.src)
        }
    }

    /**
     * A photo from another origin taints the canvas – unless the server allows CORS. Fetch it once more
     * as a CORS request (a separate `Image`; the shown <img> never gets `crossorigin`, which would break
     * photos of servers without CORS) and repaint the backdrop cheaply from it. Until then, and if the
     * server does not allow it, the backdrop stays "live". Not done in the data saver mode (an extra
     * download), nor for `data:`/`blob:` (no use) and `file:` (Chrome taints it, CORS cannot help).
     * @param {JQuery} $frame
     * @param {string} src The URL that has just been drawn.
     */
    static backdrop_paint_cors($frame, src) {
        if (!src || /^(data|blob|file):/i.test(src) || playback?.dataSaver?.active) {
            return
        }
        const cors = new Image()
        $frame.data("sli-backdrop-cors", cors) // identifies this request; backdrop_clear() forgets it
        cors.onload = () => {
            if ($frame.data("sli-backdrop-cors") !== cors || $frame.attr("sli-backdrop-shown") !== "live") {
                return // cleared or switched off meanwhile
            }
            const url = cors.naturalWidth ? Frame.backdrop_data_url(cors) : null
            if (url) {
                $frame[0].style.setProperty("--sli-backdrop", `url("${url}")`)
                $frame.attr("sli-backdrop-shown", "painted")
            }
        }
        cors.crossOrigin = "anonymous"
        cors.src = src
    }

    /**
     * Draw the photo blurred and darkened into a tiny canvas.
     * @param {HTMLImageElement} img
     * @returns {string | null} A JPEG data URL, `null` if the canvas is tainted (SecurityError: a photo
     *  from another origin without CORS, or file:// in Chrome) – let CSS blur the photo itself then,
     *  the costly way, but the picture looks the same.
     */
    static backdrop_data_url(img) {
        const SIZE = 64
        const ratio = img.naturalWidth / img.naturalHeight
        const w = ratio >= 1 ? SIZE : Math.max(1, Math.round(SIZE * ratio))
        const h = ratio >= 1 ? Math.max(1, Math.round(SIZE / ratio)) : SIZE
        const canvas = document.createElement("canvas")
        canvas.width = w
        canvas.height = h
        const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"))
        if ("filter" in /** @type {object} */ (ctx)) { // the type stubs claim every browser has it
            // Overdraw the edges, so that the blur does not fade them into the transparent surroundings.
            const m = 4
            ctx.filter = "blur(3px)"
            ctx.drawImage(img, -m, -m, w + 2 * m, h + 2 * m)
            ctx.filter = "none"
        } else { // Safari: no canvas filter – shrinking to a few pixels and stretching back blurs as well
            const tiny = document.createElement("canvas")
            tiny.width = Math.max(1, Math.round(w / 6))
            tiny.height = Math.max(1, Math.round(h / 6))
            const tctx = /** @type {CanvasRenderingContext2D} */ (tiny.getContext("2d"))
            tctx.drawImage(img, 0, 0, tiny.width, tiny.height)
            ctx.drawImage(tiny, 0, 0, w, h)
        }
        ctx.fillStyle = "rgba(0, 0, 0, .55)" // darken, so that the backdrop does not compete with the photo
        ctx.fillRect(0, 0, w, h)

        try {
            return canvas.toDataURL("image/jpeg", .8)
        } catch (e) {
            return null
        }
    }

    /** @param {JQuery} $frame */
    static backdrop_clear($frame) {
        $frame.each((_, el) => { el.style.removeProperty("--sli-backdrop") }).removeAttr("sli-backdrop-shown")
        $frame.removeData("sli-backdrop-cors")
        $frame.find("img").off("load.slidershow-backdrop")
    }

    /**
     * Load a single <img>/<video> `src`, showing the inherited `sli-thumb` preview first (if it resolves
     * to a working URL) so the frame is not blank while the full-quality file downloads.
     *
     * The expensive full-quality fetches are throttled through `playback.original_loader` and the cheap thumbnails
     * through `playback.thumb_loader`, both ordered by the frame's distance from the current one. The current frame
     * (distance 0) bypasses the limiters entirely, so its request never waits behind a neighbour's preload –
     * not in our queue, and not in the browser's per-host connection pool either.
     * @param {JQuery} $el
     * @param {HTMLImageElement|HTMLVideoElement} el
     * @param {?Frame} frame The owning frame, used to resolve the concurrency limiters and the current distance.
     * @returns {Promise}
     */
    static async _load_media($el, el, frame = null) {
        // Taken before the first await – an unload_media() during the READ_SRC read must count as well.
        const gen = Number($el.data("load-gen") || 0)
        const src = (await $el.data(READ_SRC)?.(true)) || $el.attr("sli-src")
        if (!src) { // no place to set the src from
            return null
        }

        const playback = frame?.playback
        const distance = () => (playback && frame ? Math.abs(frame.index - playback.index) : 0)
        // A fetch started here can outlive the reason it was started – the frame gets unloaded (left
        // behind, or the data saver switched on) while it is still in flight. Every assignment below is
        // gated on this token, bumped by unload_media(), so a late arrival cannot paint itself over
        // whatever the element holds by then.
        const stale = () => Number($el.data("load-gen") || 0) !== gen
        // The current frame (distance 0) loads immediately; everything else queues on the given limiter,
        // ranked around wherever the presenter is looking (the grid's scroll position while it is open).
        // A request that went stale while queued is served first – it gives its slot straight back below,
        // so a grid scrolled far away does not keep downloading tiles nobody will see.
        const rank = () => stale() ? -Infinity
            : playback && frame ? Math.abs(frame.index - playback.loading_center_index) : 0
        const gate = async sem => {
            const release = sem && distance() > 0 ? await sem.acquire(rank) : () => { }
            if (stale()) {
                release()
                return null
            }
            // The slot is ours: tell whoever times the download (the grid's stuck-tile check) that it
            // starts only now, not when it was queued.
            $el.data("load-started", true).trigger("mediaslot.slidershow")
            return release
        }
        /** Wait for the element's own load/error – or for unload_media() dropping its `src` meanwhile,
         * which aborts the request without firing either (the limiter slot would be held forever). */
        const element_settled = (/** @type {string} */ loaded_event) => new Promise(r => {
            el["on" + loaded_event] = () => r(true)
            el.onerror = () => r(false)
            $el.data("load-wait-cancel", () => r(false))
        })

        const isImg = el.tagName === "IMG"
        const thumb = !$el.attr("src") && Frame.get_thumb_src($el)

        // Data saver (data_saver.js): stop short of the expensive file. A thumbnail, where one exists,
        // becomes the picture rather than a stand-in for it; without one nothing is loaded at all until
        // the frame is asked for by hand (DataSaver.load_current_frame sets sli-load-full and comes back
        // through here). Marked on the element so both the HUD and that escape hatch can find it.
        if (playback?.dataSaver?.active && !$el.attr("sli-load-full")) {
            const stand_in = thumb && await Frame.probe_image(thumb) ? thumb : null
            if (stand_in) {
                $el.attr(isImg ? "src" : "poster", stand_in)
            }
            $el.attr("sli-data-saved", stand_in ? "thumb" : "none")
            playback.dataSaver.skip(src, stand_in)
            return
        }
        $el.removeAttr("sli-load-full")
        playback?.dataSaver?.note_loaded(src)

        if (thumb && isImg) {
            // The cheap thumbnail (generous limiter) and the expensive full-quality file (stricter limiter) load
            // independently, so the full fetch of the current frame – whose slot is free – never waits for the
            // thumbnail probe. `full_shown` guards the rare case the full file wins the race (ex: already cached),
            // so the thumbnail is not painted over the sharper image.
            let full_shown = false

            const thumb_task = (async () => {
                const release = await gate(playback?.thumb_loader)
                if (!release) {
                    return
                }
                try {
                    if (await Frame.probe_image(thumb) && !full_shown && !stale()) {
                        $el.attr("src", thumb).attr("sli-thumb-shown", 1)
                    }
                } finally {
                    release()
                }
            })()

            const full_task = (async () => {
                const release = await gate(playback?.original_loader)
                if (!release) {
                    return
                }
                try {
                    let final_src
                    try {
                        final_src = await Frame.probe_image_with_progress($el, src, percent => $el.trigger("loadprogress.slidershow", [percent]))
                    } catch (e) {
                        if (e.name === "AbortError") { // frame was unloaded mid-fetch – nothing left to do
                            return
                        }
                        throw e
                    }
                    if (!final_src) { // browser could not decode the original (ex: HEIC/HEIF) – try sli-fallback candidates in order
                        for (const fallback of Frame.get_fallback_src($el)) {
                            if (await Frame.probe_image(fallback)) {
                                final_src = fallback
                                break
                            }
                        }
                    }
                    if (frame) {
                        frame.load_failed = !final_src
                    }
                    if (final_src && !stale()) {
                        full_shown = true
                        $el.attr("src", final_src).removeAttr("sli-thumb-shown") // instant cache hit, no second request
                        // Wait for the visible element too – `loaded` must not resolve while it still displays the thumbnail
                        // (Chrome keeps el.complete false for a moment even on a cache hit, which made Frame.exif bail out).
                        await element_settled("load")
                    } else if (distance() === 0) { // the thumbnail (if any) stays visible; only warn for the frame actually being viewed
                        playback?.hud?.info(`Unsupported or unreadable file: ${src}`)
                    }
                } finally {
                    release()
                }
            })()

            await Promise.all([thumb_task, full_task])
            return
        }

        if (thumb) { // VIDEO: <video poster> is swapped out by the browser itself once the real frame is ready.
            gate(playback?.thumb_loader).then(async release => {
                if (!release) {
                    return
                }
                if (await Frame.probe_image(thumb)) {
                    $el.attr("poster", thumb)
                }
                release()
            })
        }

        // Full file (a video, or an image without a thumbnail template), throttled by the stricter limiter.
        const release = await gate(playback?.original_loader)
        if (!release) {
            return
        }
        try {
            const await_load = () => element_settled(isImg ? "load" : "loadeddata")

            let loaded = false
            if (isImg) { // try a progress-tracked fetch first, so the HUD spinner can show a percentage
                let blob_src
                try {
                    blob_src = await Frame._fetch_with_progress($el, src, percent => $el.trigger("loadprogress.slidershow", [percent]))
                } catch (e) {
                    if (e.name === "AbortError") { // frame was unloaded mid-fetch – nothing left to do
                        return
                    }
                    throw e
                }
                if (blob_src && !stale()) {
                    el.src = blob_src
                    loaded = await await_load()
                    if (!loaded) { // fetched fine but the browser could not decode it (ex: HEIC/HEIF)
                        URL.revokeObjectURL(blob_src)
                    }
                }
            }
            if (!loaded && !stale()) {
                if (!isImg) {
                    el.removeAttribute("preload") // an exported video[preload=none] wants its own file – lift the block back to normal
                }
                el.src = src
                loaded = await await_load()
            }
            if (stale()) { // unloaded meanwhile – neither a success nor a failure
                return
            }
            if (!loaded) { // browser could not load/decode the file – try sli-fallback candidates in order
                for (const fallback of Frame.get_fallback_src($el)) {
                    el.src = fallback
                    if (await await_load()) {
                        loaded = true
                        break
                    }
                }
                if (!loaded && distance() === 0) { // only warn for the frame actually being viewed, not background preloads
                    playback?.hud?.info(`Unsupported or unreadable file: ${src}`)
                }
            }
            if (frame) {
                frame.load_failed = !loaded
            }
        } finally {
            release()
        }
    }

    /**
     * Resolve the thumbnail URL for a media element from the inherited `sli-thumb` template.
     * Placeholders (derived from the element's sli-src): {dir} {file} {name} {ext}.
     * A template without placeholders (ex: set directly on one <img sli-thumb="...">) is used verbatim,
     * which lets a single attribute act both as a presentation-wide convention and a per-file override.
     * @param {JQuery} $el
     * @returns {?string}
     */
    static get_thumb_src($el) {
        const template = prop("thumb", $el)
        return Frame._resolve_placeholders(template, $el)
    }

    /**
     * Resolve the fallback URL candidate(s) for a media element from the inherited `sli-fallback`
     * template, used when the browser fails to load/decode `sli-src` (ex: HEIC/HEIF photos Chrome
     * cannot render). Same placeholder syntax as `sli-thumb` – see get_thumb_src().
     *
     * Several space-separated templates may be given, ex: `"{dir}{file}.jpg {dir}{file}.mp4"` — tried
     * in order by the caller (see load()), first one that actually loads/decodes wins. Useful when
     * `sli-fallback` is set high up (ex: on `<main>`) for a presentation mixing photos and videos: the
     * two need differently-named (and differently-typed) replacement files, so a single candidate could
     * not cover both, but the caller does not need to know which one applies to a given file.
     * @param {JQuery} $el
     * @returns {string[]} Empty when sli-fallback is not set.
     */
    static get_fallback_src($el) {
        const template = prop("fallback", $el)
        return template.split(/\s+/).filter(Boolean)
            .map(t => Frame._resolve_placeholders(t, $el))
            .filter(Boolean)
    }

    /**
     * Substitutes {dir}/{file}/{name}/{ext} (derived from the element's sli-src) into one template.
     * A template without placeholders (ex: set directly on one <img sli-thumb="...">) is used verbatim,
     * which lets a single attribute act both as a presentation-wide convention and a per-file override.
     * @param {string} template
     * @param {JQuery} $el
     * @returns {?string}
     */
    static _resolve_placeholders(template, $el) {
        const src = $el.attr("sli-src")?.split(/[?#]/)[0]
        if (!template || !src) {
            return null
        }
        const slash = src.lastIndexOf("/")
        const dir = slash >= 0 ? src.slice(0, slash + 1) : ""
        const file = slash >= 0 ? src.slice(slash + 1) : src
        const dot = file.lastIndexOf(".")
        const name = dot >= 0 ? file.slice(0, dot) : file
        const ext = dot >= 0 ? file.slice(dot + 1) : ""
        const tokens = { "{dir}": dir, "{file}": file, "{name}": name, "{ext}": ext }
        return template.replace(/{dir}|{file}|{name}|{ext}/g, m => tokens[m])
    }

    /**
     * @param {string} src
     * @returns {Promise<boolean>} True when the image loads successfully.
     *  Relies on native <img> load/error events (not fetch/XHR), so it works the same over file:// and http(s)://.
     */
    static probe_image(src) {
        return new Promise(resolve => {
            const img = new Image()
            img.onload = () => resolve(true)
            img.onerror = () => resolve(false)
            img.src = src
        })
    }

    /**
     * Like probe_image(), but downloads through Frame._fetch_with_progress() first (reporting progress
     * via `onProgress`) so the HUD spinner can show a percentage – falls back to the plain, progress-less
     * probe_image() when progress-tracked fetching is not possible (file://, no Content-Length, network
     * error) or when the fetched bytes turn out undecodable (ex: HEIC/HEIF – the caller's sli-fallback
     * loop then takes over).
     * @param {JQuery} $el
     * @param {string} src
     * @param {Function} onProgress Called with an integer percent (0-100) as bytes arrive.
     * @returns {Promise<?string>} A usable src (object URL or the original `src`), or null when undecodable.
     * @throws {DOMException} AbortError when the frame was unloaded (Frame.unload_media()) mid-fetch.
     */
    static async probe_image_with_progress($el, src, onProgress) {
        const blob_src = await Frame._fetch_with_progress($el, src, onProgress)
        if (blob_src) {
            if (await Frame.probe_image(blob_src)) {
                return blob_src
            }
            URL.revokeObjectURL(blob_src) // fetched fine but the browser could not decode it (ex: HEIC/HEIF)
        }
        return await Frame.probe_image(src) ? src : null
    }

    /**
     * Downloads `src` via fetch(), reporting an integer percent (0-100) to `onProgress` as chunks arrive –
     * unlike a plain <img src>, which exposes no progress. The AbortController is stashed on $el's jQuery
     * data so Frame.unload_media() can cancel an in-flight download when the frame is skipped/unloaded
     * before it finishes.
     * @param {JQuery} $el
     * @param {string} src
     * @param {Function} onProgress
     * @returns {Promise<?string>} An object URL for the downloaded blob, or null when progress-tracked
     *  fetching is not applicable (non-http(s) scheme, ex: file:///data:/blob:) or the response has no
     *  usable Content-Length (ex: chunked/compressed transfer – percent could not be computed) or failed.
     * @throws {DOMException} AbortError when aborted via Frame.unload_media() mid-fetch.
     */
    static async _fetch_with_progress($el, src, onProgress) {
        let protocol
        try {
            protocol = new URL(src, location.href).protocol
        } catch (e) {
            return null
        }
        if (protocol !== "http:" && protocol !== "https:") {
            return null
        }

        const controller = new AbortController()
        $el.data("progress-abort", controller)
        try {
            const response = await fetch(src, { signal: controller.signal })
            const total = Number(response.headers.get("Content-Length")) || 0
            if (!response.ok || !response.body || !total) {
                return null
            }
            const reader = response.body.getReader()
            const chunks = []
            let loaded = 0
            for (; ;) {
                const { done, value } = await reader.read()
                if (done) {
                    break
                }
                chunks.push(value)
                loaded += value.length
                onProgress(Math.round(loaded / total * 100))
            }
            return URL.createObjectURL(new Blob(chunks))
        } catch (e) {
            if (e.name === "AbortError") {
                throw e
            }
            return null // network/CORS failure – caller falls back to the plain <img src>
        } finally {
            $el.removeData("progress-abort")
        }
    }

    /**
     * Opposite of this.preload()
     * Functionality should be partially duplicated finalize_frames (due to performance reasons).
     * Somewhere the duplication has no sense, like putting video[sli-autoplay-prevented]
     *  which is removed in finalize_frames (export might not use slidershow and hence be rendered as an errant argument)
     *  but here is added on the contrary.
     *  (We do not want the video to autoplay when re-preloaded while going backwards in the presentation.)
     */
    unload() {
        const $frame = this.$frame
        $frame.removeAttr("sli-preloaded")
        this.playback.preloaded.delete(this)

        // The frame is no more loaded
        this.loaded = new Promise(r => this._loaded = r)

        // Remove src if data can be retrieved from the memory data(READ_SRC) or the attribute sli-src
        $frame.find("img[sli-src], video[sli-src]").map((_, el) => Frame.unload_media($(el)))

        // XX Not used right now and missing in the global unload.
        // const md = this.$frame.data("md")
        // if (md) {
        //     this.$frame.find("pre").text(md)
        // }
    }

    /**
     * If there is a place the `[src]` can be re-read, delete it.
     * @param {boolean} revoke Free a `blob:` src along the way. Must be false when `$el` is an export
     *  copy: it was re-parsed from `outerHTML`, so its `src` is the very same blob URL string the live
     *  element on screen still uses – revoking it would blank the running presentation (and every grid
     *  preview built from it) the moment one exports.
     * @param {boolean} mark_autoplay_prevented Replace a live `autoplay` with `sli-autoplay-prevented`
     *  (so a later preload() knows to restore it). Must be false when called from `finalize_frames()`:
     *  it has already decided every video's final export `autoplay` state, and this would just clobber
     *  it back to prevented again for every medium.
     */
    static unload_media($el, $el_original = null, revoke = true, mark_autoplay_prevented = true) {
        $el.data("progress-abort")?.abort() // cancel Frame._fetch_with_progress() if it is still in flight
        // Invalidate any _load_media() still running for this element – an abort only stops our own
        // fetch, not a probe/decode already past it (see `stale()` there).
        $el.data("load-gen", Number($el.data("load-gen") || 0) + 1)
        // Dropping `src` below aborts a plain <img src>/<video src> load without any load/error event –
        // release the _load_media() waiting for one (and its limiter slot) right away.
        const cancel_wait = $el.data("load-wait-cancel")
        $el.removeData("load-wait-cancel load-started")
        cancel_wait?.()
        // Whenever there is a place to re-read the medium from later (sli-src, or an in-memory
        // READ_SRC reader for drag&dropped files), `src` is just derived, cached state – drop it so
        // it isn't held in memory (and, for a path-referenced medium, doesn't leak into the export).
        if ($el.attr("sli-src") || ($el_original || $el).data(READ_SRC)) {
            if (revoke && $el.attr("src")?.startsWith("blob:")) {
                URL.revokeObjectURL($el.attr("src")) // for the case this is a blob URL (FrameFactory reader, or Frame._fetch_with_progress())
            }
            // Drop the thumbnail markers too so a future preload() starts over instead of finding a
            // (thumbnail) `src` already present and skipping the load.
            $el.removeAttr("src sli-thumb-shown sli-data-saved")
        }
        if (mark_autoplay_prevented && $el.is("video") && $el.attr("autoplay")) {
            $el.removeAttr("autoplay").attr("sli-autoplay-prevented", 1)
        }
    }

    /**
     * Remove auxiliary parameters when exporting.
     * @param {JQuery} $contents Copy of body, containing all frames.
     * @param {JQuery} $articles Original live articles = all frames.
     * @param {Boolean} keep_raw Store raw bytes if possible. If true a there are bytes in the memory,
     *  those are exported; we prefer raw bytes over the filename (the original will not be needed).
     *  False → filename always exported.
     * @param {String} path Path where the presentation file will find the media folder.
     * @param {?Function} callback When frame done, call this to increase the progress bar.
     */
    static async finalize_frames($contents, $articles, keep_raw = false, path = "", callback = null) {
        // batch execute operations otherwise done in methods like `unload` or `left`
        $("video[sli-autoplay-prevented]", $contents).removeAttr("sli-autoplay-prevented").attr("autoplay", "")
        // Belt-and-braces against a large export's videos all starting to buffer at parse time (the
        // `src` removal above is the real fix – this just costs nothing and covers the case it somehow
        // comes back). _load_media() overrides this to "metadata" for the frame actually being shown.
        $("video:not([autoplay])", $contents).attr("preload", "none")
        $("[sli-wzoom]", $contents).removeAttr("sli-wzoom")
        // Data-saver bookkeeping (data_saver.js) is about this session's connection, not about the
        // presentation – it must not travel into the exported file.
        $("[sli-data-saved], [sli-load-full]", $contents).removeAttr("sli-data-saved sli-load-full")
        $("[sli-backdrop-shown]", $contents).removeAttr("sli-backdrop-shown") // its picture lives in `style`, stripped too
        const $frames = $contents.find(FRAME_SELECTOR).removeAttr("sli-preloaded")
        $frames.find("[sli-templated]").remove()
        Frame.unmake_editable($frames)
        Frame._clean_step($frames.find("[sli-step]"))

        // handling media
        const $originals = $articles.find("img[sli-src], video[sli-src]")
        const $media = $frames.find("img[sli-src], video[sli-src]")
        let frame_el = null
        for (let index = 0; index < $media.length; index++) {
            // process the media files one by one (we cannot use map since it would ignore `await reader()`)
            const $el = $($media[index])
            const $el_original = $($originals[index])

            // unload the frame copy – the live original keeps its blob: src. Don't re-mark autoplay as
            // prevented: the batch pass above already restored the correct export autoplay state.
            Frame.unload_media($el, $el_original, false, false)

            // progress bar. Compare the frame *elements* – `closest()` hands out a fresh jQuery object every
            // time, so the former `$frame !== $parent` was true on every single medium and the bar (sized by
            // the frame count) ran off its scale on any presentation holding a frame with two media in it.
            const parent_el = $el.closest(FRAME_SELECTOR)[0]
            if (frame_el !== parent_el) {
                frame_el = parent_el
                callback?.()  // this is a new frame, increase
            }

            // summarize attributes
            const reader = $el_original.data(READ_SRC)
            let data_src = $el.attr("sli-src")
            if (reader && !data_src.includes("/")) {
                // Store full path to sli-src.
                // Dragged in files did not receive an absolute path from the system.
                data_src = $el.attr("sli-src", path + data_src).attr("sli-src")
            }
            const attr_src = $el.attr("src")

            // desired change
            switch (true) {
                case reader && keep_raw && PREFER_SRC_EXPORT:  // reader to src
                    $el.attr(EXPORT_SRC, await reader())
                    break
                case reader && keep_raw && !PREFER_SRC_EXPORT:  // reader to sli-src-bytes
                    $el.attr(EXPORT_SRC_BYTES, await reader())
                    break
                case reader && !keep_raw && PREFER_SRC_EXPORT:
                case !attr_src && data_src && PREFER_SRC_EXPORT:  // move sli-src to src
                    $el.attr(EXPORT_SRC, data_src).removeAttr("sli-src")
                    break
            }
        }

        // finish counter, since in the current implementation, it counts media only
        // and some frames have no media (no increasing within)
        callback?.(true)
    }

    /**
     * A generator may not know the file type of a medium. An `<article sli-src>` (no `<img>`/`<video>` inside)
     * gets an `<img sli-src>` or `<video sli-src>` child created by the file extension.
     * Must run before the Frame objects are created – Frame stores its $actor at construction.
     */
    static mediaConvert() {
        $main.find(FRAME_TAGS).filter("[sli-src]:not(:has(img,video))").each((_, el) => {
            const ext = el.getAttribute("sli-src").split(/[?#]/)[0].split(".").pop().toLowerCase()
            $("<" + (VIDEO_EXTENSIONS.includes(ext) ? "video" : "img") + "/>", { "sli-src": el.getAttribute("sli-src") }).prependTo(el)
            el.removeAttribute("sli-src")
        })
    }

    /**
     * Inherit attributes from the ancestors
     */
    static videoInit($articles) {
        $articles.find("video").each(function () {
            const $el = $(this)
            const attributes = prop("video", $el).replace("autoplay", "sli-autoplay-prevented").split(" ") || [] // ex: ["muted", "autoplay"]
            attributes.forEach((k, v) => this[k] = true) // ex: video.muted = true
            // Following line has so more effect since it was already set by JS. However, for the readability
            // we display the attributes in the DOM too. We could skip the JS for the attribute 'controls'
            // but not for 'muted'. If the <video> is not <video muted> by the DOM load,
            // the attribute would have no effect.
            $el.attr(attributes.reduce((k, v) => ({ ...k, [v]: true }), {})) // ex: <video muted=true>

            if ($el.is("[autoplay]")) {
                // While doing an export and preloading frame, it might start playing
                // or sometimes a video in a presentation starts playing after load. Prevent this.
                $el.removeAttr("autoplay").attr("sli-autoplay-prevented", 1)
            }
        })
    }

    /**
     * The frame is at the viewport.
     * (Might run multiple times before leave.)
     */
    enter() {
        const $frame = this.$frame

        // Get main media
        const $actor = this.$actor

        this.effects.length = 0 // flush out any unsettled promises

        // Image frame
        this.loaded.then(() => {
            const tag = $actor.prop("tagName")
            if (tag === "IMG") {
                // when EXIF arrives late, refresh the HUD file info – unless the user already moved on
                Frame.exif($actor, null, () => this === this.playback.frame && this.playback.hud.file_info(this))
                this.panorama_start()
                Promise.all(this.effects).then(() => {
                    this.zoom.init(this.$actor, true)

                    const loop = this.prop("loop")
                    if (loop) {
                        this.loop(loop)
                    }
                })
            } else if (tag === "VIDEO") {
                this.zoom.init($actor, true)
            }
        })

        // Shortcuts for media
        this.playback.operation.sync_groups()

        // No HTML tag found, fit plain text to the screen size
        const fit = this.prop("fit")
        if (fit === true || fit === 1 || (fit === 'auto' && $frame.children().length === 0)) {
            // Plain single-line mode wraps the content in a nowrap <span> and clips it - any text with a
            // line break loses everything past the first line. sli-fit=auto is the default, so this hits
            // every multi-line text frame unless multiLine is used instead.
            textFit($frame, { multiLine: /\n/.test($frame.text()) })
        }

        if (!this._entered) {
            // Video frame
            if ($actor.prop("tagName") === "VIDEO") {
                const video = /** @type {HTMLVideoElement} */ ($actor[0])
                this.video_finished = new Promise(r => {
                    this.video_enter(r, /** @type {JQuery<HTMLVideoElement>} */ ($actor))
                    // A video that cannot load (deleted file, unsupported codec) never ends, so auto-forward
                    // used to stall on it for good. Count it as finished after a short pause instead – long
                    // enough for the "Unsupported or unreadable file" notice to be seen.
                    // (`loaded` settles only after every sli-fallback has been tried, unlike a bare "error" event.)
                    this.loaded.then(() => (this.load_failed || video.error) && setTimeout(r, FAILED_VIDEO_DELAY))
                })
            }

            // Editing
            if (this.playback.editing_mode) {
                this.make_editable()
            }

        }
        this._entered = true
        return this.getDuration()
    }

    /**
     * @returns {number} How long the last active step or whole frame should last
     */
    getDuration() {
        return this.step_duration ?? this.prop("duration")
    }

    make_editable() {
        $(EDITABLE_ELEMENTS, this.$frame)
            .attr("contenteditable", "true")
        this.$frame
            .on("focus", EDITABLE_ELEMENTS, () => {
                this.playback.hud.$stopEditing.prop("disabled", false)
                this.playback.operation.typing = true
                this.playback.operation.sync_groups()
            })
            .on("focusout", EDITABLE_ELEMENTS, () => {
                this.playback.hud.$stopEditing.prop("disabled", true)
                this.playback.operation.typing = false
                this.playback.operation.sync_groups()
            })
    }

    unmake_editable() {
        Frame.unmake_editable(this.$frame)
        this.$frame
            .off("focus", EDITABLE_ELEMENTS)
            .off("focusout", EDITABLE_ELEMENTS)
        // no focusout is coming any more (ex: leaving the frame from within an edited text)
        const operation = this.playback.operation
        if (operation?.typing) {
            this.playback.hud.$stopEditing.prop("disabled", true)
            operation.typing = false
            operation.sync_groups()
        }
    }
    /**
     * @param {JQuery} $container
     */
    static unmake_editable($container) {
        $(EDITABLE_ELEMENTS, $container).removeAttr("contenteditable")
    }

    /**
     * @param {function} resolve Promise resolve function
     * @param {JQuery<HTMLVideoElement>} $actor
     */
    video_enter(resolve, $actor) {
        const hud = this.playback.hud
        const video = $actor[0]
        $actor.trigger("focus") // Focus video controls

        hud.discreet_info(this.get_filename().split("#")[1])

        if ($actor.attr("sli-autoplay-prevented")) {
            $actor.removeAttr("sli-autoplay-prevented").attr("autoplay", "")
        }

        if ($actor.attr("autoplay")) {
            // Video autoplay (when muted in chromium)
            if (video.readyState > 3) {
                video.play().catch(e => {
                    hud.info("Interact with the page before the autoplay works.")
                })
            } else {
                console.warn("Not ready for autoplay", video)
                // However, we might get rid of this warning for the case the video is being preloaded.
                // In such case, it still has the autoplay attribute, which causes it to play.
            }

        }
        video.playbackRate = this.prop("playback-rate", $actor)

        // Pausing vs playback moving
        this.$video_pause_listener?.off(".slidershow-video")
        this.$video_pause_listener = $actor.on("pause.slidershow-video", () => {
            // Normally, when a video ends, we want to move further.
            // However, when we click to the video progress gauge,
            // just before rewinding, a pause event is generated (yet before the mouse button up).
            // We need to distinguish whether a pause is a user-action
            // or an automatic action.
            // Either we check actor.ended if the video is at its end
            // or we consider it ended even if it paused due to HTMLMediaElement endtime (ex: `#t=10,20`).
            // Note that the actor.currentTime differs the endtime a little bit (like 20.12 s).
            const endTime = getEndTimeFromURL(video.src)
            if (video.ended || endTime
                && (video.currentTime - endTime > 0) && (video.currentTime - endTime < 0.5)) {
                resolve()
            }
        }).on("click.slidershow-video", () => {
            this.playback.play_pause(false)
        })

        // Chrome draws the native control bar inside the <video>'s user-agent shadow DOM. Clicking it
        // moves focus in there and from that moment the browser swallows every key event – not even a
        // capture-phase listener on `window` sees them, so no shortcut (not even Escape) can reach us.
        // The state is recognizable (the host matches `:focus-within` but no longer `:focus`) and cured
        // by re-focusing the host, which is where the shortcuts work. Do that as soon as the pointer
        // leaves the video or shortly after a control has been used.
        const unstick = () => {
            if (video.matches(":focus-within:not(:focus)")) {
                video.blur()
                video.focus()
            }
        }
        let unstick_timer = null
        $actor.on("mouseleave.slidershow-video", unstick)
            .on("play.slidershow-video pause.slidershow-video seeked.slidershow-video volumechange.slidershow-video ratechange.slidershow-video", () => {
                // debounced – dragging the progress gauge fires these in bursts
                clearTimeout(unstick_timer)
                unstick_timer = setTimeout(unstick, 300)
            })

        // Video points
        const videoPoints = (this.prop("video-points", $actor) || []).map(p => new PointStep(null, p, null))
        if (videoPoints.length) {
            // -1 = no cue reached yet. Tracked by index (rather than shift()ing videoPoints, as
            // before) so it lines up with the `data-point-index` the aux window's points list uses
            // to bold the one currently playing.
            let index = -1
            $actor.on('timeupdate.slidershow-video', () => {
                if (this.playback.hud.propertyPanel.editing_point) {
                    // Why checking being edited? Due to performance reasons, we do not want to flood the trigger with no sense.
                    $actor.trigger('actor.slidershow', { currentTime: video.currentTime })
                    return
                }
                let changed = false
                while (index + 1 < videoPoints.length && video.currentTime >= videoPoints[index + 1].startTime) {
                    index++
                    videoPoints[index].affect($actor, this.zoom)
                    changed = true
                }
                if (changed) {
                    this.playback.aux_window.update_video_point(index)
                    this.currentPointIndex = index
                    this.playback.hud.refresh_points_badge()
                }
            })
        }

        // Shortcuts
        hud.$notVideoButtons.prop("disabled", true)  // default video controls (arrows) must not interfere with the shortcuts
        hud.$onlyVideoButtons.prop("disabled", false)
    }

    loop(loop) {
        const $frame = this.$frame
        const $children = $frame.children().css({ "left": "unset", "top": "unset" }).show()

        function* stepGen(steps) {
            let index = 0;
            while (true) {
                yield steps[index];
                index = (index + 1) % steps.length;
            }
        }
        const gen = stepGen([...$children])

        this.loop_interval
            .fn(() => {
                $children.hide()
                $(gen.next().value).show()
            })
            .start(200)
    }

    /**
     *
     * @param {number} step How many steps to go further.
     * @returns {boolean} Step was fullfilled. False if no step was to be done, frame is then complete.
     */
    step(step = 1) {
        const new_step = Math.max(Math.min(this.step_index + step, this.steps.length), 0)
        const range = [this.step_index, new_step]

        const $changed = $(this.steps.slice(Math.min(...range), Math.max(...range)).flat())  // currently affected elements (normally just one)

        this.step_process($changed, step > 0)
        this.step_index = new_step
        return Boolean($changed.length)  // some change happened
    }

    /*
    playback.previousFrame might contain this:
    this.frame.display_all_steps()

    Show up all steps when going to the frame from the back.

    display_all_steps() {
        this.step_index = this.steps.length
        this.steps.map((_, el) => $(el).show())
    }
    */

    clean_steps() {
        Frame._clean_step($("[sli-step]", this.$frame))
        this.steps = []
        // These images might have been zoomed by a step.
        // Either when we suddenly jumped to another frame (without completing steps one by one) or when there is an image with a single step.
        this.getImagesWithStepPoints().each((_, el) => { this.zoom.step($(el), FrameZoom.DEFAULT_ZOOM, true) })
    }

    /**
     * Show or hide step.
     * Or adds them classes or zoom images.
     * @param {JQuery<HTMLElement>} $els The collection of elements that represents the step.
     * @param {boolean} shown
     * @param {boolean} immediate Does not allow animation – neither the CSS fade of the step elements
     *  nor the zoom transition of the image points.
     * @returns
     */
    step_process($els, shown, immediate = false) {
        // separate standard frame jQuery elements and img[sli-step-animation] elements
        const [$tags, $animations] = [$els.not("img-temp-animation-step"), $els.filter("img-temp-animation-step")]

        // Every animation step re-zooms the same image, so when several of them are processed at once
        // (entering a frame hides/shows all the steps), the last call wins. Hiding them all should end up
        // at the first point, hence the reversed order; showing them all ends up at the last point.
        const $zooms = shown ? $animations : $($animations.get().reverse())

        // evaluate step duration, either from usual tags or from an img zoom animation step point
        // Plain array concat, not jQuery's .add(...spread) - .add(selector, context) only takes 2 args, so
        // spreading more than 2 durations into it silently dropped the rest.
        const durations = $zooms.map((_, el) => $(el).data("callback")(shown, immediate)).get()
            .concat($tags.map((_, el) => prop("step-duration", $(el), { fallback: "duration" })).get())
        // step-duration is either 0 (if any of the elements sets it) or the max value or the frame default
        // Why checking length? Prevent `Math.max(empty) -> -Infinity`
        this.step_duration = durations.length ? durations.includes(0) ? 0 : Math.max(...durations) : null

        // we have only jQuery elements there
        $tags
            .addClass(shown ? "step-shown" : "step-hidden")
            .removeClass(shown ? "step-hidden" : "step-shown")
        // elements with step-shown are handled differently; they just get a class
        const $usual = $tags.filter((_, el) => {
            const $el = $(el)
            const mark = prop("step-shown", $el)
            return mark ? $el[shown ? "addClass" : "removeClass"](mark) && false : true
        })
        // handle other elements showing/hiding
        if (shown) {
            $usual.show()
        } else if (immediate) {
            $usual.hide()
        } else {
            // Why checking `:animated` when there is default CSS animation?
            // User could change the animation wrongly:
            // [sli-step] { animation-name: fadeIn; }
            // Instead of:
            // [sli-step].step-shown { animation-name: fadeIn; }
            // Which would cause when going a step back the element to already being faded in
            // and animationend never triggered.
            $usual.map((_, el) => $(el).is(":animated") ?
                $(el).one("animationend", () => $(el).toggle(!$(el).hasClass("step-hidden")))
                : $(el).hide(500)
            )
        }
    }

    /**
     * @returns The sli-step attribute of an element displayed in the current step.
     *  This differs from this.step_index (which corresponds to the actual number of user-produced steps)
     *  because sli-step do not have to be continuous.
     */
    get_step() {
        return Number($(this.steps[this.step_index - 1]?.[0]).attr("sli-step"))
    }

    /**
     * Opposite of this.enter()
     * Functionality has to be duplicated in `finalize_frames()` due to performance reasons.
     *
     */
    leave() {
        this._entered = false
        this.$frame.find("video").each((_, el) => $(el).off("pause") && el.pause())
        this.shortcuts.forEach(s => s.disable())
        this.shortcuts.length = 0

        if (document.activeElement?.closest(FRAME_SELECTOR) === this.$frame[0]) {
            /** @type {HTMLElement} */ (document.activeElement).blur() // do not stay stuck on the video gauge (which prevents shortcuts)
        }

        if (this.$video_pause_listener?.off(".slidershow-video")) {
            this.$video_pause_listener = null
            this.playback.hud.$notVideoButtons.prop("disabled", false)
            this.playback.hud.$onlyVideoButtons.prop("disabled", true)
        }

        this.playback.hud_map?.hide()
        this.playback.hud.propertyPanel.save_points() // this is not duplicated in finalize_frames, I do not know how
        this.unmake_editable()
        return true
    }

    /**
     * Opposite of this.prepare()
     * Clean up because the frame is not visible anymore.
     *
     * This method is not guaranteed to run because of the following usecase:
     * 1. Leave to the next frame
     * 2. Go back before the transition finishes (and `left` could be run)
     * 3. prepare() is run again
     * 4. When transition finished, we are back in the current frame, hence the left() is blocked.
     *
     * Functionality should be duplicated finalize_frames (due to performance reasons).
     */
    left() {
        this.loop_interval?.stop()
        this.$frame.find("[sli-templated]").remove()
        this.clean_steps()
        this.zoom.destroy()
    }

    /**
     * Clean up step functionality data
     * @param {JQuery} $el
     */
    static _clean_step($el) {
        $el
            .attr("sli-step", function () {
                return $(this).data("step-original")
            })
            .removeData("step-original")
            .removeClass("step-hidden step-shown")
            .filter("[class='']").removeAttr("class").end()
            .show()
    }

    delete() {
        const pl = this.playback
        const $frame = this.$frame
        /** @type {[JQuery, "after"|"prepend"]} */
        const reinsert = $frame.prev().length ? [$frame.prev(), "after"] : [$frame.parent(), "prepend"]

        pl.changes.undoable("Delete frame",
            () => $frame.detach(),
            () => reinsert[0][reinsert[1]]($frame),
            // Debounced: deleting one grid tile at a time (the ✖ button) used to run a full O(n) reset per
            // click – deadly on a large presentation. scheduleReset() coalesces a rapid-fire burst into one.
            () => pl.scheduleReset(() =>
                pl.goToFrame( // if we deleted current frame, go on a nearest one
                    (this === pl.frame && !this.$frame.parent().length ?
                        $(pl.$articles[this.index] ?? pl.$articles[pl.$articles.length - 1]).data("frame")
                        : pl.frame) // or stay on the current frame (unrelated to the deletion)
                        .index)))
    }

    /**
     * The panorama of a photo that does not fit the screen's proportions, as `sli-panorama` sets it up:
     * which way it pans (if at all), from where to where, how long. See docs/images.md#panoramic-images.
     * @returns {?{start: number[], end: number[], duration: number}} FrameZoom positions; null for no panorama.
     */
    panorama_compute() {
        const $actor = this.$actor
        const el = /** @type {HTMLImageElement} */ ($actor[0])
        const t = prop_tokens("panorama", $actor, Frame.panorama_token)
        if (t.mode === "none" || this.getImagesWithStepPoints().length) {
            return null // ex: step-points – a hand-made route wins over the automatic one
        }
        const [w, h] = [el.naturalWidth, el.naturalHeight]
        const [main_w, main_h] = [window.innerWidth, window.innerHeight]
        if (!w || !h || !main_w || !main_h) {
            return null
        }
        // How many times the photo is wider (or taller) than the screen, proportion-wise.
        const wide = (w / h) / (main_w / main_h)
        const tall = 1 / wide
        // the photo's shape picks the axis; the mode says whether that shape pans at all
        const horizontal = wide >= tall
        if (!Frame.panorama_orientations(t)[horizontal ? "wide" : "tall"]) {
            return null
        }
        const threshold = t.mode === "always" ? 1 : Number(t.threshold)
        const factor = horizontal ? wide : tall
        // a photo smaller than the screen would just get blurry when zoomed to fill it
        const big_enough = horizontal ? w > main_w : h > main_h
        if (factor <= threshold || factor <= 1 || !big_enough) {
            return null
        }
        // Zoom so that the photo fills the screen across the panning axis, then travel along it.
        const ratio = this.zoom.ratio($actor) // screen px per natural px when the photo fits the screen
        const scale = factor
        const travel = horizontal ? (w * ratio * scale - main_w) / 2 : (h * ratio * scale - main_h) / 2 // screen px from the centre
        const offset = travel / ratio / scale // the same in natural px, as FrameZoom positions are
        // the camera travels towards the direction – the photo moves the other way
        const towards = horizontal ? t.horizontal ?? "right" : t.vertical ?? "down"
        const sign = ["right", "down"].includes(towards) ? 1 : -1
        const at = (/** @type {number} */ d) => horizontal ? [d, 0, scale] : [0, d, scale]
        // 100 px / 1 s, for longer panoramas 200 px / 1 s but max 15 s – unless the author says how long
        const distance = travel * 2
        const duration = t.duration ? parseFloat(t.duration) : distance < 500 ? distance / 100 : Math.min(distance / 200, 15)
        return { start: at(sign * offset), end: at(-sign * offset), duration }
    }

    /**
     * Which photos may pan, by the mode of `sli-panorama`: `wide` (the default), `tall`, `both`,
     * `always` (both, ignoring the threshold) or `none`. A direction never switches a panorama on.
     * @param {Record<string, string>} t Slots from `prop_tokens()`.
     * @returns {{wide: boolean, tall: boolean}}
     */
    static panorama_orientations(t) {
        switch (t.mode) {
            case "none": return { wide: false, tall: false }
            case "tall": return { wide: false, tall: true }
            case "both":
            case "always": return { wide: true, tall: true }
            default: return { wide: true, tall: false } // wide
        }
    }

    /**
     * Which slot of `sli-panorama` a token fills, see `prop_tokens()`.
     * A horizontal and a vertical direction are slots of their own: `both left up` sets both.
     * @param {string} token
     * @returns {?string}
     */
    static panorama_token(token) {
        if (["wide", "tall", "both", "always", "none"].includes(token)) {
            return "mode"
        }
        if (["left", "right"].includes(token)) {
            return "horizontal"
        }
        if (["up", "down"].includes(token)) {
            return "vertical"
        }
        if (/^\d*\.?\d+s$/.test(token)) {
            return "duration"
        }
        if (/^\d*\.?\d+$/.test(token)) {
            return "threshold"
        }
        return null
    }

    /**
     * Plan the panorama and show the photo at its start, before the frame appears (`prepare()`).
     */
    panorama_prepare() {
        this.panorama_plan = this.panorama_compute()
        if (this.panorama_plan) {
            this.zoom.moveTo(this.$actor, this.panorama_plan.start, { transition: 0 })
        }
    }

    /**
     * Play the planned panorama (`enter()`): along the photo, then back out to the whole of it.
     */
    panorama_start() {
        const plan = this.panorama_plan
        if (plan) {
            this.zoom.play_effect(this.$actor, [
                { position: plan.end, transition: plan.duration, easing: "linear" },
                { position: FrameZoom.DEFAULT_ZOOM, transition: 1 },
            ])
        }
    }

    /**
     * Replace the automatic panorama with the very same route as `sli-step-points` – to fine-tune it by hand
     * (Alt+P, the point pills). One undoable step: the points on the photo, `sli-panorama="none"`.
     * The route was computed for this screen's proportions; on a different screen it is kept as it is.
     */
    panorama_to_points() {
        const plan = this.panorama_plan
        if (!plan) {
            return
        }
        const pl = this.playback
        const el = this.$actor[0]
        const index = this.index
        const before = { points: el.getAttribute("sli-step-points"), panorama: el.getAttribute("sli-panorama") }
        const round = (/** @type {number[]} */ p) => p.map(n => Math.round(n * 10) / 10)
        // the first point is where the frame opens; then along the photo (and stay), then out to the whole of it
        const points = JSON.stringify([round(plan.start), [...round(plan.end), Math.round(plan.duration * 10) / 10, 0], [0, 0, 1, 1]])
        const apply = (/** @type {?string} */ points, /** @type {?string} */ panorama) => {
            prop_write(el, "step-points", points)
            prop_write(el, "panorama", panorama)
            pl.goToFrame(index) // prepare the frame anew – the steps, the (no) panorama
        }
        pl.changes.undoable("Panorama → step-points", () => apply(points, "none"), () => apply(before.points, before.panorama))
    }

    /**
     * Cut short whatever automatic movement (the panorama) is running – Space, a click on the photo.
     * @returns {boolean} Whether there was one.
     */
    skip_effects() {
        if (!this.zoom.effect) {
            return false
        }
        this.zoom.effect.skip()
        return true
    }

    /**
     *
     * @param {(resolve: (value?: any) => void, reject: (reason?: any) => void) => void} promise
     */
    add_effect(promise) {
        this.effects.push(new Promise(promise))
    }

    /**
     * We do not guarantee the frame is preloaded.
     * @param {boolean} suppress_step_animation
     * @param {boolean} keep_step_state Keep the frame's *current* step state instead of flattening it
     *  (every step shown). Used by PdfExport, where one page is one step.
     * @param {{forTile?: boolean, videoStill?: boolean, keepTemplated?: boolean}} options `forTile`: the preview is a grid tile – a lone photo
     *  is replaced by an empty placeholder <canvas> the grid then draws a small copy into (see TileScaler), when it can.
     *  `videoStill`: the preview is a tile (grid or ribbon) – the video is replaced by a placeholder <canvas> for its
     *  cached still (see VideoStill.paint), when there is one.
     *  `keepTemplated`: keep the header/footer the presentation's <template> inserted (a PDF page prints the slide
     *  as it is shown; a thumbnail is better off without it).
     * @returns {string} HTML
     */
    get_preview(suppress_step_animation = true, keep_step_state = false, { forTile = false, videoStill = false, keepTemplated = false } = {}) {
        const $clone = this.$frame.clone().removeAttr("style")
        // A thumbnail shows the whole photo, not where the user's zoom, a step-point or the panorama
        // happens to have left it. The aux window's live frame (`suppress_step_animation` off) keeps the
        // user's own zoom, and so does a PDF page (`keep_step_state`): it prints this very step, zoom included.
        if (this.panorama_plan || (suppress_step_animation && !keep_step_state)) {
            Frame._reset_view($clone)
        }

        // The media may not have arrived yet (`preload()` only starts the downloads), in which case the
        // clone would carry a bare `sli-src` and paint a black rectangle in the aux window. Stand the
        // `sli-thumb` preview in meanwhile – resolved against the original element, as a detached clone
        // can no longer inherit the property. Done before anything is removed below, so that the two
        // element lists still line up.
        const $originals = this.$frame.find("img, video")
        $clone.find("img, video").each((i, el) => {
            const $el = $(el)
            const is_img = el.tagName === "IMG"
            if (!$el.attr(is_img ? "src" : "poster")) {
                const thumb = Frame.get_thumb_src($originals.eq(i))
                if (thumb) {
                    $el.attr(is_img ? "src" : "poster", thumb)
                }
            }
            if (!is_img) {
                // A <video src> left to the browser's discretion may fetch nothing at all and show a
                // black box; metadata is enough for the poster frame.
                $el.attr("preload", "metadata")
                // Show a real shot from inside the video, not its opening frame (often black or a blur).
                const time = this.preview_time($originals.eq(i))
                if (time !== null && $el.attr("src")) {
                    $el.attr("src", $el.attr("src").split("#")[0] + "#t=" + time)
                }
            }
        })

        if (this.$actor.is("video")) {
            this._mark_video_thumbnail($clone)
            // What the aux window's video modes (VideoModes) need besides the <video> itself: its cut (the `#t=`
            // above points at the still now) and its sli-thumb image, resolved here – a clone cannot inherit it.
            const { start, stop } = this.getVideoCut(this.$actor)
            $clone.attr({
                "data-video-start": start ?? null,
                "data-video-stop": stop ?? null,
                "data-video-thumb": Frame.get_thumb_src(this.$actor) || null,
            })
            // Nothing to picture (a broken or missing file, or not loaded yet and no sli-thumb): only
            // then does the big camera glyph stand in for the video.
            const $video = $clone.find("video").first()
            if (this.load_failed || /** @type {HTMLVideoElement} */ (this.$actor[0]).error || !$video.attr("src") && !$video.attr("poster")) {
                $clone.addClass("video-thumbnail-empty")
            }
        }
        $clone.find("video").removeAttr("autoplay controls") // even if the main $actor in not video, disable all the videos
        if (!keepTemplated) {
            $clone.find("[sli-templated]").remove()
        }
        if (!keep_step_state) {
            $clone.find("[sli-step]").show() // ignore frame steps
        }
        if (suppress_step_animation) {
            if (!keep_step_state) {
                Frame._clean_step($clone)
            }
            // The step state we just kept is mid-animation in the clone; without this it would be
            // rendered at the animation's *initial* frame (ex: opacity 0) instead of its result.
            $clone.addClass("prevent-animation-important")
        }

        // Why the `#t=` media fragment (preview_time) and not a captured canvas?
        // On local domain due to CORS, we cannot make a blob, just canvas. We cannot pass that tainted canvas to an aux window.
        // When the video has not yet shown, the canvas stays blank with no exception thrown but as we cannot access the data,
        // we cannot find out. (And canvas cannot have a CSS pseudoclass.) The fragment is plain HTML instead: it travels to
        // the aux window as is and the browser seeks the clone there by itself.

        if (forTile && this.playback.hud?.tileScaler.eligible(this)) {
            const img = $clone.children("img")[0]
            const canvas = document.createElement("canvas")
            for (const { name, value } of img.attributes) { // keeps class and the inline style (ex: `rotate`)
                if (!["src", "srcset", "sizes", "alt", "loading", "decoding", "sli-thumb-shown"].includes(name)) {
                    canvas.setAttribute(name, value)
                }
            }
            canvas.classList.add(TileScaler.CLASS)
            img.replaceWith(canvas)
        }
        if (videoStill && this.playback.hud?.videoStill.cached(this)) {
            const video = $clone.find("video")[0] // the actor – the first media of the frame
            const canvas = document.createElement("canvas")
            for (const { name, value } of video.attributes) { // keeps class and the inline style (ex: `rotate`)
                if (!["src", "poster", "preload", "sli-src", "sli-thumb-shown"].includes(name)) {
                    canvas.setAttribute(name, value)
                }
            }
            canvas.classList.add(TileScaler.CLASS, VideoStill.CLASS) // laid out like a photo's copy
            video.replaceWith(canvas)
            $clone.removeClass("video-thumbnail-empty")
        }

        // Remove sli-preloaded attribute for the case it is there
        return $clone.removeAttr("sli-preloaded").prop("outerHTML")
    }

    /**
     * The shown part of a video in seconds: the `#t=` trim, else its whole length.
     * @param {JQuery} $video
     * @returns {?number} Null while the length is unknown (metadata not loaded, nor probed by VideoStill).
     */
    video_span($video) {
        const video = /** @type {HTMLVideoElement} */ ($video[0])
        const { start = 0, stop } = this.getVideoCut($video)
        // not loaded: a tile's throwaway probe may have read the length meanwhile (VideoStill)
        const duration = video?.readyState && isFinite(video.duration) ? video.duration
            : this.playback.hud?.videoStill?.known_duration($video)
        const end = stop ?? duration
        return end === undefined ? null : Math.max(0, Math.min(end, duration ?? end) - (start || 0))
    }

    /**
     * Where a video preview should be shown: 10 % into the shown part (see video_span), so that
     * a tile pictures what the video is about instead of its opening frame, often black or a blur.
     * @param {JQuery} $video
     * @returns {?number} Seconds, null while the length is unknown – the preview then stays at the start.
     */
    preview_time($video) {
        const span = this.video_span($video)
        if (span === null) {
            return null
        }
        const start = this.getVideoCut($video).start || 0
        return Math.round((start + span * VIDEO_PREVIEW_POSITION) * 100) / 100
    }

    /**
     * Mark a preview clone as a video: a small ▶ badge with the length in the corner (see style.css).
     * @param {JQuery} $clone
     */
    _mark_video_thumbnail($clone) {
        $clone.addClass("video-thumbnail")
        const span = this.video_span(this.$actor)
        if (span !== null) {
            $clone.attr("data-video-duration", formatSeconds(span))
        }
    }

    /**
     * Drop the pan/zoom a frame's clone copied from the live media (FrameZoom writes inline translate/scale,
     * computed in px for the full-screen frame) – so a preview shows the whole picture. Rotation stays.
     * @param {JQuery} $clone
     */
    static _reset_view($clone) {
        $clone.find("video, img").css({ translate: "", scale: "", transition: "" })
    }

    /**
     * Lightweight grid/ribbon preview built from the `sli-thumb` image alone – it never triggers
     * (or waits for) a full-quality preload, so browsing thousands of large photos in the grid stays cheap.
     * @param {Function} [onProgress] Called with an integer percent (0-100) as the thumbnail's bytes arrive
     *  (see Frame._fetch_with_progress) – omit when the caller has no use for it (ex: a memoized re-render).
     * @param {Function} [onStart] Called once the concurrency limiter below actually hands this probe a
     *  slot – a big grid can queue far more thumbnails than `THUMB_CONCURRENCY` lets run at once, so most
     *  of a tile's "loading" time is spent merely waiting in line, not fetching; callers tracking how long
     *  a fetch has been genuinely in flight (ex: the grid's stuck-fetch detector) should (re)start their
     *  clock here instead of from whenever the tile was first queued.
     * @returns {Promise<?string>} HTML, or null when there is no usable thumbnail (caller should fall back to preload() + get_preview()).
     */
    async get_preview_thumb(onProgress, onStart) {
        if (!this.$actor.length) {
            return null
        }
        const thumb = Frame.get_thumb_src(this.$actor)
        if (!thumb) {
            return null
        }
        // Route through the same limiter as regular thumbnail loading (frame.js:_load_media) – otherwise
        // a big grid fires one unthrottled `new Image()` probe per visible cell (up to GRID_PRELOAD_RADIUS
        // at once), which over http(s) floods the browser's per-host connection pool and starves them all.
        // Served in order of distance from wherever the presenter is looking – which, while the grid is
        // open, is the grid's own scroll position, not the playing frame (the whole grid may sit far from
        // it). Re-evaluated on every freed slot (see Semaphore), so a batch queued before the presenter
        // scrolled on loses its place to the section now on screen instead of blocking it.
        const distance = () => Math.abs(this.index - this.playback.loading_center_index)
        const release = this.index !== this.playback.index ? await this.playback.thumb_loader.acquire(distance) : () => { }
        onStart?.()
        let ok
        // A video tile shows the image, but the badge wants the video's length too – the metadata alone, read in
        // parallel on VideoStill's own limiter (not holding up the photos' thumbnails).
        const video_still = this.$actor.is("video") ? this.playback.hud?.videoStill : null
        const duration = video_still?.usable(this) ? video_still.duration(this) : null
        try {
            // A detached, throwaway $el – probe_image_with_progress only needs it to stash its
            // AbortController on; unlike the frame's own full-quality fetch this thumbnail probe isn't
            // tied to the frame's lifecycle (Frame.unload_media() never targets it), which is fine since
            // it's short-lived and was never cancellable before either.
            ok = onProgress
                ? !!(await Frame.probe_image_with_progress($("<img/>"), thumb, onProgress))
                : await Frame.probe_image(thumb)
        } finally {
            release()
        }
        if (!ok) {
            return null
        }
        await duration

        const $clone = this.$frame.clone().removeAttr("style")
        Frame._reset_view($clone) // the grid tile of a zoomed-in frame would show just a piece of it
        $clone.find("[sli-templated]").remove()
        $clone.find("[sli-step]").show() // ignore frame steps
        Frame._clean_step($clone)
        $clone.addClass("prevent-animation-important")

        const $actor = $clone.find("video, img").first()
        if ($actor.is("video")) {
            this._mark_video_thumbnail($clone)
            $("<img/>", { src: thumb, class: $actor.attr("class") }).replaceAll($actor)
        } else {
            $actor.removeAttr("sli-src").attr("src", thumb)
        }
        return $clone.removeAttr("sli-preloaded").prop("outerHTML")
    }

    /**
     * The DOM comment node holding the presenter's notes – the one just before the frame,
     * or the one just inside it. (Both spellings are documented; whichever exists wins.)
     * @returns {?Comment}
     */
    get_notes_node() {
        const frame_dom = this.$frame.get()[0]
        if (!frame_dom) {
            return null
        }
        return find_comment(frame_dom.previousSibling, "previousSibling") || find_comment(frame_dom.firstChild, "nextSibling")

        /**
         * @param {?ChildNode} node First node to search.
         * @param {string} crossing Method
         * @returns {?Comment}
         */
        function find_comment(node, crossing) {
            while (node) {
                switch (node.nodeType) {
                    case Node.COMMENT_NODE:
                        return /** @type {Comment} */ (node)
                    case Node.TEXT_NODE:
                        if (node.nodeValue.trim()) {
                            return null
                        }
                        node = node[crossing] // ex: previousSibling
                        continue // there is just empty text, like new line, ignore
                    default:
                        return null
                }
            }
            return null
        }
    }

    /**
     * @returns {string} Raw (markdown) presenter's notes, as authored. Empty string when there are none.
     */
    get_notes_raw() {
        return this.get_notes_node()?.nodeValue.trim() || ""
    }

    /**
     * @returns {?string} The comment just before the frame or just inside the frame, rendered from markdown.
     */
    get_notes() {
        return this.playback.menu.markdown.makeHtml(this.get_notes_raw())
    }

    /**
     * What the frame is going to do on its own, in a single glance: the image zoom flyover
     * (`sli-step-points`), the video cues (`sli-video-points`) and the video trim (`#t=start,stop`).
     * The presenter's aux window shows it next to the notes, so that they know a photo is about to
     * zoom twice, or that the video pauses at 0:12, before it happens.
     * @returns {string} HTML; empty when the frame just plainly shows its media.
     */
    get_points_summary() {
        /** @type {[string, string, JQuery][]} icon, title, content */
        const rows = []

        /**
         * A zoom position as authored: [left, top, scale, transition, duration, rotate].
         * @param {?Array} position
         */
        const position_text = position => {
            const [left = 0, top = 0, scale = 1, , , rotate = 0] = position || []
            const parts = []
            if (scale !== 1 || left || top) {
                parts.push(`${Math.round(scale * 10) / 10}×`)
            } else {
                parts.push("full view")
            }
            if (rotate) {
                parts.push(`${rotate}°`)
            }
            return parts.join(" ")
        }

        // Image zoom flyover
        const $images = this.getImagesWithStepPoints()
        $images.each((i, el) => {
            const points = this.prop("step-points", $(el))
            rows.push(["📸", "sli-step-points", $("<span/>", {
                text: ($images.length > 1 ? `image ${i + 1}: ` : "") + "zoom: " + points.map(position_text).join(" → ")
            })])
        })

        if (this.$actor.is("video")) {
            // Video cues – each cue is its own span carrying `data-point-index`, so the aux window
            // can bold whichever one is currently playing (see AuxWindow.update_video_point).
            const points = this.prop("video-points", this.$actor) || []
            if (points.length) {
                const $content = $("<span/>")
                points.forEach((data, i) => {
                    const point = new PointStep(null, data, null)
                    const flags = [
                        point.goto != null ? `→ ${formatSeconds(point.goto)}` : null,
                        point.rate != null ? `${point.rate}×` : null,
                        point.pause ? "pause" : null,
                        point.mute ? "mute" : null,
                        point.unmute ? "unmute" : null,
                        point.position?.length ? position_text(point.position) : null,
                    ].filter(Boolean)
                    const label = formatSeconds(point.startTime) + (flags.length ? ` (${flags.join(", ")})` : "")
                    if (i) {
                        $content.append(" → ")
                    }
                    $content.append($("<span/>", { "class": "aux-point", text: label, "data-point-index": i }))
                })
                rows.push(["🎬", "sli-video-points", $content])
            }

            // Video trim
            const { start, stop } = this.getVideoCut()
            if (start !== undefined || stop !== undefined) {
                rows.push(["✂️", "video cut", $("<span/>", {
                    text: `${formatSeconds(start || 0)} – ${stop === undefined ? "end" : formatSeconds(stop)}`
                })])
            }
        }

        if (!rows.length) {
            return ""
        }
        return $("<ul/>", { "class": "aux-points" })
            .append(rows.map(([icon, title, $content]) => $("<li/>")
                .append($("<span/>", { "class": "aux-points-icon", text: icon, title: title }))
                .append($content)))
            .prop("outerHTML")
    }

    /**
     * Write the presenter's notes back into the DOM comment. An empty text removes the comment,
     * a new one is created as the frame's first child (the spelling that survives frame moving).
     * Not undoable on its own – wrap the call in `playback.changes`.
     * @param {string} text Markdown.
     */
    set_notes(text) {
        text = text.trim()
        const node = this.get_notes_node()
        if (node) {
            if (text) {
                node.nodeValue = Frame._wrap_notes(text)
            } else {
                node.remove()
            }
        } else if (text) {
            this.$frame.prepend(document.createComment(Frame._wrap_notes(text)))
        }
        this.playback.hud?.refresh_notes_badge(this)
    }

    /** Pad the comment so that the exported HTML stays readable. */
    static _wrap_notes(text) {
        return text.includes("\n") ? `\n${text}\n` : ` ${text} `
    }

    /**
     * Base file name without the directory. Or empty string when there is no media inside.
     * There might be base64 data in the real src, hence we prefer the sli-src
     * @param {?JQuery} $actor
     * @returns {String}
     */
    get_filename($actor = null) {
        $actor = $actor || this.$actor
        return ($actor.attr("sli-src") || $actor.attr("src") || $("source", $actor).attr("src"))?.split(/[?#]/)[0].split("/").pop() || ""
    }

    /**
     * Read the `#t=START[,STOP]` media-fragment trim off a video's src.
     * `sli-src` is the canonical, storable place for the trim (see setVideoCut()); the live `src`
     * is read first for backward compatibility with exports/galleries out there that only ever wrote
     * it onto `src`.
     * @param {?JQuery} $actor
     * @returns {{start: ?number, stop: ?number}}
     */
    getVideoCut($actor = null) {
        $actor = $actor || this.$actor
        const hash = $actor.attr("src")?.split("#")[1] || $actor.attr("sli-src")?.split("#")[1] || ""
        const raw = hash.split("t=")[1] || ""
        const [start, stop] = raw.split(",").map(v => v === "" ? undefined : Number(v))
        return { start, stop }
    }

    /**
     * Write the `#t=START[,STOP]` media-fragment trim onto a video's `sli-src` (so it survives
     * unload/reload and export) and, when present, onto the live `src` too, so the change takes
     * effect immediately on the currently playing element.
     * @param {JQuery} $actor
     * @param {?number} start
     * @param {?number} stop
     * @returns {boolean} False when there is no src to trim (ex: nothing loaded).
     */
    setVideoCut($actor, start, stop) {
        const base = ($actor.attr("sli-src") || $actor.attr("src") || "").split("#")[0]
        if (!base) {
            return false
        }
        const val = start === undefined && stop === undefined ? ""
            : "t=" + [start ?? 0, stop].filter(v => v !== undefined).join(",")
        const newSrc = val ? `${base}#${val}` : base
        if ($actor.attr("sli-src")) {
            $actor.attr("sli-src", newSrc)
        }
        if ($actor.attr("src")) {
            // Reassigning `src` makes the browser reload the resource from scratch, which resets
            // `currentTime` to the start – restore it to the position just cut (or wherever it was)
            // and keep the video paused instead of letting the reload jump it back.
            const video = /** @type {HTMLVideoElement} */ ($actor[0])
            const restoreTime = start ?? stop ?? video.currentTime
            const restore = () => {
                video.currentTime = restoreTime
                video.pause()
            }
            $actor.attr("src", newSrc)
            video.pause()
            if (video.readyState === 0) {
                video.addEventListener("loadedmetadata", restore, { once: true })
            } else {
                restore()
            }
        }
        return true
    }

    get_position() {
        if (this.playback.debug) {
            const zoom = Number($main.css("zoom"))
            return {
                top: `-${this.$frame.position().top - 300 / zoom}px`,
                left: `-${this.$frame.position().left - 300 / zoom}px`,
            }
        }
        return {
            top: `-${this.$frame.position().top}px`,
            left: `-${this.$frame.position().left}px`,
        }
    }

    /** @param {?Map<string,string>} tagCache Prebuilt by buildTagCache() – lets a full positionFrames()
     * pass over thousands of frames do one localStorage scan instead of one getItem() call each. */
    check_tag(tagCache = null) {
        const name = this.get_filename()
        if (!name) {
            return // a text frame has no filename to key localStorage by; its sli-tag travels in the document
        }
        const tag = tagCache ? tagCache.get(name) : localStorage.getItem("sli:tag:" + name)
        if (tag) {
            prop_write(this._tagTarget(), "tag", tag)
        }
    }

    /**
     * Enumerate every "sli:tag:*" localStorage key once and build a filename → tag lookup, so
     * positionFrames() can call check_tag(tagCache) for each frame instead of hitting localStorage
     * directly per frame – cheap for a handful of frames, but thousands of synchronous getItem() calls
     * add up on a large presentation.
     * @returns {Map<string,string>}
     */
    static buildTagCache() {
        const cache = new Map()
        try {
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i)
                if (key?.startsWith("sli:tag:")) {
                    cache.set(key.slice("sli:tag:".length), localStorage.getItem(key))
                }
            }
        } catch (e) { /* localStorage unavailable (file://, private mode) – tags just stay unset */ }
        return cache
    }

    /**
     * Where `sli-tag` lives: the media actor when there is one, otherwise the frame itself – so text
     * frames (no `<img>`/`<video>`) are taggable too. Their tag rides along in the exported document; only
     * localStorage persistence is skipped for them (no filename to key by).
     * @returns {JQuery}
     */
    _tagTarget() {
        return this.$actor.length ? this.$actor : this.$frame
    }

    /**
     * Currently set tags (`sli-tag` is a space-separated token list of digits).
     * @param {?JQuery} $actor
     * @returns {number[]}
     */
    get_tags($actor = null) {
        $actor = $actor || this._tagTarget()
        return ($actor.attr("sli-tag") || "").split(/\s+/).filter(Boolean).map(Number)
    }

    /**
     * Tag names, position = digit 1, 2, … (`<main sli-tag-names="rodiče | vedoucí">`). Pipe-delimited with backslash-escape support.
     * Defaults to `$main` rather than the frame's own `$actor` – it's document-wide, not per-frame, and `$actor` is
     * an empty jQuery on the splashscreen's dummy frame (before the first goToFrame), which would
     * otherwise make prop()'s upward walk find nothing.
     * @param {?JQuery} $actor
     * @returns {string[]}
     */
    tag_names($actor = null) {
        $actor = $actor || $main
        const raw = prop("tag-names", $actor)
        return raw ? parsePipeList(raw) : []
    }

    /**
     * Tags (and, via sentinel `0`, the "untagged" pseudo-tag) currently marked hidden
     * (`<main sli-tag-hidden="0 2">`), set from the "Name tags…" dialog. `0` can never be a real tag –
     * the digit-0 hotkey clears a frame's tags rather than applying one – so it is free to mean "frames
     * carrying no tag at all" here.
     * @returns {number[]}
     */
    hidden_tags() {
        // Read the attribute directly, not via prop(): it lives on $main only (no cascade needed), and
        // prop() would coerce a purely-numeric value like "0" into the Number 0 – silently dropping the
        // untagged-only case, since 0 is falsy.
        return ($main.attr("sli-tag-hidden") || "").split(/\s+/).filter(Boolean).map(Number)
    }

    /**
     * Whether this frame should be treated as hidden by the tag-hiding feature: any of its own tags is
     * marked hidden, or (for an untagged frame) the `0` sentinel is.
     * @param {?JQuery} $actor
     * @returns {boolean}
     */
    is_tag_hidden($actor = null) {
        const hidden = this.hidden_tags()
        if (!hidden.length) {
            return false
        }
        const tags = this.get_tags($actor)
        return tags.length ? tags.some(t => hidden.includes(t)) : hidden.includes(0)
    }

    /**
     * Display string joining tag names (or bare digits when unnamed) with " · ".
     * @param {?JQuery} $actor
     * @returns {string}
     */
    tag_display($actor = null) {
        $actor = $actor || this._tagTarget()
        const names = this.tag_names($actor)
        return this.get_tags($actor).map(t => names[t - 1] || t).join(" · ")
    }

    /**
     * Whether every currently set tag has a name – bare digits need a "🏷" hint to read as a tag at all,
     * whereas names are self-explanatory on their own.
     * @param {?JQuery} $actor
     * @returns {boolean}
     */
    tags_all_named($actor = null) {
        $actor = $actor || this._tagTarget()
        const names = this.tag_names($actor)
        const tags = this.get_tags($actor)
        return tags.length > 0 && tags.every(t => names[t - 1])
    }

    /**
     * Toggle tag `n` membership; `0`/`null` clears all tags. Undoable.
     * @param {?number} tag
     */
    set_tag(tag) {
        const name = this.get_filename()
        const before = this.get_tags()
        const after = !tag ? [] : before.includes(tag)
            ? before.filter(t => t !== tag)
            : [...before, tag].sort((a, b) => a - b)

        this.playback.changes.undoable(`Tag ${tag ?? "clear"} on ${name}`,
            () => this.write_tags(after),
            () => this.write_tags(before))
    }

    /**
     * Persist a tag token list to `sli-tag` + localStorage and refresh the frame's badge. Not undoable
     * on its own – callers (set_tag, bulk untag) wrap it in a `changes.undoable`.
     * @param {number[]} tokens
     */
    write_tags(tokens) {
        const name = this.get_filename() // empty for a text frame – then we only touch the DOM, not localStorage
        const $target = this._tagTarget()
        const value = tokens.join(" ")
        if (value) {
            if (name) localStorage.setItem("sli:tag:" + name, value)
            prop_write($target, "tag", value)
        } else {
            if (name) localStorage.removeItem("sli:tag:" + name)
            prop_write($target, "tag", null)
        }
        this.playback.hud.tag(this)
    }

    static exif($el, data = null, callback = null) {
        if (!READ_EXIF || $el.data("exif-done")) {
            callback?.()
            return
        }
        const el = $el.get()[0]
        if (!data && el instanceof HTMLImageElement && !el.complete) {
            // EXIF.getData silently ignores an <img> that has not finished loading
            el.addEventListener("load", () => Frame.exif($el, data, callback), { once: true })
            return
        }
        const process = (exif) => {
            const attrs = {}

            const make = exif.Make
            const model = exif.Model
            if (make && model) {
                attrs["sli-device"] = `${make} ${model}`
            }

            const dateTime = exif.DateTimeOriginal?.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3').replace(/ /g, "T")
            if (dateTime) { attrs["sli-datetime"] = dateTime }

            // convert GPS
            const { GPSLatitude: _lat, GPSLongitude: _lon, GPSLatitudeRef: _latRef, GPSLongitudeRef: _lonRef } = exif
            try {
                const latitude = Frame._convertDMSToDD(_lat[0], _lat[1], _lat[2], _latRef)
                const longitude = Frame._convertDMSToDD(_lon[0], _lon[1], _lon[2], _lonRef)
                if (longitude && latitude) {
                    attrs["sli-gps"] = `${latitude}, ${longitude}`
                }
            } catch (e) {
                ; // no gps info
            }

            $el.attr(attrs).data("exif-done", 1)
            // EXIF resolves async: drop this actor's memoized prop() lookups so a stale (pre-EXIF) datetime or
            // device isn't served. Per-element (not prop_write's global bump) to keep a bulk import's cache warm.
            prop_invalidate_el(el)
            callback?.()
        }

        // A File/Blob is read by exif-js via FileReader – slice off just the header so a large photo
        // isn't fully read into an ArrayBuffer only to extract a few metadata tags. A bare element (no
        // File, ex. a served presentation) keeps the original behaviour (exif-js fetches it itself).
        const source = data instanceof Blob ? data.slice(0, EXIF_HEADER_BYTES) : (data || el)
        // raises uncatcheable log when CORS encoutered
        const read = () => EXIF.getData(source, function () {
            process(EXIF.getAllTags(this))
        })

        if (!(source instanceof Blob)) {
            return read() // the element variant is fetched by the browser itself, nothing to throttle
        }
        // Throttle the FileReaders – a whole-folder import would start thousands of them at once.
        Frame.#exif_loader ??= new Semaphore(EXIF_CONCURRENCY)
        Frame.#exif_loader.acquire().then(release => {
            // exif-js stays silent when the read fails, so the slot is freed by whatever comes first;
            // a lost slot would stall every remaining import.
            let freed = false
            const free = () => { if (!freed) { freed = true; release() } }
            setTimeout(free, EXIF_TIMEOUT)
            EXIF.getData(source, function () {
                free()
                process(EXIF.getAllTags(this))
            })
        })
    }

    /** @type {?Semaphore} Lazy – EXIF_CONCURRENCY comes from launch.js, loaded after this file. */
    static #exif_loader = null

    /**
     * GPS DMS -> DD
     */
    static _convertDMSToDD(degrees, minutes, seconds, direction) {
        var dd = degrees + (minutes / 60) + (seconds / 3600)
        if (direction == "S" || direction == "W") {
            dd = dd * -1
        }
        return dd
    }

    /**
     * @param {?Playback} playback
     * @returns {JQuery} Collection of frames
     */
    static load_all(playback = null) {
        return $(FRAME_SELECTOR).each((_, el) => { // creates a frame if not existed before
            if (!$(el).data("frame")) {
                $(el).data("frame", new Frame($(el), playback))
            }
        })
    }

    /**
     *
     * @param {JQuery} $frames
     * @returns {Frame[]}
     */
    static frames($frames) {
        return $frames.get().map(frame_dom => $(frame_dom).data("frame"))
    }
}