/**
 * Handy interval class, waiting till AJAX request finishes (won't flood server if there is a lag).
 */
class Interval {
    /**
     *  Class for managing intervals.
     *  Auto-delaying/boosting depending on server lag.
     *  Faking intervals by timeouts.
     *
     * @param {?function} fn If callback is set, the interval directly starts.
     * @param {number} delay
     * @param {?boolean} ajax_wait If true, the fn is an AJAX call. The fn will not be called again unless it calls `this.blocking = false` when AJAX is finished.
     *      You may want to include `.always(() => {this.blocking = false;})` after the AJAX call. (In 'this' should be instance of the Interval object.)
     *
     *      (Note that we preferred that.blocking setter over method unblock() because interval function
     *      can be called from other sources than this class (ex: at first run) and a non-existent method would pose a problem.)
     */
    constructor(fn = null, delay = 0, ajax_wait = null) {
        this.was_running = false
        this.freezed = false
        this._fn = fn
        this.delay = this._delay = delay
        this._delayed = async () => {
            this.time1 = +new Date()
            if (!this._fn) {
                throw new Error("Interval function is not set. Use .fn() method to set it.")
            }
            await this._fn.call(this)
            if (ajax_wait !== true && this.running) {
                this.start()
            }
        }
        if (fn) {
            this.start()
        }
    }

    /**
     *
     * @param {?number} delay If set, replaces current delay.
     * @returns
     */
    start(delay = null) {
        if (delay) {
            this._delay = delay
        }
        if (this.freezed) {
            return
        }
        this.stop()
        this.running = true
        this.instance = setTimeout(this._delayed, this._delay)
        return this
    }

    stop() {
        clearTimeout(this.instance)
        this.running = false
        return this
    }

    /**
     * @param {function} fn
     */
    fn(fn) {
        this._fn = fn
        return this
    }

    freeze() {
        this.freezed = true
        this.was_running = this.running
        this.stop()
    }

    unfreeze() {
        if (!this.freezed) {
            return
        }
        this.freezed = false
        if (this.was_running) {
            this.start()
        }
    }

    /**
     * Launch callback function now, reset and start the interval.
     * @return {Interval}
     */
    call_now() {
        this.stop()
        this._delayed()
        this.start()
        return this
    }

    /**
     * Start if stopped or vice versa.
     * @param start If defined, true to be started or vice versa.
     */
    toggle(start = null) {
        if (start === null) {
            this.toggle(!this.running)
        } else if (start) {
            this.start()
        } else {
            this.stop()
        }
        return this
    }

    set blocking(b) {
        if (b === false) {
            const rtt = +new Date() - this.time1
            if (rtt > this._delay / 3) {
                if (this._delay < this.delay * 10) {
                    this._delay += 100
                }
            } else if (rtt < this._delay / 4 && this._delay >= this.delay) {
                this._delay -= 100
            }
            if (this.running) {
                this.start()
            }
        }
    }
}

/**
 * Concurrency limiter. Caps the number of tasks running at once and, when a slot frees, serves the
 * waiter with the lowest `priority()` value first. Priority is evaluated lazily at scheduling time,
 * so when the situation changes (ex: the user navigates, changing every frame's distance) the now-closest
 * waiter is served next – no need to re-queue anything.
 */
class Semaphore {
    /** @param {number} limit Max number of concurrent holders. */
    constructor(limit) {
        this.limit = limit
        this.active = 0
        /** @type {{priority: function(): number, resolve: function}[]} */
        this.queue = []
    }

    /**
     * @param {function(): number} priority Lower value = served sooner. Re-evaluated each time a slot frees.
     * @returns {Promise<function>} Resolves with a `release()` callback once a slot is acquired. Call it when done.
     */
    acquire(priority = () => 0) {
        return new Promise(resolve => {
            this.queue.push({ priority, resolve })
            this.#pump()
        })
    }

    #pump() {
        while (this.active < this.limit && this.queue.length) {
            let best = 0
            for (let i = 1; i < this.queue.length; i++) {
                if (this.queue[i].priority() < this.queue[best].priority()) {
                    best = i
                }
            }
            const { resolve } = this.queue.splice(best, 1)[0]
            this.active++
            let released = false
            resolve(() => {
                if (released) {
                    return
                }
                released = true
                this.active--
                this.#pump()
            })
        }
    }
}

/**
 * Are elements of the arrays equal?
 * https://stackoverflow.com/a/39967517/2036148
 * @param {Array} a
 * @param {Array} b
 * @returns {Boolean}
 */
function arraysEqual(a, b) {
    return a.length === b.length && a.every((el, ix) => el === b[ix])
}

/**
 * Format a timestamp (ex. a File's lastModified) as a naive local datetime "2019-06-01T12:30:00" – the very
 * shape an EXIF DateTimeOriginal is turned into, so `sli-datetime` values from both sources compare as text.
 * @param {number} ms
 * @returns {string|null}
 */
function formatDateMs(ms) {
    if (!ms) {
        return null
    }
    const date = new Date(ms)

    return date.getFullYear() + '-' +
        ('0' + (date.getMonth() + 1)).slice(-2) + '-' +
        ('0' + date.getDate()).slice(-2) + 'T' +
        ('0' + date.getHours()).slice(-2) + ':' +
        ('0' + date.getMinutes()).slice(-2) + ':' +
        ('0' + date.getSeconds()).slice(-2);
}

/**
 * An `sli-datetime` as "2019-06-01T12:30:00". Presentations exported before `formatDateMs()` switched to
 * colons carry lastModified-derived values with hyphens in the time ("2019-06-01T12-30-00"); compared as
 * text, those sorted before every EXIF time of the same hour, and `new Date()` rejects them outright.
 * @param {*} value
 * @returns {string} "" when there is no datetime
 */
function normalizeDatetime(value) {
    return String(value ?? "").replace(/T(\d{2})-(\d{2})-(\d{2})/, "T$1:$2:$3")
}

/**
 * Human-readable byte count, e.g. 1536 → "1.5 kB", 0 → "0 B". Steps by 1024.
 * @param {number} bytes
 * @returns {string}
 */
function formatBytes(bytes) {
    if (!bytes || bytes < 1) {
        return "0 B"
    }
    const units = ["B", "kB", "MB", "GB", "TB"]
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
    const value = bytes / Math.pow(1024, i)
    return `${i === 0 ? value : value.toFixed(value < 10 ? 1 : 0)} ${units[i]}`
}

/**
 * Parse a pipe-delimited list with backslash-escape support. Shared by every `sli-*` list attribute
 * (tag-names, gps, places). A literal pipe inside an item is written `\|`.
 * `name\|with\|pipes | other` → [`name|with|pipes`, `other`]
 * @param {string} str
 * @returns {string[]}
 */
function parsePipeList(str) {
    const result = []
    let current = ""
    for (let i = 0; i < str.length; i++) {
        if (str[i] === "\\" && str[i + 1] === "|") {
            current += "|"
            i++ // skip the escaped pipe
        } else if (str[i] === "|") {
            result.push(current.trim())
            current = ""
        } else {
            current += str[i]
        }
    }
    if (current.trim()) {
        result.push(current.trim())
    }
    return result.filter(Boolean)
}

/**
 * Format an array as a pipe-delimited string, backslash-escaping literal pipes. Inverse of {@link parsePipeList}.
 * [`name|with|pipes`, `other`] → `name\|with\|pipes | other`
 * @param {string[]} arr
 * @returns {string}
 */
function formatPipeList(arr) {
    return arr.map(item => item.replace(/\|/g, "\\|")).join(" | ")
}

/**
 * This works well however the video stop ~ 100 ms later than the endtime.
 *
 * HTMLMediaElement endtime to seconds
 * https://developer.mozilla.org/en-US/docs/Web/Media/Audio_and_video_delivery#specifying_playback_range
 * @example `#t=20` -> null, `#t=10,20` -> 20
 * @param {string} url
 * @returns {number|NaN|undefined} Seconds
 **/
function getEndTimeFromURL(url) {
    url = new URL(url).hash
    if (url.startsWith("#t=") && url.includes(",")) {
        const endtime = url.split("=")[1].split(",").pop()
        if (endtime.includes(":")) { // #t=01:01:10 -> 3670 seconds, #t=01:30 -> 90 seconds
            const parts = endtime.split(":")
            return parts.map((val, index) => parseFloat(val) * Math.pow(60, parts.length - 1 - index)).reduce((a, b) => a + b, 0)
        } else { // #t=20 -> 20 seconds
            return parseFloat(endtime)
        }
    }
}

/**
 * Whether a frame (or a frame preview's clone of one) holds nothing but its photo/video – no text, no
 * layout of its own. A `<figcaption>` does not count, it overlays the media (see style.css). Such a frame is a photo, anything else is an authored slide; the grid uses the
 * distinction both to let the media own its whole tile and to guess the tile shape.
 * @param {JQuery} $article
 * @returns {boolean}
 */
function is_media_only($article) {
    const $children = $article.children().not("figcaption")
    return $children.length === 1 && $children.is("img, video, canvas.sli-tile-scaled") // see TileScaler
}


/**
 * Read a small persisted UI preference. Preferences are a convenience, never load-bearing – when no
 * storage is writable at all (some `file://` and private-mode setups, see Menu._local_storage_available)
 * this simply keeps returning the fallback.
 * @param {string} key Conventionally `sli:`-prefixed.
 * @param {?string} fallback
 * @returns {?string}
 */
function pref_get(key, fallback = null) {
    for (const storage of [localStorage, sessionStorage]) {
        try {
            const value = storage.getItem(key)
            if (value !== null) {
                return value
            }
        } catch (e) { /* storage disabled – try the next one, then give up */ }
    }
    return fallback
}

/**
 * Persist a small UI preference, preferring localStorage so it outlives the tab. Silent on failure.
 * @param {string} key
 * @param {string|number} value
 */
function pref_set(key, value) {
    for (const storage of [localStorage, sessionStorage]) {
        try {
            return storage.setItem(key, String(value))
        } catch (e) { /* quota / storage disabled – fall through to the next one */ }
    }
}

/**
 * Seconds as a clock, ex: 65 → "1:05", 3605 → "1:00:05". Fractions are dropped (a tenth of
 * a second means nothing to a presenter reading a cue list).
 * @param {number} seconds
 * @returns {string}
 */
function formatSeconds(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0))
    const parts = [Math.floor(s / 3600), Math.floor(s % 3600 / 60), s % 60]
    return (parts[0] ? parts : parts.slice(1))
        .map((val, i) => i ? String(val).padStart(2, "0") : String(val))
        .join(":")
}
