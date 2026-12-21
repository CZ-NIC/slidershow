/**
 * How a video's tile pictures it – one pick for the grid and the ribbon, another one for the aux window.
 *
 *  - thumb – the `sli-thumb` image, the cheapest: no video is opened. A video without one shows the still.
 *  - scrub – the still; under the mouse the video follows the pointer across the tile.
 *  - play  – the still; under the mouse the video plays, muted, in a loop (inside its cut).
 *  - film  – four shots (VIDEO_FILM_MARKS) in a 2×2 mosaic, worked out for the tiles on screen only.
 *  - auto  – thumb at rest, scrub under the mouse, play once the mouse rests VIDEO_HOVER_DWELL ms.
 *            A touch screen has no hover, so there it is just thumb.
 * The still is the shot 10 % into the video (Frame.preview_time) – VideoStill's copy in the grid, the
 * `#t=` media fragment in the aux window. The default is auto, or thumb while the data saver is on.
 *
 * A printed page never shows any of this: the PDF export lays out the frames themselves (PdfExport),
 * not their tiles.
 */
class VideoModes {

    /** Cycle order. */
    static MODES = ["auto", "scrub", "play", "film", "thumb"]

    /** What the presenter is told when they switch. */
    static LABELS = {
        auto: "auto – thumbnail, scrubbing under the mouse, playing when it rests",
        scrub: "scrubbing under the mouse",
        play: "playing under the mouse",
        film: "four shots of each video",
        thumb: "thumbnail images",
    }

    /** The live <video> standing in for a tile's picture while the mouse is over it. */
    static LIVE = "sli-video-live"
    /** The <canvas> holding the 2×2 mosaic of the `film` mode. */
    static FILM = "sli-video-film"

    /**
     * @param {{saver?: function(): boolean}} options `saver`: the data saver is on (the default mode is then thumb).
     */
    constructor({ saver = () => false } = {}) {
        /** @type {?string} The presenter's pick (one of MODES), null for the default. */
        this.mode = null
        this.saver = saver
        /** @type {?object} The tile the mouse is over and its live <video>, see _enter(). */
        this._hover = null
    }

    /** A screen without hover (a phone, a tablet) – the auto mode then stays on the thumbnail. */
    static get touch() {
        return matchMedia("(hover: none)").matches
    }

    /** @returns {string} The mode in effect – the pick, else the default. */
    get effective() {
        return this.mode ?? (this.saver() ? "thumb" : "auto")
    }

    /** @param {?string} mode One of MODES; anything else returns to the default. */
    set(mode) {
        this.mode = VideoModes.MODES.includes(mode) ? mode : null
    }

    /** @returns {string} The mode after the effective one. */
    next() {
        const modes = VideoModes.MODES
        return modes[(modes.indexOf(this.effective) + 1) % modes.length]
    }

    /** @returns {string} What a video tile shows at rest: "thumb" (its sli-thumb image, if any) or "still". */
    get rest() {
        return ["auto", "thumb"].includes(this.effective) ? "thumb" : "still"
    }

    /** Whether the 2×2 mosaic is shown (over the still). */
    get film() {
        return this.effective === "film"
    }

    /** @returns {string} What the tile's picture depends on – a tile rendered for another look is re-rendered. */
    get look() {
        return this.rest + (this.film ? "+film" : "")
    }

    /** @returns {?string} What the mouse does over a tile: "auto" (scrub, then play), "scrub", "play" or null. */
    get hover() {
        const mode = this.effective
        if (mode === "auto") {
            return VideoModes.touch ? null : "auto"
        }
        return mode === "scrub" || mode === "play" ? mode : null
    }

    /**
     * The element picturing the video inside a tile's (or the aux window's) <article>: the still's canvas, the
     * `sli-thumb` image or the <video> itself – whichever stands first, as the video is the frame's first medium.
     * @param {?Element} article
     * @returns {?HTMLElement}
     */
    static standin(article) {
        return article?.querySelector(`canvas.${VideoStill.CLASS}, video, img`) ?? null
    }

    /**
     * Copy what lays a tile's picture out (class, the inline style of a `rotate`…) from one element to another,
     * leaving out what belongs to the source alone.
     * @param {Element} from
     * @param {Element} to
     */
    static copy_attributes(from, to) {
        for (const { name, value } of from.attributes) {
            if (!["src", "poster", "preload", "sli-src", "sli-thumb-shown", "autoplay", "controls", "width", "height"].includes(name)
                && !name.startsWith("data-video-")) {
                to.setAttribute(name, value)
            }
        }
        to.classList.remove(TileScaler.CLASS, VideoStill.CLASS, VideoModes.FILM, VideoModes.LIVE)
    }

    /**
     * A canvas in place of the video's picture in `article` (the still's own canvas, if it is one), laid out
     * like the still – for the mosaic to be painted into.
     * @param {Element} article
     * @returns {?HTMLCanvasElement}
     */
    static film_canvas(article) {
        const standin = VideoModes.standin(article)
        if (!standin || standin instanceof HTMLCanvasElement) {
            return /** @type {?HTMLCanvasElement} */ (standin)
        }
        const canvas = document.createElement("canvas")
        VideoModes.copy_attributes(standin, canvas)
        canvas.classList.add(TileScaler.CLASS, VideoStill.CLASS) // laid out like a photo's copy
        standin.replaceWith(canvas)
        return canvas
    }

    /**
     * Paint the four shots, two by two, into `canvas`.
     * @param {HTMLCanvasElement} canvas
     * @param {ImageBitmap[]} bitmaps
     */
    static paint_film(canvas, bitmaps) {
        const { width: w, height: h } = bitmaps[0]
        const gap = Math.max(1, Math.round(Math.min(w, h) / 50))
        canvas.width = w * 2 + gap
        canvas.height = h * 2 + gap
        const ctx = canvas.getContext("2d")
        ctx.fillStyle = "#000"
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        bitmaps.forEach((bitmap, i) => ctx.drawImage(bitmap, (i % 2) * (w + gap), Math.floor(i / 2) * (h + gap), w, h))
        canvas.classList.add(VideoModes.FILM)
    }

    /**
     * Open `src` in a throwaway <video> and take the film's shots (VIDEO_FILM_MARKS of the cut), each scaled
     * to VIDEO_FILM_SIZE / 2 at most. The element is released at once.
     * @param {string} src
     * @param {{start?: ?number, stop?: ?number}} cut
     * @returns {Promise<?ImageBitmap[]>} Null when the video cannot be read.
     */
    static async grab(src, { start, stop } = {}) {
        const video = document.createElement("video")
        video.muted = true
        video.preload = "auto"
        /** Resolves with true on `event`, false on an error or after VIDEO_STILL_TIMEOUT. */
        const until = (/** @type {string} */ event) => new Promise(resolve => {
            const done = (/** @type {boolean} */ ok) => {
                clearTimeout(timer)
                video.removeEventListener(event, yes)
                video.removeEventListener("error", no)
                resolve(ok)
            }
            const timer = setTimeout(() => done(false), VIDEO_STILL_TIMEOUT)
            const yes = () => done(true)
            const no = () => done(false)
            video.addEventListener(event, yes)
            video.addEventListener("error", no)
        })
        try {
            const metadata = until("loadedmetadata")
            video.src = src.split("#")[0]
            if (!await metadata || !isFinite(video.duration)) {
                return null
            }
            const from = start || 0
            const end = Math.min(stop ?? video.duration, video.duration)
            const span = Math.max(0, end - from)
            const bitmaps = []
            for (const mark of VIDEO_FILM_MARKS) {
                const seeked = until("seeked")
                video.currentTime = Math.min(from + span * mark, Math.max(0, video.duration - .1))
                if (!await seeked || !video.videoWidth) {
                    bitmaps.forEach(b => b.close())
                    return null
                }
                const scale = Math.min(1, VIDEO_FILM_SIZE / 2 / Math.max(video.videoWidth, video.videoHeight))
                bitmaps.push(await createImageBitmap(video, {
                    resizeWidth: Math.max(1, Math.round(video.videoWidth * scale)),
                    resizeHeight: Math.max(1, Math.round(video.videoHeight * scale)),
                    resizeQuality: "medium",
                }))
            }
            return bitmaps
        } catch (e) {
            console.warn("Video tile: cannot take the shots", src, e)
            return null
        } finally {
            video.removeAttribute("src") // a <video> left with its `src` keeps its buffer and its decoder
            video.load()
        }
    }

    /**
     * Let the mouse bring the video tiles of `container` to life (scrub/play, see `hover`).
     * @param {HTMLElement|JQuery} container The grid, the ribbon, the aux window.
     * @param {function(HTMLElement): ?{src: string, start?: ?number, stop?: ?number, done?: ?function(): void}} source
     *  The video of a <frame-preview> and its cut; `done` is called once the live element lets go of it.
     */
    listen(container, source) {
        $(container)
            .on("mouseenter.videomodes", "frame-preview", e => this._enter(e.currentTarget, e, source))
            .on("mousemove.videomodes", "frame-preview", e => this._move(e.currentTarget, e))
            .on("mouseleave.videomodes", "frame-preview", e => {
                if (this._hover?.tile === e.currentTarget) {
                    this.release()
                }
            })
    }

    /**
     * @param {HTMLElement} tile
     * @param {MouseEvent|JQuery.TriggeredEvent} e
     * @param {function(HTMLElement): ?{src: string, start?: ?number, stop?: ?number, done?: ?function(): void}} source
     */
    _enter(tile, e, source) {
        const how = this.hover
        // a button held down: a thumbnail (or a rubber band) is being dragged over the tiles, not looked at
        if (!how || this._hover?.tile === tile || e.buttons) {
            return
        }
        this.release()
        if (tile.classList.contains("loading")) {
            return
        }
        const article = tile.querySelector(":scope > article.video-thumbnail:not(.video-thumbnail-empty)")
        const standin = VideoModes.standin(article)
        const s = standin ? source(tile) : null
        if (!s?.src) {
            s?.done?.()
            return
        }
        const video = document.createElement("video")
        VideoModes.copy_attributes(standin, video)
        video.classList.add(VideoModes.LIVE)
        video.muted = true
        video.playsInline = true
        video.preload = "auto"
        const bar = document.createElement("span")
        bar.className = "video-scrub"
        tile.append(bar)
        const h = this._hover = {
            tile, article, standin, video, bar, source: s, how,
            /** @type {string} "scrub" or "play" */
            state: how === "play" ? "play" : "scrub",
            fraction: this._fraction(article, e),
            start: s.start || 0,
            /** @type {?number} Where the cut ends – known with the metadata. */
            end: null,
            /** @type {?number} A seek asked for while another one was still running. */
            pending: null,
            timer: null,
            shown: false,
            /** The mouse is elsewhere – watched on the document: the element under the mouse is swapped for
             * the live video, and a removed element gets no `mouseout`, so the tile might never hear it left. */
            away: (/** @type {MouseEvent} */ e) => {
                if (e.type === "mouseover" ? !tile.contains(/** @type {Node} */ (e.target)) : !e.relatedTarget) {
                    this.release()
                }
            },
        }
        document.addEventListener("mouseover", h.away, true)
        document.addEventListener("mouseout", h.away, true) // out of the window
        tile.setAttribute("data-video-hover", h.state)
        const mine = () => this._hover === h
        video.addEventListener("loadedmetadata", () => {
            if (mine()) {
                h.end = Math.min(s.stop ?? video.duration, video.duration)
                this._apply(h)
            }
        }, { once: true })
        video.addEventListener("seeked", () => {
            if (!mine()) {
                return
            }
            if (h.pending !== null) {
                video.currentTime = h.pending
                h.pending = null
                return
            }
            this._show(h)
        })
        video.addEventListener("playing", () => mine() && this._show(h))
        video.addEventListener("timeupdate", () => {
            if (!mine()) {
                return
            }
            if (!tile.isConnected || !tile.getClientRects().length) { // re-rendered or hidden under the mouse
                this.release()
            } else if (h.state === "play" && h.end !== null && video.currentTime >= h.end - .05) {
                video.currentTime = h.start // loop inside the cut
            }
        })
        video.addEventListener("ended", () => {
            if (mine() && h.state === "play") {
                video.currentTime = h.start
                video.play().catch(() => { })
            }
        })
        video.addEventListener("error", () => mine() && this.release())
        video.src = s.src.split("#")[0]
        if (how === "auto") {
            this._dwell(h)
        }
    }

    /**
     * @param {HTMLElement} tile
     * @param {MouseEvent|JQuery.TriggeredEvent} e
     */
    _move(tile, e) {
        const h = this._hover
        if (h?.tile !== tile) {
            return
        }
        if (e.buttons) {
            this.release()
            return
        }
        h.fraction = this._fraction(h.article, e)
        if (h.how === "play") {
            return
        }
        if (h.state === "play") { // auto: the mouse moved on – back to scrubbing
            h.video.pause()
            this._state(h, "scrub")
        }
        this._apply(h)
        if (h.how === "auto") {
            this._dwell(h)
        }
    }

    /** Auto: play once the mouse has rested for VIDEO_HOVER_DWELL ms. */
    _dwell(h) {
        clearTimeout(h.timer)
        h.timer = setTimeout(() => {
            if (this._hover === h) {
                this._state(h, "play")
                this._apply(h)
            }
        }, VIDEO_HOVER_DWELL)
    }

    _state(h, state) {
        h.state = state
        h.tile.setAttribute("data-video-hover", state)
    }

    /** Where the pointer is across the picture, 0–1. */
    _fraction(article, e) {
        const rect = article.getBoundingClientRect()
        return rect.width ? Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) : 0
    }

    /** Bring the live video where the hover state wants it – once its metadata is there. */
    _apply(h) {
        if (h.end === null) {
            return
        }
        const video = h.video
        const span = Math.max(0, h.end - h.start)
        if (h.state === "scrub") {
            h.bar.style.width = h.fraction * 100 + "%"
            this._seek(h, h.start + span * h.fraction)
        } else {
            h.bar.style.width = ""
            if (video.currentTime < h.start || video.currentTime >= h.end - .05 || !h.shown) {
                this._seek(h, h.start + span * VIDEO_PREVIEW_POSITION)
            }
            video.play().catch(() => { })
        }
    }

    _seek(h, time) {
        const t = Math.min(Math.max(h.start, time), Math.max(h.start, h.end - .05))
        if (h.video.seeking) {
            h.pending = t
        } else {
            h.video.currentTime = t
        }
    }

    /** Swap the live video in once it has something to show – until then the still stays. */
    _show(h) {
        if (h.shown) {
            return
        }
        if (!h.standin.isConnected) {
            this.release()
            return
        }
        h.standin.replaceWith(h.video)
        h.shown = true
    }

    /** Put the picture back and let go of the live video (its buffer and decoder). */
    release() {
        const h = this._hover
        if (!h) {
            return
        }
        this._hover = null
        clearTimeout(h.timer)
        document.removeEventListener("mouseover", h.away, true)
        document.removeEventListener("mouseout", h.away, true)
        if (h.shown && h.video.isConnected) {
            h.video.replaceWith(h.standin)
        }
        h.video.pause()
        h.video.removeAttribute("src")
        h.video.load()
        h.bar.remove()
        h.tile.removeAttribute("data-video-hover")
        h.source.done?.()
    }
}
