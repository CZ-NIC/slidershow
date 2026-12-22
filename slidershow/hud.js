/** How long (ms) a single grid thumbnail fetch may sit in flight before Hud._checkStuckGridFrames() treats
 * it as possibly hung (ex: a stalled connection – Frame._fetch_with_progress has no timeout of its own)
 * and folds it into the "⚠ Retry" badge. Nothing is aborted automatically; the fetch keeps running until
 * the user actually clicks the badge. */
const GRID_STUCK_MS = 12000

class Hud {

    /**
     *
     * @param {Playback} playback
     */
    constructor(playback) {
        const pl = this.playback = playback
        this.$hud_filename = $("#hud-filename")
        this.$hud_device = $("#hud-device")
        this.$hud_datetime = $("#hud-datetime")
        this.$hud_gps = $("#hud-gps")
        this.$hud_tag = $("#hud-tag").on("click", () => {
            const op = this.playback.operation
            this.playback.tagging_mode ? op._nameTagsDialog() : op._filterByTagDialog()
        })
        this.$hud_counter = $("#hud-counter")
        this.$hud_tag_filter = $("#hud-tag-filter").hide().on("click", () => this.playback.set_tag_filter([]))
        this.$hud_menu = $("#hud-menu")
        this.$command_palette = $("#command-palette")
        this.$hud_thumbnails = $("#hud-thumbnails").hide() // by default off
        this.$hud_grid = $("#hud-grid").hide() // by default off
        this.grid = new GridController(this.playback, this, this.$hud_grid)
        // Spinner + percentage / retry badge, own row just below #hud-selection – see _updateGridStatusRow().
        this.$hud_grid_status = $("#hud-grid-status")
        this.$hud_grid_loading = $("#hud-grid-loading").on("click", () => this._toggleGridLoadingFiles())
        this.$hud_grid_loading_percent = this.$hud_grid_loading.find("span")
        this.$hud_grid_loading_files = $("#hud-grid-loading-files")
        this._grid_loading_pending = 0
        this._grid_loading_total = 0
        /** @type {Set<Frame>} Frames whose grid thumbnail failed outright (both the sli-thumb probe, if
         * any, and the full-quality fallback) or whose fetch has been in flight suspiciously long (see
         * _checkStuckGridFrames). Offered a bulk retry via the "⚠ Retry N frames" badge. */
        this._grid_failed = new Set()
        /** @type {Map<HTMLElement, {frame: Frame, since: ?number}>} One entry per in-flight grid thumbnail
         * fetch, keyed by its <frame-preview> element (unique per attempt, so a retried fetch never
         * collides with the stale entry of the hung attempt it replaced). `since` is null while the fetch
         * merely waits for a download slot – only 4 originals load at once, so most of a big grid's tiles
         * spend far longer in that queue than downloading. Read by _checkStuckGridFrames(). */
        this._grid_pending_since = new Map()
        /** @type {?{frame: Frame, videos: HTMLVideoElement[]}} What _suspend_videos() paused when the
         * grid covered the presentation, waiting for _resume_videos() to put it back. */
        this._grid_suspended = null
        /** @type {?boolean} Whether auto-forward ran when the grid opened – closing it resumes only then (toggle_grid). */
        this._grid_was_moving = null
        /** @type {?HTMLElement} The frame the grid was opened from – Escape closes the grid back onto it (close_grid_back). */
        this._grid_origin = null
        this._grid_stuck_check = new Interval(() => this._checkStuckGridFrames(), GRID_STUCK_MS / 4)
        this.$hud_grid_retry = $("#hud-grid-retry").on("click", () => this._retryGridFrames())
        this.$hud_selection = $("#hud-selection")
        // "N frames selected" badge shown while a grid selection exists; its buttons proxy the grid clipboard.
        this.$hud_selection.on("click", "button", e => {
            const g = this.grid
            switch (e.currentTarget.dataset.sel) {
                case "copy": g.copySelection(); break
                case "cut": g.cutSelection(); break
                case "paste": g.paste(); break
                case "delete": g.deleteSelection(); break
                case "clear": g.clearClipboardOrSelection(); break
                case "new-section": g.selectionToNewSection(); break
            }
        })
        this.$hud_properties = $("#hud-properties").hide() // by default off
        /** Interactive pills for the current frame's points, shown while the properties panel is
         * closed – see refresh_points_badge(). Clicking a pill activates it directly (no panel). */
        this.$hud_points = $("#hud-points").hide()
        /** Data-saver indicator – present only while the mode is on (see data_saver.js). */
        this.$hud_data_saver = $("#hud-data-saver").hide()
            .on("click", () => this.playback.dataSaver.report())
        /** Save-to-web warning – present while something in the show could not be saved to the web. */
        this.$hud_web_save_warning = $("#hud-web-save-warning").hide()
            .on("click", () => this.playback.goToFrame(Number(this.$hud_web_save_warning.data("frame")) - 1))
        this.$control_icons = $("#control-icons")
        this.$mobile_nav = $("#mobile-nav")
        // On mobile the bottom nav bar replaces the top icons entirely (bigger, thumb-reachable) – #control-icons
        // is statically `display:none` there (style.css), so only #mobile-nav needs the fade in/out treatment.
        // On desktop it's the other way around: #mobile-nav must never be touched by jQuery show/hide – it would
        // fall back to `display:block` there since the stylesheet keeps it `none` outside `pointer: coarse`,
        // and jQuery's fadeIn always forces *some* visible display.
        this.$hud_hideable = playback.isMobileMode ? this.$mobile_nav : this.$control_icons

        /** @type {Array<{time: string, text: string}>} Bounded history of info()/ok() notifications. */
        this.info_history = []

        /** @type {Map<Frame, string>} Cached lightweight `sli-thumb` preview HTML, keyed by the (stable)
         * Frame object so it survives reorder/regroup. Lets a grid scrolled back over already-seen frames
         * skip the clone + image-probe in assureThumbnail. Cleared on reset() (structural/media changes). */
        this.previewCache = new Map()
        /** Small copies of photos without a `sli-thumb` for the grid tiles. Kept across reset() – each copy
         * remembers which file it was made from. */
        this.tileScaler = new TileScaler(this)
        /** Stills and lengths of videos for their tiles (the grid's and the ribbon's). Kept across reset() too. */
        this.videoStill = new VideoStill(playback)
        /** How the video tiles of the grid and the ribbon picture their video (one pick for both, see VideoModes).
         * The presenter's, not the presentation's: it rides in the URL hash (`grid-video`). */
        this.videoModes = new VideoModes({ saver: () => Boolean(playback.dataSaver?.active) })
        /** @type {string} The look the video tiles were last rendered for (see video_modes_changed). */
        this._videoLook = this.videoModes.look
        /** @type {?IntersectionObserver} Tells which video tiles are on screen – the film mode works only those out. */
        this._filmObserver = null
        /** @type {Set<HTMLElement>} The video tiles on screen, as far as _filmObserver knows. */
        this._filmVisible = new Set()
        for (const $container of [this.$hud_grid, this.$hud_thumbnails]) {
            this.videoModes.listen($container, tile => this._videoSource(tile))
        }

        /** @type {Map<number, Set<HTMLElement>>} O(1) lookup of the `<frame-preview>` elements by the
         * `frame.index` they refer to (their `data-ref`) – see getThumbnail(). The same index may hold
         * two thumbnails at once (the ribbon's and the grid's), hence a Set. Filled by assureThumbnail(),
         * re-keyed by Playback.positionFrames() (which renumbers every frame); entries whose element
         * left the document or no longer carries that `data-ref` are dropped lazily on lookup, so the
         * many places that just `.remove()` a preview need no bookkeeping.
         * The former document-wide `frame-preview[data-ref=N]` scan made positionFrames() O(n²) – a
         * ten-thousand-frame presentation froze the tab for minutes on every reset(). */
        this.thumbnailIndex = new Map()
        this.propertyPanel = new PropertyPanel(this)
        /** @type {?{page: string, text: string}[]} Documentation pages, once fetched (see fetch_help). */
        this._help = null
        /** @type {?Promise<{page: string, text: string}[]>} In-flight docs download – shared so concurrent callers fetch once. */
        this._helpPromise = null
        /** @type {?{docs: {page: string, text: string}[], texts: Map<string, ?string>}} get_help() results for `docs` */
        this._helpMemo = null
        this.palette = new CommandPalette(this)
        this.init_grid()

        // Playback icon shows the menu
        this.playback_icon_interval = new Interval(() => this.$hud_hideable.fadeOut(500, () => this.$playback_icon.html("☰")), 1000)
        this.$playback_icon = $("<div/>", { id: "playback-icon", html: "☰", title: "Menu (F10, Alt+h)" })
            .appendTo(this.$control_icons)
            // the bottom nav's ☰ button is the same control on mobile – shares the click behavior and
            // mirrors the same transient icon (play/pause, video rate, …)
            .add(this.$mobile_nav.find("[data-role=menu]"))
            .on("click", () => {
                this.toggleMenu()
                this.playback_icon("☰")
            })

        // Loading spinner, revealed while the current frame's full-quality media is still downloading.
        this.$hud_loading = $("<div/>", { id: "hud-loading" }).appendTo("#hud")
        this.$hud_loading_percent = $("<span/>").appendTo(this.$hud_loading)
        this._loading_timer = undefined

        // Retry button, same central spot – shown instead of the spinner once frame.load_failed is set
        // (Frame._load_media gave up on the full-quality file entirely, ex: a transient network failure).
        this.$hud_retry = $("<button/>", { id: "hud-retry", html: "&#8635; Retry", title: "Try downloading this file again" })
            .appendTo("#hud")
            .hide()
            .on("click", () => this._retryCurrentFrame())

        // Countdown-to-next bar (auto-forward). Off by default; toggled via "Countdown bar" (Shift+c),
        // hash-settable (#?progress). A pure CSS-transition fill – progress_start() animates the
        // inner bar 0→100% over the auto-forward duration, progress_reset() clears it on every navigation.
        this.$hud_progress = $("#hud-progress")
        this.$hud_progress_bar = $("#hud-progress-bar")

        this.$hud_hideable
            .hide()
            .on("mouseenter", () => this.$playback_icon.html("☰") && this.playback_icon_interval.freeze()) // icon will not disappear on hover
            .on("mouseleave", () => this.playback_icon_interval.unfreeze())
        $(document).on("mousemove touchstart", () => this.playback_icon())
        this.$hud_menu.on("mousemove", "button", e => this.playback_icon(e.target.title)) // menu hover hint

        // Next / prev icons
        $("<div/>", { html: "◁" })
            .appendTo(this.$control_icons)
            .on("click", () => pl.goPrev())
        $("<div/>", { html: "▷" })
            .appendTo(this.$control_icons)
            .on("click", () => pl.goNext())
        $("<div/>", { html: "&#9638;", title: "Grid overview (Esc, Enter, g)" })
            .appendTo(this.$control_icons)
            .on("click", () => this.toggle_grid())

        // Embedded mode has no splash/menu screen to fall back to (see EmbedBridge) – a close icon takes
        // its place right in the existing icon row instead of the host having to draw its own button.
        if (IS_EMBED) {
            $("<div/>", { id: "hud-embed-close", html: "&#10006;", title: "Close (Esc)" })
                .appendTo(this.$control_icons)
                .on("click", () => embed_bridge.cancel())
        }

        // Bottom mobile nav bar (touch devices, see the `pointer: coarse` media query).
        // Its "menu" button is wired above, together with the top ☰ icon.
        // The "tapped" state starts on touchstart (not click, which only fires once the finger lifts –
        // that would make the feedback feel delayed/laggy) and, on prev/next, stays on through the whole
        // switch (cleared in tapFeedback once the new frame has arrived) so it's obvious we're switching.
        this.$mobile_nav
            .on("mousedown", "button", e => e.preventDefault()) // keeps no focus, like the HUD menu buttons (Operation._button)
            .on("touchstart", "button", e => $(e.currentTarget).addClass("tapped"))
            .on("touchend touchcancel", "[data-role=grid]", e => $(e.currentTarget).removeClass("tapped"))
            .on("click", "[data-role=prev]", e => { pl.goPrev(); this.tapFeedback(e.currentTarget) })
            .on("click", "[data-role=next]", e => { pl.goNext(); this.tapFeedback(e.currentTarget) })
            .on("click", "[data-role=grid]", () => this.toggle_grid())

        // The pills behind #control-icons and #hud-fileinfo follow the photo – see fit_backdrop().
        this._fit_backdrop_raf = 0
        $(window).on("resize", () => this.fit_backdrop_soon())
        $(document)
            .on("zoom.slidershow", () => this.fit_backdrop_soon())
            // a smooth zoom/pan, a rotation or a frame's own transition has only now reached its final place
            .on("transitionend", e => {
                const frame = this.playback.frame
                const target = /** @type {Element} */ (/** @type {unknown} */ (e.target))
                if (target === frame?.$actor[0] || target === frame?.$frame[0]) {
                    this.fit_backdrop_soon()
                }
            })

        // Events
        this.$hud_gps.on("click", () => {
            pl.hud_map.toggle(true)
        })
        this.$hud_thumbnails.add(this.$hud_grid).on("click", "frame-preview", e => {
            if (this._longPressFired) { // the touchend that ends a long-press also fires a click – swallow it
                this._longPressFired = false
                return
            }
            const ref = Number(e.currentTarget.dataset.ref)
            if (this.grid_visible) { // file-manager style modified clicks build a selection
                if (e.ctrlKey || e.metaKey) {
                    this.playback.goToFrame(ref)
                    this.grid.toggleSelect(ref)
                    blurThumbnail()
                    return
                }
                if (e.shiftKey) {
                    this.grid.extendTo(ref)
                    blurThumbnail()
                    return
                }
                this.grid.clearSelection() // a plain click resets the selection to just this frame
            }
            this.playback.goToFrame(ref)
            blurThumbnail()

            // Clicking a <video> preview (grid/playlist thumbnail) natively focuses it, and a focused
            // video swallows Space/arrow keydowns before WebHotkeys sees them – blur it back off.
            function blurThumbnail() {
                if (document.activeElement?.closest("frame-preview")) {
                    /** @type {HTMLElement} */ (document.activeElement).blur()
                }
            }
        })

        // Touch has no Ctrl/Shift-click, so a long-press is the mobile equivalent of a modified click –
        // toggles the tapped frame in/out of the selection. Movement past the threshold (a scroll, not a
        // press-and-hold) or an early lift cancels the timer before it fires.
        {
            const LONG_PRESS_MS = 500, MOVE_THRESHOLD = 10
            let timer = null, start = null
            this.$hud_thumbnails.add(this.$hud_grid)
                .on("touchstart", "frame-preview", e => {
                    if (!this.grid_visible) return
                    const ref = Number(e.currentTarget.dataset.ref)
                    const touch = e.originalEvent.touches[0]
                    start = { x: touch.clientX, y: touch.clientY }
                    timer = setTimeout(() => {
                        this._longPressFired = true
                        this.playback.goToFrame(ref)
                        this.grid.toggleSelect(ref)
                    }, LONG_PRESS_MS)
                })
                .on("touchmove", "frame-preview", e => {
                    if (!start) return
                    const touch = e.originalEvent.touches[0]
                    if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > MOVE_THRESHOLD) {
                        clearTimeout(timer)
                    }
                })
                .on("touchend touchcancel", "frame-preview", () => {
                    clearTimeout(timer)
                    start = null
                })
        }
    }

    /**
     * Menu buttons were added
     */
    registerMenu() {
        const $m = this.$hud_menu
        this.playback.changes.setButtons(
            $("[data-role~='undo']", $m),
            $("[data-role~='redo']", $m))

        this.$stopEditing = $("[data-role~='stop-editing']", $m).prop("disabled", true)
        this.$notVideoButtons = $("[data-role~='not-video']")
        this.$onlyVideoButtons = $("[data-role~='only-video']").prop("disabled", true)
        this.$saverOnlyButtons = $("[data-role~='saver-only']", $m).hide()

        hideAlternatives("prev-step", "Prev step")
        hideAlternatives("next-step", "Next step")

        function hideAlternatives(selector, title) {
            const attrs = $(`[data-role~='${selector}']`, $m).map((_, el) => $(el).attr("data-hotkey")).get().join(" | ")
            $(`[data-role~='${selector}']`, $m).not(":first").addClass("alwaysHidden") // hide and not be be shown
            $(`[data-role~='${selector}']`, $m).attr("title", `${title} (${attrs})`)
        }
    }

    /**
     * Keeps the nav button in its "tapped" state (set immediately on touchstart) all the way through the
     * switch – no premature reset on touchend – adding a spinner too if the frame doesn't arrive within
     * 200ms (noticeable on a slow real server). Both clear together once the new frame has actually arrived.
     * @param {HTMLElement} btn
     */
    tapFeedback(btn) {
        const $btn = $(btn)
        const spinnerTimer = setTimeout(() => $btn.addClass("btn-loading"), 200)
        this.playback.frame.loaded.then(() => {
            clearTimeout(spinnerTimer)
            $btn.removeClass("tapped btn-loading")
        })
    }

    /**
     * Visual hint of which way a threshold swipe (see the mobile touch handling in playback.js) would go
     * if released right now.
     * @param {?("prev"|"next")} direction Null to clear.
     */
    swipeHint(direction) {
        $("[data-role=prev]", this.$mobile_nav).toggleClass("swipe-hint", direction === "prev")
        $("[data-role=next]", this.$mobile_nav).toggleClass("swipe-hint", direction === "next")
    }

    playback_icon(html = "") {
        if (html) {
            this.$playback_icon.html(html)
        }
        this.$hud_hideable.stop(true).fadeIn(0)
        this.playback_icon_interval.start()
    }

    toggleMenu() {
        const hudVisible = $hud.is(":visible")
        if (!hudVisible) {
            $hud.show(0)
            this.$hud_menu.show(0)
            this.palette.$wrapper.show(0)
            this.#mark_menu_open()
            return
        }
        this.show_menu(!(this.menu_visible || this.palette_visible))
    }

    /**
     * Fade the HUD menu ☰ in or out, the command palette with it.
     * @param {boolean} on
     */
    show_menu(on) {
        this.fade(this.$hud_menu, on)
        this.fade(this.palette.$wrapper, on)
    }

    /**
     * Fade an overlay in or out (500 ms). A fade still running is finished first, so a quick second key
     * press acts on the state the first one asked for (see shown()).
     * @param {JQuery} $el
     * @param {boolean} on
     */
    fade($el, on) {
        $el.stop(true, true).data("fading-out", !on)[on ? "fadeIn" : "fadeOut"](500, () => $el.data("fading-out", false))
        if ($el.is(this.$hud_menu) || $el.is(this.palette?.$wrapper ?? [])) {
            this.#mark_menu_open()
        }
    }

    /**
     * The menu ☰ / command palette and the editing-mode points strip (#hud-points) share the top-right
     * corner, the strip used to cover the palette's input. While either of the two is up, `#hud.menu-open`
     * lifts their column above everything and fades the strip out (see style.css) – the same "never both
     * at once" the strip already keeps with the properties panel.
     */
    #mark_menu_open() {
        $hud.toggleClass("menu-open", this.menu_visible || this.palette_visible)
    }

    /**
     * Visible and not on its way out – a fading-out overlay is still `:visible` for 500 ms, yet a second
     * Escape must already go on to the next thing to close, not close it once more.
     * @param {JQuery} $el
     * @returns {boolean}
     */
    shown($el) {
        return $el.is(":visible") && !$el.data("fading-out")
    }

    /** @type {boolean} The HUD menu ☰ is shown (F10, Alt+h). */
    get menu_visible() {
        return this.shown(this.$hud_menu)
    }

    /** @type {boolean} The command palette is shown – with the menu, or alone (opened by "/"). */
    get palette_visible() {
        return this.shown(this.palette.$wrapper)
    }


    toggle_thumbnails() {
        this.$hud_thumbnails.toggle()
        if (this.thumbnails_visible && this.playback.frame) {
            // when restoring session from the hash, frame is not ready yet
            this.display_thumbnails()
        }
        this.playback.session.store()
    }

    toggle_grid() {
        this.$hud_grid.toggle()
        // Hotkeys must track visibility alone – tying them to frameReady too left the grid's own
        // hotkeys (Up/Down, Shift+Arrow, …) permanently disabled whenever the grid was restored open
        // from the hash before the first frame was entered, since nothing re-toggled them once the
        // frame became ready afterwards.
        const on = this.grid_visible
        // The main view's own #hud-loading/#hud-retry (Hud.loading()) are fixed to the viewport center –
        // meaningless (and confusing, landing on top of some unrelated tile) while the grid covers it, since
        // the grid already has its own per-tile and aggregate loading indicators.
        $("#hud").toggleClass("grid-open", this.grid_visible)
        // this.playback.frame is never falsy (it defaults to a dummy Frame with no .index) – check .index
        // to tell whether the frame has actually been entered yet (session restore from the hash).
        const frameReady = this.playback.frame?.index !== undefined
        if (on) {
            // Auto-forward must not run behind the grid: goToFrame returns early while the grid is up, so
            // its timer would silently move the grid cursor one frame and never re-arm. Pause it, and let
            // closing the grid resume it (goToFrame's `moving` below) – unless it was paused already.
            this._grid_was_moving = this.playback.moving
            this.playback.play_pause(false)
            // Escape with nothing left to drop closes the grid back onto this frame (close_grid_back)
            this._grid_origin = frameReady ? this.playback.frame.$frame[0] : null
            if (embed_bridge) {
                embed_bridge.gridUsed = true
            }
        }
        if (on && frameReady) {
            this._suspend_videos()
            this.display_grid(true)
        } else {
            this.videoModes.release() // a tile under the mouse plays no more behind the closed grid
            // even that the frame was focused, it was not yet prepared and entered
            this.grid.clearSelection() // the selection is a grid-only convenience; drop it on leaving the grid
            if (frameReady) {
                // allowHidden: the grid's own cursor/click navigation can freely land on a hidden-tag frame
                // (see Playback.frame_is_navigable) – closing the grid on one should show it, not silently
                // redirect away just because normal playback would otherwise skip it.
                this.playback.goToFrame(this.playback.frame.index, this._grid_was_moving ?? this.playback.moving, true, false, true)
            } else if (!on && this._grid_was_moving !== null) {
                this.playback.moving = this._grid_was_moving // nothing entered yet, so no timer to re-arm – just the flag
            }
            if (!on) {
                this._grid_was_moving = null
            }
            this._resume_videos() // after goToFrame – it decides whether we land on the suspended frame at all
            this._updateGridStatusRow() // outstanding fetches (if any) keep running, just no longer shown
        }
        this.playback.operation.sync_groups()
        this.playback.session.store()
    }

    /**
     * Close the grid back onto the frame it was opened from (Escape, Operation.back), not onto the one
     * under the cursor (Enter). Should that frame be gone meanwhile (deleted in the grid), the cursor's one.
     */
    close_grid_back() {
        const index = this.playback.$articles.index(this._grid_origin)
        if (index !== -1 && index !== this.playback.index) {
            this.playback.goToFrame(index) // with the grid open, this merely moves the cursor
        }
        this.toggle_grid()
    }

    /**
     * Opening the grid covers the presentation but does not leave the frame – Playback.goToFrame returns
     * early while the grid is visible – so a playing video would go on playing, and sounding, behind the
     * overlay. Pause it, remembering only what was really playing, so closing the grid resumes exactly
     * that and nothing else. A programmatic pause is inert for the frame's own `pause.slidershow-video`
     * listener (Frame.video_enter): that one reacts to a video that ended or reached its `#t=` endtime,
     * never to one stopped mid-way.
     */
    _suspend_videos() {
        const frame = this.playback.frame
        const videos = /** @type {HTMLVideoElement[]} */ (frame.$frame.find("video").toArray()).filter(v => !v.paused)
        videos.forEach(v => v.pause())
        this._grid_suspended = videos.length ? { frame, videos } : null
    }

    /**
     * Resume what _suspend_videos() paused – but only when the grid closed back onto the very frame it
     * covered. Landing anywhere else means goToFrame has just left that frame (pausing its videos itself),
     * and playing them again would sound from a frame no longer on screen.
     */
    _resume_videos() {
        const suspended = this._grid_suspended
        this._grid_suspended = null
        if (!suspended || suspended.frame !== this.playback.frame) {
            return
        }
        suspended.videos.forEach(v => v.play().catch(() => { })) // a rejected play() just means it stays paused
    }

    toggle_properties() {
        return this.propertyPanel.toggle()
    }
    toggle_progress() {
        this.$hud_progress.toggleClass("on")
        if (!this.progress_visible) {
            this.progress_reset()
        }
        this.playback.hud.info(this.progress_visible
            ? "Countdown bar enabled – shows the time left until the auto-forward advances (set it with Shift+Alt+f)."
            : "Countdown bar disabled.")
        this.playback.session.store()
    }

    /** Animate the countdown bar 0→100% over `ms`, matching the pending auto-forward timeout.
     * No-op unless the bar is toggled on. */
    progress_start(ms) {
        if (!this.progress_visible || !ms) {
            return
        }
        const bar = this.$hud_progress_bar
        bar.css({ transition: "none", width: "0%" })
        bar[0].offsetWidth // force reflow so the reset width takes before the animated one
        bar.css({ transition: `width ${ms}ms linear`, width: "100%" })
    }

    /** Clear the countdown bar (navigation moved on, or auto-forward paused/stopped). */
    progress_reset() {
        this.$hud_progress_bar.css({ transition: "none", width: "0%" })
    }

    get progress_visible() {
        return this.$hud_progress.hasClass("on")
    }
    get thumbnails_visible() {
        return this.$hud_thumbnails.is(":visible")
    }
    get grid_visible() {
        // jQuery's :visible measures layout, so every call right after a DOM change (a tile added, a
        // thumbnail settled) forced a full relayout of the grid – hundreds of them per scroll page. The grid
        // and its ancestors are only ever hidden through inline display (jQuery show/hide/toggle).
        for (let el = this.$hud_grid[0]; el; el = el.parentElement) {
            if (el.style.display === "none") {
                return false
            }
        }
        return true
    }
    /** @type {number} Thumbnail fetches queued for the grid that have not settled yet – the grid's paging
     * gate (GridController._pageOnScroll) holds further batches back while this runs high. */
    get grid_loading_pending() {
        return this._grid_loading_pending
    }
    get properties_visible() {
        return this.$hud_properties.is(":visible")
    }

    /** Grid setup */
    init_grid() {
        this.$hud_grid
            // A second tap on the already-selected photo enters it, like the Enter hotkey – there's no
            // reliable double-tap on mobile to mirror the desktop "grid disappears on double click" below.
            // Must run (and decide) before the general frame-preview click handler updates playback.index
            // to this ref, and stop that handler from then re-navigating now that the grid is closed –
            // this works because handlers on the same element run in registration order, and this one is
            // registered first (init_grid() runs before that handler is set up).
            .on("click", "frame-preview", e => {
                if (this.playback.isMobileMode && Number(e.currentTarget.dataset.ref) === this.playback.index) {
                    this.toggle_grid()
                    e.stopImmediatePropagation()
                }
            })
            // grid disappears on double click
            .on("dblclick", "frame-preview", () => this.toggle_grid())
            // grid section buttons
            .on("click", "section-controller button", e => this.grid.sectionMenuAction($($(e.target.closest("section-controller")).data("section")), e.target.dataset.role, e.target.dataset.param))
            // Position a ribbon's hover dropdown (add/sort/order/regroup/…), measured on mouseenter rather
            // than in CSS alone since the browser has already applied :hover (and thus .dropdown's
            // display:flex) by the time this handler runs, so rects reflect the real, about-to-show size.
            // The floating menus must leave the ribbon's name and counts readable and clickable – what does
            // not fit beside them wraps onto lines below (see .section-menus in style.css).
            .on("mouseenter", "section-controller", e => {
                const ribbon = e.currentTarget
                const counts = ribbon.querySelector(".section-title-counts")
                if (counts) {
                    const free = ribbon.getBoundingClientRect().right - counts.getBoundingClientRect().right - 24
                    ribbon.style.setProperty("--menus-max-width", `${Math.max(free, ribbon.clientWidth * .5)}px`)
                }
            })
            .on("mouseenter", "section-controller .section-menu", e => {
                const $menu = $(e.currentTarget)
                const $dropdown = $menu.children(".dropdown")
                if (!$dropdown.length) return
                // A dropdown on a wrapped menu line would otherwise open right on top of the line below it,
                // covering its buttons – push it down far enough to clear that line instead. Measured
                // directly (the menus' bottom minus this line's own) rather than assumed from a fixed
                // line-height, so it stays correct regardless of font size/zoom. 0 when nothing is below.
                const ownBottom = $menu[0].getBoundingClientRect().bottom
                const push = Math.max(0, $menu.closest(".section-menus")[0].getBoundingClientRect().bottom - ownBottom - 6)
                const open = () => {
                    $menu.addClass("open")
                    // Both set on the menu, not the dropdown: the CSS hover bridge (.section-menu::after) spans
                    // the gap and has to be as wide as the dropdown it leads to (which is right-aligned and
                    // usually wider than its own label, so a bridge the label's width is easy to slip out of).
                    $menu.css({
                        "--push-below": push ? `${push}px` : null,
                        "--dropdown-width": push ? `${$dropdown[0].getBoundingClientRect().width}px` : null
                    })
                    // Flip upward when there's no room below – #hud-grid's own overflow:auto would otherwise
                    // clip the dropdown near the bottom of the viewport.
                    $dropdown.toggleClass("open-up", $dropdown[0].getBoundingClientRect().bottom > window.innerHeight)
                }
                // With a line below, open only once the pointer rests here: crossing this label on the way down
                // must not throw the dropdown (and its hover bridge) over the very item the pointer is heading to.
                $menu.toggleClass("delayed", push > 0)
                clearTimeout($menu.data("open-timer"))
                if (push) {
                    $menu.css({ "--push-below": null, "--dropdown-width": null })
                    $menu.data("open-timer", setTimeout(open, 200))
                } else {
                    open()
                }
            })
            .on("mouseleave", "section-controller .section-menu", e => {
                clearTimeout($(e.currentTarget).data("open-timer"))
                $(e.currentTarget).removeClass("open")
            })
            // clicking the ribbon itself (not its buttons) pins/unpins it as the Ctrl+V destination –
            // lets an empty section (with no frame of its own to anchor the cursor) receive a paste
            .on("click", "section-controller", e => {
                if (e.target.closest("button, input, a, .tag-filter-dropdown")) {
                    return
                }
                this.grid.togglePasteTarget($($(e.currentTarget).data("section")))
            })
            // tag filter dropdown – checking/unchecking applies the filter immediately
            .on("change", ".tag-filter-dropdown input[type=checkbox]", e => {
                const checked = $(e.currentTarget).closest(".tag-filter-dropdown").find("input:checked").map((_, el) => Number($(el).val())).get()
                this.playback.set_tag_filter(checked)
            })
        this.grid.initMarquee() // Shift/Ctrl+drag rubber-band selection
        this.grid.initSectionPasteKeys() // Tab / Shift+Tab: where a cut section goes
    }

    /**
     * Thumbnail ribbon
     */
    display_thumbnails() {
        const pl = this.playback
        const frame = pl.frame
        const $container = this.$hud_thumbnails

        const THUMBNAIL_COUNT = 6
        // frames matching the active tag_filter (all of them when no filter is set), in order
        const matching = pl.tag_filter.length
            ? pl.$articles.toArray().filter(el => pl.frame_matches_filter($(el).data("frame")))
            : pl.$articles.toArray()
        const currentPos = Math.max(0, matching.indexOf(frame.$frame[0]))
        // visible positions within `matching`
        const middle = Math.ceil(THUMBNAIL_COUNT / 2)
        const positions = Array.from({ length: THUMBNAIL_COUNT }, (_, i) =>
            i + (currentPos + middle >= matching.length ?
                matching.length - THUMBNAIL_COUNT  // keep same thumbnails number at the ribbon end
                : Math.max(0, currentPos - middle)))
            .filter(pos => pos >= 0 && pos < matching.length)
        const frames = positions.map(pos => $(matching[pos]).data("frame"))
        const frameIds = frames.map(f => f.index)

        // remove old unused thumbnails
        $("frame-preview", $container).filter((_, el) => !frameIds.includes(Number(el.dataset.ref))).remove()

        // arrange thumbnails
        frames.forEach(frame => this.assureThumbnail(frame, $container))

        // film-strip should not take excessive height
        const scaleFactorX = $("frame-preview:first", $container).width() / pl.$current.width()
        $container.css({ height: scaleFactorX * 100 + "vh" })

        // highlight current frame preview
        this.makeThumbnailsImportable($container, false) // prevent scrolling which scrolls main frame, not the thumbnails because there are only little of them
    }

    /**
     * Show/update the "N frames selected" badge (top-centre) while a grid selection exists; hide it
     * otherwise. The Paste button is only enabled once something has been copied/cut. Called from
     * GridController._syncSelectionClass on every selection change.
     */
    refresh_selection_info() {
        const grid = this.grid
        if (!this.grid_visible) {
            this.$hud_selection.hide()
            return
        }
        const n = grid.selection.size
        const clip = grid.clipboard
        const clipN = clip?.frames?.length || 0

        // Empty grid → a faint always-there hint that teaches the multi-select affordance. Skipped on
        // mobile: the bar would sit there permanently (no keyboard shortcut applies) rather than being a
        // one-off tip, so it's just in the way.
        if (!n && !clipN && !clip?.section) {
            // Skipped on mobile (no keyboard shortcut applies there) and, by default, in embed mode
            // (EmbedBridge.showHints, opt in via `_open({hints: true})`) – a foreign page embedding a
            // viewer/picker has no use for a hint that teaches an editing affordance.
            if (this.playback.isMobileMode || (embed_bridge && !embed_bridge.showHints)) {
                this.$hud_selection.hide()
                return
            }
            this.$hud_selection.attr("data-mode", "hint").css("display", "flex")
                .find(".sel-count").html("Select frames — <kbd>Shift</kbd>/<kbd>Ctrl-click</kbd> or drag a box, or <kbd>Space</kbd>")
            return
        }

        // Message: how many are on the clipboard (to copy/move) vs. merely selected. When the clipboard
        // is a subset of the current selection, spell out the "N other selected" remainder.
        let text
        if (clip?.section) {
            text = `Section ${grid.quotedName(clip.section)} ${clip.cut ? "to move" : "to copy"} → Ctrl+V: ${grid._sectionPasteDestination().label} · Tab: another place`
        } else if (!clipN) {
            text = `${n} frame${n > 1 ? "s" : ""} selected`
        } else {
            const clipIndices = new Set(clip.frames.map(f => f.index))
            const others = [...grid.selection].filter(i => !clipIndices.has(i)).length
            text = `${clipN} frame${clipN > 1 ? "s" : ""} ${clip.cut ? "to move" : "to copy"}`
            if (others) {
                text += `, ${others} other selected`
            }
        }
        this.$hud_selection.attr("data-mode", "active").css("display", "flex")
            .find(".sel-count").text(text)
        this.$hud_selection.find("[data-sel=paste]").prop("disabled", !clipN && !clip?.section)
    }

    /**
     * Reposition grid
     * Grid is called every frame change. Reposition frames accordingly to the current ordering.
     * @param {boolean} scrollToCurrent
     * @param {?{frameIndex: number}} anchor Scroll anchor to centre the freshly loaded window on (a rebuild).
     */
    display_grid(scrollToCurrent = false, anchor = null) {
        if (!this.grid.isDisplayed) {
            this.$hud_grid.empty()
            this.grid.load(scrollToCurrent, anchor)
        } else {
            this.grid.focusFrame(scrollToCurrent)
        }
    }

    /**
     * Note: When a frame gets unloaded immediately, we might receive no preview. This is the reason only
     * a camera icon stays in a long playlist grid.
     *
     * @param {?Frame} frame
     * @param {JQuery} $container Ribbon or grid
     * @param {boolean} prepend
     */
    assureThumbnail(frame, $container, prepend = false) {
        const pl = this.playback
        let $thumbnail = this.getThumbnail(frame, $container)
        const reused = !$thumbnail.length && this._adoptTile(frame)
        if (reused) {
            $thumbnail = reused
            if (frame.$actor.is("video") && !$thumbnail.hasClass("loading")) { // else once it is rendered
                this._decorateVideoTile($thumbnail[0])
            }
        } else if (!$thumbnail.length) { // this thumbnail does not exist yet
            // go to frame
            $thumbnail = $("<frame-preview/>", { "data-ref": frame.index, class: "loading" })
                .append($("<span/>", { class: "loading-percent" }))
                .data("frame", frame) // lets reset_grid() re-adopt it for this very frame only
                .data("videoLook", frame.$actor.is("video") ? this.videoModes.look : undefined) // see _adoptTile

            const isGrid = $container.is(this.$hud_grid)
            if (isGrid) {
                this._gridLoadingDelta(1)
                this._grid_pending_since.set($thumbnail[0], { frame, since: null })
            }
            // The fetch has actually got a download slot: start its "stuck" clock now (see
            // _grid_pending_since) and switch the ring from the neutral "queued" color to "fetching".
            const started = () => {
                if (isGrid && this._grid_pending_since.has($thumbnail[0])) {
                    this._grid_pending_since.set($thumbnail[0], { frame, since: Date.now() })
                }
                $thumbnail.addClass("fetching")
            }

            setTimeout(async () => {
                try {
                    // Element might been removed meanwhile, do not bother to preload.
                    // We might ex. keep PageDown hit while scrolling down grid. That way, we scroll 1000 frames / 5 sec, without setTimeout like 400 frames.
                    if (!$thumbnail[0].isConnected) return

                    // When a sli-thumb is configured, use it instead of the full-quality file – the grid may
                    // show hundreds of previews at once and should never force-download large originals.
                    // The cheap sli-thumb HTML is memoized (previewCache), so scrolling back over a frame does
                    // not re-clone its subtree and re-probe the thumb image every time it re-enters the grid.
                    // A video tile pictures its video the way the presenter picked (VideoModes): the sli-thumb
                    // image, or the still shot from the video itself – then the image is not even probed.
                    const isVideo = frame.$actor.is("video")
                    const stillFirst = isVideo && this.videoModes.rest === "still" && this.videoStill.usable(frame)
                    if (isVideo) {
                        $thumbnail.data("videoLook", this.videoModes.look) // see _adoptTile
                    }
                    let html = stillFirst ? undefined : this.previewCache.get(frame)
                    if (html === undefined) {
                        const $percent = $thumbnail.find(".loading-percent")
                        // A big grid can queue far more tiles than THUMB_CONCURRENCY runs at once (see
                        // get_preview_thumb's jsdoc) – `started` runs once this one actually gets a slot.
                        html = stillFirst ? null : await frame.get_preview_thumb(percent => $percent.text(percent + "%"), started)
                        const thumbed = html !== null
                        if (html === null && this.videoStill.usable(frame)) {
                            // A video without a (working) sli-thumb: a still captured by a throwaway <video>,
                            // released at once – rather than buffering the whole file into the frame (below).
                            $percent.text("")
                            if (await this.videoStill.capture(frame, () => $thumbnail[0].isConnected, started)) {
                                html = frame.get_preview(true, false, { videoStill: true })
                            }
                            if (!$thumbnail[0].isConnected) return
                        }
                        if (html !== null) {
                            if (thumbed) { // not a still: that one lives in VideoStill's own cache
                                this.previewCache.set(frame, html)
                            }
                        } else if (isGrid && this.tileScaler.cached(frame) && this.tileScaler.eligible(frame)) {
                            // A small copy made earlier is all the tile needs – no need to load the original again.
                            html = frame.get_preview(true, false, { forTile: true })
                        } else {
                            $percent.text("") // sli-thumb probe (if any) may have left a stale percent behind
                            // The full-quality original queues for its own, much scarcer slot (ORIGINAL_CONCURRENCY):
                            // Frame._load_media signals it with "mediaslot". A download already under way (the
                            // frame was preloaded before the tile asked) has had its slot for a while.
                            if (isGrid) this._grid_pending_since.set($thumbnail[0], { frame, since: null })
                            $thumbnail.removeClass("fetching")
                            frame.$actor.on("mediaslot.slidershow.gridtile", started)
                            frame.preload()
                            if (frame.$actor.data("load-started")) {
                                started()
                            }

                            // Mirror Hud.loading()'s progress reporting (see there), but onto this tile's own
                            // ".loading-percent" span instead of the shared main-view one – ".gridtile" is an
                            // extra namespace tag so .off() below only unbinds this listener, never the main
                            // view's "slidershow"-namespaced one on the same frame's actor.
                            const $video = frame.$actor.is("video") ? frame.$actor : null
                            $video?.on("progress.slidershow.gridtile", () => {
                                const el = /** @type {HTMLVideoElement} */ ($video[0])
                                if (el.duration && isFinite(el.duration) && el.buffered.length) {
                                    $percent.text(Math.round(el.buffered.end(el.buffered.length - 1) / el.duration * 100) + "%")
                                }
                            })
                            const $img = frame.$actor.is("img") ? frame.$actor : null
                            $img?.on("loadprogress.slidershow.gridtile", (e, percent) => $percent.text(percent + "%"))

                            await frame.loaded
                            frame.$actor.off("mediaslot.slidershow.gridtile")
                            $video?.off("progress.slidershow.gridtile")
                            $img?.off("loadprogress.slidershow.gridtile")

                            // full preview, not cached (depends on live preload state); a lone photo in the grid gets a
                            // placeholder for its downscaled copy (TileScaler, filled in below)
                            html = frame.get_preview(true, false, { forTile: isGrid })
                            if (isGrid && frame.load_failed) {
                                this._grid_failed.add(frame)
                                this._updateGridRetryBadge()
                            }
                        }
                        if (!$thumbnail[0].isConnected) return // could have been removed while awaiting
                    }

                    $thumbnail.removeClass("loading fetching").html(html)
                    this.videoStill.paint($thumbnail[0], frame)
                    if (isVideo) {
                        this._decorateVideoTile($thumbnail[0])
                    }
                    $thumbnail.data("sig", this._tileSignature(frame))
                    if (isGrid) {
                        this.tileScaler.attach($thumbnail[0], frame)
                    }
                    if (isGrid && !frame.load_failed) {
                        this._clearGridFailed(frame) // flagged as stuck earlier, but it got there in the end
                    }
                    if (!$thumbnail.text().trim()) {
                        // Strange bug. When having just a full-stretched image in the frame, vertical scrollbar appeared unless font-size or line-height were zero.
                        // When I copied full HTML, no scrollbar was visible, albeit I found no single difference in the DevTools.
                        $("> *", $thumbnail).css("font-size", "0")
                    }

                    // delete frame
                    if (pl.editing_mode) {
                        $thumbnail.append($("<span/>", { html: "&#10006;", class: "delete", title: "Delete frame" }).on("click", () => frame.delete()))
                    }

                    // Tile caption. Built for every tile unconditionally and merely hidden by CSS unless the
                    // grid's caption cycle asks for it (see GridController.cycleTileLabels), so flipping the
                    // cycle costs nothing – no re-render of hundreds of previews. A text frame has no file
                    // name to show, so it falls back to its own heading, then to its frame number.
                    const $actor = frame.$actor
                    const datetime = $actor.length ? normalizeDatetime(prop("datetime", $actor)) : ""
                    $thumbnail.append($("<span/>", { class: "tile-label" })
                        .append($("<b/>", {
                            text: frame.get_filename()
                                || frame.$frame.find("h1, h2, h3").first().text().trim()
                                || `#${frame.index + 1}`
                        }))
                        .append($("<i/>", { text: datetime.split("T")[0] })))

                    // Tag label. Built for every tile and shown by CSS only in tagging mode (`#hud.tagging-mode`),
                    // so toggling the mode is live without a re-render; an untagged frame's label stays empty.
                    this._fillTagLabel($("<span/>", { class: "tag" }).appendTo($thumbnail), frame)
                    // Notes badge – empty (hidden by CSS) unless the frame carries presenter's notes.
                    this._fillNotesBadge($("<span/>", { class: "notes-badge" }).appendTo($thumbnail), frame)

                    // A frame that is nothing but its photo/video lets that media own the whole tile instead
                    // (".media-only", see style.css) – scaling it down like any other frame turns the tile into
                    // a miniature of the *screen*, so `object-fit: cover` there crops every photo to the
                    // viewport's aspect ratio and a vertical shot loses over half its height. Frames with any
                    // further content (text, several elements, …) keep the scaled-clone treatment below, which
                    // is what keeps their layout/font sizes proportional.
                    const $clone = $(":first", $thumbnail)
                    if (is_media_only($clone)) {
                        $thumbnail.addClass("media-only")
                    } else {
                        // Scale – use the proportions of the full screen but shrink to max thumbnail width.
                        // $current can momentarily be a detached (just-deleted) frame with width 0, which would make
                        // the scale Infinity and blow the preview out of its cell – fall back to a live frame / the window.
                        const fullWidth = pl.$current.width() || pl.$articles.first().width() || $(window).width()
                        const fullHeight = pl.$current.height() || pl.$articles.first().height() || $(window).height()
                        const scale = $thumbnail.width() / fullWidth
                        // The clone keeps the screen's proportions, so in a square grid tile it is shorter than the
                        // cell – centre it rather than let it hang from the top edge on a band of background.
                        // `translate` composes before `scale` as its own property, so this offset is in tile pixels.
                        const offset = Math.max(0, ($thumbnail.height() - fullHeight * scale) / 2)
                        $clone.css({ "scale": String(scale), "translate": `0 ${offset}px` })
                    }
                } catch (e) {
                    // Whatever went wrong (ex: the same frame's full-quality load rejecting because the main
                    // view navigated away mid-fetch), never leave the tile spinning forever with no visible
                    // outcome – drop it back to "not loaded", the user can retry via the grid retry badge.
                    console.error("Grid thumbnail failed to load", frame, e)
                } finally {
                    $thumbnail.removeClass("loading fetching")
                    if (isGrid) {
                        this._gridLoadingDelta(-1)
                        this._grid_pending_since.delete($thumbnail[0])
                    }
                }
            }, 1)
        }
        if (prepend) {
            $thumbnail.prependTo($container)
        } else {
            $thumbnail.appendTo($container)
        }
        this.indexThumbnail($thumbnail[0])
        return $thumbnail
    }

    /**
     * The video a tile's live element plays under the mouse (VideoModes.listen) – its file and cut.
     * @param {HTMLElement} tile <frame-preview>
     */
    _videoSource(tile) {
        const frame = /** @type {?Frame} */ ($(tile).data("frame"))
        const $actor = frame?.$actor
        if (!$actor?.is("video")) {
            return null
        }
        const key = VideoStill.key($actor)
        const file = /** @type {?File} */ ($actor.data("file"))
        // a dragged-in file not loaded yet: an object URL just points at the file on the disk
        const own = !key && file ? URL.createObjectURL(file) : null
        const { start, stop } = frame.getVideoCut($actor)
        return { src: own || key, start, stop, done: own ? () => URL.revokeObjectURL(own) : null }
    }

    /**
     * A freshly rendered (or re-adopted) video tile: in the film mode, have its four shots worked out once it
     * is on screen.
     * @param {HTMLElement} tile
     */
    _decorateVideoTile(tile) {
        if (!this.videoModes.film || tile.querySelector(`canvas.${VideoModes.FILM}`)) {
            return
        }
        this._filmObserver ??= new IntersectionObserver(entries => {
            for (const entry of entries) {
                const el = /** @type {HTMLElement} */ (entry.target)
                if (entry.isIntersecting) {
                    this._filmVisible.add(el)
                    this._paintFilm(el)
                } else {
                    this._filmVisible.delete(el)
                    if (!el.isConnected) { // scrolled out of the grid's window: let go of it
                        this._filmObserver.unobserve(el)
                    }
                }
            }
        })
        this._filmObserver.unobserve(tile) // observed afresh: an initial notification, even if it was observed before
        this._filmObserver.observe(tile)
    }

    /**
     * Paint the film mode's mosaic over a video tile on screen – taken now, unless the tile leaves the screen
     * (or the mode changes) before its turn comes.
     * @param {HTMLElement} tile
     */
    async _paintFilm(tile) {
        const frame = /** @type {?Frame} */ ($(tile).data("frame"))
        const wanted = () => tile.isConnected && this._filmVisible.has(tile) && this.videoModes.film
        const bitmaps = frame && await this.videoStill.film(frame, wanted)
        const article = tile.querySelector(":scope > article.video-thumbnail")
        if (!bitmaps || !wanted() || !article || article.querySelector(`canvas.${VideoModes.FILM}`)) {
            return
        }
        const canvas = VideoModes.film_canvas(article)
        if (canvas) {
            VideoModes.paint_film(canvas, bitmaps)
            article.classList.remove("video-thumbnail-empty")
        }
        this._filmObserver?.unobserve(tile)
        this._filmVisible.delete(tile)
    }

    /**
     * Adopt a video mode for the grid's and the ribbon's tiles (VideoModes.MODES; anything else = the default).
     * @param {?string} mode
     * @param {boolean} store Write it to the URL hash (off while restoring from it).
     */
    set_video_mode(mode, store = true) {
        this.videoModes.set(mode)
        this.video_modes_changed()
        if (store) {
            this.playback.session.store()
        }
    }

    /** Step to the next video mode (Alt+I). */
    cycle_video_mode() {
        this.set_video_mode(this.videoModes.next())
        this.info(`Video previews: ${VideoModes.LABELS[this.videoModes.effective]}`)
    }

    /**
     * The video mode in effect may have changed (a pick, the data saver): re-render the video tiles whose
     * picture depends on it – the rest of the grid is re-adopted as it is.
     */
    video_modes_changed() {
        this.videoModes.release()
        const look = this.videoModes.look
        if (look === this._videoLook) {
            return
        }
        this._videoLook = look
        this._filmObserver?.disconnect()
        this._filmVisible.clear()
        if (this.grid_visible) {
            this.reset_grid()
        }
        if (this.thumbnails_visible && this.playback.frame?.index !== undefined) {
            this.reset_thumbnails()
            this.display_thumbnails()
        }
    }

    /** Attributes the app itself writes while loading/showing a frame – none of them is an edit. */
    static RUNTIME_ATTRS = ["src", "poster", "style", "autoplay", "preload", "controls", "sli-preloaded", "sli-thumb-shown",
        "sli-data-saved", "sli-load-full", "sli-backdrop-shown", "sli-autoplay-prevented", "sli-wzoom"]

    /**
     * What a grid tile's picture depends on – a kept tile is only re-adopted while this is unchanged.
     * Load state is not part of it: moving to a frame preloads it (and unloads others), which sets/removes
     * `sli-preloaded`, `src` (a blob URL), the backdrop and friends – counting those made every frame near
     * the focus look "changed" and respin its tile after each rename/drag/undo.
     */
    _tileSignature(frame) {
        const clone = /** @type {HTMLElement} */ (frame.$frame[0].cloneNode(true))
        for (const el of [clone, ...clone.querySelectorAll("*")]) {
            for (const name of Hud.RUNTIME_ATTRS) {
                el.removeAttribute(name)
            }
        }
        return clone.outerHTML
    }

    /**
     * Re-adopt a tile kept by reset_grid() for `frame` (same index, same content) – `.loaded` look, no spinner.
     * @param {Frame} frame
     * @returns {?JQuery}
     */
    _adoptTile(frame) {
        const el = this._reusableTiles?.get(frame.index)
        if (!el) return null
        this._reusableTiles.delete(frame.index)
        const $tile = $(el)
        if ($tile.data("frame") !== frame) return null // the tile belongs to another (ex. deleted) frame
        const sig = $tile.data("sig") // unset while the tile is still loading – nothing to compare yet
        if (sig !== undefined && sig !== this._tileSignature(frame)) return null
        // a video tile rendered for another video mode (VideoModes.look) – the thumb image instead of the still…
        const look = $tile.data("videoLook")
        if (look !== undefined && look !== this.videoModes.look) return null
        $tile.removeClass("selected cut copied dragging grid-collapsed grid-tag-hidden grid-tag-dimmed")
        this.tileScaler.refresh(el) // the tile may have changed its size (ex: the column count)
        // The caption falls back to "#<number>" for a frame with neither file name nor heading.
        const $name = $tile.find(".tile-label b")
        if (/^#\d+$/.test($name.text())) $name.text(`#${frame.index + 1}`)
        this._fillTagLabel($tile.find(".tag"), frame) // tag names live on <main>, outside the tile signature
        this._fillNotesBadge($tile.find(".notes-badge"), frame) // notes before the <article> are outside it too
        return $tile
    }

    /**
     * Tile notes badge: a 📝 when the frame has presenter's notes, their first line in the tooltip.
     * Empty (hidden by CSS) otherwise.
     * @param {JQuery} $badge the tile's `.notes-badge` span
     * @param {Frame} frame
     */
    _fillNotesBadge($badge, frame) {
        const notes = frame.get_notes_raw()
        const line = notes.split("\n").map(l => l.trim()).find(Boolean) ?? ""
        $badge.text(notes ? "📝" : "")
            .attr("title", notes ? `Presenter's notes: ${line.length > 80 ? line.slice(0, 79) + "…" : line}` : null)
    }

    /**
     * The frame's presenter's notes changed (Frame.set_notes – an edit, its undo or redo): refresh the
     * notes badge on its grid/ribbon tiles.
     * @param {Frame} frame
     */
    refresh_notes_badge(frame) {
        this._fillNotesBadge(this.getThumbnail(frame).find(".notes-badge"), frame)
    }

    /**
     * Tile tag label: the tag names (or bare digits) of the frame. A long name is cut with an ellipsis
     * by CSS, so the full text goes to the tooltip as well.
     * @param {JQuery} $tag the tile's `.tag` span
     * @param {Frame} frame
     */
    _fillTagLabel($tag, frame) {
        const value = frame.tag_display()
        $tag.text(value).attr("title", value ? `Tag: ${value}` : null)
    }

    /**
     * Update the spinner + percentage (#hud-grid-loading) by `delta` outstanding grid thumbnail fetches.
     * Called from assureThumbnail() when a fetch starts (+1) and finishes (-1).
     * `_grid_loading_total` tracks how many were queued in the current batch, so the percentage reflects
     * progress through it; once every fetch in the batch settles (pending back to 0) it resets to 0, so
     * the next scroll-triggered batch starts its own percentage from scratch instead of inheriting a
     * near-100% figure from the tail of the previous one.
     * @param {number} delta
     */
    _gridLoadingDelta(delta) {
        if (delta > 0) {
            this._grid_loading_total += delta
        }
        this._grid_loading_pending += delta
        // Bookkeeping must not depend on grid_visible – a fetch started while the grid was open can well
        // settle after it's closed, and using visibility here (rather than only "is the batch actually
        // done") let `total` get reset to 0 while `pending` was still > 0, so the next percent computed
        // after reopening divided by a stale 0 total and displayed -Infinity.
        if (this._grid_loading_pending > 0) {
            const percent = Math.round((this._grid_loading_total - this._grid_loading_pending) / this._grid_loading_total * 100)
            this.$hud_grid_loading_percent.text(percent + "%")
            this.$hud_grid_loading.addClass("active")
        } else {
            this.$hud_grid_loading.removeClass("active")
            this._grid_loading_total = 0
        }
        this._updateGridStatusRow()
        this._refreshGridLoadingFiles()
    }

    /**
     * Toggle #hud-grid-loading-files, a plain list of every grid thumbnail fetch currently in flight (both
     * merely queued and actually downloading – see _grid_pending_since), shown/hidden by clicking the
     * spinner+percentage badge (#hud-grid-loading) itself.
     */
    _toggleGridLoadingFiles() {
        this._grid_loading_files_open = !this._grid_loading_files_open
        this.$hud_grid_loading_files.toggleClass("active", this._grid_loading_files_open)
        this._refreshGridLoadingFiles()
    }

    /**
     * Repaint #hud-grid-loading-files from `_grid_pending_since` – a no-op while the panel is closed.
     * Called from _gridLoadingDelta() so the list stays live as fetches start/finish while it's open.
     */
    _refreshGridLoadingFiles() {
        if (!this._grid_loading_files_open) {
            return
        }
        const names = [...this._grid_pending_since.values()].map(({ frame }) => frame.get_filename())
        this.$hud_grid_loading_files.empty()
        if (!names.length) {
            $("<div/>", { class: "empty", text: "—" }).appendTo(this.$hud_grid_loading_files)
        }
        names.forEach(name => $("<div/>", { text: name }).appendTo(this.$hud_grid_loading_files))
    }

    /**
     * Show/hide the "⚠ Retry N frames" badge (#hud-grid-retry) to match `_grid_failed`'s current size.
     */
    _updateGridRetryBadge() {
        const n = this._grid_failed.size
        if (n) {
            this.$hud_grid_retry.text(`⚠ Retry ${n} frame${n > 1 ? "s" : ""}`).show()
        } else {
            this.$hud_grid_retry.hide()
        }
        this._updateGridStatusRow()
    }

    /**
     * #hud-grid-status (spinner + retry badge) is its own row below #hud-selection, entirely absent –
     * not just invisible – while there is nothing to show, so it never reserves dead space nor shifts
     * the "Select frames…" pill above it. Shown whenever either child has something to display.
     */
    _updateGridStatusRow() {
        const show = this.grid_visible && (this._grid_loading_pending > 0 || this._grid_failed.size > 0)
        this.$hud_grid_status.toggleClass("active", show)
    }

    /**
     * Fold any grid thumbnail fetch that's been in flight longer than GRID_STUCK_MS into `_grid_failed`,
     * so it's covered by the same "⚠ Retry N frames" badge as a genuine failure – covers a fetch hung on
     * a stalled connection (Frame._fetch_with_progress has no timeout, so it would otherwise never
     * resolve nor reject and the spinner/percentage would stay stuck forever). Never aborts anything
     * itself; the fetch is only actually cancelled once the user clicks the badge (_retryGridFrames()).
     */
    _checkStuckGridFrames() {
        const now = Date.now()
        let changed = false
        for (const { frame, since } of this._grid_pending_since.values()) {
            if (since !== null && now - since > GRID_STUCK_MS && !this._grid_failed.has(frame)) {
                this._grid_failed.add(frame)
                changed = true
            }
        }
        if (changed) {
            this._updateGridRetryBadge()
        }
    }

    /**
     * Unload the full-size originals the grid tiles no longer need – a tile scrolled far away, or one that
     * shows a downscaled copy by now (TileScaler). The grid tiles preload their frames themselves (unlike the
     * cursor moving in the grid, which loads nothing), so without this every original that ever made it into
     * a tile stayed in memory until the grid closed. Frames the playback itself keeps loaded around the
     * current frame are left alone – closing the grid onto them must stay instant.
     * @param {(Frame|undefined)[]} frames
     */
    releaseTileMedia(frames) {
        const pl = this.playback
        const [back, forward] = pl.preloadWindow()
        for (const frame of frames) {
            if (!frame || !pl.preloaded.has(frame) || frame === pl.frame) {
                continue
            }
            const offset = frame.index - pl.index
            if (offset >= -back && offset <= forward) {
                continue
            }
            frame.unload()
            this.tileScaler.counts.released++
        }
    }

    /**
     * Drop `frame` from the "⚠ Retry N frames" badge once it has loaded after all – a tile flagged as stuck
     * that finished later, or a failed frame the presenter has meanwhile retried in the main view.
     * @param {Frame} frame
     */
    _clearGridFailed(frame) {
        if (this._grid_failed.delete(frame)) {
            this._updateGridRetryBadge()
        }
    }

    /**
     * Bulk-retry every grid thumbnail whose full-quality fetch failed outright or was flagged as stuck
     * (see assureThumbnail() and _checkStuckGridFrames()) – drops each frame back to a clean, unloaded
     * state (aborting its fetch if still in flight) and re-triggers its thumbnail load from scratch.
     */
    _retryGridFrames() {
        const frames = [...this._grid_failed]
        this._grid_failed.clear()
        this._updateGridRetryBadge()
        for (const frame of frames) {
            this.previewCache.delete(frame)
            frame.unload()
            this.getThumbnail(frame, this.$hud_grid).remove()
            this.assureThumbnail(frame, this.$hud_grid)
        }
    }

    /**
     * Get the corresponding <frame-preview> to the given frame. It was previously generated by assureThumbnail.
     * @param {{index: number}} frame Only its index is read.
     * @param {JQuery} $container
     * @returns {JQuery}
     */
    getThumbnail(frame, $container = null) {
        const index = frame.index
        const set = this.thumbnailIndex.get(index)
        if (!set) {
            return $()
        }
        const container = $container?.[0] ?? null
        const found = []
        for (const el of set) {
            if (Number(el.dataset.ref) !== index) { // renumbered meanwhile – this key is not its home anymore
                set.delete(el)
                continue
            }
            if (!el.isConnected && (!container || container.isConnected)) {
                // Gone from the document (`.remove()`, `.html("")`, grid discarding far tiles) – the
                // original selector could not have found it either. (A detached $container is the
                // exception: there, containment below is still the right question.)
                set.delete(el)
                continue
            }
            if (!container || (el !== container && container.contains(el))) {
                found.push(el)
            }
        }
        if (!set.size) {
            this.thumbnailIndex.delete(index)
        }
        return $(found)
    }

    /**
     * Put a `<frame-preview>` into the getThumbnail() lookup index under its current `data-ref`.
     * @param {HTMLElement} el
     */
    indexThumbnail(el) {
        const ref = Number(el.dataset.ref)
        let set = this.thumbnailIndex.get(ref)
        if (!set) {
            this.thumbnailIndex.set(ref, set = new Set())
        }
        set.add(el)
    }

    /** Forget every `<frame-preview>` – used by Playback.positionFrames() which rebuilds the index
     * from the document right after renumbering the frames. */
    clearThumbnailIndex() {
        this.thumbnailIndex.clear()
    }

    /**
     * draggable and highlighted
     * @param {*} $container
     * @param {boolean} scroll Whether the dragged thumbnail may scroll the container.
     */
    makeThumbnailsImportable($container, scroll = true) {
        const pl = this.playback
        // highlight current
        if (pl.frame) {
            $("frame-preview", $container).removeClass("current").filter(this.getThumbnail(pl.frame)).addClass("current")
        }

        // paint the multi-selection (grid only) so freshly scrolled-in thumbnails match this.grid.selection
        if ($container[0] === this.$hud_grid[0]) {
            this.grid._syncSelectionClass()
        }

        // make importable and draggable – only elements not initialized yet. jQuery UI .draggable()
        // re-inits (destroy+recreate) on every element it is called on, and this method runs on every
        // frame change / scroll page while the grid is open, so re-running it over the whole loaded set
        // (hundreds of thumbnails) was pure waste. New elements have no .ui-draggable class yet.
        const $new = $("frame-preview, section-controller", $container).not(".ui-draggable")
        if (!$new.length) {
            return
        }

        /** @type {?HTMLElement} The <section> whose ribbon is being dragged (null for a frame tile). */
        let draggedSection = null
        /** The ribbon a dragged section hovers over, since when, and the timer that turns "before" into "into". */
        let dwellRibbon = null, dwellTimer = 0, dwellInto = false
        const DWELL_INTO_MS = 800
        /** @type {?HTMLElement} The thumbnail currently highlighted as the drop point (and which side of it). */
        let lastTarget = null, lastBefore = null
        let autoscrollRaf = 0, pointerX = 0, pointerY = 0, lastHitTest = 0
        /** The "drop here to put it into a new section" bar – shown at the grid's bottom while a frame is dragged. */
        const $newSectionDrop = $("#hud-new-section-drop")
        /** Whether the pointer is over that bar (see overNewSectionDrop). */
        let overDrop = false
        const overNewSectionDrop = () => {
            if (!$newSectionDrop.is(":visible")) {
                return false
            }
            const r = $newSectionDrop[0].getBoundingClientRect()
            return pointerX >= r.left && pointerX <= r.right && pointerY >= r.top && pointerY <= r.bottom
        }
        /** Scroll the container while the dragged thumbnail is held near its top/bottom edge – smoothly, once
         * per frame, however still the mouse is. The synthetic mousemove makes jQuery UI re-place the helper
         * and refresh the drop-point highlight against the new scroll position. */
        const autoscroll = () => {
            autoscrollRaf = requestAnimationFrame(autoscroll)
            const el = $container[0], rect = el.getBoundingClientRect(), zone = 90
            // the new-section bar covers the grid's bottom: scroll down only above it, never while over it
            const bottom = $newSectionDrop.is(":visible") ? Math.min(rect.bottom, $newSectionDrop[0].getBoundingClientRect().top) : rect.bottom
            const depth = overDrop ? 0 : pointerY < rect.top + zone ? pointerY - (rect.top + zone) : pointerY > bottom - zone ? pointerY - (bottom - zone) : 0
            const before = el.scrollTop
            el.scrollTop += Math.max(-30, Math.min(30, depth / 3))
            if (el.scrollTop !== before) {
                document.dispatchEvent(new MouseEvent("mousemove", { clientX: pointerX, clientY: pointerY, buttons: 1, bubbles: true }))
            }
        }
        pl.menu.importable($new, (frames, target, before) => {
            if (target.tagName === "SECTION-CONTROLLER") {
                pl.section_controller.importFrames(frames, $($(target).data("section")), before ? "prepend" : before)
            } else {
                pl.section_controller.importFrames(frames, $(pl.$articles[target.dataset.ref]), before)
            }
        })
            .draggable({  // re-order thumbnails by dragging
                containment: "parent",
                helper: (event) => {
                    const $el = $(event.target).closest("frame-preview, section-controller")
                    const $clone = $el.clone()
                    TileScaler.copyPixels($el[0], $clone[0]) // a cloned canvas is blank
                    const ref = Number($el.attr("data-ref"))
                    const multi = $el.is("frame-preview") && this.grid_visible && this.grid.selection.has(ref) && this.grid.selection.size > 1
                    if (multi) {
                        $clone.append($("<span>").addClass("drag-count").text(this.grid.selection.size))
                    }
                    return $clone
                },
                snapTolerance: 30,
                scroll: false, // jQuery UI scrolls only while the mouse moves, in 20px jolts – see autoscroll()
                start: (event, ui) => {
                    if (scroll) {
                        autoscrollRaf = requestAnimationFrame(autoscroll)
                    }
                    const $el = $(event.target).closest("section-controller")
                    // the Presentation (<main>) ribbon is the root – it cannot be dragged anywhere
                    if ($el.attr("data-role") === "main") {
                        return false
                    }
                    draggedSection = $el.data("section") ?? null // the helper is a clone, without jQuery data
                    if (!draggedSection && $container[0] === this.$hud_grid[0]) {
                        $newSectionDrop.removeClass("active").show()
                    }
                },
                drag: (event, ui) => {
                    pointerX = event.clientX
                    pointerY = event.clientY
                    if (isSectionDrag(ui)) {
                        showSectionDrop(event)
                        return
                    }
                    const over = overNewSectionDrop()
                    if (over !== overDrop) {
                        overDrop = over
                        $newSectionDrop.toggleClass("active", over)
                        clean()
                    }
                    if (over) {
                        return
                    }
                    // hit-testing forces a layout (a scroll page just added tiles…), so it runs at most every 50 ms
                    const now = performance.now()
                    if (now - lastHitTest < 50) {
                        return
                    }
                    lastHitTest = now
                    const [target, before] = underlyingEl(ui)
                    if (target === lastTarget && before === lastBefore) {
                        return // touching the DOM on every mouse move made the drag stutter
                    }
                    clean()
                    lastTarget = target
                    lastBefore = before
                    // "importable-target" = the same look as when files are dropped in from outside
                    $(target).addClass(`importable-target dragging-target dragging-${before ? "before" : "after"}`)
                },
                stop: (event, ui) => {
                    cancelAnimationFrame(autoscrollRaf)
                    if (isSectionDrag(ui)) {
                        const [$ribbon, where] = sectionDropTarget(event)
                        const dragged = draggedSection
                        clean()
                        clearTimeout(dwellTimer)
                        dwellRibbon = draggedSection = null
                        if ($ribbon) {
                            pl.section_controller.moveSectionTo($(dragged), $($ribbon.data("section")), where)
                        }
                        return
                    }
                    clean()
                    const dropped = overDrop
                    overDrop = false
                    $newSectionDrop.hide()
                    const index = ui.helper.data("ref")
                    // when the dragged thumbnail is part of a multi-selection, the whole selection travels
                    const multi = this.grid_visible && this.grid.selection.has(Number(index)) && this.grid.selection.size > 1
                    if (dropped) {
                        this.grid.framesToNewSection(multi ? this.grid.selectedFrames() : [$(pl.$articles[index]).data("frame")])
                        return
                    }
                    const [target, before] = underlyingEl(ui)
                    if (!target) {
                        return
                    }
                    if (target.tagName === "SECTION-CONTROLLER") {
                        const section = $(target).data("section")
                        multi ? this.grid.putSelectionIntoSection(section) : pl.section_controller.putFrameIntoSection(index, section)
                    } else {
                        const ref = target.dataset.ref
                        if (multi) {
                            this.grid.moveSelectionBeside(ref, before)
                        } else {
                            // show the result at once; the full reset behind it follows after the paint
                            $(`frame-preview[data-ref="${index}"]`, $container).not(target).not(".ui-draggable-dragging")[before ? "insertBefore" : "insertAfter"](target)
                            pl.section_controller.moveFrame(index, Number(ref), before, true)
                        }
                    }
                }
            })

        /** @returns {[?HTMLElement, ?boolean]} The thumbnail under the dragged one, and whether to drop before it. */
        function underlyingEl(ui) {
            const target = document.elementsFromPoint(ui.position.left, ui.position.top + $container.prop("offsetTop") - $container.scrollTop())
                .find(el => el.tagName === "FRAME-PREVIEW" || el.tagName === "SECTION-CONTROLLER")
            if (!(target instanceof HTMLElement)) {
                return [null, null]
            }
            const before = ui.offset.left < target.offsetLeft + 10
            return [target, before]
        }

        function clean() {
            lastTarget = lastBefore = null
            $(".dragging-target").removeClass("importable-target dragging-target dragging-before dragging-after")
            $(".section-drop").removeClass("section-drop section-drop-before section-drop-into").removeAttr("data-drop-label")
        }

        /** Highlight where the dragged section would land; re-run by the dwell timer with the mouse at rest. */
        function showSectionDrop(event) {
            const [$ribbon, where] = sectionDropTarget(event)
            $(".section-drop").not($ribbon ?? []).removeClass("section-drop section-drop-before section-drop-into").removeAttr("data-drop-label")
            if (!$ribbon) {
                return
            }
            const name = $ribbon.find(".section-title-name").first().text().trim()
            $ribbon.removeClass("section-drop-before section-drop-into").addClass(`section-drop section-drop-${where}`)
                .attr("data-drop-label", $ribbon.attr("data-role") === "main" ? "⤓ Move to the end"
                    : where === "into" ? `⤓ Move into ${name}` : `⤒ Move before ${name}`)
        }

        /** Whether the dragged thing is a (non-root) section ribbon rather than a frame tile. */
        function isSectionDrag(ui) {
            return !!draggedSection && $(ui.helper).is("section-controller")
        }

        /**
         * Where a dragged section would land: anywhere on another section's ribbon is the gap right above that
         * section, as its sibling – the plain "move it up/down to here". Held still over the ribbon for a
         * moment (DWELL_INTO_MS), it nests INTO that section instead, as its last subsection (like a
         * spring-loaded folder). The Presentation ribbon always means "into <main>", i.e. the very end.
         * Nothing for the section's own ribbon or any ribbon inside it.
         * @returns {[?JQuery, ?("before"|"into")]}
         */
        function sectionDropTarget(event) {
            const dragged = draggedSection
            const el = /** @type {?HTMLElement} */ (document.elementsFromPoint(event.clientX, event.clientY)
                .find(e => e.tagName === "SECTION-CONTROLLER" && !e.classList.contains("ui-draggable-dragging")))
            const target = el && $(el).data("section")
            if (el !== dwellRibbon) {
                clearTimeout(dwellTimer)
                dwellRibbon = el
                dwellInto = false
                if (el) {
                    const { clientX, clientY } = event
                    dwellTimer = setTimeout(() => {
                        dwellInto = true
                        if (draggedSection) {
                            showSectionDrop({ clientX, clientY })
                        }
                    }, DWELL_INTO_MS)
                }
            }
            if (!target || target === dragged || $.contains(dragged, target)) {
                return [null, null]
            }
            if (target.tagName === "MAIN") {
                return [$(el), "into"]
            }
            return [$(el), dwellInto ? "into" : "before"]
        }
    }

    /**
     * File info block (filename, EXIF device/datetime, GPS, tag).
     * Extracted from refresh() so that late-arriving EXIF data can re-render just this part.
     * @param {Frame} frame
     */
    file_info(frame) {
        const $actor = frame.$actor

        this.$hud_filename.html(frame.get_filename($actor) || "?")
        this.$hud_device.text($actor.attr("sli-device") || "")
        this.$hud_datetime.text(normalizeDatetime(prop("datetime", $actor)))
        // display the map button only if map was previously blocked by user
        this.$hud_gps.html($actor.attr("sli-gps") ? "🗺" : "")
        this.tag(frame)
        this.fit_backdrop_soon()
    }

    /** fit_backdrop() once the current burst of changes (frame switch, resize, zoom steps) has settled into layout. */
    fit_backdrop_soon() {
        cancelAnimationFrame(this._fit_backdrop_raf)
        this._fit_backdrop_raf = requestAnimationFrame(() => this.fit_backdrop())
    }

    /**
     * The dark pill behind #control-icons and #hud-fileinfo – all or nothing: a panel that touches the
     * photo at all keeps its whole pill (never clipped at the photo's edge), one lying entirely beside it
     * (a portrait shot, the panel in the empty stripe next to it) needs none and gets `off-photo`.
     * Anything else than a lone photo or video (a text slide, a map, the grid) counts as covering the screen.
     */
    fit_backdrop() {
        const photo = this.grid_visible ? null : Hud._photo_rect(this.playback.frame)
        for (const el of [this.$control_icons[0], $("#hud-fileinfo")[0]]) {
            const panel = photo && Hud._panel_rect(el)
            el.classList.toggle("off-photo", Boolean(panel) && !(
                panel.left < photo.right && panel.right > photo.left
                && panel.top < photo.bottom && panel.bottom > photo.top))
        }
    }

    /**
     * Where the frame's lone photo/video is drawn once the frame stands in the viewport (its <article> spans
     * the whole viewport then) – measured against the article, so that a frame still sliding in already
     * tells its final place. Takes the user's zoom, pan and rotation into account.
     * @param {Frame} frame
     * @returns {?{left: number, top: number, right: number, bottom: number}} null when unknown
     *  (not a lone photo/video, nothing loaded yet) – the pill then stays
     */
    static _photo_rect(frame) {
        const media = /** @type {HTMLImageElement & HTMLVideoElement} */ (frame?.$actor?.[0])
        if (!media || !is_media_only(frame.$frame)) {
            return null
        }
        let [nw, nh] = media.tagName === "VIDEO" ? [media.videoWidth, media.videoHeight] : [media.naturalWidth, media.naturalHeight]
        if (!nw || !nh) {
            return null
        }
        if (Math.abs(Number(frame.prop("rotate", frame.$actor)) || 0) % 180 === 90) {
            [nw, nh] = [nh, nw] // the bounding box of the turned element is turned too
        }
        const box = media.getBoundingClientRect()
        const article = frame.$frame[0].getBoundingClientRect()
        let [w, h] = [box.width, box.height]
        if (getComputedStyle(media).objectFit === "contain") { // letterboxed inside its box
            const scale = Math.min(w / nw, h / nh)
            w = nw * scale
            h = nh * scale
        }
        const left = box.left - article.left + (box.width - w) / 2
        const top = box.top - article.top + (box.height - h) / 2
        return { left, top, right: left + w, bottom: top + h }
    }

    /**
     * The panel's box, even while it is hidden (the icons fade out, `i` hides the file info) – so that it
     * comes back with the right pill.
     * @param {HTMLElement} el
     * @returns {?DOMRect} null if it cannot be measured (the whole HUD is hidden)
     */
    static _panel_rect(el) {
        const hidden = getComputedStyle(el).display === "none"
        const [display, visibility] = [el.style.display, el.style.visibility]
        if (hidden) { // hidden by jQuery – the stylesheet's own display tells the size (on mobile, the icons stay none)
            el.style.visibility = "hidden"
            el.style.display = ""
        }
        const rect = el.getBoundingClientRect()
        if (hidden) {
            el.style.display = display
            el.style.visibility = visibility
        }
        return rect.width || rect.height ? rect : null
    }

    /**
     *
     * @param {Frame} frame
     * @param {boolean} scrollToCurrent
     */
    refresh(frame, scrollToCurrent = false) {
        this.file_info(frame)

        // Counter. Both the inner "collection" counter (position within a section) and the outer "N /
        // total" use their hidden-tag-aware variants (visible_collection_position/visible_slide_*), not
        // the raw DOM sibling/slide counts – so a mostly-hidden presentation, or section, doesn't read as
        // huge to whoever is watching the counter.
        const { index: collection_index, max: collection_max } = frame.playback.visible_collection_position(frame.$frame)

        // Compared against visible_slide_count, not the raw slide_count: both sides now count only
        // non-hidden frames, so a single-section presentation (this "collection" IS the whole thing)
        // still collapses to the plain outer counter instead of spuriously showing both once anything is hidden.
        if (collection_max > 1 && collection_max !== frame.playback.visible_slide_count) {
            this.$hud_counter.text(`${collection_index} / ${collection_max} (${frame.playback.visible_slide_index + 1} / ${frame.playback.visible_slide_count})`)
        } else {
            this.$hud_counter.text(`${frame.playback.visible_slide_index + 1} / ${frame.playback.visible_slide_count}`)
        }

        // Thumbnails
        if (this.thumbnails_visible) {
            this.display_thumbnails()
        }
        if (this.grid_visible) {
            this.display_grid(scrollToCurrent)
        }
        this.propertyPanel.frame_changed()
        this.refresh_points_badge()
        this.refresh_data_saver()
        // Whether *this* frame is standing in for something is only settled once its media has been
        // (not) loaded, which happens after this refresh – come back then, unless we moved on since.
        frame.loaded?.then(() => this.playback.frame === frame && this.fit_backdrop_soon()) // the photo's size is known now
        if (this.playback.dataSaver?.active) {
            frame.loaded?.then(() => {
                if (this.playback.frame === frame) {
                    this.refresh_data_saver()
                }
            })
        }
    }

    /**
     * Data-saver indicator (data_saver.js): shown only while the mode is on, and saying whether *this*
     * frame is standing in for something – a thumbnail in place of the photo, or nothing loaded at all.
     * Without it, a slightly soft photo and a blank frame look like bugs rather than like a deliberate
     * saving; clicking it reports how much has been saved so far.
     */
    refresh_data_saver() {
        const saver = this.playback.dataSaver
        const $el = this.$hud_data_saver
        this.$saverOnlyButtons.toggle(!!saver?.active)
        if (!saver?.active) {
            return $el.hide()
        }
        const held = this.playback.frame?.$frame.find("[sli-data-saved]").attr("sli-data-saved")
        $el.show().text(held === "none" ? "🐢 ⤓ Alt+L" : "🐢")
            .attr("title", held === "none"
                ? "Data saver: this frame's media was not downloaded. Alt+L loads it. Click for the total saved."
                : held === "thumb"
                    ? "Data saver: showing the thumbnail instead of the full-size file. Alt+L loads it. Click for the total saved."
                    : "Data saver is on. Click to see how much it saved.")
    }

    /**
     * With "Save to the web" at hand (web_save.js), say right away when the show holds something the save
     * would refuse (a photo dropped from disk…) – not only at Ctrl+S, after the work is done. Re-checked on
     * every reset(), which every import, deletion and undo of them goes through. Clicking leads to the
     * first such frame.
     */
    refresh_web_save_warning() {
        const items = this.playback.menu?.export?.web?.unsavable() ?? []
        const $el = this.$hud_web_save_warning
        if (!items.length) {
            return $el.hide()
        }
        const frames = [...new Set(items.map(i => i.frame))]
        const listed = items.slice(0, 10).map(i => `${i.name} (frame ${i.frame})`).join("\n")
            + (items.length > 10 ? `\n… and ${items.length - 10} more` : "")
        $el.show()
            .text(`⚠ ${frames.length} frame${frames.length > 1 ? "s" : ""} won't save to the web`)
            .attr("title", "These media exist only on this computer (or are embedded in the page), so the "
                + "server would never get them – Ctrl+S to the web will refuse until they are removed. "
                + "Click to go to the first one.\n\n" + listed)
            .data("frame", frames[0])
    }

    /**
     * Points (`sli-step-points` / `sli-video-points`) used to be visible only inside the properties
     * panel, so with the panel closed nothing said a frame carried any – not even right after Alt+s
     * added one. Mirror them as pills in the corner the panel would otherwise occupy, so they can be
     * edited right there – no need to open the panel at all. An image or a video always gets the
     * badge, even with no points yet – the trailing "+" is the only hint the frame can carry them.
     *
     * Pills are fully interactive – one more view of the same `PointsEditor` the panel shows: clicking one
     * activates it directly (state 2) without opening the properties panel; the active pill, or one just
     * added, gets a details row with its fields and a remove button.
     * Editing mode only – during a plain playthrough they are noise.
     */
    refresh_points_badge() {
        const $badge = this.$hud_points.empty()
        const $actor = this.playback.frame?.$actor
        if (this.properties_visible || !this.playback.editing_mode || !$actor?.length) {
            return $badge.hide()
        }
        const p = $actor.is("img") ? "step-points" : "video-points"
        const editor = this.propertyPanel.points(p)
        if (!editor) {
            return $badge.hide()
        }
        const $row = $("<div/>", { "class": "points-row" })
            .append($("<span/>", { "class": "points-icon", text: p === "step-points" ? "📸" : "🎬", title: `sli-${p}` }))
            .appendTo($badge)
        // the pills follow the editor from now on (no drag-reordering in so small a pill row – a
        // double-click-to-remove would be prone to reading as a drag start)
        editor.view($("<span/>", { "class": "points-pills" }).appendTo($row))
        $badge.show()
    }

    /**
     * Reveal a loading spinner while `frame`'s full-quality media is still downloading, hide it once loaded.
     * A short delay first avoids a flash on frames that are already cached.
     * For a <video> actor, the spinner also shows the buffered percentage – unlike <img>, <video> exposes
     * download progress natively via the `progress` event and the `buffered` ranges.
     * For an <img> actor, Frame._fetch_with_progress() (see frame.js) fetches the full file itself and
     * triggers `loadprogress.slidershow` with the percentage, since a plain <img src> exposes no progress.
     * @param {Frame} frame
     */
    loading(frame) {
        clearTimeout(this._loading_timer)
        this.$hud_loading.removeClass("active")
        this.$hud_loading_percent.text("")
        this.$hud_retry.hide()
        this._loading_timer = setTimeout(() => this.$hud_loading.addClass("active"), 150)

        const $video = frame.$actor.is("video") ? frame.$actor : null
        $video?.on("progress.slidershow-load", () => {
            const el = /** @type {HTMLVideoElement} */ ($video[0])
            if (el.duration && isFinite(el.duration) && el.buffered.length) {
                const percent = Math.round(el.buffered.end(el.buffered.length - 1) / el.duration * 100)
                this.$hud_loading_percent.text(percent + "%")
            }
        })

        const $img = frame.$actor.is("img") ? frame.$actor : null
        $img?.on("loadprogress.slidershow", (e, percent) => this.$hud_loading_percent.text(percent + "%"))

        frame.loaded.then(() => {
            $video?.off("progress.slidershow-load")
            $img?.off("loadprogress.slidershow")
            if (!frame.load_failed) {
                this._clearGridFailed(frame)
            }
            if (this.playback.frame === frame) { // ignore if the user has navigated away meanwhile
                clearTimeout(this._loading_timer)
                this.$hud_loading.removeClass("active")
                this.$hud_retry.toggle(!!frame.load_failed)
            }
        })
    }

    /**
     * Retry the current frame's full-quality download after Frame._load_media gave up on it entirely
     * (frame.load_failed) – drops it back to a clean, unloaded state and re-arms the spinner.
     */
    _retryCurrentFrame() {
        const frame = this.playback.frame
        frame.load_failed = false
        this.$hud_retry.hide()
        frame.unload()
        frame.preload()
        this.loading(frame)
    }

    /**
     * @param {Frame} frame
     */
    tag(frame) {
        const value = frame.tag_display()
        this.$hud_tag.html(value && !frame.tags_all_named() ? "🏷 " + value : value)
        this._fillTagLabel(this.getThumbnail(frame).find(".tag"), frame)
        this.grid.refreshTileHiddenClass(frame)
        this.grid.refreshTagCounts(frame)
    }

    /**
     * Refresh the small clickable icon next to the frame counter that shows the active tag_filter
     * (click clears it – use the "Filter by tag…" command to change the selection instead).
     */
    refresh_tag_filter_icon() {
        const pl = this.playback
        if (!pl.tag_filter.length) {
            this.$hud_tag_filter.html("").hide()
            return
        }
        const names = pl.frame.tag_names()
        const label = pl.tag_filter.map(t => names[t - 1] || t).join(", ")
        this.$hud_tag_filter.html(`🏷 ${label} ✕`).show()
    }

    /**
     * Popup info
     * @param {string} text
     * @param {boolean} soft If soft, just output into the console
     */
    info(text, soft = false) {
        console.warn(text)
        this._pushHistory(text)
        if (!soft) {
            // Top-left, stacked below whatever toasts are still showing – the top-right corner belongs
            // to the Escape menu / properties panel, which a toast there used to cover.
            const top = 20 + $(".hud-info-toast").toArray().reduce((sum, el) => sum + $(el).outerHeight(true), 0)
            new $.Zebra_Dialog(text, {
                auto_close: Math.max(2000, 40 * text.length),
                buttons: false,
                modal: false,
                custom_class: "hud-info-toast",
                position: ["left + 20", "top + " + top]
            })
        }
    }

    /**
     * Ok dialog
     * @param {string} title
     * @param {string} text
     */
    ok(title, text) {
        this._pushHistory(text)
        new $.Zebra_Dialog(text, { type: "information", title: title })
    }

    /**
     * @param {string} text
     */
    _pushHistory(text) {
        this.info_history.push({ time: new Date().toLocaleTimeString(), text })
        if (this.info_history.length > 50) {
            this.info_history.shift()
        }
    }

    /**
     * Show past info()/ok() notifications, newest first (they are easy to miss – auto-closing toasts).
     */
    show_notification_history() {
        const items = this.info_history.length
            ? this.info_history.slice().reverse().map(h => `<div>${h.time} — ${h.text}</div>`).join("")
            : "No notifications yet."
        new $.Zebra_Dialog(items, { type: "information", title: "Notification history" })
    }

    /**
     * Information for the presenter, not for the public.
     */
    discreet_info(text) {
        if (text) {
            console.info("INFO:", text)
        }
    }

    reset() {
        this.refresh_web_save_warning()
        this.previewCache.clear() // media/structure may have changed – drop memoized previews
        this._grid_failed.clear()
        this._updateGridRetryBadge()
        this.reset_thumbnails()
        this.propertyPanel.reset()
        this.reset_grid()
    }

    reset_thumbnails() {
        this.$hud_thumbnails.html("")
    }

    reset_grid() {
        const anchor = this.grid.isDisplayed ? this.grid.getScrollAnchor() : null
        // Rebuild the very window that was loaded (not a fresh one around the anchor): the extra tiles at its
        // edges would have nothing to re-adopt and would spin.
        const loaded = this.$hud_grid.children("frame-preview")
        const pos = anchor && loaded.length && {
            ...anchor, range: [loaded.first().data("fsIndex"), loaded.last().data("fsIndex") + 1, this.grid.$framesSections.length]
        }

        // Keep the already-rendered tiles (frame indices were renumbered in place by positionFrames) so the
        // rebuild below re-adopts them instead of reloading every thumbnail: no spinner flash, no relayout.
        // A still-loading tile is kept as well: it is detached only for a moment, so its fetch carries on and
        // fills the very same element (dropping it would restart the spinner of every tile in flight).
        this._reusableTiles = null
        if (pos && this.grid_visible) {
            this._reusableTiles = new Map()
            this.$hud_grid.children("frame-preview").each((_, el) => {
                this._reusableTiles.set(Number(el.dataset.ref), el)
            })
            $([...this._reusableTiles.values()]).detach() // detach keeps the jQuery data/handlers, html("") would not
        }

        this.grid.isDisplayed = false
        this.$hud_grid.html("")
        if (this.grid_visible) {
            this.display_grid(false, pos)
            if (pos) {
                this.grid.scrollToAnchor(pos)
            }
        }
        this._reusableTiles = null
    }

    /**
     * The `sli-*` reference used to be a single README.md; it now lives in the MkDocs site
     * (docs/*.md). Fetch every page in parallel and keep the page name next to its text so
     * a property can be linked to its real published anchor (`…/docs/<page>/#sli-x`).
     * A page that fails to load is skipped – partial help beats no help.
     */
    async fetch_help() {
        if (!this._help) {
            this._helpPromise ??= Promise.all(DOCS_PAGES.map(page =>
                Promise.resolve($.ajax({ dataType: "text", url: `${DOCS_URI}${page}.md` }))
                    .then(text => ({ page, text }), () => null)))
                .then(pages => pages.filter(Boolean))
            this._help = await this._helpPromise
        }
        return this._help
    }

    get_help(property, short = false, display = true) {
        let text
        if (!this._help) {
            this.fetch_help()
            text = "Loading docs, try again"
        } else if (this._helpMemo?.docs === this._help && this._helpMemo.texts.has(`${short}:${property}`)) {
            // every panel row asks for its tooltip on every render – the regex scan of all the docs is not cheap
            text = this._helpMemo.texts.get(`${short}:${property}`)
        } else {
            const real_name = "sli-" + property
            // A heading may cover several properties at once (ex: "## `sli-x`, `sli-y`"),
            // hence the loose line match around the name. The section ends at the next
            // heading or at the end of the page (the last property on a page has none).
            const head = `^#+ [^\\n]*\`${real_name}\`[^\\n]*\\n\\n?`
            const rr = head + (short ? `([\\s\\S]*?)(?=\\n)` : `([\\s\\S]*?)(?=\\n#|$(?![\\s\\S]))`)
            const r = new RegExp(rr, "m")

            for (const { page, text: doc } of this._help) {
                const m = doc.match(r)
                if (!m) {
                    continue
                }
                if (short) {
                    text = m[1]
                } else {
                    const page_url = `${DOCS_HOME_PAGE}${page}/`
                    const docs_link = `<a href="${page_url}#${real_name}" target="_blank">→ docs</a>`
                    // point internal links to the published page
                    const links = m[1].replaceAll("`](#", "`](" + page_url + "#")
                    const markdown = this.playback.menu.markdown.makeHtml(links)
                    text = docs_link + markdown
                }
                break
            }
            if (this._helpMemo?.docs !== this._help) {
                this._helpMemo = { docs: this._help, texts: new Map() }
            }
            this._helpMemo.texts.set(`${short}:${property}`, text)
        }

        const error = `Cannot fetch help for ${property}`
        if (display) {
            if (!text) {
                this.info(error)
            } else {
                this.ok(property, text)
            }
        } else {
            return text || error
        }
    }
}
