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
        /** @type {Map<HTMLElement, {frame: Frame, since: number}>} One entry per in-flight grid thumbnail
         * fetch, keyed by its <frame-preview> element (unique per attempt, so a retried fetch never
         * collides with the stale entry of the hung attempt it replaced). Read by _checkStuckGridFrames(). */
        this._grid_pending_since = new Map()
        /** @type {?{frame: Frame, videos: HTMLVideoElement[]}} What _suspend_videos() paused when the
         * grid covered the presentation, waiting for _resume_videos() to put it back. */
        this._grid_suspended = null
        /** @type {?boolean} Whether auto-forward ran when the grid opened – closing it resumes only then (toggle_grid). */
        this._grid_was_moving = null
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
            }
        })
        this.$hud_properties = $("#hud-properties").hide() // by default off
        /** Interactive pills for the current frame's points, shown while the properties panel is
         * closed – see refresh_points_badge(). Clicking a pill activates it directly (no panel). */
        this.$hud_points = $("#hud-points").hide()
        /** Data-saver indicator – present only while the mode is on (see data_saver.js). */
        this.$hud_data_saver = $("#hud-data-saver").hide()
            .on("click", () => this.playback.dataSaver.report())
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
        /** @type {?PropertyPanelPoints} The step-points editor for the current frame's own <img>, if any – set by properties(). Used by the Alt+s shortcut so it never guesses via the DOM. */
        this.ownStepPoints = null
        /** @type {?PropertyPanelPoints} Same as ownStepPoints, for the current frame's own <video> video-points. Used by the Alt+v shortcut. */
        this.ownVideoPoints = null
        /** @type {string} Which property-panel level tab (Frame/Section/Main) was last active – restored across properties() rebuilds. */
        this._activePropLevel = "Frame"
        /** @type {Set<string>} Names of the property-panel's thematic <details> groups that are open – restored across properties() rebuilds. All open by default; the user's own collapses persist from then on. */
        this._openPropGroups = new Set(["Notes", "Transform", "Video", "Timing"])
        /** @type {?{page: string, text: string}[]} Documentation pages, once fetched (see fetch_help). */
        this._help = null
        /** @type {?Promise<{page: string, text: string}[]>} In-flight docs download – shared so concurrent callers fetch once. */
        this._helpPromise = null
        this.palette = new CommandPalette(this)
        this.init_grid()

        // Playback icon shows the menu
        this.playback_icon_interval = new Interval(() => this.$hud_hideable.fadeOut(500, () => this.$playback_icon.html("☰")), 1000)
        this.$playback_icon = $("<div/>", { id: "playback-icon", html: "☰" })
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
        $("<div/>", { html: "&#9638;", title: "Grid overview" })
            .appendTo(this.$control_icons)
            .on("click", () => this.toggle_grid())

        // Embedded mode has no splash/menu screen to fall back to (see EmbedBridge) – a close icon takes
        // its place right in the existing icon row instead of the host having to draw its own button.
        if (IS_EMBED) {
            $("<div/>", { id: "hud-embed-close", html: "&#10006;", title: "Close" })
                .appendTo(this.$control_icons)
                .on("click", () => embed_bridge.close())
        }

        // Bottom mobile nav bar (touch devices, see the `pointer: coarse` media query).
        // Its "menu" button is wired above, together with the top ☰ icon.
        // The "tapped" state starts on touchstart (not click, which only fires once the finger lifts –
        // that would make the feedback feel delayed/laggy) and, on prev/next, stays on through the whole
        // switch (cleared in tapFeedback once the new frame has arrived) so it's obvious we're switching.
        this.$mobile_nav
            .on("touchstart", "button", e => $(e.currentTarget).addClass("tapped"))
            .on("touchend touchcancel", "[data-role=grid]", e => $(e.currentTarget).removeClass("tapped"))
            .on("click", "[data-role=prev]", e => { pl.goPrev(); this.tapFeedback(e.currentTarget) })
            .on("click", "[data-role=next]", e => { pl.goNext(); this.tapFeedback(e.currentTarget) })
            .on("click", "[data-role=grid]", () => this.toggle_grid())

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

        this.$stopEditing = $("[title='Stop editing (Escape)']", $m).prop("disabled", true)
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
            return
        }

        const menuVisible = this.$hud_menu.is(":visible")
        const paletteVisible = this.palette.$wrapper.is(":visible")

        if (menuVisible || paletteVisible) {
            this.$hud_menu.fadeOut(500)
            this.palette.$wrapper.fadeOut(500)
        } else {
            this.$hud_menu.fadeIn(500)
            this.palette.$wrapper.fadeIn(500)
        }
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
        }
        if (on && frameReady) {
            this._suspend_videos()
            this.display_grid(true)
        } else {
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
        this.playback.operation.grid.toggle(on)
        this.playback.session.store()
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

    async toggle_properties() {
        this.$hud_properties.toggle()
        // Both the panel and the Escape menu live in the top-right corner; the class lets the
        // stylesheet move the menu column aside for as long as the panel is there (style.css).
        $hud.toggleClass("properties-open", this.properties_visible)
        this.refresh_points_badge()
        if (this.properties_visible && this.playback.frame) {
            // when restoring session from the hash, frame is not ready yet
            await this.properties()
        }
        // NOTE: operation.properties is intentionally never enabled/disabled here – its Alt+s / Alt+v /
        // Alt+[ / Alt+] shortcuts open this very panel on demand, so they must work regardless of
        // whether it's currently visible (see propertiesInit()).
        this.playback.session.store()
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
        return this.$hud_grid.is(":visible")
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
            .on("mouseenter", "section-controller .section-menu", e => {
                const $menu = $(e.currentTarget)
                const $dropdown = $menu.children(".dropdown")
                if (!$dropdown.length) return
                // A row-1 (subsection ops) dropdown would otherwise open right on top of row 2 (frame ops)
                // sitting just below it, covering its buttons – push it down far enough to clear that row
                // instead. Measured directly (row 2's bottom minus row 1's own) rather than assumed from a
                // fixed line-height, so it stays correct regardless of font size/zoom.
                const $ownRow = $menu.closest(".section-menu-row")
                const nextRowBottom = $ownRow.next(".section-menu-row")[0]?.getBoundingClientRect().bottom
                const push = nextRowBottom ? Math.max(0, nextRowBottom - $ownRow[0].getBoundingClientRect().bottom) : 0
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
        if (!n && !clipN) {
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
        if (!clipN) {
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
        this.$hud_selection.find("[data-sel=paste]").prop("disabled", !clipN)
    }

    /**
     * Reposition grid
     * Grid is called every frame change. Reposition frames accordingly to the current ordering.
     * @param {boolean} scrollToCurrent
     */
    display_grid(scrollToCurrent = false) {
        if (!this.grid.isDisplayed) {
            this.$hud_grid.empty()
            this.grid.load(scrollToCurrent)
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
        if (!$thumbnail.length) { // this thumbnail does not exist yet
            // go to frame
            $thumbnail = $("<frame-preview/>", { "data-ref": frame.index, class: "loading" })
                .append($("<span/>", { class: "loading-percent" }))

            const isGrid = $container.is(this.$hud_grid)
            if (isGrid) {
                this._gridLoadingDelta(1)
                this._grid_pending_since.set($thumbnail[0], { frame, since: Date.now() })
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
                    let html = this.previewCache.get(frame)
                    if (html === undefined) {
                        const $percent = $thumbnail.find(".loading-percent")
                        html = await frame.get_preview_thumb(
                            percent => $percent.text(percent + "%"),
                            // A big grid can queue far more tiles than THUMB_CONCURRENCY runs at once (see
                            // get_preview_thumb's jsdoc) – restart this tile's "pending since" clock once it
                            // actually gets a fetch slot, so _checkStuckGridFrames measures genuine in-flight
                            // hangs instead of flagging tiles that were merely still waiting in the queue, and
                            // switch the ring from the neutral "queued" color to the active "fetching" one.
                            () => {
                                if (isGrid) this._grid_pending_since.set($thumbnail[0], { frame, since: Date.now() })
                                $thumbnail.addClass("fetching")
                            }
                        )
                        if (html === null) {
                            $percent.text("") // sli-thumb probe (if any) may have left a stale percent behind
                            $thumbnail.addClass("fetching") // no per-slot start signal for the full-quality fallback; approximate as "started now"
                            frame.preload()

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
                            $video?.off("progress.slidershow.gridtile")
                            $img?.off("loadprogress.slidershow.gridtile")

                            html = frame.get_preview() // full preview, not cached (depends on live preload state)
                            if (isGrid && frame.load_failed) {
                                this._grid_failed.add(frame)
                                this._updateGridRetryBadge()
                            }
                        } else {
                            this.previewCache.set(frame, html)
                        }
                        if (!$thumbnail[0].isConnected) return // could have been removed while awaiting
                    }

                    $thumbnail.removeClass("loading fetching").html(html)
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

                    // tag visible
                    if (pl.tagging_mode) {
                        $thumbnail.append($("<span/>", { html: frame.tag_display(), class: "tag", title: "Tag that helps you organize" }))
                    }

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
            if (now - since > GRID_STUCK_MS && !this._grid_failed.has(frame)) {
                this._grid_failed.add(frame)
                changed = true
            }
        }
        if (changed) {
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
                    const ref = Number($el.attr("data-ref"))
                    const multi = $el.is("frame-preview") && this.grid_visible && this.grid.selection.has(ref) && this.grid.selection.size > 1
                    if (multi) {
                        $clone.append($("<span>").addClass("drag-count").text(this.grid.selection.size))
                    }
                    return $clone
                },
                snapTolerance: 30,
                scroll: scroll,
                drag: (_, ui) => {
                    clean()
                    const [target, before] = underlyingEl(ui)
                    $(target).addClass(`dragging-target dragging-${before ? "before" : "after"}`)
                },
                stop: (_, ui) => {
                    clean()
                    const [target, before] = underlyingEl(ui)
                    if (!target) {
                        return
                    }
                    const index = ui.helper.data("ref")
                    // when the dragged thumbnail is part of a multi-selection, the whole selection travels
                    const multi = this.grid_visible && this.grid.selection.has(Number(index)) && this.grid.selection.size > 1
                    if (target.tagName === "SECTION-CONTROLLER") {
                        const section = $(target).data("section")
                        multi ? this.grid.putSelectionIntoSection(section) : pl.section_controller.putFrameIntoSection(index, section)
                    } else {
                        const ref = target.dataset.ref
                        multi ? this.grid.moveSelectionBeside(ref, before) : pl.section_controller.moveFrame(index, Number(ref), before)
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
            $(".dragging-target").removeClass("dragging-target dragging-before dragging-after")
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
        if (this.properties_visible) {
            this.properties()
        } else {
            // The point editors belong to the (now stale) panel rows built for a previous frame –
            // drop them so Alt+s / Alt+v rebuild them for this one instead of editing the old frame.
            this.ownStepPoints = null
            this.ownVideoPoints = null
        }
        this.refresh_points_badge()
        this.refresh_data_saver()
        // Whether *this* frame is standing in for something is only settled once its media has been
        // (not) loaded, which happens after this refresh – come back then, unless we moved on since.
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
     * Points (`sli-step-points` / `sli-video-points`) used to be visible only inside the properties
     * panel, so with the panel closed nothing said a frame carried any – not even right after Alt+s
     * added one. Mirror them as pills in the corner the panel would otherwise occupy, so they can be
     * edited right there – no need to open the panel at all. An image or a video always gets the
     * badge, even with no points yet – the trailing "+" is the only hint the frame can carry them.
     *
     * Pills are fully interactive, the same as the properties panel's own point list (built via
     * `panel.new_point()`, reused as-is): clicking one activates it directly (state 2 – live
     * drag-editing for a step-point, the rule dialog for a video-point) without opening the
     * properties panel; the currently active pill, or the one matching wherever the presentation
     * currently stands (state 1, see `Frame.currentPointIndex`), gets a details row with its
     * transition/duration inputs and a remove button (see `_pointDetails()`). Requires the
     * `PropertyPanelPoints` instance – `ensureOwnPoints()` builds it (cheaply, without opening or
     * rebuilding the whole panel) on first need.
     * Editing mode only – during a plain playthrough they are noise.
     */
    refresh_points_badge() {
        const $badge = this.$hud_points.empty()
        const frame = this.playback.frame
        const $actor = frame?.$actor
        if (this.properties_visible || !this.playback.editing_mode || !$actor?.length) {
            return $badge.hide()
        }

        const tagName = $actor.prop("tagName")
        let any = false
        for (const kind of Hud.POINT_KINDS) {
            const { p, icon, tag, which } = kind
            if (tagName !== tag) {
                continue
            }
            any = true
            const panel = this.ensureOwnPoints(which)
            const $row = $("<div/>", { "class": "points-row" })
                .append($("<span/>", { "class": "points-icon", text: icon, title: `sli-${p}` }))
            panel?.points.forEach((point, i) => {
                // Drag-reordering is a panel-only affordance – in this small a pill, a real user's
                // (and Playwright's) double-click-to-remove is prone to reading as a drag start once
                // draggable="true" is in play, so the badge turns it off.
                const $pill = panel.new_point(point).removeAttr("draggable").off("dragstart dragend dragover drop")
                if (i === frame.currentPointIndex) {
                    $pill.addClass("current")
                }
                if (panel.activePoint === point) {
                    $pill.addClass("active")
                }
                $row.append($pill)
                if (panel.activePoint === point || panel.justAddedPoint === point) {
                    $row.append(this._pointDetails(panel, point, $pill, p))
                }
            })
            // Same "+" as the panel's own point-adding button, so it works even with the panel closed.
            // stopPropagation: a click anywhere on a pill activates it – this button is not a pill.
            $row.append($("<div/>", { "class": "hud-point hud-point-add", title: tag === "IMG" ? "Add step point (Alt+S)" : "Add video point (Alt+V)" })
                .append($("<span/>", { text: "+" }))
                .on("click", e => {
                    e.stopPropagation()
                    this.playback.operation.addPoint(which, tag === "VIDEO")
                }))
                .appendTo($badge)
        }
        $badge.toggle(any)
    }

    /** Property name / icon / tag / `Hud` field for each kind of point badge – shared by
     * `refresh_points_badge()` and `ensureOwnPoints()`.
     * @type {{p: string, tag: string, which: "ownStepPoints"|"ownVideoPoints", videoStep: boolean, icon: string}[]} */
    static POINT_KINDS = [
        { p: "step-points", tag: "IMG", which: "ownStepPoints", videoStep: false, icon: "📸" },
        { p: "video-points", tag: "VIDEO", which: "ownVideoPoints", videoStep: true, icon: "🎬" },
    ]

    /**
     * Build (once) the `PropertyPanelPoints` instance for `which` ("ownStepPoints"/"ownVideoPoints"),
     * without opening or rebuilding the whole properties panel – just the one input row it needs, the
     * same way `properties()` resolves it (see `_ownedInput()`). Shared by the corner badge (so its
     * pills are always interactive) and `Operation.addPoint()`'s Alt+s / Alt+v shortcuts.
     * @param {"ownStepPoints"|"ownVideoPoints"} which
     * @returns {?PropertyPanelPoints}
     */
    ensureOwnPoints(which) {
        if (this[which]) {
            return this[which]
        }
        const $actor = this.playback.frame?.$actor
        const kind = Hud.POINT_KINDS.find(k => k.which === which)
        if (!$actor?.length || $actor.prop("tagName") !== kind.tag) {
            return null
        }
        const $rows = this.propertyPanel.input_ancestored(kind.p, $actor)
        // Attach the rows into the (hidden) panel DOM, even though the rest of the panel is never
        // built: a property's undo callback re-locates its <input> with a document-wide `[name=…]`
        // selector (PropertyPanel._field()), which only finds elements actually in the document –
        // a detached <input> would silently desync from `pl.changes.undo()`.
        $rows.appendTo(this.$hud_properties)
        const $input = this._ownedInput($rows, kind.p)
        this[which] = $input ? new this.propertyPanel.points(this.playback, $input, kind.videoStep) : null
        return this[which]
    }

    /**
     * Detail row for a state-2 (active) or just-added point: its own fields, on their own line
     * rather than squeezed into the pill, plus a remove button – shown only for that one point (see
     * `refresh_points_badge()`), so a plain pill stays uncluttered. A step-point carries just the
     * transition/duration of its zoom; a video point carries its whole rule set (see
     * `_videoPointFields()`). Live-updates the pill's label while typing (mirrors how dragging a
     * point live-updates its position, see `PropertyPanelPoints.enter()`) and only commits an undo
     * step on `change` (blur / spinner release / Enter) – see `PropertyPanelPoints.refresh_points()`.
     * @param {PropertyPanelPoints} panel
     * @param {PointStep} point
     * @param {JQuery} $pill
     * @param {string} attr `step-points` or `video-points` – for the input titles only.
     * @returns {JQuery}
     */
    _pointDetails(panel, point, $pill, attr) {
        const mnemonic = panel._mnemonic.bind(panel)
        // Live: only reflect the value in the point's own label, same as dragging a point live-
        // updates its position (PropertyPanelPoints.enter()) – .hud-point-label, not the plain
        // <span> refresh_points() itself targets, since that would also catch the mnemonic <span>s.
        const relabel = () => $pill.find(".hud-point-label").text(point.toString())
        // Commit: persist the whole points array to the <input> and register one undo step.
        const commit = () => panel.refresh_points()
        // A click anywhere on a pill activates it – these controls are not the pill.
        const stop = (/** @type {JQuery.Event} */ e) => e.stopPropagation()
        const number = (/** @type {*} */ value, /** @type {Object} */ attrs) => $("<input/>",
            Object.assign({ type: "number", step: 0.1, class: "hud-point-duration", value: value ?? "" }, attrs))
            .on("click", stop)

        /** transition-duration / duration of the point's zoom, ie. `position[index]` */
        const zoomField = (/** @type {string} */ label, /** @type {string} */ key, /** @type {number} */ index, /** @type {string} */ title) => {
            const $input = number(point.position[index], {
                min: 0, title,
                placeholder: prop(index === 3 ? "step-transition-duration" : "step-duration", this.playback.frame.$actor),
            })
            $input
                .on("input", () => {
                    // A default-position point's array is empty (or shorter than 3) – holes there read as
                    // `undefined` for now (FrameZoom.set()'s own defaults apply), but `JSON.stringify` turns
                    // them into real `null`s once saved, which would break the reload (null fails the `??`
                    // fallback that `undefined` passes). Fill them with the actual identity/current position
                    // first, so the point keeps meaning "default view" after a reload too.
                    if (point.position.length < 3) {
                        point.position = panel.zoom.get(panel.$actor)
                    }
                    point.position[index] = $input.val() === "" ? undefined : Number($input.val())
                    relabel()
                })
                .on("change", commit)
            return $("<label/>", { class: "hud-point-duration-label", title }).append(mnemonic(label, key, $input), $input)
        }
        const $remove = $("<button/>", { type: "button", "class": "hud-point-remove", text: "✕", title: "Remove this point" })
            .on("click", e => {
                e.stopPropagation()
                if (panel.activePoint === point) {
                    panel.activePoint = null
                }
                if (panel.justAddedPoint === point) {
                    panel.justAddedPoint = null
                }
                point.remove(panel)
                this.refresh_points_badge()
            })
        if (point.videoStep) {
            return $("<div/>", { "class": "hud-point-details hud-video-point" }).append(
                ...this._videoPointFields(panel, point, { number, mnemonic, relabel, commit, stop }),
                // A video point's `duration` would mean nothing – it is not a step that ends, the video
                // itself decides when the next point comes. Only the zoom's transition applies.
                zoomField("Transition", "i", 3, `sli-${attr}: how long the zoom to this point takes (s)`),
                $remove)
        }
        return $("<div/>", { "class": "hud-point-details" }).append(
            zoomField("Transition", "i", 3, `sli-${attr}: transition-duration of this point (s)`),
            zoomField("Duration", "u", 4, `sli-${attr}: duration of this point (s)`),
            $remove)
    }

    /**
     * The video-point half of `_pointDetails()`: the rule set (`[startTime, "goto:…", "rate:…",
     * "pause", "mute"]`) that a plain position cannot express. Edited here, in place, rather than in
     * a dialog over the video – the point describes one exact moment, so the moment has to stay
     * visible while its rules are tuned (`PropertyPanelPoints._activate()` pauses the video and parks
     * it there; the zoom is taken live from whatever the user pans/zooms the video to meanwhile).
     * The Alt+v dialog is left with the one question that only a *new* point can be asked – whether
     * the marked time starts a point or finishes the cut before it.
     *
     * Only the fields whose word holds a still-unused letter get a mnemonic – most of the alphabet is
     * taken by the global Alt hotkeys (see operation.js), and a duplicate accesskey silently wins over one.
     * @param {PropertyPanelPoints} panel
     * @param {PointStep} point
     * @param {{number: function(*, Object=): JQuery, mnemonic: function(string, string, JQuery): JQuery,
     *   relabel: function(): void, commit: function(): void, stop: function(JQuery.Event): void}} tools
     * @returns {JQuery[]}
     */
    _videoPointFields(panel, point, { number, mnemonic, relabel, commit, stop }) {
        const video = /** @type {HTMLVideoElement} */ (panel.$actor[0])
        const label = (/** @type {string} */ title, /** @type {JQuery[]} */ ...content) =>
            $("<label/>", { class: "hud-point-duration-label", title }).append(...content)

        const $time = number(point.startTime, { min: 0, step: 0.01, title: "sli-video-points: the moment this point takes effect (s)" })
            .on("input", () => {
                point.startTime = $time.val() === "" ? 0 : Number($time.val())
                relabel()
            })
            // Seek there too, so the video shows the moment the number talks about. (The seek's own
            // `timeupdate` writes the very same time back through the live sync, see PointStep.enter().)
            .on("change", () => {
                video.currentTime = Number($time.val())
                commit()
            })

        /** Checkbox + number pair for an optional numeric rule (`goto`, `rate`). */
        const rule = (/** @type {string} */ text, /** @type {?string} */ key, /** @type {string} */ name,
            /** @type {number} */ fallback, /** @type {string} */ title, /** @type {number} */ step = 0.1) => {
            const $on = $("<input/>", { type: "checkbox", checked: point[name] != null }).on("click", stop)
            const $value = number(point[name] ?? fallback, { title, step })
            const sync = () => {
                point[name] = $on.prop("checked") && $value.val() !== "" ? Number($value.val()) : undefined
                relabel()
            }
            $value.on("input", sync).on("change", () => { sync(); commit() })
            $on.on("change", () => { sync(); commit() })
            return label(title, $on, key ? mnemonic(text, key, $on) : $("<span/>", { text }), $value)
        }

        const $pause = $("<input/>", { type: "checkbox", checked: !!point.pause })
            .on("click", stop)
            .on("change", () => {
                point.pause = $pause.prop("checked") || undefined
                relabel()
                commit()
            })
        const $sound = $("<select/>", { class: "hud-point-sound", title: "sli-video-points: mute/unmute the video from here on" })
            .append(
                $("<option/>", { value: "", text: "🔊 keep" }),
                $("<option/>", { value: "mute", text: "🔇 mute" }),
                $("<option/>", { value: "unmute", text: "🔊 unmute" }))
            .val(point.mute ? "mute" : point.unmute ? "unmute" : "")
            .on("click", stop)
            .on("change", () => {
                point.mute = $sound.val() === "mute"
                point.unmute = $sound.val() === "unmute"
                relabel()
                commit()
            })

        return [
            label("sli-video-points: the moment this point takes effect (s)", $("<span/>", { text: "⏱" }), $time),
            rule(" jump to ", "j", "goto", null, "sli-video-points: jump to this time when the point is reached (s)", 0.01),
            rule(" rate ×", null, "rate", video.playbackRate, "sli-video-points: playback rate from here on"),
            label("sli-video-points: pause the video here", $pause, mnemonic(" pause", "u", $pause)),
            $sound,
        ]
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
        this.getThumbnail(frame).find(".tag").html(value)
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
        this.previewCache.clear() // media/structure may have changed – drop memoized previews
        this._grid_failed.clear()
        this._updateGridRetryBadge()
        this.reset_thumbnails()
        this.$hud_properties.html("")
        this.ownStepPoints = null
        this.ownVideoPoints = null
        this.reset_grid()
    }

    reset_thumbnails() {
        this.$hud_thumbnails.html("")
    }

    reset_grid() {
        const pos = this.grid.isDisplayed ? this.grid.getScrollAnchor() : null

        this.grid.isDisplayed = false
        this.$hud_grid.html("")
        if (this.grid_visible) {
            this.display_grid()
            if (pos) {
                this.grid.scrollToAnchor(pos)
            }
        }
    }

    /**
     * `input_ancestored()` returns one <input> row per ancestor level (actor first, then its
     * parents) for a property that can be set at any of them (ex: `sli-step-points` set on the
     * <article> instead of the <img> itself, see docs/images.md). Pick the row whose own element
     * actually carries the attribute – not just the actor's (often empty) row – so
     * `ownStepPoints`/`ownVideoPoints` end up pointed at the points that are really in effect.
     * Falls back to the actor's own row when nothing carries the attribute yet (ex: no points added).
     * @param {JQuery} $rows Rows as returned by `pp.input_ancestored()`
     * @param {string} p Property name (ex: 'step-points')
     * @returns {?HTMLElement}
     */
    _ownedInput($rows, p) {
        const $inputs = $rows.find("input")
        return $inputs.filter((_, el) => $(el).data("target")?.hasAttribute(`sli-${p}`)).get(0) ?? $inputs.get(0) ?? null
    }

    /**
     * Properties pane. Builds the raw rows (unchanged generation logic – input_ancestored/input/
     * textarea, undo wiring and all) bucketed by theme, then hands them to _renderPropertyPanel()
     * which lays them out as level tabs (Frame/Section/Main) with collapsible groups + a filter box.
    */
    async properties() {
        await this.fetch_help()
        const pp = this.propertyPanel
        const frame = this.playback.frame
        const $frame = frame.$frame
        const $actor = frame.$actor

        this.ownStepPoints = null
        this.ownVideoPoints = null

        /** @type {Record<string, HTMLElement[]>} theme name -> row <div>s, mixed ancestor levels (split by data-el-tag in _renderPropertyPanel) */
        const groups = { "Notes": [], "Transform": [], "Video": [], "Timing": [] }

        // rotate/step-points/video-points/playback-rate/video can ALSO be set on the frame's own
        // <article> (applying to every media element inside it, per docs/images.md), duplicating the
        // actor's own row for a case that's only ever relevant with more than one image/video per
        // frame – which is rare. Hide that duplicate by default (a "+ …" link in the group reveals it)
        // unless it's already carrying a value or there's actually more than one actor to justify it.
        const hasMultipleActors = $frame.find("video, img").length > 1
        const markFrameRowHideable = (/** @type {HTMLElement[]} */ rows, /** @type {string} */ p) => {
            if (hasMultipleActors || $frame.attr(`sli-${p}`) !== undefined) {
                return
            }
            const articleRow = rows.find(row => row.getAttribute("data-el-tag") === "ARTICLE")
            if (articleRow) {
                articleRow.classList.add("frame-override")
                articleRow.hidden = true
            }
        }

        // Presenter's notes. Unlike everything else here they live in an HTML comment, not in an
        // sli-* attribute, hence the custom writer instead of `input_ancestored`. First, because
        // it is the field one actually writes in – the rest are values one occasionally tweaks.
        groups.Notes.push(...pp.textarea("notes", $frame, frame.get_notes_raw(),
            "Shown in the auxiliary window (Alt+W)",
            v => {
                frame.set_notes(v || "")
                this.playback.refresh_aux()
            },
            "Presenter's notes for this frame, shown in the auxiliary window (Alt+W). Markdown supported.").get())

        // element properties
        if ($actor.length) {
            // handle media properties
            const rotateRows = pp.input_ancestored("rotate", $actor).get()
            markFrameRowHideable(rotateRows, "rotate")
            groups.Transform.push(...rotateRows)

            if ($actor.prop("tagName") === "IMG") {
                // step-points property
                const $rows = pp.input_ancestored("step-points", $actor)
                const $stepInput = this._ownedInput($rows, "step-points")
                this.ownStepPoints = $stepInput ? new pp.points(this.playback, $stepInput, false) : null
                const stepPointRows = $rows.get()
                markFrameRowHideable(stepPointRows, "step-points")
                groups.Transform.push(...stepPointRows)
            } else if ($actor.prop("tagName") === "VIDEO") {
                // playback-rate property
                const rateRows = pp.input_ancestored("playback-rate", $actor, "number").get()
                markFrameRowHideable(rateRows, "playback-rate")
                groups.Video.push(...rateRows)

                // video-cut property
                const cut = frame.getVideoCut($actor)
                const original = [cut.start, cut.stop].filter(v => v !== undefined).join(",") || undefined
                groups.Video.push(...pp.input("video-cut", $actor, "", original, "text", "START[,STOP]", val => {
                    const [start, stop] = val ? val.split(",").map(v => v === "" ? undefined : Number(v)) : [undefined, undefined]
                    if (!frame.setVideoCut($actor, start, stop)) {
                        this.info("Not implemented changing this syntax of video URL")
                    }
                }).get())

                // video-points property
                const $vrows = pp.input_ancestored("video-points", $actor)
                const $videoInput = this._ownedInput($vrows, "video-points")
                this.ownVideoPoints = $videoInput ? new pp.points(this.playback, $videoInput, true) : null
                const videoPointRows = $vrows.get()
                markFrameRowHideable(videoPointRows, "video-points")
                groups.Transform.push(...videoPointRows)

                // video property
                // The `video` attribute can be derived also from the real HTML attributes which is not here implemented to bear.
                const videoRows = pp.input_ancestored("video", $actor).get()
                markFrameRowHideable(videoRows, "video")
                groups.Video.push(...videoRows)
            }
        }

        // frame properties
        // XX step-li might be checkbox, some of them can go to any element, not just its frame
        const timingProps = ["duration", "transition-duration", "step-li", "step-duration", "step-class", "step-shown", "step-transition-duration"]
        for (const p of timingProps) {
            groups.Timing.push(...pp.input_ancestored(p, $frame).get())
        }
        // XX sli-step could be implemented for any focused element

        this._renderPropertyPanel(groups)
    }

    /**
     * Lay the collected property rows out as level tabs (Frame/Section/Main, each only rendered
     * when it actually has rows) with collapsible thematic <details> groups inside, plus a name
     * filter that reveals matching rows across every tab regardless of collapsed state.
     * @param {Record<string, HTMLElement[]>} groups theme name -> row <div>s (mixed ancestor levels)
     */
    _renderPropertyPanel(groups) {
        const LEVEL_TAGS = { Frame: ["IMG", "VIDEO", "ARTICLE"], Section: ["SECTION"], Main: ["MAIN"] }
        // Section/Main tabs hold exactly one ancestor level each, so a row's "(section)"/"(main)"
        // qualifier (see property_panel.js's _field()) is redundant with the tab it's already sitting
        // in – only the Frame tab actually mixes two levels (the actor itself vs. its <article>) and
        // needs to keep the qualifier to tell those apart.
        const REDUNDANT_QUALIFIER = { Section: "(section)", Main: "(main)" }
        const $props = this.$hud_properties.empty()
        const $filter = $("<input/>", { type: "search", placeholder: "🔍 Filter properties…", "class": "prop-filter" })
        const $tabs = $("<div/>", { "class": "prop-tabs" })
        /** @type {Record<string, JQuery>} level name -> its tab-content container (only populated levels) */
        const $levels = {}

        const activate = level => {
            this._activePropLevel = level
            $tabs.children().each((_, btn) => { $(btn).toggleClass("active", $(btn).text() === level) })
            Object.entries($levels).forEach(([l, $el]) => $el.toggleClass("active", l === level))
        }

        for (const [level, tags] of Object.entries(LEVEL_TAGS)) {
            const $level = $("<div/>", { "class": "prop-tab-content" })
            for (const [theme, rows] of Object.entries(groups)) {
                const own = rows.filter(row => tags.includes(row.getAttribute("data-el-tag")))
                if (!own.length) {
                    continue
                }
                if (REDUNDANT_QUALIFIER[level]) {
                    own.forEach(row => {
                        const $label = $(row).children("label")
                        $label.text($label.text().replace(` ${REDUNDANT_QUALIFIER[level]}`, ""))
                    })
                }
                const $details = $("<details/>", { "class": "prop-group" })
                    .prop("open", this._openPropGroups.has(theme))
                    .on("toggle", e => {
                        this._openPropGroups[$(e.target).prop("open") ? "add" : "delete"](theme)
                    })
                    .append($("<summary/>", { text: theme }))
                    .append(own)
                    .appendTo($level)

                // rows hidden by markFrameRowHideable() (hud.js's properties()) – reveal them on demand
                const hiddenOverrides = own.filter(row => row.hidden)
                if (hiddenOverrides.length) {
                    $("<a/>", { "class": "reveal-frame-override", "href": "#", "text": "+ set for the whole frame too" })
                        .on("click", e => {
                            e.preventDefault()
                            hiddenOverrides.forEach(row => { row.hidden = false })
                            $(e.currentTarget).remove()
                        })
                        .appendTo($details)
                }
            }
            if (!$level.children().length) {
                continue // ex: no <section> ancestor between the frame and <main> – skip that tab entirely
            }
            $levels[level] = $level
            $("<button/>", { type: "button", text: level }).on("click", () => activate(level)).appendTo($tabs)
        }

        if (!$levels[this._activePropLevel]) {
            this._activePropLevel = Object.keys($levels)[0]
        }

        $filter.on("input", () => {
            const q = String($filter.val()).trim().toLowerCase()
            $props.toggleClass("searching", Boolean(q))
            $props.find(".prop-group").each((_, det) => {
                const $det = $(det)
                let anyVisible = false
                $det.children("[data-property]").each((_, row) => {
                    const $row = $(row)
                    const match = !q || $row.attr("data-property").toLowerCase().includes(q) || $row.find("label").text().toLowerCase().includes(q)
                    if (match && row.hidden) {
                        // surfaced by a search hit – permanently reveal, same as the "+ set for the
                        // whole frame too" link (a plain $row.toggle() can't override [hidden] alone)
                        row.hidden = false
                    }
                    $row.toggle(match)
                    anyVisible ||= match
                })
                $det.toggle(anyVisible)
                if (q) {
                    $det.prop("open", true)
                }
            })
        })

        $props.append($("<p/>", { "class": "prop-hint", "text": "Properties panel (Alt+P)" }), $filter, $tabs, ...Object.values($levels))
        activate(this._activePropLevel)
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

    /**
     * Reveal the docs for a property inline, right under its row in the Properties panel.
     * Since the panel became a tabbed, scrollable pane, a transient HUD notification was both
     * easy to miss and liable to cover the very field one was reading about; the help now stays
     * open next to the field until clicked away.
     * @param {string} property ex: 'duration'
     * @param {HTMLElement} row The property row (the <div data-property> wrapping label + field).
     */
    async toggle_property_help(property, row) {
        const $row = $(row)
        if ($row.children(".prop-help").remove().length) {
            return // it was open – the click closed it
        }
        await this.fetch_help()
        $("<div/>", { "class": "prop-help", html: this.get_help(property, false, false) }).appendTo($row)
    }
}