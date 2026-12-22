/**
 * Frame playback controller.
 */
class Playback {
    /** How long a fade waits for its target frame's media and backdrop before it starts anyway, ms. */
    static FADE_READY_WAIT = 300

    #tagging_mode = false

    /**
     * @param {Menu} menu
     * @param {AuxWindow} aux_window
     */
    constructor(menu, aux_window) {
        this.menu = menu
        this.aux_window = aux_window
        aux_window.playback = this // so that a layout change coming from an aux window may reach `session`
        this.hud = new Hud(this)
        this.changes = new Changes(this)
        /** Transition promise */
        this.promise = {}
        /** @type {Boolean} Application is running */
        this.moving = true
        /** @type {Interval} */
        this.moving_timeout = new Interval(() => {
            this.moving_timeout.stop()
            // MapWidget.finished (map.js) itself rejects after 5s (e.g. two consecutive frames sharing a
            // place never fire moveend) - raced against a resolving timer here so that rejection can't
            // reject this whole Promise.all and stall auto-forward forever (no .catch below).
            const timeouted = p => Promise.race([p, new Promise(r => setTimeout(() => r(), 5000))])
            const frame = this.frame
            Promise.all([frame.video_finished, timeouted(this.map.finished), timeouted(this.hud_map.finished)])
                .then(() => this.frame === frame && this.tryGoNext())
        }).stop()

        const fact = id => $("<div/>", { id: id }).prependTo("body")
        this.map = new MapWidget(fact("map"), this)
        this.hud_map = new MapWidget(fact("map-hud"), this)

        /**
         * @type {Frame} Current frame
        */
        this.frame = new Frame($(), this) // default dummy object
        this.slide_count
        this.$articles = $()

        this.$preblink_prevention = $("#preblink-prevention").off('load error').on('load error', () =>
            this.$preblink_prevention.data('preblinking', false)
        )

        /** Frames that are going to be pre/unloaded.
         * @type {Function[]}
        */
        this.bg_tasks = []

        /** @type {Set<Frame>} Currently-preloaded frames, kept incrementally by Frame.preload()/unload()
         * so navigation doesn't need an O(n) `[sli-preloaded]` scan across the whole deck every step. */
        this.preloaded = new Set()

        /** @type {Semaphore} Throttles full-quality media downloads and serves them nearest-frame-first,
         * so a real server is not flooded and the current frame's original is never stuck behind neighbours. */
        this.original_loader = new Semaphore(ORIGINAL_CONCURRENCY)
        /** @type {Semaphore} Throttles the cheap `sli-thumb` previews (generous limit). */
        this.thumb_loader = new Semaphore(THUMB_CONCURRENCY)


        /** Preloading tasks background worker */
        this.bg_worker = new Interval(async () => {
            const task = this.bg_tasks.shift()
            if (task) {
                await task()
            } else {
                this.bg_worker.stop()
            }
        }, 1)

        /**
         * @type {JQuery} Current frame DOM
         */
        this.$current = this.frame.$frame  // default dummy object
        this.index = 0

        this.debug = false
        this.editing_mode = false
        /** @type {DataSaver} Metered-connection mode – see data_saver.js. */
        this.dataSaver = new DataSaver(this)
        // On mobile the authored pan/zoom "flyover" (sli-step-points) is disabled by default – just the plain
        // full-screen photo, swipeable/pinch-zoomable, no automatic camera movement.
        this.step_disabled = this.isMobileMode
        /** @type {number[]} Tags to show alone (OR – a frame matches if it carries any of them); empty = no filter. Affects both the grid and normal navigation. */
        this.tag_filter = []

        // Tag names are document-wide (unlike per-file tags, which are already restored per-frame via
        // Frame.check_tag()), so restore them once here – but only if this document doesn't already
        // carry its own sli-tag-names (ex. a previously exported/saved file), which must win.
        if (!$main.attr("sli-tag-names")) {
            const savedNames = localStorage.getItem(tag_names_key())
            if (savedNames) {
                prop_write($main, "tag-names", savedNames)
            }
        }

        this.operation = new Operation(this)
        this.section_controller = new SectionController(this)
        this.reset()
        this.session = new Session(this)  // Restore preferences


        // Importable
        this.menu.importable($main, frames => {
            const $target = this.$current
            this.changes.undoable("Import files after current frame",
                () => $target.after(frames),
                () => frames.forEach($frame => $frame.detach()),
                () => {
                    this.reset()
                    this.goToFrame(this.frame.index)
                }
            )
        })

        // Mobile navigation
        const SWIPE_THRESHOLD = 150
        const DRAG_COMPLETION_RATIO = 0.3
        const SNAP_DURATION = 150
        /** @type {Object|null} Live-drag state while dragMode === "live", else null */
        let drag = null
        let touchstartX = 0, touchendX = 0, touchstartY = 0, touchendY = 0, dragMode = "threshold"

        document.addEventListener('touchstart', event => {
            // Ignore gestures starting over the HUD (menu, panels, grid, palette, ...)
            if ($(event.target).closest('#hud, menu').length || event.touches.length > 1 || this.frame.zoom.panning) {
                dragMode = null
                return
            }
            $main.stop()
            touchstartX = event.touches[0].clientX
            touchstartY = event.touches[0].clientY
            // Live-drag (the frame following the finger) turned out flaky on mobile – neighbours could end
            // up desynced/overlapping mid-gesture. On mobile a swipe now always just acts like tapping the
            // prev/next button once past SWIPE_THRESHOLD (see handleGesture) – only the desktop-authored
            // diagonal, row and column layouts still get the finger-following drag.
            const livedrag = !this.isMobileMode && ["diagonal", "row", "column"].includes(String(this.spreadLayout)) && this.transition_type(this.frame) !== "fade"
            if (!livedrag) {
                dragMode = "threshold"
                return
            }
            dragMode = "live"
            const startY = event.touches[0].clientY
            const original = this.frame.get_position()
            const nextFrame = $(this.$articles[this.index + 1]).data("frame")
            const prevFrame = $(this.$articles[this.index - 1]).data("frame")
            // A dragged-in neighbour is visible mid-gesture well before it becomes "current" (that only
            // happens on touchend, via goNext/goPrev) – without this it would flash in its unrotated state
            // for the whole drag and only snap to rotated once Frame.prepare() finally runs on arrival.
            nextFrame?.refresh_actor("rotate")
            prevFrame?.refresh_actor("rotate")
            drag = {
                startX: touchstartX,
                startY,
                originalTop: parseFloat(original.top),
                originalLeft: parseFloat(original.left),
                nextPosition: nextFrame?.get_position(),
                prevPosition: prevFrame?.get_position(),
                horizontal: false,
                vertical: this.spreadLayout === "column", // swipe axis: the strip's own axis for column, else horizontal
                progress: 0,
                direction: 0,
            }
        }, false)

        document.addEventListener('touchmove', event => {
            if (dragMode === "threshold") {
                // No finger-following drag here – just a visual hint of which way a release would go.
                const delta = this.spreadLayout === "column" ? event.touches[0].clientY - touchstartY : event.touches[0].clientX - touchstartX
                this.hud.swipeHint(Math.abs(delta) > 20 ? (delta < 0 ? "next" : "prev") : null)
                // Whether the photo itself pans while not zoomed in is handled in frame_zoom.js's `onMove`
                // (stopping WZoom's own drag-scroll here via the event turned out unreliable).
                return
            }
            if (dragMode !== "live" || !drag) {
                return
            }
            if (event.touches.length > 1) {
                // pinch appeared mid-drag, abort
                $main.animate({ top: `${drag.originalTop}px`, left: `${drag.originalLeft}px` }, SNAP_DURATION)
                dragMode = null
                drag = null
                return
            }
            const deltaX = event.touches[0].clientX - drag.startX
            const deltaY = event.touches[0].clientY - drag.startY
            // Along the swipe axis (Y for the column layout, X otherwise) vs. the cross axis.
            const along = drag.vertical ? deltaY : deltaX
            const across = drag.vertical ? deltaX : deltaY
            if (!drag.horizontal) { // "horizontal" = the gesture has locked onto the swipe axis
                if (Math.abs(along) < 10 || Math.abs(along) < Math.abs(across)) {
                    return
                }
                drag.horizontal = true
            }
            event.preventDefault()

            drag.direction = along < 0 ? 1 : -1
            const target = drag.direction === 1 ? drag.nextPosition : drag.prevPosition
            if (!target) {
                // no frame in that direction, resist further dragging
                drag.progress = 0
                return
            }
            drag.progress = Math.min(Math.abs(along) / (drag.vertical ? window.innerHeight : window.innerWidth), 1)
            $main.css({
                top: `${drag.originalTop + (parseFloat(target.top) - drag.originalTop) * drag.progress}px`,
                left: `${drag.originalLeft + (parseFloat(target.left) - drag.originalLeft) * drag.progress}px`,
            })
        }, { passive: false })

        document.addEventListener('touchend', event => {
            if (dragMode === "threshold") {
                this.hud.swipeHint(null)
                touchendX = event.changedTouches[0].clientX
                touchendY = event.changedTouches[0].clientY
                handleGesture()
                return
            }
            if (dragMode !== "live" || !drag) {
                return
            }
            const target = drag.direction === 1 ? drag.nextPosition : drag.prevPosition
            if (target && drag.progress > DRAG_COMPLETION_RATIO && this.isMobileMode) {
                // Finish the slide smoothly instead of teleporting the rest of the way (goToFrame's own
                // positioning is intentionally instant on mobile – see isMobileMode). By the time the
                // logical frame change runs, $main is already sitting at `target`, so it's a no-op visually.
                // `direction` is captured now – by the time this animate's callback fires, `drag` below has
                // already been reset to null (that reset can't wait for the animation without blocking the
                // next gesture), so reading `drag.direction` there would throw on a null `drag`.
                const direction = drag.direction
                $main.stop(true).animate(target, SNAP_DURATION, () =>
                    direction === 1 ? this.goNext() : this.goPrev())
            } else if (target && drag.progress > DRAG_COMPLETION_RATIO) {
                const indexBefore = this.index
                drag.direction === 1 ? this.goNext() : this.goPrev()
                if (this.index === indexBefore) {
                    // an in-frame step consumed the gesture instead of changing frame; $main was left mid-drag
                    $main.animate(this.frame.get_position(), SNAP_DURATION)
                }
            } else {
                $main.animate({ top: `${drag.originalTop}px`, left: `${drag.originalLeft}px` }, SNAP_DURATION)
            }
            dragMode = null
            drag = null
        }, false)

        const handleGesture = () => {
            const vertical = this.spreadLayout === "column"
            const [start, end] = vertical ? [touchstartY, touchendY] : [touchstartX, touchendX]
            if (Math.abs(end - start) > SWIPE_THRESHOLD) {
                if (end < start) {
                    this.goNext()
                } else {
                    this.goPrev()
                }
            }
            touchstartX = 0
        }
    }

    /** Digit hotkeys tag frames; tiles show their tag labels (CSS `#hud.tagging-mode`). */
    get tagging_mode() {
        return this.#tagging_mode
    }

    set tagging_mode(value) {
        this.#tagging_mode = value
        $hud.toggleClass("tagging-mode", value)
    }

    /**
     * The effective frame layout (`sli-spread-frames`). On touch devices everything is a plain strip:
     * `column` if the presentation asks for it, otherwise `row`.
     * @returns {string|boolean} "spiral" (or true), "diagonal", "row" or "column"
     */
    get spreadLayout() {
        const layout = prop("spread-frames", $main)
        return this.isMobileMode ? (layout === "column" ? "column" : "row") : layout
    }

    /** On a coarse-pointer (touch) device we drop the spiral fly-through for a simple photo-strip feel. */
    get isMobileMode() {
        return matchMedia("(pointer: coarse)").matches
    }

    /** @type {number} Frame index the media loaders rank their queues around (see Semaphore) – the grid's
     * scroll position while the grid is open, otherwise the frame being played. */
    get loading_center_index() {
        const grid = this.hud?.grid
        return this.hud?.grid_visible && grid?.viewportIndex !== null && grid?.viewportIndex !== undefined
            ? grid.viewportIndex
            : this.index
    }

    start() {
        this.$articles.show()
        $hud.show(0)
        this.$current = this.$articles.first()
        // what stop() took away; the hash below may switch the modes on itself
        this.operation.presenting = true
        this.operation.sync_groups()
        // Before restore(), so an explicit `save-data` in the hash gets the last word over what the
        // browser reports about the connection.
        this.dataSaver.listen()
        this.session.restore(true)
    }

    stop() {
        // before leaving the frame – closing the grid enters the frame under its cursor
        if (this.hud.grid_visible) {
            this.hud.toggle_grid()
        }
        // An edited element blurred later (by hiding it) would enable the groups back (Frame.make_editable).
        if ($main[0].contains(document.activeElement)) {
            /** @type {HTMLElement} */ (document.activeElement).blur()
        }
        this.frame.leave()
        this.frame.left()
        this.doNotWaitAndGo()
        this.$articles.hide()
        $hud.hide(0)
        this.hud_map.hide()
        // The splash screen keeps the Global group only (F1, Ctrl+S, …; its Escape does nothing there).
        // Whatever else stayed enabled would act on the hidden presentation – Delete removing a frame
        // unseen, the grid's Enter swallowing the one meant for the Start button.
        this.operation.presenting = false
        this.operation.sync_groups()
    }
    destroy() {
        this.map.destroy()
        this.hud_map.destroy()
    }

    /**
     *
     * @param {boolean} moving
     */
    play_pause(moving) {
        if (this.moving !== moving) {
            this.hud.playback_icon(moving ? (this.frame?.getDuration() ? "▶" : "") : "&#9612;&#9612;")
            if (moving) {
                this.moving_timeout.start()
                // Resume restarts the timeout with its previous delay – keep the countdown bar in step.
                this.hud.progress_start(this.moving_timeout._delay)
            } else {
                this.hud.progress_reset() // pausing freezes here; don't let the bar keep filling
            }
        }
        this.moving = moving
    }

    /** Refresh frames from the DOM. Reposition.
     *
     *  Does not thrash out underlying Frame objects.
     *
     */
    reset() {
        prop_invalidate() // frames may have been re-parented (regroup/import) – ancestor resolution changed
        Frame.mediaConvert()
        this.$articles = Frame.load_all(this).show()
        this.$current = this.frame?.$frame ?? this.$articles.first()
        Frame.videoInit(this.$articles)
        this.positionFrames()
        this.hud.reset()
    }

    /**
     * Debounced reset() – coalesces a burst of individual reset-triggering edits (ex. repeatedly hitting
     * a grid tile's "✖ delete" button) into a single O(n) reset instead of one per edit, the same
     * "freeze" class already fixed for regroup/sortSections. Only the last queued `afterReset` callback
     * runs (ex. a goToFrame landing) – earlier ones targeted frames a later reset in the same burst has
     * already moved past.
     * @param {?function} afterReset
     */
    scheduleReset(afterReset = null) {
        clearTimeout(this._resetTimer)
        this._pendingAfterReset = afterReset
        this._resetTimer = setTimeout(() => {
            this._resetTimer = null
            this.reset()
            this._pendingAfterReset?.()
            this._pendingAfterReset = null
        }, 150)
    }

    /**
     * reset() and re-enter the current frame, leaving an open grid scrolled where it is.
     * @param {?HTMLElement|JQuery} focus Article to make current instead (ex. the frame that was just moved);
     *  it is scrolled into view if it is off-screen.
     */
    resetAndGo(focus = null) {
        this.reset()
        const frame = focus ? $(focus).data("frame") : this.frame
        // The default dummy frame has no element. Frame 0 is only re-entered when asked for (`focus`): a plain
        // reset has always left the first frame alone, and re-entering it re-reads state some callers rely on.
        if (!frame?.$frame.length || (!focus && !frame.index)) {
            return
        }
        // The grid keeps the scroll position the user is at – a reset must never drag it back to the
        // (possibly far away) focused frame. Only a `focus`ed frame is revealed, and only if off-screen.
        this.#grid_follows = Boolean(focus)
        try {
            this.goToFrame(frame.index)
        } finally {
            this.#grid_follows = true
        }
    }

    /**
     * Rename the presentation. The name lives in `<main sli-title>` (consistent with `<section
     * sli-title>`) and is mirrored to `document.title`, so the browser tab, the splash "Recent" list
     * and the exported `<title>`/filename all follow it. The tag-names localStorage cache is migrated
     * to the new key too (see `tag_names_key()`), so naming a presentation doesn't orphan it. Routed
     * through `Changes` for undo + the unsaved-changes guard.
     * @param {string} name Trimmed presentation name; empty clears it.
     */
    set_presentation_name(name) {
        name = String(name).trim()
        const old_attr = $main.attr("sli-title") || ""
        const old_title = document.title
        if (name === old_attr && name === old_title) {
            return // no-op – don't push an empty undo step
        }
        const apply = (attr, title) => {
            const from_key = tag_names_key() // key under the current name, before it changes below
            prop_write($main, "title", attr)
            document.title = title
            // Menu (splash field) and the grid's main ribbon both show the name outside pl.reset()'s
            // own reach (Menu isn't rebuilt by it; the grid ribbon is, but only if already displayed –
            // syncing the splash field here regardless costs nothing and covers the common case).
            this.menu.$presentation_name?.val(attr)
            const to_key = tag_names_key() // key under the new name
            if (from_key !== to_key) {
                try {
                    const cached = localStorage.getItem(from_key)
                    if (cached !== null) {
                        localStorage.setItem(to_key, cached)
                        localStorage.removeItem(from_key)
                    }
                } catch (e) { /* localStorage unavailable (file://, private mode) – cache is best-effort */ }
            }
        }
        this.changes.undoable("Rename presentation",
            () => apply(name, name),
            () => apply(old_attr, old_title),
            () => this.reset()) // rebuilds the grid's main ribbon too, if currently displayed
    }

    positionFrames(x1 = null, x2 = null, x3 = null, x4 = null) {
        prop_invalidate() // re-layout after a structural change; ancestor resolution may have moved
        let slide_index = -1
        let frame_index = -1

        let clockwise = true
        let sectionCount = 0
        const tagCache = Frame.buildTagCache()

        this.$articles.each((_, el) => {
            const $el = $(el)
            /** @type {Frame} */
            const frame = $el.data("frame")

            // check nested frames
            if ($el.parent().is(FRAME_SELECTOR)) {
                frame.register_parent($el.parent().data("frame"))
            } else {
                slide_index += 1
            }

            const $preview = this.hud.getThumbnail(frame)
            const old_index = frame.index
            frame.index = ++frame_index
            frame.slide_index = slide_index

            // Prepare corresponding previews to an index change.
            // We do not set the index directly because the values interefere.
            $preview.data("ref-temp", frame.index)

            const positioning = this.spreadLayout
            switch (positioning) {
                case "spiral":
                case true:
                    function generateSpiralPosition(index, nextCircle = false) {
                        if (nextCircle) {
                            sectionCount++
                        }
                        const angleStep = clockwise ? -(x2 || 0.1) : (x2 || 0.1); // krok úhlu, závisí na směru
                        const radiusStep = x1 || 0.5; // krok poloměru

                        const bonus = (index < 10) ? index : 10 // the distance is too narrow in the beginning

                        let index_r = index + bonus + sectionCount * 3
                        const angle = angleStep * (index_r * (x3 || 4)); // uprav úhel o aktuální kruh
                        const radius = radiusStep * Math.sqrt((index_r) * (x4 || 0.25));  // uprav poloměr o aktuální kruh
                        const x = radius * Math.cos(angle);
                        const y = radius * Math.sin(angle);
                        const top = (15000 + y * 450) + 'vh';
                        const left = (15000 + x * 450) + 'vw';
                        // console.log("124: bonus", index_r, sectionCount, bonus, top, left)
                        return { top, left };
                    }

                    let is_new_section = $el.is(":first-child") && $el.parent().is("section") && $el.parent().parent().is("main")
                    // console.log("126: $l", $el, $el.is(":first-child"), $el.parent().is("section"), $el.parent().parent().is("main"), $el.is(":first") && $el.parent().is("section") && $el.parent().parent().is("main"))

                    // if (index % 6 === 0) {
                    //     is_new_section = true
                    // }
                    // Direct style writes instead of $el.css(...) – jQuery's normalization overhead adds up
                    // over thousands of frames on every reset() (regroup, delete, …).
                    const pos = generateSpiralPosition(slide_index, is_new_section)
                    el.style.top = pos.top
                    el.style.left = pos.left
                    break;
                case "diagonal":
                    el.style.top = frame.prop("y", null, { def: slide_index }) * 100 + "vh"
                    el.style.left = frame.prop("x", null, { def: slide_index }) * 100 + "vw"
                    break;
                case "row":
                    // A plain horizontal photo-strip, one frame after another – no diagonal offset (always so on mobile).
                    el.style.top = "0vh"
                    el.style.left = slide_index * 100 + "vw"
                    break;
                case "column":
                    // The same strip, vertical.
                    el.style.top = slide_index * 100 + "vh"
                    el.style.left = "0vw"
                    break;
                default:
                    this.hud.info(`Unknown spread-frames: ${positioning}`)
            }

            // load tags from localStorage
            frame.check_tag(tagCache)
        })

        this.slide_count = slide_index + 1

        // Set the new indices to corresponding previews and rebuild the hud's index -> preview lookup
        // (every frame has just been renumbered, so every key may have moved).
        this.hud.clearThumbnailIndex()
        $(`frame-preview`).each((_, el) => {
            const $el = $(el)
            const ref = $el.data("ref-temp")
            if (ref === undefined) { // remove previews of removed frames.
                $el.remove()
            } else {
                $el.attr("data-ref", ref)
                $el.removeData("ref-temp")
                this.hud.indexThumbnail(el)
            }
        })
    }


    /**
     *
     * @param {number} duration [ms] How long should we wait.
     * @returns {Promise} If we are planning to go further, return Promise
     */
    async waitAndGo(duration) {
        if (this.moving && duration) {
            const frame = this.frame
            await this.frame.loaded
            await Promise.all(this.frame.effects)
            if (this.frame !== frame) {
                // Navigation moved on while we were awaiting – this call's duration is for a frame that's
                // no longer current, so re-arming moving_timeout with it would clobber whatever timing the
                // frame we actually landed on is expecting.
                return
            }
            this.hud.progress_start(duration * 1000)
            return this.moving_timeout.start(duration * 1000)
        }
    }

    doNotWaitAndGo() {
        this.moving_timeout.stop()
        this.hud.progress_reset()
        this.promise.aborted = true
    }

    tryGoNext() {
        if (this.moving && !this.promise.aborted) {
            this.goNext()
        }
    }

    /**
     * Go to the next step in the frame or to the next frame.
     */
    goNext() {
        if (this.frame.step(1)) {
            this.play_pause(true)
            this.moving_timeout.stop()
            // unabort the promise: we can go back in steps, then restore the auto-step with goNext
            this.promise.aborted = false
            this.waitAndGo(this.frame.step_duration)
            this.aux_window.update_step(this.frame)
        } else {
            this.nextFrame()
        }
    }
    /**
     * Go to the previous step in the frame on to the previous frame.
    */
    goPrev() {
        if (this.frame.step(-1)) {
            // while frame effects promise finishes, this.moving_timeout would be started
            // and we would proceed to the next step
            this.doNotWaitAndGo()
            this.aux_window.update_step(this.frame)
        } else {
            this.previousFrame()
        }
    }

    nextFrame(count = 1) {
        let index = this.index + count
        if (index >= this.$articles.length) {
            // Loop mode: a single step past the last frame wraps back to the first (kiosk / exhibition
            // playback). prop("loop-presentation") reads <main sli-loop-presentation> – authorable,
            // hash-settable (#?loop-presentation), togglable at runtime. (The scope-narrower
            // sli-loop is unrelated – that loops images *within* a frame.)
            // Only for count == 1; a multi-frame jump keeps the old clamp below.
            if (count === 1 && prop("loop-presentation", $main)) {
                index = 0
            } else if (count > 1) {
                // why letting out of range for count == 1?
                // When in grid view, we must jump on the existing frame.
                // When not, we try to get out of the range, so that we see 'swiping' effect that this frame does not exist.
                // Setting the existing frame here would mean no action triggered when hitting LeftArrow being in the beginning.
                index = this.$articles.length - 1
            }
        }
        this.goToFrame(index, true) // tag_filter (if any) is enforced centrally in goToFrame
    }
    previousFrame(count = 1) {
        let index = this.index - count
        if (count > 1 && index < 0) {
            // why letting out of range for count == 1? See nextFrame comment.
            index = 0
        }
        this.goToFrame(index, false, false, false, false, -1) // -1: keep searching backward through a hidden run
    }

    /**
     * @param {Frame} frame
     * @returns {boolean} Whether `frame` passes the active tag_filter (always true when no filter is set).
     */
    frame_matches_filter(frame) {
        return !this.tag_filter.length || frame.get_tags().some(t => this.tag_filter.includes(t))
    }

    /**
     * @returns {string} One of "dim" (default) / "hide" / "show" / "lock" – how frames carrying a hidden
     * tag (Frame.is_tag_hidden) are treated. "show" suppresses hiding everywhere. The other three all skip
     * hidden frames during actual playback and differ only in the grid overview: "dim" shows them faded,
     * "hide" drops them, "lock" also fades them but – unlike "dim"/"hide" – additionally keeps the grid's
     * own cursor/click navigation from ever landing on one, for presenters who want a hidden tag to behave
     * as a hard exclusion rather than something merely one Alt+Shift+H away from view.
     * Presentation-wide (`<main sli-tag-hidden-mode>`), but overridable per-session via the URL hash –
     * see session.js, same pattern as `sli-loop-presentation`.
     */
    get tag_hidden_mode() {
        return prop("tag-hidden-mode", $main)
    }

    /**
     * @param {Frame} frame
     * @returns {boolean} Whether `frame` should be skipped during navigation for carrying a hidden tag.
     */
    frame_is_tag_hidden(frame) {
        return this.tag_hidden_mode !== "show" && frame.is_tag_hidden()
    }

    /**
     * @returns {number} How many top-level frames (frame.parent === null; a "collection" of nested
     * children still counts once, like slide_count itself) are NOT currently hidden by the tag-hiding
     * feature – always slide_count outright in "show" mode. What the HUD counter shows as the total
     * instead of the raw slide_count, so presenters/the audience aren't alarmed by a big total when much
     * of it is intentionally hidden (see docs/organizing.md#hiding-tags).
     */
    get visible_slide_count() {
        if (this.tag_hidden_mode === "show") {
            return this.slide_count
        }
        let count = 0
        this.$articles.each((_, el) => {
            const frame = $(el).data("frame")
            if (!frame.parent && !this.frame_is_tag_hidden(frame)) {
                count++
            }
        })
        return count
    }

    /**
     * @returns {number} This.frame's rank (0-based) among the top-level frames counted by
     * visible_slide_count – the current frame itself always counts even if it happens to be hidden (ex.
     * reached through the grid's exemption, see frame_is_navigable), so the HUD counter never shows a
     * position past its own total.
     */
    get visible_slide_index() {
        if (this.tag_hidden_mode === "show") {
            return this.frame.slide_index
        }
        const currentSlideIndex = this.frame.slide_index
        let count = -1
        let reachedCurrent = false
        this.$articles.each((_, el) => {
            if (reachedCurrent) return false
            const frame = $(el).data("frame")
            if (frame.parent) return
            const isCurrent = frame.slide_index === currentSlideIndex
            if (isCurrent || !this.frame_is_tag_hidden(frame)) {
                count++
            }
            reachedCurrent = isCurrent
        })
        return count
    }

    /**
     * Position of `$frame` among its own DOM siblings that are frames (typically: the other frames sharing
     * its <section> – the HUD's inner "collection" counter, see Hud.refresh), excluding any hidden by the
     * tag-hiding feature. Mirrors visible_slide_index/visible_slide_count but scoped to one collection
     * instead of the whole presentation; $frame itself always counts, even if it is itself hidden.
     * @param {JQuery} $frame
     * @returns {{index: number, max: number}} 1-based index and max, both counting only visible siblings.
     */
    visible_collection_position($frame) {
        const $siblings = $frame.parent().children(FRAME_SELECTOR)
        if (this.tag_hidden_mode === "show") {
            return { index: $siblings.index($frame[0]) + 1, max: $siblings.length }
        }
        let max = 0, index = 0
        $siblings.each((_, el) => {
            const isSelf = el === $frame[0]
            if (isSelf || !this.frame_is_tag_hidden($(el).data("frame"))) {
                max++
                if (isSelf) index = max
            }
        })
        return { index, max }
    }

    /**
     * @param {Frame} frame
     * @param {boolean} allowHidden Bypass the hidden-tag check for this one call (see goToFrame).
     * @returns {boolean} Whether `frame` should be reachable by normal navigation at all – passes the
     * tag_filter AND (is not currently hidden by the tag-hiding feature, OR the grid overview is open,
     * where you should always be able to browse onto a dimmed/hidden frame – except in "lock" mode, which
     * withholds even that).
     */
    frame_is_navigable(frame, allowHidden = false) {
        if (!this.frame_matches_filter(frame)) {
            return false
        }
        if (allowHidden || !this.frame_is_tag_hidden(frame)) {
            return true
        }
        return this.hud.grid_visible && this.tag_hidden_mode !== "lock"
    }

    /**
     * From `index`, walk in `direction` (±1) until a frame is navigable. An index that runs out of
     * range is returned unchanged, so the existing "swipe past the end" out-of-range handling still applies.
     */
    _nextMatchingIndex(index, direction) {
        while (index >= 0 && index < this.$articles.length && !this.frame_is_navigable($(this.$articles[index]).data("frame"))) {
            index += direction
        }
        return index
    }

    /**
     * Show only frames carrying any of `tags` (OR), in both the grid and normal navigation; empty/null clears it.
     * @param {?number[]} tags
     */
    set_tag_filter(tags) {
        this.tag_filter = tags || []
        this.hud.refresh_tag_filter_icon()
        this.hud.reset_grid()
        this.session.store()
        if (!this.hud.grid_visible) {
            this.goToFrame(this.index) // no-op if the current frame still matches; redirects otherwise
        }
    }

    /**
     * Apply tag `n` (toggle; null/0 clears) – in the grid to the whole section of a pinned ribbon, else to
     * the selection, as a single undoable; otherwise to the current frame. The digit hotkeys funnel through
     * here so they do the expected thing in every context.
     * @param {?number} n
     */
    tag_current(n) {
        const grid = this.hud.grid
        if (this.hud.grid_visible && grid.pasteTarget) {
            grid.tagPinned(n)
        } else if (this.hud.grid_visible && grid.hasSelection()) {
            grid.tagSelection(n)
        } else {
            this.frame.set_tag(n)
        }
    }

    nextSection() {
        const $section = this.getSection()
        // A loose frame sits directly under <main> (no wrapping <section>), so its "section" resolves to
        // <main> itself, whose .next() holds no frames — the old code then fell back to the very last slide.
        // Advance to the first following <section> inside <main> instead.
        const $next = $section.is("main")
            ? this.frame.$frame.nextAll("section").first().find(FRAME_TAGS).first()
            : $section.next().find(FRAME_TAGS).first()
        this.goToArticle($next.length ? $next : this.$articles.last(), true)
    }
    previousSection() {
        const $section = this.getSection()
        const $first = $(FRAME_TAGS, $section).first()
        if ($first.data("frame").index === this.frame.index) {
            const $previous = $section.prev().find(FRAME_TAGS).first()
            this.goToArticle($previous.length ? $previous : this.$articles.first())
        } else {
            this.goToArticle($first)
        }
    }

    getSection() {
        return this.frame.$frame.closest("section, main")
    }

    /**
     * Frame has an absolute index. If they are nested and become subframes, the still have the same slide_index.
     * @param {Number|String} slide_number 1-based
     */
    goToSlide(slide_number) {
        const slide_index = Number(slide_number) - 1
        for (let i = slide_index; i < this.$articles.length; i++) {
            const frame = this.$articles.eq(i).data("frame")
            if (slide_index === frame.slide_index) {
                return this.goToFrame(frame.index)
            }
        }
        this.hud.info("Cannot find given slide number " + slide_number)
    }

    goToArticle($frame, moving = false) {
        const frame = $frame.data("frame")
        if (!frame) {
            this.shake()
        } else {
            this.goToFrame(frame.index, moving)
        }
    }

    /**
     * @param {Number} index
     * @param {Boolean} moving Auto-playback
     * @param {Boolean} supress_transition Block animation to the frame
     * @param {Boolean} resetSteps Force the frame's step to reset to the first one, even when landing on the same frame (ex: Home key)
     * @param {Boolean} allowHidden Land on `index` even if it carries a hidden tag, bypassing the redirect
     * below outright – used once by Hud.toggle_grid() when closing the grid, so whatever frame the grid's
     * cursor was parked on (reachable there regardless of hiding, see frame_is_navigable) actually shows
     * instead of silently jumping elsewhere the moment the grid closes.
     * @param {Number} direction Which way to search for a substitute when `index` itself is filtered/hidden
     * (±1). previousFrame() passes -1 so stepping backward through a run of hidden frames keeps going
     * backward instead of always bouncing forward – with a fixed forward-first search, walking back from
     * the frame right after a hidden run would (re)land on the very frame you started from, since the
     * forward search finds it immediately and the backward fallback never even runs.
     */
    goToFrame(index, moving = false, supress_transition = false, resetSteps = false, allowHidden = false, direction = 1) {
        prop_invalidate() // fresh frame: drop the previous frame's memoized prop() lookups
        // Central tag_filter/hidden-tag enforcement – every navigation path (next/prevFrame, sections,
        // goToSlide, hash restore, ribbon/grid clicks) funnels through here, so redirecting once covers them all.
        if (this.$articles[index] && !this.frame_is_navigable($(this.$articles[index]).data("frame"), allowHidden)) {
            const primary = this._nextMatchingIndex(index, direction)
            const candidate = (primary >= 0 && primary < this.$articles.length) ? primary : this._nextMatchingIndex(index, -direction)
            if (candidate >= 0 && candidate < this.$articles.length) {
                index = candidate
            }
        }

        const $last = this.$current
        const next = this.$articles[index]
        const $current = next ? $(next) : $last
        const sameFrame = $last[0] === $current[0]
        /** @type {Frame} */
        const lastFrame = $last.data("frame")

        /** @type {Frame} */
        const frame = $current.data("frame")
        if (!frame) { // no article to land on (ex. called with an out-of-range index before any frame was entered)
            return
        }
        this.frame = frame
        this.index = frame.index

        // Change location hash
        this.session.store()

        if(this.hud.grid_visible) {
            console.log("Grid", index)
            this.hud.refresh(this.frame, Boolean(lastFrame) && this.#grid_follows)
            return
        }
        console.log("Frame", index)

        // Unload the frame
        // lose focus on anything on the past frame (but keep on HUD)
        $(':focus', $last).trigger("blur")

        this.$current = $current
        if (!sameFrame) {
            // lastFrame can be undefined when goToFrame runs before any frame was entered – e.g. the
            // resize handler (launch.js) fires while still on the menu, right after loading a presentation.
            lastFrame?.leave()
        }
        if (!next) {  // we failed to go to the intended frame
            this.shake()
            this.play_pause(false)
            return
        }



        const following = this.get_following(index)

        // Make sure that current frame was preloaded.
        // We moved the playback position, old preloading tasks are no more valid, clear them.
        // If we move ahead too quickly, all the preloading frames would make the last and only visible frame
        // to wait all the previous to finish loading.
        // That way (using a tiny interval), if going too fast, passing frames are not being preloaded.
        this.process_bg_tasks([
            () => frame.preload(),
            () => following?.preload(),
            () => this.aux_window.info(frame, following),  // send the new info to the aux-window
            // That preview is a clone of the DOM as it stands right now, and `preload()` merely starts the
            // downloads – the `src` lands later (queued behind `original_loader`), so on a big presentation
            // the next frame reached the aux window as a black rectangle and stayed one, nothing ever
            // re-sent it. Not awaited: the whole bg queue must not stall on a slow file.
            () => { [frame, following].forEach(f => f?.loaded.then(() => this.frame === frame && this.refresh_aux())) }
        ], true)

        // Give visible feedback while the full-quality media downloads (esp. noticeable on a slow real server).
        this.hud.loading(frame)

        // start transition
        frame.prepare(sameFrame ? null : lastFrame, resetSteps)
        this.play_pause(moving)
        this.doNotWaitAndGo()

        if (this.debug) {
            $last.removeClass("debugged")
            $current.addClass("debugged")
        } else {
            $last.removeClass("debugged")
        }

        /** @type {{promise: () => any}} */
        let trans
        if (sameFrame || supress_transition) {
            if (!sameFrame) { // (a running transition to this very frame may go on, ex. a resize repositioning it)
                this.cancel_transition()
            }
            trans = $main.css(frame.get_position())
        } else {
            trans = this.transition($last, $current)
        }
        const promise = this.promise = trans.promise()
        promise.then(() => {  // frame is at the viewport now
            if (lastFrame !== this.frame) {
                // we cannot use `same_frame` here because this.frame might have changed meanwhile
                // (the user might have gone back meanwhile)
                // lastFrame can be undefined here for the same reason noted above `lastFrame?.leave()`
                // (goToFrame reaching this point before any frame was ever entered) - this branch was
                // missing that same guard, so the very first goToFrame call in a fresh presentation
                // threw here and aborted the rest of this callback (frame.enter() below never ran).
                lastFrame?.left()
            }
            if (promise.aborted) { // another frame was raised meanwhile
                return
            }

            // Enter the frame
            const duration = frame.enter()
            if (!duration && this.moving && frame.video_finished) {
                // even if sli-duration=0, when a video plays, always go to the next frame
                // (only while still on it – a failed video resolves after a delay, the user may have moved on)
                frame.video_finished.then(() => this.frame === frame && this.tryGoNext())
            } else { // go to the next frame after duration passes
                this.waitAndGo(duration)
            }

            // Work finished, now to the background tasks.
            // Preload future frames and unload those preloaded frames which are far away.
            // The data saver only ever loads cheap thumbnails, but fifty of them ahead is still fifty
            // requests on a link the user just told us to go easy on – keep the window tight there.
            // A very large presentation gets the same treatment even off data-saver – see preloadWindow().
            const [back, forward] = this.preloadWindow()
            const nearby = Frame.frames(this.$articles.slice(Math.max(0, index - back), index + forward))
            this.process_bg_tasks([
                () => new Promise(resolve => setTimeout(resolve, 100)), // since preblink is a costly operation, wait a moment. User might be holding forward arrow (100 photos / 7 secs, do not slow it down).
                () => following?.preblink(),
                ...nearby.filter(f => !this.preloaded.has(f)).map(f => () => f.preload()),
                ...[...this.preloaded].map(f => nearby.includes(f) ? null : () => f.unload()).filter(Boolean),
            ])
        })
    }

    /**
     * How many frames to preload backward/forward from the cursor, right now. Data-saver mode wins over
     * the large-presentation scale-down when both apply (its window is already the tighter of the two).
     * @returns {[number, number]} `[back, forward]`
     */
    preloadWindow() {
        if (this.dataSaver.active) {
            return [PRELOAD_BACKWARD_SAVING, PRELOAD_FORWARD_SAVING]
        }
        if (this.$articles.length > PRELOAD_LARGE_THRESHOLD) {
            return [PRELOAD_BACKWARD_LARGE, PRELOAD_FORWARD_LARGE]
        }
        return [PRELOAD_BACKWARD, PRELOAD_FORWARD]
    }

    /**
     * Drop every preloaded frame so the media around the cursor is fetched again under the loading rules
     * in force right now – used when a switch changes what "loading a frame" even means (the data saver).
     */
    reload_media() {
        [...this.preloaded].forEach(f => f.unload())
        // unload() deliberately leaves a `src` it has no reason to free (a plain path costs nothing to
        // keep, unlike a blob: URL) – but here the whole point is to re-decide *whether* to load that
        // file at all, and preload() skips an element that already has a src. Both a path (`sli-src`)
        // and a dragged-in file (data(READ_SRC)) can be re-read, so dropping it is safe.
        this.$articles.find("img[sli-src], video[sli-src]").each((_, el) => {
            Frame.unload_media($(el)) // aborts an in-flight fetch and invalidates a finishing one
            $(el).removeAttr("src sli-thumb-shown sli-data-saved")
        })
        // The badge says what happened to *this* frame's media, which is only settled once the reload is
        // through – refresh it then, on top of the immediate one in DataSaver.set().
        Promise.resolve(this.frame?.preload()).then(() => this.hud.refresh_data_saver())
    }

    /**
     * A user's edit of a `sli-*` property: write it (`prop_write`), refresh what it affects and – unless it is a
     * viewing preference (`PropertyDef.view_pref`) – make it undoable. Undoing it from another frame first goes
     * back to the frame it was made in. The single way every UI (the properties panel, hotkeys) changes a property.
     * @param {JQuery|Element} target The element to set it on (the actor, an ancestor, `$main`).
     * @param {string} property
     * @param {*} value `null`/`undefined`/`""` removes the attribute (inherit).
     * @param {{undoable?: boolean, title?: string, before?: ?string}} options
     *  `undoable` defaults to `!view_pref`. `before` is the raw attribute value to undo to, when the live value
     *  was already written meanwhile (ex: a field previewing its value while being typed in).
     * @returns {boolean} Whether anything changed.
     */
    set_prop(target, property, value, { undoable = undefined, title = "", before = undefined } = {}) {
        const el = target instanceof Element ? target : target[0]
        undoable ??= !this.is_view_pref(el, property)
        const was = before === undefined ? el.getAttribute(`sli-${property}`) : before
        const raw = prop_serialize(property, value)
        if (was === raw && before === undefined) {
            return false
        }
        const frame_index = this.frame?.index
        const apply = (/** @type {?string} */ v, /** @type {boolean} */ restoring) => {
            if (restoring && frame_index !== undefined && !this._relates_to_frame(el)) {
                this.goToFrame(frame_index)
            }
            const old = this.frame?.$actor.length ? prop(property, this.frame.$actor, { css: true }) : null
            prop_write(el, property, v)
            this.prop_applied(el, property, old)
        }
        if (undoable && !(was === raw)) {
            this.changes.undoable(title || `${property}: ${was ?? "–"} → ${raw ?? "–"}`, () => apply(raw, this.changes.performing), () => apply(was, true))
        } else {
            apply(raw, false)
        }
        return true
    }

    /**
     * Is the element the current frame, inside it or one of its ancestors – so that a change of its
     * property shows here without moving elsewhere?
     * @param {Element} el
     * @returns {boolean}
     */
    _relates_to_frame(el) {
        const frame = this.frame?.$frame[0]
        return Boolean(frame && (frame === el || frame.contains(el) || el.contains(frame)))
    }

    /**
     * Refresh after a property was written: the actor (rotation…), the property's own side effect
     * (`PropertyDef.applied`), the URL hash for a viewing preference. (The properties panel follows on its own,
     * see `prop_write()`.)
     * @param {Element} el
     * @param {string} property
     * @param {*} old The actor's value before the write (for the rotation compensation, see `Frame.refresh_actor`).
     */
    prop_applied(el, property, old = null) {
        const def = PROPERTIES[property]
        if (this.frame && this._relates_to_frame(el)) {
            this.frame.refresh_actor(property, property === "rotate" ? old : null)
        }
        def?.applied?.(this, el)
        if (this.is_view_pref(el, property)) {
            this.session.store()
        }
    }

    /**
     * Is this write a live viewing preference (no undo, kept in the URL hash) rather than content?
     * See `PropertyDef.view_pref`.
     * @param {Element} el
     * @param {string} property
     * @returns {boolean}
     */
    is_view_pref(el, property) {
        return Boolean(PROPERTIES[property]?.view_pref) && el === $main[0]
    }

    /** Cycle `<main sli-backdrop>` auto → none → blur – a live viewing preference, not undoable. */
    cycle_backdrop() {
        const next = { auto: "none", none: "blur", blur: "auto" }[String(prop("backdrop", $main))] ?? "auto"
        this.set_prop($main, "backdrop", next) // a viewing preference: no undo, kept in the URL hash
        this.hud.info({ auto: "Blurred backdrop behind photos", none: "No backdrop", blur: "Blurred backdrop behind every picture, slides too" }[next])
    }

    /** Repaint the blurred backdrops after `sli-backdrop` changed anywhere. */
    repaint_backdrops() {
        Frame.backdrop_clear(this.$articles) // a frame further away gets (or loses) its own when it is preloaded
        this.preloaded.forEach(f => f.backdrop_prepare())
    }

    /** `<main sli-tag-hidden-mode>` changed: hidden frames show differently in the grid and the playback. */
    tag_hidden_mode_applied() {
        this.hud.reset_grid()
        this.goToFrame(this.index)
    }

    toggle_steps() {
        // XX Zoom out from a stepped picture when steps disabled.
        this.step_disabled = !this.step_disabled
        this.hud.info("Presentation steps were " + (this.step_disabled ? "disabled" : "enabled"))
        if (this.step_disabled) {
            this.frame.clean_steps()
        }
        this.session.store()
    }

    process_bg_tasks(tasks, clear = false) {
        if (clear) {
            this.bg_tasks.length = 0
        }
        this.bg_tasks.push(...tasks)
        if (!this.bg_worker.running) {
            this.bg_worker.start()
        }
    }


    /**
     * Which transition brings `frame` in: its `sli-transition` (inherited, the *target* frame decides in
     * both directions). Only the first token counts – the value is kept open for a future space-separated
     * list. `scroll-down` (a never finished effect) is `none`, anything unknown is `move`.
     * With `prefers-reduced-motion`, `move` becomes `fade`.
     * @param {Frame} frame
     * @returns {"move"|"fade"|"none"}
     */
    transition_type(frame) {
        const token = String(frame.prop("transition") ?? "").trim().split(/\s+/)[0].toLowerCase()
        const type = token === "fade" || token === "none" ? token : token === "scroll-down" ? "none" : "move"
        return type === "move" && matchMedia("(prefers-reduced-motion: reduce)").matches ? "fade" : type
    }

    /** Incremented by every navigation; a pending fade that sees another value was superseded. */
    #transition_token = 0
    /** Whether a frame change scrolls an open grid to the new current frame (off by resetAndGo()). */
    #grid_follows = true
    /** `performance.now()` until which a transition counts as still running (a step arriving earlier is instant). */
    #transition_busy_until = 0
    /** @type {?ViewTransition} The crossfade running right now. */
    #view_transition = null

    /** Any running/pending transition is dropped: a new navigation positions the camera itself. */
    cancel_transition() {
        this.#transition_token++
        this.#transition_busy_until = 0
        this.#view_transition?.skipTransition()
        this.#view_transition = null
    }

    /**
     * Bring the camera to `$current` the way its `sli-transition` says (see transition_type()).
     * `sli-transition-duration` 0, a step arriving before the previous transition finished (holding an arrow),
     * a `move` on a mobile device and a `fade` in a browser without View Transitions are all instant.
     * @param {JQuery} $last
     * @param {JQuery} $current
     * @returns {{promise: () => Promise<any>}}
     */
    transition($last, $current) {
        /** @type {Frame} */
        const current = $current.data("frame")
        const duration = current.prop("transition-duration") * 1000
        const busy = performance.now() < this.#transition_busy_until
        this.cancel_transition()
        const token = this.#transition_token

        let type = this.transition_type(current)
        if (!(duration > 0) || busy
            || (type === "move" && this.isMobileMode) // positioning is intentionally instant on mobile
            || (type === "fade" && !document.startViewTransition)) {
            type = "none"
        }

        /** @type {Promise<any>} */
        let promise
        switch (type) {
            case "none":
                Playback.resetWindow()
                $main.css(current.get_position())
                if (busy) { // keep counting the burst as busy so that a held arrow key stays instant
                    this.#transition_busy_until = performance.now() + duration
                }
                return { promise: () => Promise.resolve() }
            case "fade":
                promise = this.#fade(current, duration, token)
                break
            default:
                if (
                    $main.position().top === -$current.position().top &&
                    $main.position().left === -$current.position().left
                ) {
                    // skip the animation as the frame is already at position
                    return { promise: () => Promise.resolve() }
                }
                Playback.resetWindow()
                promise = Promise.resolve($main.animate(current.get_position(), duration).promise())
        }
        this.#transition_busy_until = Infinity
        promise.then(() => {
            if (token === this.#transition_token) {
                this.#transition_busy_until = 0
            }
        })
        return { promise: () => promise }
    }

    /**
     * Crossfade to `frame` through the View Transitions API: the browser snapshots the page, the camera jumps
     * to the target inside the update callback and the old snapshot fades into the live new state
     * (the HUD has its own `view-transition-name` and does not fade, see style.css).
     * Starts once the target's media and blurred backdrop are there – at most FADE_READY_WAIT ms.
     * @param {Frame} frame
     * @param {number} duration ms
     * @param {number} token
     * @returns {Promise<void>}
     */
    async #fade(frame, duration, token) {
        await this.#frame_ready(frame, Playback.FADE_READY_WAIT)
        if (token !== this.#transition_token) {
            return // superseded meanwhile, the newer navigation has positioned the camera
        }
        Playback.resetWindow()
        const root = document.documentElement
        root.style.setProperty("--sli-transition-duration", duration + "ms")
        const vt = this.#view_transition = document.startViewTransition(() => {
            if (token === this.#transition_token) { // a skipped transition still runs its callback, maybe late
                $main.css(frame.get_position())
            }
        })
        vt.ready.catch(() => null) // rejects when skipped
        try {
            await vt.finished
        } catch (e) {
            // the update callback failed – nothing to recover, the camera is set again below
        } finally {
            if (this.#view_transition === vt || !this.#view_transition) { // (not when a newer one already runs)
                this.#view_transition = null
                root.style.removeProperty("--sli-transition-duration")
            }
            if (token === this.#transition_token) {
                $main.css(frame.get_position())
            }
        }
    }

    /**
     * Resolves when `frame` is ready to be shown: its media loaded, its blurred backdrop (if it gets one)
     * painted, plus one animation frame – or after `max` ms, whatever comes first.
     * @param {Frame} frame
     * @param {number} max ms
     * @returns {Promise<void>}
     */
    #frame_ready(frame, max) {
        return new Promise(resolve => {
            /** @type {?MutationObserver} */
            let observer = null
            const done = () => {
                observer?.disconnect()
                clearTimeout(timer)
                resolve()
            }
            const timer = setTimeout(done, max)
            const painted = () => !frame.backdrop_wanted || frame.$frame.attr("sli-backdrop-shown")
            frame.preload() // idempotent; normally already started from goToFrame's background tasks
            frame.loaded.then(() => new Promise(r => {
                if (painted()) {
                    return r()
                }
                observer = new MutationObserver(() => painted() && r())
                observer.observe(frame.$frame[0], { attributes: true, attributeFilter: ["sli-backdrop-shown"] })
            })).then(() => requestAnimationFrame(() => done()))
        })
    }

    /**
     * @returns {JQuery|null}
     */
    getFocused() {
        const $el = $(":focus", "main")
        return $el.length ? $el : null
    }

    shake() {
        // Rest on the current frame's position, not on wherever <main> happens to be: hitting the edge
        // again mid-transition or mid-shake used to capture a half-moved `left` as the "home" and leave
        // the camera stuck off the frame (black screen at a valid index).
        const { top, left } = this.frame.get_position()
        const home = parseFloat(left)
        $main.stop(true) // drop a pending transition/shake: they all head to this.frame anyway
        $main.animate({ top, left: home - 100 }, 100)
            .animate({ left: home + 100 }, 100)
            .animate({ top, left }, 100)
    }

    /**
     * The browser tends to scroll the hidden scrollbar even if we move the body manually
     */
    static resetWindow() {
        $main.stop()
        window.scrollTo(0, 0)
    }

    /**
     * @param {number} index Frame index to look from.
     * @returns {Frame|undefined} The frame that will be played next (skipping those filtered out by tags).
     */
    get_following(index) {
        const followingIndex = this.tag_filter.length || this.tag_hidden_mode !== "show"
            ? this._nextMatchingIndex(index + 1, 1) : index + 1
        return $(this.$articles[followingIndex]).data("frame")
    }

    /** Re-send the current and the next frame to the aux window (ex: after the notes have been edited). */
    refresh_aux() {
        this.aux_window.info(this.frame, this.get_following(this.index))
    }

}

