/**
 * @typedef {[number, number, number]} ZoomPosition left, top, scale – left/top in the media's natural pixels
 *  measured from its centre (so they survive a different screen size), scale 1 = the whole media fits the screen.
 */

/**
 * Pan & zoom of the frame's media (WZoom underneath): the user's own zooming, step-points and the panorama.
 * Everything that moves the media goes through `moveTo()`.
 */
class FrameZoom {

    /** @type {ZoomPosition} */
    static DEFAULT_ZOOM = [0, 0, 1]

    /** Scale the wheel/click zoom may reach at least – a panorama or a step-point may go further. */
    static MAX_SCALE = 5

    /** One Shift+Z / Shift+X step of a picture that zooms to MAX_SCALE (smaller pictures step proportionally less). */
    static KEY_STEP = 1.5

    /** The Z key cycles through these multiples of `keyTarget()`, then zooms out (a photo: 5× → 8× → 11×). */
    static KEY_CYCLE = [1, 1.6, 2.2]

    /** Extra time after a move's nominal duration before its promise resolves anyway (s) – see `moveTo()`. */
    static SETTLE_GRACE = 0.2

    /**
     * @param {Frame} frame
     */
    constructor(frame) {
        this.frame = frame
        this.playback = frame.playback
        /** The arrow keys pan the zoomed media (see `init_keys()`) – set while they do.
         * @type {?(e: KeyboardEvent) => void} */
        this._keydown = null
        /** @type {?(e: KeyboardEvent) => void} */
        this._keyup = null
        /** The frame has been entered: the arrows may pan its zoomed media from now on. */
        this._allowKeys = false
        /**
         * Per zoomed element: its WZoom and the screen-aware ratio natural px → screen px.
         * @type {Map<HTMLElement, {wzoom: WZoom, ratio: number, resize: () => void, remeasure?: (e: Event) => void}>}
         */
        this._zoomed = new Map()
        /**
         * An automatic movement (the panorama) is running: the media is not under the user's control –
         * no arrow keys, and a click/wheel ends the effect instead of zooming or pausing the playback.
         * @type {?{ $el: JQuery, skip: () => void }}
         */
        this.effect = null
    }

    /**
     * Is this the default position, no scale.
     * @param {number[]} point
     * @returns {boolean}
     */
    static isDefault(point) {
        return arraysEqual(point, FrameZoom.DEFAULT_ZOOM)
    }

    /**
     * @param {JQuery} $el
     * @param {boolean} makeEnabled Zoom may be used before frame enter (ex: step-points). But keys must be active only after frame enter.
     * @returns {WZoom}
     */
    init($el, makeEnabled = false) {
        const entry = this._zoomed.get($el[0])
        if (makeEnabled) {
            this._allowKeys = true
            if (entry) {
                // it might be the image was already zoomed when we came to the frame
                // now, we can register the arrows
                this._adjustKeys(entry.wzoom)
            }
        }
        return entry?.wzoom || this._init($el) // do not re-initialize
    }

    /** @param {JQuery} $el */
    _init($el) {
        const WHEEL_SPEED = 1.5
        const TOUCHPAD_SPEED = 1.05
        let last_scale = null
        const el = $el[0]
        const image = el.tagName === "IMG"
        let positionCheck = [0, 0]

        const wzoom = WZoom.create(el, {
            maxScale: FrameZoom.MAX_SCALE,
            minScale: 1,
            // 'image' might work better for <img>, however <video> seems to need size autodetection
            type: image ? "image" : "html",
            // <video> uses click for start/stop
            zoomOnClick: image,
            zoomOnDblClick: false,
            speed: WHEEL_SPEED,
            // We can wheel in for ever but keeping maxScale on leash.
            // Because the click takes us to the current bed (and second click zooms out).
            rescale: wzoom => { // the function seems to be called unintuitively with grab moving
                const scale = wzoom.content.currentScale
                this._adjustKeys(wzoom)

                wzoom.content.maxScale = Math.max(FrameZoom.MAX_SCALE, scale + 3)
                if (last_scale !== null) {
                    // when created, it directly triggers rescale. Might cause a loop when triggered function
                    // calls zoom_get (which calls zoom_init again)
                    $el.trigger("zoom.slidershow", [last_scale === scale])
                }
                last_scale = scale
            },
            onGrab: e => positionCheck = [e.clientX, e.clientY],
            // WZoom's own drag-to-pan (dragScrollable) engages regardless of zoom level; there's no
            // supported way to disable it only while at 1x (and stopping the event from ever reaching it
            // didn't pan out either – see the propagation comment in onDrop below). Instead, undo whatever
            // pan it just applied when not actually zoomed in, synchronously before the browser paints –
            // the net effect is the photo never visibly moves, while a real swipe gesture (tracked
            // separately in playback.js) still navigates.
            onMove: () => {
                if (wzoom.content.currentScale <= wzoom.content.minScale) {
                    FrameZoom._transform(wzoom, 0, 0, wzoom.content.currentScale)
                }
            },
            onDrop: e => {
                $el.trigger("zoom.slidershow")

                // As I fail to stop event propagation, this has the result the video playing state toggles.
                // The dragging end simple resolves as a click.
                // To prevent this, we check the mouse state – little mouse move is considered as a dragging action only.
                if (e.target instanceof HTMLVideoElement
                    && Math.abs(e.clientX - positionCheck[0]) > 3
                    && Math.abs(e.clientY - positionCheck[1]) > 3) {
                    // Prevent toggling video state... by toggling it twice.
                    e.target.paused ? e.target.play() : e.target.pause()
                }
            }
        })
        // Why correcting viewport? When having sli-step-points and calling `moveTo` from `prepare`,
        // the frame is not at the viewport yet, thus the values are wrong. Such image seem to work
        // but whenever manually zoomed, it vanishes out of the screen.
        // Besides, we should center the image to a parent. However, we do not want to wrap it,
        // this simulates the parent.
        const entry = { wzoom, ratio: 1, resize: () => { } }
        const orig_ratio = FrameZoom._natural(el, "Height") / FrameZoom._natural(el, "Width")
        entry.resize = () => {
            // Where WZoom expects it: the page position of the border box (`position()` would leave out the margin).
            // The zoom transform would distort it – read only while not zoomed.
            if (wzoom.content.currentScale <= wzoom.content.minScale) {
                const { left, top } = $el.offset()
                wzoom.viewport.originalLeft = left
                wzoom.viewport.originalTop = top
            }
            // Reading $el.width() is costly: uncached, it made the image shake while dragging and setting the
            // point property if and only if the DevTools were open – hence read once per resize.
            const [width, height] = [$el.width(), $el.height()]
            wzoom.viewport.originalWidth = width
            wzoom.viewport.originalHeight = height
            // The space the <img> occupies in the DOM is bigger than the actual image size.
            // Either the width is not fully stretched or the height.
            // The ratio we need to count is then dependent on either dimension that corresponds with the actual image dimension,
            // not the other suppressed.
            entry.ratio = height / width > orig_ratio ? width / FrameZoom._natural(el, "Width") : height / FrameZoom._natural(el, "Height")
        }
        entry.resize()
        $(window).on("resize.wzoom", entry.resize)
        // The media may have been measured hidden: a `sli-step` image is `display: none` when the frame is entered,
        // so WZoom saw it 0×0 at 0,0 and its click zoom flew the picture off the screen. Measure again right
        // before a gesture – captured on the parent, so that it runs before WZoom's own listeners on the media.
        entry.remeasure = (/** @type {Event} */ e) => e.target === el && entry.resize()
        for (const type of ["mousedown", "touchstart", "wheel"]) {
            el.parentElement?.addEventListener(type, entry.remeasure, { capture: true, passive: true })
        }
        this._zoomed.set(el, entry)

        $el
            .off("wheel").on("wheel", event => {
                // Touchpad is faster than mouse wheel.
                // Let mouse wheel zoom with smaller granularity.
                const isTouchpad = /** @type {WheelEvent} */ (event.originalEvent).deltaMode === 0 && !Number.isInteger(/** @type {WheelEvent} */ (event.originalEvent).deltaY)
                wzoom.options.speed = isTouchpad ? TOUCHPAD_SPEED : WHEEL_SPEED
            })
            // zooming modifiable from the outside
            .attr("sli-wzoom", "true")

        if (image) {// we have zoomed in, do not playback further
            // These events trigger zooming. We cannot detect zooming itself
            // because we might have zoomed by ex: step-points – playback stop is not wanted.
            // This does not happen on playing video because this would interfere
            // with the click = play/pause (might be fixed by returning true)
            // but the video stops the playback nevertheless.
            const ev = "click.slidershow wheel.slidershow"
            $el.off(ev).on(ev, () => this.playback.moving = false)
        }

        return wzoom
    }

    /**
     * @param {HTMLElement} el
     * @param {"Width"|"Height"} dimension
     * @returns {number}
     */
    static _natural(el, dimension) {
        if (el instanceof HTMLImageElement) {
            return el["natural" + dimension]
        } else if (el instanceof HTMLVideoElement) {
            return el["video" + dimension]
        }
        throw new Error("Slidershow> Unknown element type")
    }

    /** The media is zoomed in by the user: the arrows (and a swipe) pan it. */
    get panning() {
        return Boolean(this._keydown)
    }

    /**
     * Is the keystroke a plain arrow panning the zoomed media? Then it is not the playback's (WebHotkeys
     * leaves it alone, see `Operation.keyOwnedElsewhere()`) – also on a focused form control, which keeps
     * it for itself.
     * @param {KeyboardEvent} e
     * @returns {boolean}
     */
    owns(e) {
        return this.panning
            && !(e.altKey || e.metaKey || e.shiftKey || e.ctrlKey)
            && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
            && !this.playback.hud.grid_visible
    }

    /**
     * How far the Z key zooms in: twice the media's real resolution, between 2× and MAX_SCALE. A phone photo
     * has pixels to spare and gets the full MAX_SCALE; a screenshot already shown about 1:1 gets only 2×,
     * more would just blow its letters up past the screen.
     * @param {HTMLElement} el
     * @returns {number}
     */
    keyTarget(el) {
        const ratio = this._zoomed.get(el)?.ratio // screen px per natural px
        return Math.min(FrameZoom.MAX_SCALE, Math.max(2, 2 / ratio)) || FrameZoom.MAX_SCALE
    }

    /**
     * The zoom keys, all into the centre of the media.
     * @param {JQuery} $el
     * @param {"in"|"out"|"reset"|"cycle"} how Shift+Z, Shift+X, Shift+Alt+Z, Z (zoom in a few times, then out)
     */
    keyZoom($el, how) {
        const wzoom = this.init($el)
        if (!wzoom) {
            return
        }
        this._zoomed.get($el[0])?.resize() // it might have been hidden when measured, see `_init()`
        const target = this.keyTarget($el[0])
        const center = FrameZoom.center(wzoom)
        if (how === "in" || how === "out") {
            // the same number of steps to the target for every picture; set each time – the wheel overwrites it
            wzoom.options.speed = FrameZoom.KEY_STEP ** (Math.log(target) / Math.log(FrameZoom.MAX_SCALE))
            how === "in" ? wzoom.zoomUpToPoint(center) : wzoom.zoomDownToPoint(center)
            return
        }
        const next = how === "cycle" && FrameZoom.KEY_CYCLE.map(k => k * target).find(s => s > wzoom.content.currentScale + 0.01)
        if (next) {
            wzoom.content.maxScale = next // `rescale` (see `_init()`) widens it again afterwards for the wheel
            wzoom.maxZoomUpToPoint(center)
        } else {
            wzoom.maxZoomDown()
        }
    }

    /**
     * The centre of the media, for WZoom's `…ToPoint()` calls. Its own default centre (`zoomUp()`, `maxZoomUp()`)
     * ignores the media's offset within the frame that `_init()` puts into `viewport.originalLeft/Top`,
     * so a screenshot below a title flew off by (scale − 1) × that offset.
     * @param {WZoom} wzoom
     * @returns {{x: number, y: number}}
     */
    static center(wzoom) {
        const v = wzoom.viewport
        return { x: v.originalLeft + v.originalWidth / 2 - window.scrollX, y: v.originalTop + v.originalHeight / 2 - window.scrollY }
    }

    /**
     * WZoom's own `transform()` takes the top first – named here, so that our `[left, top, scale]` order
     * (`ZoomPosition`) does not get mixed up with it.
     * @param {WZoom} wzoom
     * @param {number} left Screen px from the centre.
     * @param {number} top Screen px from the centre.
     * @param {number} scale
     */
    static _transform(wzoom, left, top, scale) {
        wzoom.transform(top, left, scale)
    }

    /**
     * While the media is zoomed in, the arrow keys pan it (two held at once pan diagonally) instead of
     * stepping the playback.
     * @param {WZoom} wzoom
     */
    init_keys(wzoom) {
        if (this._keydown || !this._allowKeys || this.effect) {
            return
        }
        const jump = 50
        const pressed = { "ArrowUp": 0, "ArrowDown": 0, "ArrowLeft": 0, "ArrowRight": 0 }

        // Registered natively: we need the keyup too, to tell two arrows held at once. WebHotkeys does not
        // give these arrows to the playback (see `owns()`), and a focused form control keeps its arrows
        // (the caret, a number in the properties panel).
        this._keydown = e => {
            if (this.owns(e) && !FrameZoom._inFormControl(e)) {
                e.preventDefault()
                pressed[e.key] = 1
                const { currentScale: scale, currentLeft: left, currentTop: top } = wzoom.content
                FrameZoom._transform(wzoom,
                    left + (pressed["ArrowLeft"] * jump) + (pressed["ArrowRight"] * -jump),
                    top + (pressed["ArrowUp"] * jump) + (pressed["ArrowDown"] * -jump),
                    scale)
            }
        }
        this._keyup = e => {
            if (e.key in pressed) {
                pressed[e.key] = 0
            }
        }
        window.addEventListener("keydown", this._keydown, true)
        window.addEventListener("keyup", this._keyup, true)
    }

    /**
     * Is the keystroke aimed at a form control (text field, number, select, checkbox, range…, contenteditable)?
     * A button is no such control – the arrows do nothing on it, so they keep panning.
     * @param {KeyboardEvent} e
     * @returns {boolean}
     */
    static _inFormControl(e) {
        const el = /** @type {HTMLElement} */ (e.composedPath()[0])
        return el instanceof HTMLElement
            && (el.isContentEditable || $(el).is(":input:not(button, [type=button], [type=submit], [type=reset], [type=image])"))
    }

    // destruct zooming while leaving the frame
    destroy() {
        this._allowKeys = false
        this.effect?.skip()
        for (const [el, { wzoom, resize, remeasure }] of this._zoomed) {
            wzoom.destroy()
            $(window).off("resize.wzoom", resize)
            for (const type of ["mousedown", "touchstart", "wheel"]) {
                el.parentElement?.removeEventListener(type, remeasure, { capture: true })
            }
            $(el).attr("sli-wzoom", null)
        }
        this._zoomed.clear()
        this.destroy_keys()
    }

    destroy_keys() {
        if (this._keydown) {
            window.removeEventListener("keydown", this._keydown, true)
            window.removeEventListener("keyup", this._keyup, true)
            this._keydown = this._keyup = null
        }
    }

    /**
     * @param {JQuery} $el
     * @returns {ZoomPosition}
     */
    get($el) {
        const { currentLeft, currentTop, currentScale } = this.init($el).content
        const ratio = this.ratio($el)
        return /** @type {ZoomPosition} */ ([currentLeft / ratio / currentScale, currentTop / ratio / currentScale, currentScale].map(n => Math.round(n * 10) / 10))
    }

    /**
     * @param {JQuery} $el
     * @returns {?WZoom} The element's WZoom, if it has been zoomed in this frame.
     */
    wzoom_of($el) {
        return this._zoomed.get($el[0])?.wzoom ?? null
    }

    /**
     * The current position, without starting WZoom on a media nobody has zoomed yet.
     * @param {JQuery} $el
     * @returns {ZoomPosition}
     */
    position($el) {
        return this._zoomed.has($el[0]) ? this.get($el) : /** @type {ZoomPosition} */ ([...FrameZoom.DEFAULT_ZOOM])
    }

    /**
     * Screen pixels per natural pixel of the media as it fits the screen now.
     * @param {JQuery} $el
     * @returns {number}
     */
    ratio($el) {
        this.init($el)
        return this._zoomed.get($el[0]).ratio
    }

    /**
     * Move the media to a position (and rotation), animated.
     *
     * Resolves when the movement has finished – on the `transitionend` of the moved properties, or after its
     * nominal duration (+ `SETTLE_GRACE`) at the latest: a move to where the media already is runs no CSS
     * transition at all, and the media may carry other transitions (ex: the thumbnail's blur fading out)
     * whose own `transitionend` must not end this one early.
     * @param {JQuery} $el Zoomed element
     * @param {number[]} position `[left, top, scale]` (`ZoomPosition`); missing values mean the default.
     * @param {{transition?: number, rotate?: ?number, easing?: string}} options
     *  `transition` (s), `rotate` (deg; null keeps the current one), `easing` (CSS timing function, ex. "linear").
     * @returns {Promise<void>}
     */
    moveTo($el, [left = 0, top = 0, scale = 1] = [], { transition = 0, rotate = null, easing = "" } = {}) {
        const el = /** @type {HTMLElement} */ ($el[0])
        const moves = []
        // Do not start zooming just because of the default position – a never-zoomed media needs no WZoom.
        if (this._zoomed.has(el) || !FrameZoom.isDefault([left, top, scale])) {
            const wzoom = this.init($el)
            const ratio = this.ratio($el)
            const { currentLeft, currentTop, currentScale } = wzoom.content
            const [x, y] = [left * ratio * scale, top * ratio * scale]
            if (x !== currentLeft || y !== currentTop || scale !== currentScale) {
                moves.push("translate", "scale")
            }
            const orig = wzoom.options.smoothTime
            wzoom.options.smoothTime = transition
            FrameZoom._transform(wzoom, x, y, scale)
            wzoom.options.smoothTime = orig
            // Register keys immediately, do not wait the transition to end so that the user does not end up on a different frame.
            this._adjustKeys(wzoom)
        }
        if (rotate !== null && parseFloat($el.css("rotate") || "0") !== rotate) {
            moves.push("rotate")
            FrameZoom._transition(el, "rotate", transition)
            el.style.rotate = rotate + "deg"
        }
        if (easing) {
            // WZoom writes `translate Xs, scale Xs` – the shorthand resets the timing function to `ease`
            el.style.transition = el.style.transition.replace(/\b(translate|scale|rotate) ([\d.]+m?s)( [a-z-]+)?/g, `$1 $2 ${easing}`)
        }
        if (!transition || !moves.length) {
            return Promise.resolve()
        }
        return new Promise(resolve => {
            const done = () => {
                clearTimeout(timer)
                $el.off("transitionend.frame-zoom")
                resolve()
            }
            const pending = new Set(moves)
            const timer = setTimeout(done, (transition + FrameZoom.SETTLE_GRACE) * 1000)
            $el.off("transitionend.frame-zoom").on("transitionend.frame-zoom", e => {
                const name = /** @type {TransitionEvent} */ (e.originalEvent).propertyName
                if (e.target === el && pending.delete(name) && !pending.size) {
                    done()
                }
            })
        })
    }

    /**
     * Set (or drop, for 0) the element's own transition of a single CSS property, keeping the others.
     * @param {HTMLElement} el
     * @param {string} property
     * @param {number} time (s)
     */
    static _transition(el, property, time) {
        const rules = el.style.transition.split(",").map(r => r.trim()).filter(r => r && !r.startsWith(property + " "))
        if (time) {
            rules.push(`${property} ${time}s`)
        }
        el.style.transition = rules.join(", ")
    }

    /**
     * Move to a step-point (or any point list position) as a step of the frame: the playback waits for it.
     * @param {JQuery} $el
     * @param {PointPosition} point `[left, top, scale, transition_duration, duration, rotate]`
     * @param {boolean} instant Land there at once (ex: arriving at the frame is not a step).
     */
    step($el, point, instant = false) {
        const [left, top, scale, transition_duration, , rotate] = point
        const transition = instant ? 0 : transition_duration ?? prop("step-transition-duration", $el, { fallback: "transition-duration" })
        this.frame.add_effect(resolve => this.moveTo($el, [left, top, scale], {
            transition,
            // a point without its own rotation shows the media's base rotation (its sli-rotate)
            rotate: rotate ?? prop("rotate", $el),
        }).then(resolve))
    }

    /**
     * How long the frame stays at a step-point.
     * @param {JQuery} $el
     * @param {PointPosition} point
     * @returns {number} (s)
     */
    static step_duration($el, point) {
        return point[4] ?? prop("step-duration", $el, { fallback: "duration" })
    }

    /**
     * Run an automatic movement (the panorama) through the given positions. Until it ends, the user does
     * not control the media: a click, a tap or the wheel on it ends the effect at once (landing on the last
     * position) instead of zooming in or pausing the playback. The frame's playback waits for it.
     * @param {JQuery} $el
     * @param {{position: number[], transition: number, easing?: string}[]} moves
     */
    play_effect($el, moves) {
        this.effect?.skip()
        const el = $el[0]
        let skipped = false
        const last = moves[moves.length - 1]
        const end = () => {
            el.parentElement?.removeEventListener("mousedown", onPointer, true)
            el.parentElement?.removeEventListener("touchstart", onPointer, true)
            el.parentElement?.removeEventListener("wheel", onPointer, true)
            if (this.effect?.$el[0] === el) {
                this.effect = null
            }
        }
        /** @type {?() => void} */
        let settle = null
        const skip = () => {
            if (!skipped) {
                skipped = true
                this.moveTo($el, last.position, { transition: 0 })
                end()
                settle?.() // the playback does not wait for the rest of a move that is not going to happen
            }
        }
        // Captured on the parent: WZoom listens on the media itself, so it never sees the gesture.
        const onPointer = (/** @type {Event} */ e) => {
            if (e.target === el) {
                e.stopPropagation()
                e.preventDefault()
                // …nor the click this press ends in (it would pause the playback, see _init())
                el.parentElement?.addEventListener("click", ev => ev.target === el && ev.stopPropagation(), { capture: true, once: true })
                skip()
            }
        }
        el.parentElement?.addEventListener("mousedown", onPointer, true)
        el.parentElement?.addEventListener("touchstart", onPointer, true)
        el.parentElement?.addEventListener("wheel", onPointer, true)
        this.effect = { $el, skip }
        this.destroy_keys()

        this.frame.add_effect(async resolve => {
            settle = resolve
            for (const { position, transition, easing } of moves) {
                if (skipped) {
                    break
                }
                await this.moveTo($el, position, { transition, easing })
            }
            end()
            resolve()
        })
    }

    /**
     * Arrow keys pan the media while it is zoomed in, and only then.
     * @param {WZoom} wzoom
     */
    _adjustKeys(wzoom) {
        if (wzoom.content.currentScale === 1) {
            this.destroy_keys()
        } else {
            this.init_keys(wzoom)
        }
    }
}
