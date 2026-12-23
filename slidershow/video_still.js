/**
 * Grid and ribbon tiles of videos: a still from 10 % into the video (Frame.preview_time) and its length.
 *
 * A tile used to load the video the way the playback does – the whole file buffered into the frame's own
 * <video>, kept until the grid scrolled far away – and then show a second, live <video> clone seeked by a
 * `#t=` fragment. A dozen video tiles meant a dozen fully buffered videos and as many decoders.
 * Here a throwaway <video preload="metadata"> reads the length, seeks to the shot, hands a tile-sized
 * ImageBitmap over and is released at once (`src` dropped), a few at a time, the tiles nearest to where the
 * presenter looks first. The stills stay in an LRU cache bounded in bytes, so scrolling back costs nothing.
 *
 * A video with a `sli-thumb` image keeps that image (it is cheaper still); only its length is read here,
 * which is the metadata alone. Like the photos' copies (TileScaler), the still works from file:// as well:
 * the bitmap is "tainted" there, which forbids reading its pixels back, not showing them.
 */
class VideoStill {

    /** Marks the <canvas> standing in for a tile's <video>. It carries TileScaler.CLASS too, for the layout. */
    static CLASS = "sli-video-still"

    /**
     * @param {Playback} playback
     */
    constructor(playback) {
        this.playback = playback
        /** Throwaway <video> elements alive at once – each holds a decoder and a connection. */
        this.limiter = new Semaphore(VIDEO_STILL_CONCURRENCY)
        /** @type {Map<string, number>} Video length in seconds by its file (see VideoStill.key). Numbers only, unbounded. */
        this.durations = new Map()
        /** @type {Map<Frame, {bitmap: ImageBitmap, key: string, bytes: number}>} Insertion order = LRU order. */
        this.cache = new Map()
        this.cacheBytes = 0
        /** @type {Map<Frame, {bitmaps: ImageBitmap[], key: string, bytes: number}>} The film mode's shots
         * (VideoModes), LRU like `cache` and bounded by the same number of bytes, apart. */
        this.films = new Map()
        this.filmBytes = 0
        /** Counters for the console / tests – see `stats`. */
        this.counts = { opened: 0, captured: 0, durations: 0, failed: 0, cacheHits: 0, evicted: 0, live: 0, maxLive: 0, films: 0 }
    }

    /** @returns {object} Numbers for the console: how many videos were opened, how many are open right now… */
    get stats() {
        return { ...this.counts, cached: this.cache.size, cacheMB: Math.round(this.cacheBytes / 1048576 * 10) / 10 }
    }

    /**
     * The file a video element plays, without its `#t=` trim – the key of the length and of the still.
     * @param {JQuery} $video
     * @returns {string}
     */
    static key($video) {
        return ($video.attr("sli-src") || $video.attr("src") || "").split("#")[0]
    }

    /**
     * The video's length, if any probe (or the element itself) has read it.
     * @param {JQuery} $video
     * @returns {number|undefined}
     */
    known_duration($video) {
        return this.durations.get(VideoStill.key($video))
    }

    /**
     * Whether a tile of `frame` may open its video here at all: a frame showing a video it can name, and not
     * while the data saver is on (that one loads no video before it is asked to).
     * @param {Frame} frame
     */
    usable(frame) {
        return frame.$actor.is("video") && !this.playback.dataSaver?.active
            && Boolean(VideoStill.key(frame.$actor) || frame.$actor.data("file"))
    }

    /**
     * Read the video's length (metadata only) – for a tile showing the `sli-thumb` image.
     * @param {Frame} frame
     * @returns {Promise<?number>} Seconds, null when the video cannot be read.
     */
    async duration(frame) {
        const known = this.known_duration(frame.$actor)
        if (known !== undefined) {
            return known
        }
        if (!this.usable(frame)) {
            return null
        }
        await this._run(frame, false)
        return this.known_duration(frame.$actor) ?? null
    }

    /**
     * The still of `frame`'s video, from the cache or captured now.
     * @param {Frame} frame
     * @param {function(): boolean} [wanted] Asked once a slot is free – false (ex: the tile was scrolled away)
     *  gives the slot back without opening the video.
     * @param {function(): void} [onStart] Called once the probe has its slot (see Frame.get_preview_thumb).
     * @returns {Promise<?ImageBitmap>} Null when the video cannot be read (or was not wanted any more).
     */
    async capture(frame, wanted = () => true, onStart = null) {
        const hit = this.cached(frame)
        if (hit) {
            return hit.bitmap
        }
        if (!this.usable(frame)) {
            return null
        }
        await this._run(frame, true, wanted, onStart)
        return this.cached(frame)?.bitmap ?? null
    }

    /**
     * The film mode's four shots of `frame`'s video (VideoModes.grab), from the cache or taken now. Unlike the
     * still, not held back by the data saver: the film is only ever made when the presenter picks that mode.
     * @param {Frame} frame
     * @param {function(): boolean} [wanted] Asked once a slot is free – false (ex: the tile was scrolled away)
     *  gives the slot back without opening the video.
     * @returns {Promise<?ImageBitmap[]>}
     */
    async film(frame, wanted = () => true) {
        const key = VideoStill.key(frame.$actor)
        const cached = () => {
            const entry = this.films.get(frame)
            if (entry && entry.key !== key) {
                this._drop(frame, this.films)
                return null
            }
            if (entry) {
                this.films.delete(frame) // mark as recently used
                this.films.set(frame, entry)
            }
            return entry?.bitmaps ?? null
        }
        const hit = cached()
        const file = /** @type {?File} */ (frame.$actor.data("file"))
        if (hit || !frame.$actor.is("video") || !key && !file) {
            return hit
        }
        const pl = this.playback
        const release = await this.limiter.acquire(() => wanted() ? Math.abs(frame.index - pl.loading_center_index) : -Infinity)
        try {
            if (!wanted() || cached()) { // not wanted any more, or done meanwhile by another tile of the frame
                return cached()
            }
            // a dragged-in file: its `sli-src` is only its name, the content is in the File
            const own = file ? URL.createObjectURL(file) : null
            const cut = frame.getVideoCut(frame.$actor)
            let bitmaps = null
            for (const src of [own || key, ...Frame.get_fallback_src(frame.$actor)].filter(Boolean)) {
                this.counts.opened++
                if ((bitmaps = await VideoModes.grab(src, cut))) {
                    break
                }
            }
            if (own) {
                URL.revokeObjectURL(own)
            }
            if (!bitmaps) {
                this.counts.failed++
                return null
            }
            this.counts.films++
            this._put(frame, { bitmaps, key, bytes: bitmaps.reduce((sum, b) => sum + b.width * b.height * 4, 0) }, this.films)
            return bitmaps
        } finally {
            release()
        }
    }

    /**
     * @param {Frame} frame
     * @returns {?{bitmap: ImageBitmap, key: string, bytes: number}} The cached still, if it still matches the video.
     */
    cached(frame) {
        const entry = this.cache.get(frame)
        if (entry && entry.key !== VideoStill.key(frame.$actor)) {
            this._drop(frame) // the video was replaced or trimmed elsewhere
            return null
        }
        return entry || null
    }

    /**
     * Fill the still placeholders of a freshly rendered tile (Frame.get_preview's `videoStill`) from the cache.
     * @param {HTMLElement} tile <frame-preview>
     * @param {Frame} frame
     */
    paint(tile, frame) {
        const canvases = tile.querySelectorAll(`canvas.${VideoStill.CLASS}`)
        const entry = canvases.length ? this.cached(frame) : null
        if (!entry) {
            return
        }
        this._touch(frame, entry)
        this.counts.cacheHits++
        canvases.forEach((/** @type {HTMLCanvasElement} */ canvas) => {
            canvas.width = entry.bitmap.width
            canvas.height = entry.bitmap.height
            canvas.getContext("2d")?.drawImage(entry.bitmap, 0, 0)
        })
    }

    /**
     * @param {Frame} frame
     * @param {boolean} still
     * Open the video in a throwaway element, read its length and (`still`) capture the shot.
     * @param {Frame} frame
     * @param {boolean} still
     * @param {function(): boolean} [wanted]
     * @param {?function(): void} [onStart]
     */
    async _run(frame, still, wanted = () => true, onStart = null) {
        const pl = this.playback
        const release = await this.limiter.acquire(() => wanted() ? Math.abs(frame.index - pl.loading_center_index) : -Infinity)
        try {
            // not wanted any more, or done meanwhile by another tile of the same frame (the grid's and the ribbon's)
            if (!wanted() || (still ? this.cached(frame) : this.known_duration(frame.$actor) !== undefined)) {
                return
            }
            onStart?.()
            const $actor = frame.$actor
            const key = VideoStill.key($actor)
            const file = /** @type {?File} */ ($actor.data("file"))
            // a dragged-in file: its `sli-src` is only its name (the key), so read the File itself – an object
            // URL just points at the file on the disk
            const own = file ? URL.createObjectURL(file) : null
            const sources = [own || key, ...Frame.get_fallback_src($actor)].filter(Boolean)
            for (const src of sources) {
                const ok = await this._open(frame, src, still)
                if (ok) {
                    break
                }
            }
            if (own) {
                URL.revokeObjectURL(own)
            }
            if (still && !this.cache.has(frame) || !still && !this.durations.has(key)) {
                this.counts.failed++
            }
        } finally {
            release()
        }
    }

    /**
     * Copy the shot `video` stands on into an ImageBitmap. Right after `seeked`, a busy machine may not have
     * the shot decoded yet (even with readyState saying so) and createImageBitmap throws InvalidStateError –
     * then it is tried again shortly, until VIDEO_STILL_TIMEOUT.
     * @param {HTMLVideoElement} video
     * @param {ImageBitmapOptions} options
     * @returns {Promise<ImageBitmap>}
     */
    static async bitmap(video, options) {
        for (const until = performance.now() + VIDEO_STILL_TIMEOUT; ;) {
            try {
                return await createImageBitmap(video, options)
            } catch (e) {
                if (e?.name !== "InvalidStateError" || video.error || performance.now() > until) {
                    throw e
                }
                await new Promise(r => setTimeout(r, 50))
            }
        }
    }

    /**
     * @param {Frame} frame
     * @param {string} src
     * @param {boolean} still
     * @returns {Promise<boolean>} Whether the video could be read.
     */
    async _open(frame, src, still) {
        const video = document.createElement("video")
        video.muted = true
        video.preload = "metadata"
        this.counts.opened++
        this.counts.live++
        this.counts.maxLive = Math.max(this.counts.maxLive, this.counts.live)
        /** Resolves with true on `event`, false on an error or after VIDEO_STILL_TIMEOUT. */
        const until = (/** @type {string} */ event) => new Promise(resolve => {
            const timer = setTimeout(() => done(false), VIDEO_STILL_TIMEOUT)
            const done = (/** @type {boolean} */ ok) => {
                clearTimeout(timer)
                video.removeEventListener(event, yes)
                video.removeEventListener("error", no)
                resolve(ok)
            }
            const yes = () => done(true)
            const no = () => done(false)
            video.addEventListener(event, yes)
            video.addEventListener("error", no)
        })
        try {
            const metadata = until("loadedmetadata")
            video.src = src
            if (!await metadata || !isFinite(video.duration)) {
                return false
            }
            const key = VideoStill.key(frame.$actor)
            this.durations.set(key, video.duration)
            this.counts.durations++
            if (!still) {
                return true
            }
            const time = frame.preview_time(frame.$actor) ?? 0
            const seeked = until("seeked")
            video.currentTime = Math.min(time, Math.max(0, video.duration - .1))
            if (!await seeked || !video.videoWidth) {
                return false
            }
            // Copying the decoded shot takes the main thread for a moment – never while the presenter is
            // pressing keys (the same pause as the photos' copies, see TileScaler).
            for (let wait; (wait = (this.playback.hud?.tileScaler._pausedUntil ?? 0) - performance.now()) > 0;) {
                await new Promise(r => setTimeout(r, wait))
            }
            const scale = Math.min(1, VIDEO_STILL_SIZE / Math.max(video.videoWidth, video.videoHeight))
            const bitmap = await VideoStill.bitmap(video, {
                resizeWidth: Math.max(1, Math.round(video.videoWidth * scale)),
                resizeHeight: Math.max(1, Math.round(video.videoHeight * scale)),
                resizeQuality: "medium",
            })
            this._put(frame, { bitmap, key, bytes: bitmap.width * bitmap.height * 4 })
            this.counts.captured++
            return true
        } catch (e) {
            console.warn("Video tile: cannot capture a still", src, e)
            return false
        } finally {
            // Release at once – a <video> left with its `src` keeps its buffer and its decoder.
            video.removeAttribute("src")
            video.load()
            this.counts.live--
        }
    }

    /**
     * @param {Frame} frame
     * @param {{bitmap?: ImageBitmap, bitmaps?: ImageBitmap[], key: string, bytes: number}} entry
     * @param {Map} [cache] `cache` (the stills) or `films`.
     */
    _put(frame, entry, cache = this.cache) {
        this._drop(frame, cache)
        cache.set(frame, entry)
        this._addBytes(cache, entry.bytes)
        for (const oldest of cache.keys()) {
            if (this._bytes(cache) <= VIDEO_STILL_CACHE_BYTES || oldest === frame) {
                break
            }
            this._drop(oldest, cache)
            this.counts.evicted++
        }
    }

    /** Mark as recently used. */
    _touch(frame, entry) {
        this.cache.delete(frame)
        this.cache.set(frame, entry)
    }

    /**
     * @param {Frame} frame
     * @param {Map} [cache]
     */
    _drop(frame, cache = this.cache) {
        const entry = cache.get(frame)
        if (entry) {
            cache.delete(frame)
            this._addBytes(cache, -entry.bytes)
            for (const bitmap of entry.bitmaps || [entry.bitmap]) {
                bitmap.close()
            }
        }
    }

    /** @param {Map} cache */
    _bytes(cache) {
        return cache === this.films ? this.filmBytes : this.cacheBytes
    }

    /**
     * @param {Map} cache
     * @param {number} bytes
     */
    _addBytes(cache, bytes) {
        if (cache === this.films) {
            this.filmBytes += bytes
        } else {
            this.cacheBytes += bytes
        }
    }
}
