/**
 * Small grid tiles for photos that have no `sli-thumb`.
 *
 * Without a thumbnail, a grid tile used to show the full-size original itself – hundreds of multi-megapixel
 * photos squeezed into 300px cells. The browser then re-rasterizes (and re-decodes) those originals whenever
 * the grid repaints, so every arrow key in the grid of a big photo album lagged by hundreds of milliseconds.
 * Here such a tile gets a <canvas> instead (Frame.get_preview's `forTile`), into which a tile-sized copy of
 * the already loaded original is drawn once (`createImageBitmap` with a resize). The full-size original can
 * be released afterwards (Hud.releaseTileMedia); the small copies stay in an LRU cache bounded in bytes.
 *
 * Works from file:// too: the canvas is "tainted" there (another origin), which only forbids reading its
 * pixels back – drawing and showing is fine. The same taint keeps the work off a worker: a non-origin-clean
 * ImageBitmap cannot be posted to one, and file:// cannot be fetched as a Blob (which createImageBitmap would
 * decode off the main thread). So the photo is decoded off the main thread by `img.decode()` and only the
 * shrinking (a drawImage, ~60–150 ms for a 5–12 Mpx photo without a GPU; `createImageBitmap(img)` blocked the
 * main thread about twice as long, decoding the photo once more) runs on it – one photo per idle callback,
 * the visible tiles first, never while the presenter is pressing keys.
 * Any failure puts the original <img> back – a tile is never left blank.
 */
class TileScaler {

    /** Marks the placeholder <canvas> standing in for the tile's <img> (see Frame.get_preview's `forTile`). */
    static CLASS = "sli-tile-scaled"

    /**
     * @param {Hud} hud
     */
    constructor(hud) {
        this.hud = hud
        /** @type {Map<Frame, {bitmap: ImageBitmap, src: ?string, bytes: number, natural: number[]}>}
         * Insertion order = LRU order. `natural` are the photo's own dimensions. */
        this.cache = new Map()
        this.cacheBytes = 0
        /** @type {Set<HTMLCanvasElement>} Placeholders waiting for their picture (or for a sharper one). */
        this.queue = new Set()
        /** @type {WeakMap<HTMLCanvasElement, Frame>} */
        this.frameOf = new WeakMap()
        /** @type {WeakMap<HTMLCanvasElement, number[]>} Natural size of the photo a canvas shows a copy of. */
        this.naturalOf = new WeakMap()
        /** @type {WeakMap<Frame, number>} How many times a frame's original had to be loaded again for its copy. */
        this.attempts = new WeakMap()
        this._scheduled = false
        this._running = false
        this._pausedUntil = 0
        /** Counters for the console / demos – see `stats`. */
        this.counts = { converted: 0, convertMs: 0, cacheHits: 0, fallbacks: 0, evicted: 0, released: 0 }
        // Converting a photo blocks the main thread for a moment – never while the presenter is moving around.
        document.addEventListener("keydown", () => { this._pausedUntil = performance.now() + TILE_SCALE_KEY_PAUSE }, true)
    }

    /** Whether tiles get downscaled at all (`TILE_SCALE`, and a browser able to). */
    static get enabled() {
        return TILE_SCALE && typeof createImageBitmap === "function"
    }

    /**
     * Can `frame`'s grid tile show a downscaled copy instead of its original? Only a media-only frame whose
     * photo is a plain raster image (an animated GIF would freeze, an SVG gains nothing), with the original
     * already loaded or a copy already cached.
     * @param {Frame} frame
     * @returns {boolean}
     */
    eligible(frame) {
        const el = frame.$actor?.[0]
        if (!TileScaler.enabled || !el || el.tagName !== "IMG" || !is_media_only(frame.$frame)) {
            return false
        }
        const img = /** @type {HTMLImageElement} */ (el)
        const src = img.currentSrc || img.src || ""
        if (/\.(gif|svg)($|[?#])/i.test(img.getAttribute("sli-src") || src) || /^data:image\/(gif|svg)/i.test(src)) {
            return false
        }
        return Boolean(this.cached(frame)) || TileScaler._loaded(frame)
    }

    /**
     * Is the frame's full-size original (not a `sli-thumb` stand-in) loaded?
     * @param {Frame} frame
     */
    static _loaded(frame) {
        const img = /** @type {HTMLImageElement} */ (frame.$actor[0])
        return !frame.load_failed && img.complete && img.naturalWidth > 0
            && !img.hasAttribute("sli-thumb-shown") && !img.hasAttribute("sli-data-saved")
    }

    /**
     * @param {Frame} frame
     * @returns {?{bitmap: ImageBitmap, src: ?string, bytes: number, natural: number[]}} The cached copy, if it
     *  still matches the photo.
     */
    cached(frame) {
        const entry = this.cache.get(frame)
        if (entry && entry.src !== TileScaler._srcKey(frame)) {
            this._drop(frame) // the photo was replaced
            return null
        }
        return entry || null
    }

    /** @param {Frame} frame */
    static _srcKey(frame) {
        return frame.$actor.attr("sli-src") ?? null
    }

    /**
     * Fill the placeholder canvas(es) in a freshly rendered tile – at once from the cache, or queued.
     * @param {HTMLElement} tile <frame-preview>
     * @param {Frame} frame
     */
    attach(tile, frame) {
        // a video's still shares the class for its layout, but is painted by VideoStill
        tile.querySelectorAll(`canvas.${TileScaler.CLASS}:not(.${VideoStill.CLASS})`).forEach((/** @type {HTMLCanvasElement} */ canvas) => {
            this.frameOf.set(canvas, frame)
            const entry = this.cached(frame)
            if (entry) {
                this._touch(frame, entry)
                this.counts.cacheHits++
                this._paint(canvas, entry.bitmap, entry.natural) // if too small now, a sharper one follows below
            } else {
                tile.classList.add("scaling")
            }
            if (!entry || !this._sharpEnough(canvas)) {
                this._enqueue(canvas)
            }
        })
    }

    /**
     * A re-adopted tile (Hud._adoptTile, after a grid rebuild) may have changed its size – queue it to be
     * checked once it is back in the page (a tile still waiting for its picture is simply queued again).
     * @param {HTMLElement} tile
     */
    refresh(tile) {
        tile.querySelectorAll(`canvas.${TileScaler.CLASS}`).forEach((/** @type {HTMLCanvasElement} */ canvas) => {
            if (this.frameOf.has(canvas)) {
                this._enqueue(canvas)
            }
        })
    }

    /**
     * A drag helper is a clone of the tile – a cloned canvas comes out empty, copy the pixels over.
     * @param {HTMLElement} from
     * @param {HTMLElement} to
     */
    static copyPixels(from, to) {
        const sources = from.querySelectorAll(`canvas.${TileScaler.CLASS}`)
        to.querySelectorAll(`canvas.${TileScaler.CLASS}`).forEach((/** @type {HTMLCanvasElement} */ canvas, i) => {
            const source = /** @type {HTMLCanvasElement} */ (sources[i])
            if (source?.width) {
                canvas.width = source.width
                canvas.height = source.height
                canvas.getContext("2d")?.drawImage(source, 0, 0)
            }
        })
    }

    /** @returns {object} Numbers for the console: what was converted, how fast, how much memory the copies hold. */
    get stats() {
        const c = this.counts
        return {
            ...c, convertMs: Math.round(c.convertMs),
            avgConvertMs: c.converted ? Math.round(c.convertMs / c.converted) : null,
            cached: this.cache.size, cacheMB: Math.round(this.cacheBytes / 1048576 * 10) / 10,
            queued: this.queue.size,
        }
    }

    /** @param {HTMLCanvasElement} canvas */
    _enqueue(canvas) {
        this.queue.add(canvas)
        this._schedule()
    }

    _schedule() {
        if (this._scheduled || this._running || !this.queue.size) {
            return
        }
        this._scheduled = true
        const run = () => {
            this._scheduled = false
            this._tick()
        }
        if (typeof requestIdleCallback === "function") {
            requestIdleCallback(run, { timeout: 300 })
        } else {
            setTimeout(run, 16)
        }
    }

    async _tick() {
        const wait = this._pausedUntil - performance.now()
        if (wait > 0) {
            this._scheduled = true
            setTimeout(() => {
                this._scheduled = false
                this._schedule()
            }, wait)
            return
        }
        const canvas = this._next()
        if (!canvas) {
            return
        }
        const frame = /** @type {Frame} */ (this.frameOf.get(canvas))
        // every placeholder of the same frame (ex: a drag helper) is served by this one conversion
        const siblings = [...this.queue].filter(c => this.frameOf.get(c) === frame)
        siblings.forEach(c => this.queue.delete(c))
        const entry = this.cached(frame)
        if (entry && this._sufficient(entry, canvas)) {
            siblings.forEach(c => this._paint(c, entry.bitmap, entry.natural))
        } else if (canvas.width && this._sharpEnough(canvas)) {
            // a re-adopted tile that still looks fine – nothing to do
        } else if (!TileScaler._loaded(frame)) {
            this._reload(frame, siblings)
        } else {
            this._running = true
            try {
                const made = await this._convert(frame, canvas)
                this.attempts.delete(frame)
                siblings.filter(c => c.isConnected).forEach(c => this._paint(c, made.bitmap, made.natural))
                this.hud.releaseTileMedia([frame])
            } catch (e) {
                if (!TileScaler._loaded(frame)) { // released or reloaded while being decoded
                    this._reload(frame, siblings)
                } else {
                    console.warn("Grid tile: showing the original instead of a downscaled copy", frame.get_filename(), e)
                    this.counts.fallbacks++
                    siblings.forEach(c => this._fallback(c, frame))
                }
            } finally {
                this._running = false
            }
        }
        this._schedule()
    }

    /**
     * The original is not loaded (released after an earlier copy, and a bigger copy is wanted now, or still
     * on its way) – load it without holding up the rest of the queue, then queue the placeholders again.
     * @param {Frame} frame
     * @param {HTMLCanvasElement[]} canvases
     */
    _reload(frame, canvases) {
        const attempt = (this.attempts.get(frame) || 0) + 1
        this.attempts.set(frame, attempt)
        frame.preload()
        // a download that hangs must not leave the tiles spinning – they get the original's own fallback then
        const timeout = new Promise(r => setTimeout(r, GRID_STUCK_MS))
        Promise.race([frame.loaded, timeout]).then(() => {
            if (frame.load_failed || attempt > 2 || !TileScaler._loaded(frame)) {
                this.counts.fallbacks++
                canvases.forEach(c => this._fallback(c, frame))
                return
            }
            canvases.filter(c => c.isConnected).forEach(c => this._enqueue(c))
        })
    }

    /**
     * The queued placeholder to serve next – the one nearest the middle of the visible part of the grid
     * (one already in view always comes before one that is not). Placeholders gone from the page are dropped:
     * their tile was scrolled away or rebuilt, a new one queues itself.
     * @returns {?HTMLCanvasElement}
     */
    _next() {
        const view = this.hud.$hud_grid[0].getBoundingClientRect()
        const middle = (view.top + view.bottom) / 2
        let best = null, bestScore = Infinity
        for (const canvas of this.queue) {
            if (!canvas.isConnected) {
                this.queue.delete(canvas)
                continue
            }
            const r = canvas.getBoundingClientRect()
            const visible = r.bottom > view.top && r.top < view.bottom && r.width > 0
            const score = Math.abs((r.top + r.bottom) / 2 - middle) + (visible ? 0 : 1e6)
            if (score < bestScore) {
                best = canvas
                bestScore = score
            }
        }
        return best
    }

    /**
     * The bitmap size a copy needs to cover `canvas`'s tile in device pixels – sides swapped for a photo
     * rotated by a right angle (`sli-rotate`), rounded up so that a slightly resized tile reuses the copy,
     * never larger than the photo itself.
     * @param {HTMLCanvasElement} canvas
     * @param {number[]} natural The photo's own [width, height]
     * @returns {number[]} [width, height]
     */
    _need(canvas, [width, height]) {
        const tile = canvas.closest("frame-preview") || canvas
        const dpr = window.devicePixelRatio || 1
        let tw = (tile.clientWidth || 320) * dpr
        let th = (tile.clientHeight || 240) * dpr
        const angle = Math.abs(parseFloat(canvas.style.rotate) || 0) % 180
        if (angle > 45 && angle < 135) {
            [tw, th] = [th, tw]
        }
        const step = 32
        tw = Math.ceil(tw / step) * step
        th = Math.ceil(th / step) * step
        const scale = Math.min(1, Math.max(tw / width, th / height))
        return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))]
    }

    /**
     * @param {{bitmap: ImageBitmap, natural: number[]}} entry
     * @param {HTMLCanvasElement} canvas
     */
    _sufficient(entry, canvas) {
        return entry.bitmap.width >= this._need(canvas, entry.natural)[0] * .9
    }

    /** @param {HTMLCanvasElement} canvas Is what it shows sharp enough for its tile's current size? */
    _sharpEnough(canvas) {
        const natural = this.naturalOf.get(canvas)
        return Boolean(natural) && canvas.width >= this._need(canvas, natural)[0] * .9
    }

    /**
     * Make a tile-sized copy of `frame`'s loaded original and cache it.
     * @param {Frame} frame
     * @param {HTMLCanvasElement} canvas
     * @returns {Promise<{bitmap: ImageBitmap, natural: number[]}>}
     */
    async _convert(frame, canvas) {
        const img = /** @type {HTMLImageElement} */ (frame.$actor[0])
        await img.decode() // off the main thread
        for (let wait; (wait = this._pausedUntil - performance.now()) > 0;) { // keys pressed while decoding
            await new Promise(r => setTimeout(r, wait))
        }
        if (!TileScaler._loaded(frame)) {
            throw new Error("the original was released meanwhile")
        }
        const natural = [img.naturalWidth, img.naturalHeight] // after the EXIF orientation, like the drawing
        const [width, height] = this._need(canvas, natural)
        const start = performance.now()
        const small = document.createElement("canvas")
        small.width = width
        small.height = height
        const ctx = /** @type {CanvasRenderingContext2D} */ (small.getContext("2d"))
        ctx.imageSmoothingQuality = "high"
        ctx.drawImage(img, 0, 0, width, height)
        const bitmap = await createImageBitmap(small)
        small.width = small.height = 0 // free its backing store now, not at the next GC
        this.counts.converted++
        this.counts.convertMs += performance.now() - start
        const entry = { bitmap, natural, src: TileScaler._srcKey(frame), bytes: bitmap.width * bitmap.height * 4 }
        this._put(frame, entry)
        return entry
    }

    /**
     * @param {HTMLCanvasElement} canvas
     * @param {ImageBitmap} bitmap
     * @param {number[]} natural
     */
    _paint(canvas, bitmap, natural) {
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0)
        this.naturalOf.set(canvas, natural)
        canvas.closest("frame-preview")?.classList.remove("scaling")
    }

    /**
     * Put the original <img> back in place of the placeholder – the way tiles looked before downscaling.
     * @param {HTMLCanvasElement} canvas
     * @param {Frame} frame
     */
    async _fallback(canvas, frame) {
        const tile = canvas.closest("frame-preview")
        try {
            if (!canvas.isConnected) {
                return
            }
            if (!frame.$actor.attr("src")) {
                frame.preload()
                await frame.loaded
            }
            const original = $(frame.get_preview()).find("img").first()
            if (canvas.isConnected && original.length) {
                canvas.replaceWith(original[0])
            }
        } finally {
            tile?.classList.remove("scaling")
        }
    }

    /**
     * @param {Frame} frame
     * @param {{bitmap: ImageBitmap, src: ?string, bytes: number, natural: number[]}} entry
     */
    _put(frame, entry) {
        this._drop(frame)
        this.cache.set(frame, entry)
        this.cacheBytes += entry.bytes
        for (const oldest of this.cache.keys()) {
            if (this.cacheBytes <= TILE_SCALE_CACHE_BYTES || oldest === frame) {
                break
            }
            this._drop(oldest)
            this.counts.evicted++
        }
    }

    /** Mark as recently used. */
    _touch(frame, entry) {
        this.cache.delete(frame)
        this.cache.set(frame, entry)
    }

    /** @param {Frame} frame */
    _drop(frame) {
        const entry = this.cache.get(frame)
        if (entry) {
            this.cache.delete(frame)
            this.cacheBytes -= entry.bytes
            entry.bitmap.close()
        }
    }
}
