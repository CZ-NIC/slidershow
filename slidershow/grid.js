/**
 * Grid overview. See thumbnails in a grid. Grid is part of the HUD.
 */
class GridController {
    /**
     * Chronological comparator of two frames by their `sli-datetime`. A frame without one goes last
     * either way; a tie keeps the current order.
     * @param {Frame} frame1
     * @param {Frame} frame2
     * @param {boolean} descending newest first
     * @returns {number}
     */
    static compareDatetime(frame1, frame2, descending = false) {
        const key = (/** @type {Frame} */ frame) => frame.$actor?.length ? normalizeDatetime(prop("datetime", frame.$actor)) : ""
        const [a, b] = [key(frame1), key(frame2)]
        if (!a || !b) {
            return (a ? 0 : 1) - (b ? 0 : 1)
        }
        return (a < b ? -1 : a > b ? 1 : 0) * (descending ? -1 : 1)
    }

    /**
     * @param {Playback} playback
     * @param {Hud} hud
     * @param {JQuery<HTMLElement>} $container hud.$hud_grid
     */
    constructor(playback, hud, $container) {
        this.pl = playback
        this.hud = hud
        this.$container = $container

        this.$framesSections = $()
        this.columns = 0
        /** @type {?string} Tile shape the presenter picked from GRID_TILE_SHAPES, or null to let
         * detectTileShape() decide. Session-only: it travels in the URL hash (session.js "grid-tile"),
         * deliberately NOT in the document – opening someone else's presentation must never rewrite it.
         * NOTE If authors ever want to ship a preferred grid look with an exported file, an
         * `sli-grid-tile` on <main> would slot in here as the default underneath the autodetection. */
        this.tile_shape = null
        /** @type {string} One of GRID_TILE_LABELS – what the tile's caption shows. Session-only, like
         * tile_shape; unlike it, there is nothing to autodetect, captions are simply off until asked for. */
        this.tile_labels = "off"
        /** @type {string} One of GRID_TILE_FITS. "contain" shows each photo whole instead of cropping it to
         * the tile – a momentary aid when checking composition, not a look to browse in (every tile then
         * sits in its own letterbox and the wall of photos goes ragged). */
        this.tile_fit = "cover"
        /** @type {Set<HTMLElement>} <section> elements currently collapsed (their frames – and any nested
         * subsections – hidden in the grid, showing just the ribbon). Ephemeral UI state, like `selection`:
         * not part of the presentation, never exported nor persisted. Keyed by the real document element
         * (stable across a grid reset), not by the ribbon (which gets torn down and rebuilt on one). */
        this.collapsedSections = new Set()

        /** @type {?number} Frame index of the first tile at/below the scroll position – the centre the
         * thumbnail loader ranks its queue around while the grid is open (Playback.loading_center_index).
         * Refreshed, throttled, from the scroll handler; null until the first load(). */
        this.viewportIndex = null
        this._viewportIndexAt = 0
        /** @type {?number} Pending re-check of the paging gate (see _pageOnScroll) – set only while
         * paging is deliberately held back, so the grid resumes even if the presenter stopped scrolling. */
        this._pageRetry = null

        // The presenter's column count outlives the presentation it was set on – it is a preference about
        // how dense *they* like the overview, not about this file (which is why it is not in the hash).
        const stored = Number(pref_get("sli:grid-columns"))
        if (stored >= 1 && stored <= GRID_COLUMNS_MAX) {
            GRID_COLUMNS = stored
        }
        this.preload_radius = 0
        this.page_size = 0

        /** First displayed index from this.$framesSections */
        this.loadedFrom = 0
        /** Last displayed index from this.$framesSections */
        this.loadedUpTo = 0
        /** Index from this.$framesSections -> which column it should be placed in.
         * (Having in mind variable thumbnail-column count and sections.)
         */
        this.colMap = []
        this.isDisplayed = false

        /** @type {Set<number>} Selected frame indices (into pl.$articles). Ephemeral UI state, purely a
         * grid-overview convenience – it is NOT part of the presentation and is never exported nor persisted. */
        this.selection = new Set()
        /** @type {?number} Anchor frame index for Shift-range extension (the fixed end of the range). */
        this.anchor = null
        /** @type {Set<number>} What a Shift-range adds to (see extendTo): a snapshot of the selection taken
         * whenever the anchor is set – a plain arrow / PageUp/Down, Space / Ctrl+click, a paste. So Shift-picks
         * made from different anchors add up (a plain arrow keeps the selection), and shrinking a range never
         * deselects what was picked before it. A plain click, Escape, Ctrl+A and clearSelection empty it. */
        this.selectionBase = new Set()
        /** @type {?{html: string[], cut: boolean, frames: Frame[], section?: JQuery, sectionHtml?: string}}
         * Copy/cut clipboard. `html` are the sanitized frames a copy-paste clones; `frames` the live originals a
         * cut-paste moves (and the ones painted with the `cut`/`copied` class). `section` is set by a whole-section
         * cut/copy (cutSection/copySection, Ctrl+X/C on a pinned ribbon): the paste then moves that <section>, or
         * for a copy clones `sectionHtml` (`frames` are just its frames, marked meanwhile). */
        this.clipboard = null
        /** @type {?JQuery} A section/main ribbon clicked (or arrow-key-navigated onto) to pin the paste
         * destination – lets Ctrl+V target an empty section, which has no frame of its own to act as the
         * usual cursor-frame anchor. While set, it also doubles as the keyboard cursor's position (see
         * _currentPos) so Up/Down/PageUp/PageDown keep working from the ribbon instead of getting stuck.
         * Cleared by any cursor move onto a frame. */
        this.pasteTarget = null
        /** @type {?number} The column Up/Down/PageUp/PageDown last aimed for – kept across calls (even
         * across a landing on a shorter row, or on an empty-section ribbon with no column of its own) so
         * repeated vertical moves stay in the same visual column instead of drifting to whatever the
         * previous (possibly clamped) row happened to land on. Reset on any non-vertical cursor move. */
        this.preferredCol = null
    }

    /** Pin `$section` (a <section> or <main>, via its section-controller ribbon) as the next paste's
     * destination – the frames get prepended into it. Click the same ribbon again to unpin. */
    togglePasteTarget($section) {
        this.pasteTarget = this.pasteTarget?.is($section) ? null : $section
        this._syncSelectionClass()
    }

    /**
     * @param {HTMLElement} el
     * @returns {boolean} Whether `el` should be part of the (possibly tag-filtered) grid. The shared
     * tag_filter lives on Playback – it also affects normal (non-grid) navigation, see Playback.set_tag_filter.
     */
    _matchesFilter(el) {
        if (!$(el).is(FRAME_SELECTOR)) {
            return true // a section/main header – headers are never filtered out
        }
        return this.pl.frame_matches_filter($(el).data("frame"))
    }

    changeColumnsCount(step = 1) {
        // Clamped: a step down to 0 would make every `calc(100% / var(--columns))` divide by zero and take
        // the whole overview with it, and there is no point in tiles too small to recognize anything on.
        GRID_COLUMNS = Math.min(GRID_COLUMNS_MAX, Math.max(1, GRID_COLUMNS + step))
        pref_set("sli:grid-columns", GRID_COLUMNS)
        this.$container.css("--columns", GRID_COLUMNS)
        this.hud.reset_grid()
    }

    /** The shape tiles are actually drawn in – the presenter's pick, or the autodetected one. */
    get tileShape() {
        return this.tile_shape || this.detectTileShape()
    }

    /**
     * Photos want a photo-shaped tile; authored slides want to look like what the audience will see, or
     * you cannot tell one slide from another in the overview. Decided from the DOM alone, so no media has
     * to be loaded first: a frame holding nothing but its <img>/<video> is a photo (see is_media_only),
     * anything carrying a layout of its own is a slide.
     * @returns {string} One of GRID_TILE_SHAPES.
     */
    detectTileShape() {
        const $frames = this.pl.$articles
        if (!$frames.length) {
            return "4:3"
        }
        const photos = $frames.filter((_, el) => is_media_only($(el))).length
        // Two thirds, not a bare majority – a deck of photos opened with a title slide or two in front of
        // it is still a photo album, and should not be dragged into the slide-shaped look by them.
        return photos / $frames.length >= 2 / 3 ? "4:3" : "screen"
    }

    /** Adopt `shape` (anything not in GRID_TILE_SHAPES falls back to the autodetection). */
    setTileShape(shape) {
        this.tile_shape = GRID_TILE_SHAPES.includes(shape) ? shape : null
        this.applyTileView()
    }

    /** Paint the whole tile view onto the container; the tiles themselves are styled from these attributes
     * in CSS, so switching any of the three needs no re-render of the grid's contents. */
    applyTileView() {
        this.$container.attr({
            "data-tile": this.tileShape,
            "data-labels": this.tile_labels,
            "data-fit": this.tile_fit,
        })
    }

    /** Adopt `labels` (anything not in GRID_TILE_LABELS turns captions off). */
    setTileLabels(labels) {
        this.tile_labels = GRID_TILE_LABELS.includes(labels) ? labels : "off"
        this.applyTileView()
    }

    /** Step to the next caption mode: nothing → file name → file name and date. */
    cycleTileLabels() {
        const next = (GRID_TILE_LABELS.indexOf(this.tile_labels) + 1) % GRID_TILE_LABELS.length
        this.setTileLabels(GRID_TILE_LABELS[next])
        this.hud.info(`Tile captions: ${this.tile_labels}`)
        this.pl.session.store()
    }

    /** Adopt `fit` (anything not in GRID_TILE_FITS crops to fill). */
    setTileFit(fit) {
        this.tile_fit = GRID_TILE_FITS.includes(fit) ? fit : "cover"
        this.applyTileView()
    }

    /** Flip between cropping a photo to its tile and showing it whole. */
    toggleTileFit() {
        this.setTileFit(this.tile_fit === "cover" ? "contain" : "cover")
        this.hud.info(this.tile_fit === "contain" ? "Showing whole frames" : "Cropping frames to the tile")
        this.pl.session.store()
    }

    /** Step to the next shape in GRID_TILE_SHAPES, starting from whatever is on screen now (so the first
     * press moves off the autodetected shape rather than jumping to the head of the list). */
    cycleTileShape() {
        const next = (GRID_TILE_SHAPES.indexOf(this.tileShape) + 1) % GRID_TILE_SHAPES.length
        this.setTileShape(GRID_TILE_SHAPES[next])
        this.hud.info(`Tile shape: ${this.tile_shape}`)
        this.pl.session.store()
    }

    /** Collapse or expand `section`'s ribbon – hides (or reveals) its frames and any nested subsections in
     * the grid, leaving just the ribbon. @param {HTMLElement} section @param {boolean} collapsed */
    setSectionCollapsed(section, collapsed) {
        if (collapsed) {
            this.collapsedSections.add(section)
        } else {
            this.collapsedSections.delete(section)
        }
        this._refreshRibbonExpandedAttrs()
        this._refreshCollapsedVisibility()
        if (!collapsed) {
            this._ensureSectionLoaded(section)
        }
    }

    /**
     * After un-collapsing `section` (setSectionCollapsed/expandAllUnder), make sure its own frames are
     * actually loaded and scrolled into view. Merely un-hiding them (via _refreshCollapsedVisibility) does
     * nothing when the section sits far from wherever the grid's lazy-loaded window last was – it never had
     * any frame-preview rendered there to un-hide in the first place, which read as "expand does nothing".
     * _ensureLoaded jumps the window to a new position outside the current one just fine: the very next
     * _discardFarItems it runs prunes the old (now far-away) island and the surviving children alone decide
     * the new loadedFrom/loadedUpTo, so nothing needs to be loaded across the gap in between.
     * @param {HTMLElement} section
     */
    _ensureSectionLoaded(section) {
        const $frames = $(section).find(FRAME_TAGS)
        if (!$frames.length) return
        const pos = this.$framesSections.index($frames.first()[0])
        if (pos === -1) return
        this._ensureLoaded(pos)
        this._scrollToSection($(section))
    }

    /** @param {HTMLElement} section */
    toggleSectionCollapse(section) {
        this.setSectionCollapsed(section, !this.collapsedSections.has(section))
    }

    /** @returns {JQuery} The section the keyboard cursor is currently AT – the pinned ribbon (see
     * pasteTarget/_currentPos) while one is pinned, otherwise the section the actual current frame lives
     * in. Arrow-navigating onto a ribbon (an empty or collapsed section, nothing else to land on – see
     * getFrameIndexInNextRow) pins it without moving the real current frame, so Alt+O/Alt+Shift+O – and
     * the "current-section" ribbon highlight, see _syncSelectionClass – must follow the same precedence
     * or they'd keep acting on/marking wherever the frame happens to be instead of the section the cursor
     * is visibly sitting on. */
    _currentSection() {
        const $ref = this.pasteTarget ?? this.pl.frame.$frame
        return $ref.closest("section")
    }

    /** Collapse/expand the section the keyboard cursor is currently at (<kbd>Alt+O</kbd>). Collapsing the
     * section of the cursor frame pins its ribbon, so that the cursor does not stay on a hidden frame. */
    toggleCurrentSectionCollapse() {
        const $section = this._currentSection()
        if (!$section.length) {
            this.hud.info("The frame is not in any section")
            return
        }
        this.toggleSectionCollapse($section[0])
        if (!this.pasteTarget && this.collapsedSections.has($section[0])) {
            this.pasteTarget = $section
            this._syncSelectionClass()
        }
    }

    /** Collapse/expand the section the keyboard cursor is currently at AND every subsection nested under
     * it, recursively (<kbd>Alt+Shift+O</kbd>) – the keyboard equivalent of the ribbon's "collapse all"/
     * "expand all" menu. */
    toggleCurrentSectionCollapseAll() {
        const $section = this._currentSection()
        if (!$section.length) {
            this.hud.info("The frame is not in any section")
            return
        }
        this.collapsedSections.has($section[0]) ? this.expandAllUnder($section) : this.collapseAllUnder($section)
    }

    /** Collapse `$section` itself (when it is a <section> – <main> has no ribbon of its own to collapse)
     * and every subsection nested under it, recursively – hides all their frames in the grid at once.
     * @param {JQuery} $section */
    collapseAllUnder($section) {
        $section.find("section").addBack("section").each((_, el) => { this.collapsedSections.add(el) })
        this._refreshRibbonExpandedAttrs()
        this._refreshCollapsedVisibility()
    }

    /** Undo collapseAllUnder() – expand `$section` itself and every subsection nested under it back open.
     * Also the fix for "collapse all" from the presentation menu, then "expand all" from one specific
     * subsection's own menu doing nothing: that subsection was itself among the collapsed ones (its
     * ancestor's collapse-all reaches everything nested under it, itself included), and expanding only
     * ITS children back open left it still collapsed, still hiding its own frames.
     * @param {JQuery} $section */
    expandAllUnder($section) {
        $section.find("section").addBack("section").each((_, el) => { this.collapsedSections.delete(el) })
        this._refreshRibbonExpandedAttrs()
        this._refreshCollapsedVisibility()
        if ($section[0]?.tagName === "SECTION") {
            this._ensureSectionLoaded($section[0])
        }
    }

    /** @param {HTMLElement} el A frame (<article>) or a section/main element.
     * @returns {boolean} Whether `el` sits inside a collapsed section – checking STRICT ancestors only, so
     * a section's own ribbon is never hidden by its own collapse, only by an ancestor's. */
    _isHidden(el) {
        let parent = el.parentElement
        while (parent) {
            if (parent.tagName === "SECTION" && this.collapsedSections.has(parent)) return true
            if (parent.tagName === "MAIN") break
            parent = parent.parentElement
        }
        return false
    }

    /** Whether `el` is off-screen for navigation purposes – either collapsed (see `_isHidden`) or, in
     * tag_hidden_mode "hide", a tag-hidden frame (removed from the grid the same way, see .grid-tag-hidden
     * in style.css). Used by arrow-key navigation so it never lands on a frame the grid doesn't show.
     * @param {HTMLElement} el
     * @returns {boolean}
     */
    _isNavHidden(el) {
        return this._isHidden(el) || (this.pl.tag_hidden_mode === "hide" && this._isTagHidden(el))
    }

    /** Sync every currently-rendered ribbon's data-expanded to match this.collapsedSections. */
    _refreshRibbonExpandedAttrs() {
        this.$container.children("section-controller").each((_, el) => {
            const section = $(el).data("section")
            if (section?.tagName === "SECTION") {
                $(el).attr("data-expanded", String(!this.collapsedSections.has(section)))
            }
        })
    }

    /** Re-derive the .grid-collapsed class on every currently-rendered child from this.collapsedSections –
     * called after a bulk collapse/expand. New children streaming in through the scroll window pick up the
     * current state on their own (see _addToGrid). Also rebuilds colMap/rowOf (see _buildColMap) so arrow-key
     * navigation keeps matching what's actually visible instead of stepping through newly hidden/revealed
     * frames as if nothing had changed. */
    _refreshCollapsedVisibility() {
        this.$container.children().each((_, el) => {
            const $el = $(el)
            const src = $el.data("section") ?? this.$framesSections[$el.data("fsIndex")]
            $el.toggleClass("grid-collapsed", src ? this._isHidden(src) : false)
        })
        this.colMap = this._buildColMap()
    }

    /** Whether `frameOrSection` (a frame <article>, or a section/main ribbon – always false for those, a
     * ribbon is never itself hidden by the tag-hiding feature) carries a hidden tag.
     * @param {HTMLElement} frameOrSection
     * @returns {boolean}
     */
    _isTagHidden(frameOrSection) {
        if (!$(frameOrSection).is(FRAME_SELECTOR)) {
            return false
        }
        return this.pl.frame_is_tag_hidden($(frameOrSection).data("frame"))
    }

    /** Re-derive .grid-tag-hidden/.grid-tag-dimmed on just `frame`'s own rendered tile – called from
     * Hud.tag() (every tag write), so toggling a hidden tag on/off while the grid is open updates that
     * tile right away instead of staying stuck at whatever it looked like when it was first rendered.
     * A dialog/mode-wide change instead goes through Hud.reset_grid() (it also needs to refresh the grid
     * ribbons' "N hidden" counts, which this single-tile update does not touch).
     * @param {Frame} frame
     */
    refreshTileHiddenClass(frame) {
        const mode = this.pl.tag_hidden_mode
        const hidden = this.pl.frame_is_tag_hidden(frame)
        const $tile = this.hud.getThumbnail(frame, this.$container)
        $tile.toggleClass("grid-tag-hidden", mode === "hide" && hidden)
        $tile.toggleClass("grid-tag-dimmed", (mode === "dim" || mode === "lock") && hidden)
    }

    /**
     * Re-derive the "🏷 tag (N), …" text (`_tagCountsLabel`) on every ribbon `frame` sits inside – its
     * own section, every ancestor subsection, and the main Presentation ribbon – called from Hud.tag()
     * (every tag write) so toggling a tag while the grid is open updates those counts right away instead
     * of waiting for the next full grid rebuild. Cheap: touches only the handful of ribbons on frame's
     * own ancestor chain, and only re-reads tags for the frames inside each of those (not every tile in
     * the grid) – the same cost `_assureMain`/`_assureSection` already pay once per ribbon at build time.
     * @param {Frame} frame
     */
    refreshTagCounts(frame) {
        const $scopes = frame.$frame.parents("section").add($main)
        $scopes.each((_, scope) => {
            const $ribbon = this.$container.children("section-controller")
                .filter((_, el) => $(el).data("section") === scope)
            const $title = $ribbon.find(".section-title")
            const $existing = $title.find(".section-title-tags")
            const label = this._tagCountsLabel($(scope))
            if ($existing.length) {
                label ? $existing.replaceWith(label) : $existing.remove()
            } else if (label) {
                $title.find(".section-title-counts").after(label)
            }
        })
    }

    /**
     * Initial load around current frame, bind scroll handler
     * @param {boolean} scrollToCurrent
     * @param {?{frameIndex: number, range?: number[]}} anchor Centre the loaded window on this tile instead of the
     *  current frame; `range` is the [from, to) window to rebuild as it was (plus the item count it was taken from), when the anchor lies within it.
    */
    load(scrollToCurrent = false, anchor = null) {
        this.$framesSections = $(FRAME_SECTION_SELECTOR).filter((_, el) => this._matchesFilter(el))
        this.columns = GRID_COLUMNS
        this.$container.css("--columns", GRID_COLUMNS) // keep the CSS var in sync (esp. on the very first load)
        this.applyTileView() // the autodetection depends on the frames, so re-decide on every load
        this.preload_radius = Math.ceil(GRID_PRELOAD_RADIUS / GRID_COLUMNS) * GRID_COLUMNS
        this.page_size = Math.ceil(GRID_PAGE_SIZE / GRID_COLUMNS) * GRID_COLUMNS
        if (this.page_size > this.preload_radius) {
            console.log("Warning, grid page size", this.page_size, "is bigger than preload radius", this.preload_radius)
        }
        this.colMap = this._buildColMap()

        // Section/main ribbons are cheap (no media) and are always built for the WHOLE presentation up
        // front, unlike the frame thumbnails below which stream in through the lazy scroll window. This is
        // what makes a sticky header for the current section available even when jumping straight into the
        // middle of a huge one (the ribbon would otherwise sit outside the preload window and never load at
        // all), and it is also why outline view – which shows only these ribbons – needs no windowing logic
        // of its own: every section is simply already there.
        this.$framesSections.each((i, el) => {
            if (["SECTION", "MAIN"].includes(el.tagName)) {
                this._addToGrid(el, false, i)
            }
        })

        let currentPos = this._currentPos()
        if (anchor) {
            const anchorEl = this.pl.$articles[anchor.frameIndex]
            const anchorPos = anchorEl ? this.$framesSections.index(anchorEl) : -1
            if (anchorPos >= 0) currentPos = anchorPos
        }
        let startFrom = this._snapToRowStart(Math.max(0, currentPos - this.preload_radius))
        let startTo = Math.min(this.$framesSections.length, currentPos + this.preload_radius)
        if (anchor?.range && currentPos >= anchor.range[0] && currentPos < anchor.range[1]) {
            startFrom = this._snapToRowStart(Math.min(anchor.range[0], currentPos))
            // a window that reached the end of the list also covers whatever got appended to it since
            const reachedEnd = anchor.range[1] >= anchor.range[2]
            startTo = reachedEnd ? this.$framesSections.length : Math.min(this.$framesSections.length, Math.max(anchor.range[1], startFrom))
        }

        this._loadBatch(startFrom, startTo - startFrom, false)
        this.viewportIndex = this.pl.index // until the first scroll, the frame we opened on is the centre

        this.hud.makeThumbnailsImportable(this.$container)
        this._bindScroll()

        if (scrollToCurrent) {
            this._scrollToCurrentFrame()
        }
        this.isDisplayed = true
        return this
    }

    /**
     * Make sure the frame-section at `pos` is loaded within thumbnails: extends the loaded
     * range in the missing direction and discards items that fell out of range.
     * @param {number} pos Index into this.$framesSections
     */
    _ensureLoaded(pos) {
        // Is this position out of the current range?
        if (pos < this.loadedFrom || pos >= this.loadedUpTo) {
            // Fetch through the missing direction
            if (pos < this.loadedFrom) {
                const from = this._snapToRowStart(Math.max(0, pos - this.preload_radius))
                const count = Math.min(pos + this.preload_radius, this.loadedFrom) - from
                this._loadBatch(from, count, true)
            } else {
                const from = this._snapToRowStart(Math.max(this.loadedUpTo, pos - this.preload_radius))
                const count = (pos + this.preload_radius) - from
                this._loadBatch(from, count, false)
            }
            this._discardFarItems(pos)
        }

        this.hud.makeThumbnailsImportable(this.$container)
    }

    /**
     *
     * @param {boolean} scrollToCurrent
     * Make sure the frame is loaded within thumbnails.
     */
    focusFrame(scrollToCurrent = false) {
        this._ensureLoaded(this._currentPos())
        if (scrollToCurrent) {
            this._scrollToCurrentFrame()
        }
    }

    /** Called once a section move (or its undo/redo) has been applied and the grid rebuilt: a pinned
     * ribbon stays pinned to the section that moved, scrolled back into view. */
    /** The selection as Frame objects – they outlive the re-indexing a section move's resetAndGo does,
     * the plain indices do not (see restoreSelectionFrames). @returns {Frame[]} */
    selectionFrames() {
        return [...this.selection].map(i => $(this.pl.$articles[i]).data("frame")).filter(Boolean)
    }

    /** Re-point the selection at `frames` (taken by selectionFrames before a re-indexing), so it keeps
     * meaning the same photos and a following digit or Delete does not hit others. @param {Frame[]} frames */
    restoreSelectionFrames(frames) {
        this.selection = new Set(frames.filter(f => f.$frame.parent().length).map(f => f.index))
        this.selectionBase = new Set(this.selection)
        this.anchor = null
    }

    afterSectionMove($section) {
        if (this.pasteTarget?.is($section)) {
            this._syncSelectionClass()
            this._scrollToSection($section)
        }
    }

    sectionMenuAction($section, role, param) {
        const pl = this.pl
        /** @type {JQuery} Frames at this section's own level – seeing through <div> wrappers, but not into
         * nested subsections (they have their own ribbon). Used for regroup/import placement. */
        const $frames = pl.section_controller.getDirectFrames($section)
        /** @type {JQuery} Current frame (does not have to be in the section) */
        const $frame = pl.frame.$frame
        const cc = pl.changes

        switch (role) {
            case "name-desc":
                order((frame1, frame2) => frame2.get_filename().localeCompare(frame1.get_filename()))
                break
            case "name-asc":
                order((frame1, frame2) => frame1.get_filename().localeCompare(frame2.get_filename()))
                break
            case "date-desc":
                order((frame1, frame2) => GridController.compareDatetime(frame1, frame2, true))
                break
            case "date-asc":
                order((frame1, frame2) => GridController.compareDatetime(frame1, frame2))
                break
            case "new-frame":
                pl.section_controller.insertNewFrame(rightPlace())
                break
            case "regroup": {
                const [criterion] = param.split(":")
                pl.section_controller.group(criterion, $frames)
                break
            }
            case "delete":
                pl.section_controller.deleteSection($section)
                break
            case "move-up":
                pl.section_controller.moveSectionStep($section, -1)
                break
            case "move-down":
                pl.section_controller.moveSectionStep($section, 1)
                break
            case "indent":
                pl.section_controller.indentSection($section)
                break
            case "outdent":
                pl.section_controller.outdentSection($section)
                break
            case "untag-all":
                pl.section_controller.untagAll($section)
                break
            case "select-frames":
                this.selectSectionFrames($section)
                break
            case "cut":
                this.cutSection($section)
                break
            case "copy":
                this.copySection($section)
                break
            case "rename":
                this.renameSection($section)
                break
            case "sort-sections":
                pl.section_controller.sortSections(param, $section)
                break
            case "flatten-subsections":
                pl.section_controller.flattenSubsections($section)
                break
            case "collapse-all":
                this.collapseAllUnder($section)
                break
            case "expand-all":
                this.expandAllUnder($section)
                break
            case "add-subsection":
                pl.section_controller.insertNewSection($section, param === "before")
                break
            case "clear-tag-filter":
                pl.set_tag_filter([])
                break
            case "import":
                $("<input/>", { type: "file" }).change(async function () {
                    const files = /** @type {HTMLInputElement} */ (this).files
                    const frames = await pl.menu.loadFiles([...files])
                    pl.section_controller.importFrames(frames, rightPlace(), false)
                    pl.hud.info(`${files.length} media imported`)
                }).trigger("click")
                break
            default:
                this.hud.info("Unknown action")
                break
        }

        /**
         *
         * @returns {JQuery} Current frame if in the section, otherwise the last frame of the current section.
         */
        function rightPlace() {
            return $frames.is($frame) ? $frame : $frames.slice(-1)
        }

        /**
         * Order frames
         * @param {frames} callback
         * @callback frames
         * @param {Frame} frame1
         * @param {Frame} frame2
         *
         */
        function order(callback) {
            // Reordering re-appends the frames, which would rip a frame out of a layout / shared-duration
            // <div> wrapper. So order only touches the section's *unwrapped* direct children; frames inside
            // wrapper divs keep their grouping untouched (known limitation, mirrored by the count helpers).
            const $orderable = $section.children(FRAME_SELECTOR)
            const $orig_frames = $orderable.map((_, e) => e)
            $orderable.sort((a, b) => callback($(a).data("frame"), $(b).data("frame")))

            cc.undoable("Sort frames",
                () => $section.append($orderable),
                () => $section.append($orig_frames),
                () => pl.resetAndGo())
        }
    }

    /** Ribbon menu roles of a section that Operation.gridInit binds to a hotkey of their own (acting on the
     * current section, see currentSectionAction) – getHotkeys() leaves them out so the palette lists each once. */
    static SECTION_KEYED_ROLES = ["select-frames"]

    /**
     * Run a section ribbon action (see sectionMenuAction) on the section the keyboard cursor is at: the pinned
     * ribbon's section if there is one (that is what Ctrl+Arrow moves too), else the one the cursor frame is
     * in. The section hotkeys and the palette's "this section" commands go through here.
     * @param {string} role
     * @param {string} [param]
     */
    currentSectionAction(role, param) {
        const $section = this.pasteTarget?.is("section") ? this.pasteTarget : this.pl.frame.$frame.closest("section")
        if (!$section.length) { // we do not support ex. ordering frames directly in main
            this.hud.info("The frame is not in any section")
            return
        }
        this.sectionMenuAction($section, role, param)
    }

    /** F2 in the grid: rename the section of the cursor (see _currentSection) – or the presentation when the
     * cursor is on the <main> ribbon or on a frame sitting loose in <main>. */
    renameCurrent() {
        this.renameSection((this.pasteTarget ?? this.pl.frame.$frame).closest("section, main"))
    }

    /**
     * Rename `$section` (a <section>, or <main> = the presentation) inline on its ribbon, as a click on its
     * name does – or in a dialog when the ribbon is not on screen (ex. inside a collapsed parent).
     * @param {JQuery} $section
     */
    renameSection($section) {
        const pl = this.pl, sc = pl.section_controller
        const isMain = $section.is("main")
        const $ribbon = this.$container.children("section-controller").filter((_, el) => $(el).data("section") === $section[0])
        if ($ribbon.is(":visible")) {
            this._scrollToSection($section)
            $ribbon.find(".section-title-name").trigger("click.rename")
            return
        }
        new $.Zebra_Dialog(isMain ? "Presentation name:" : "Section name:", {
            title: isMain ? "Rename presentation" : "Rename section",
            type: "prompt",
            default_value: isMain ? presentation_name() : sc.getSectionTitle($section),
            buttons: ["Cancel", {
                caption: "Ok",
                default_confirmation: true,
                callback: (_, name) => isMain ? pl.set_presentation_name(name) : sc.renameSection($section, name)
            }]
        })
    }

    /**
     * Parse menu templates that are appended to <section-controller> tags.
     * And make commands from them.
     *
     * @returns {MenuCommand[]}
     */
    getHotkeys() {
        /** @type {MenuCommand[]} */
        const commands = []

        /** @type {[string, (button: HTMLElement) => () => void, string][]} */
        const menus = [

            [
                this._sectionMenuTemplate,
                /**
                 * @param {HTMLElement} button
                 */
                (button) => () => this.currentSectionAction(button.dataset.role, button.dataset.param),
                "section"
            ], [
                this._menuOfMainTemplate,
                /**
                 * @param {HTMLElement} button
                 */
                (button) => () => this.sectionMenuAction($main, button.dataset.role, button.dataset.param),
                "presentation"
            ]
        ]

        for (const [template, register, navtext] of menus) {

            const $sc = $(template)

            const addCmd = (text, button) => commands.push([
                text,
                register(button),
                () => this.hud.grid_visible,
                navtext
            ])
            const scope = navtext === "section" ? "this section" : "the presentation"
            /** Searchable names: "Add subsection to the beginning of this section", "Move section up"… */
            const name = (/** @type {HTMLElement} */ btn) => {
                const text = $(btn).text().trim(), param = btn.dataset.param
                switch (btn.dataset.role) {
                    case "add-subsection": return `Add subsection to the ${param === "before" ? "beginning" : "end"} of ${scope}`
                    case "sort-sections": return `Sort subsections of ${scope} ${text}`
                    case "flatten-subsections": return `Flatten subsections of ${scope}`
                    case "collapse-all": return `Collapse all subsections of ${scope}`
                    case "expand-all": return `Expand all subsections of ${scope}`
                    case "untag-all": return `Untag all frames in ${scope}`
                    case "cut": return "Cut section"
                    case "copy": return "Copy section"
                    case "move-up": return "Move section up, before the previous one"
                    case "move-down": return "Move section down, after the next one"
                    case "indent": return "Indent section into the one above"
                    case "outdent": return "Outdent section out of its parent"
                    case "delete": return `Delete ${scope}`
                    case "import": return `Add media frame to ${scope}`
                    case "new-frame": return `Add text frame to ${scope}`
                    case "regroup": return `Regroup frames of ${scope} ${text}`
                    default: return btn.dataset.role.match(/^(name|date)-/) ? `Order frames of ${scope} ${text}` : text
                }
            }
            $sc.find("button[data-role]").each((_, btn) => {
                // a section action with a hotkey of its own (Operation.gridInit) is in the palette through it
                if (navtext !== "section" || !GridController.SECTION_KEYED_ROLES.includes(btn.dataset.role)) {
                    addCmd(name(btn), btn)
                }
            })
        }
        return commands
    }


    // Row 1 (subsection ops + container-level misc) and row 2 (own-frame ops) float side by side on the
    // title line (.section-menus, see style.css); only a narrow window wraps row 2 below. Shared by <main> and <section> alike – both can hold subsections and loose frames at once.
    // Only the row-1 tail differs: a section can be deleted, the presentation can't; only the presentation
    // shows the tag-filter.
    _subsectionMenuRow = `<span class="section-menu-row-label">subsection</span>
                            <div class="section-menu">
                                <span title="Insert a new empty subsection">add ▾</span>
                                <div class="dropdown">
                                    <button data-role='add-subsection' data-param='before' title="Insert a new empty subsection at the very beginning">to the beginning</button>
                                    <button data-role='add-subsection' data-param='after' title="Insert a new empty subsection at the very end">to the end</button>
                                </div>
                            </div>
                            <div class="section-menu">
                                <span title="Reorder the direct subsections alphabetically by name">sort ▾</span>
                                <div class="dropdown">
                                    <button data-role='sort-sections' data-param='desc' title="Sort subsections Z → A">by name ⇓</button>
                                    <button data-role='sort-sections' data-param='asc' title="Sort subsections A → Z">by name ⇑</button>
                                </div>
                            </div>
                            <button data-role='flatten-subsections' title="Remove the subsection wrappers, keeping their frames in place (opposite of delete)">flatten</button>
                            <div class="section-menu">
                                <span title="Collapse or expand every subsection here">collapse ▾</span>
                                <div class="dropdown">
                                    <button data-role='collapse-all' title="Collapse every subsection here, hiding their frames in the grid">collapse all</button>
                                    <button data-role='expand-all' title="Expand every subsection here back open">expand all</button>
                                </div>
                            </div>`

    _frameMenuRow = `<div class="section-menu-row">
                            <span class="section-menu-row-label">frames</span>
                            <div class="section-menu">
                                <span title="Insert a new frame here">add ▾</span>
                                <div class="dropdown">
                                    <button data-role='import' title="Pick a file to import as a new frame">media</button>
                                    <button data-role='new-frame' title="Insert a new blank text frame">text</button>
                                </div>
                            </div>
                            <div class="section-menu">
                                <span title="Reorder the direct frames">order ▾</span>
                                <div class="dropdown">
                                    <button data-role='name-desc' title="Sort frames Z → A by filename">by name ⇓</button>
                                    <button data-role='name-asc' title="Sort frames A → Z by filename">by name ⇑</button>
                                    <button data-role='date-desc' title="Sort frames newest → oldest">by date ⇓</button>
                                    <button data-role='date-asc' title="Sort frames oldest → newest">by date ⇑</button>
                                </div>
                            </div>
                            <div class="section-menu">
                                <span title="Split the direct frames into new subsections">regroup ▾</span>
                                <div class="dropdown">
                                    <button data-role='regroup' data-param='hours:desc' title="Group frames sharing the same hour into their own subsection, newest hour first">by hours ⇓</button>
                                    <button data-role='regroup' data-param='hours:asc' title="Group frames sharing the same hour into their own subsection, oldest hour first">by hours ⇑</button>
                                    <button data-role='regroup' data-param='days:desc' title="Group frames sharing the same day into their own subsection, newest day first">by days ⇓</button>
                                    <button data-role='regroup' data-param='days:asc' title="Group frames sharing the same day into their own subsection, oldest day first">by days ⇑</button>
                                    <button data-role='regroup' data-param='weeks:desc' title="Group frames sharing the same week into their own subsection, newest week first">by weeks ⇓</button>
                                    <button data-role='regroup' data-param='weeks:asc' title="Group frames sharing the same week into their own subsection, oldest week first">by weeks ⇑</button>
                                    <button data-role='regroup' data-param='months:desc' title="Group frames sharing the same month into their own subsection, newest month first">by months ⇓</button>
                                    <button data-role='regroup' data-param='months:asc' title="Group frames sharing the same month into their own subsection, oldest month first">by months ⇑</button>
                                    <button data-role='regroup' data-param='years:desc' title="Group frames sharing the same year into their own subsection, newest year first">by years ⇓</button>
                                    <button data-role='regroup' data-param='years:asc' title="Group frames sharing the same year into their own subsection, oldest year first">by years ⇑</button>
                                    <button data-role='regroup' data-param='tags:asc' title="Group frames by their tag into their own subsection, lowest tag number first">by tags ⇑</button>
                                    <button data-role='regroup' data-param='tags:desc' title="Group frames by their tag into their own subsection, highest tag number first">by tags ⇓</button>
                                    <button data-role='regroup' data-param='folder:asc' title="Group frames by the folder they were imported from (sli-folder) into their own subsection, A → Z">by folder ⇑</button>
                                    <button data-role='regroup' data-param='folder:desc' title="Group frames by the folder they were imported from (sli-folder) into their own subsection, Z → A">by folder ⇓</button>
                                    <button data-role='regroup' data-param='camera:asc' title="Group frames by the camera that took them (EXIF Make + Model) into their own subsection, A → Z">by camera ⇑</button>
                                    <button data-role='regroup' data-param='camera:desc' title="Group frames by the camera that took them (EXIF Make + Model) into their own subsection, Z → A">by camera ⇓</button>
                                </div>
                            </div>
                        </div>`

    _menuOfMainTemplate = `<div class="section-menus">
                        <div class="section-menu-row">
                            ${this._subsectionMenuRow}
                            <button data-role='untag-all' title="Clear every tag from all frames inside, recursively">untag all</button>
                            <div class="section-menu tag-filter-menu">
                                <span title="Show only frames carrying the checked tag(s)">filter by tag ▾</span>
                                <div class="dropdown tag-filter-dropdown"></div>
                            </div>
                        </div>
                        ${this._frameMenuRow}
                    </div>`

    _sectionMenuTemplate = `<div class="section-menus">
                        <div class="section-menu-row">
                            ${this._subsectionMenuRow}
                            <button data-role='select-frames' title="Select every frame inside, recursively – a digit then tags them all (Alt+Shift+A)">select all</button>
                            <button data-role='untag-all' title="Clear every tag from all frames inside, recursively">untag all</button>
                            <div class="section-menu">
                                <span title="Move this whole section among its siblings, or change its nesting">move ▾</span>
                                <div class="dropdown">
                                    <button data-role='move-up' data-key="Ctrl+↑" title="Move one section up, past the previous sibling section as a whole (Ctrl+Up on the pinned ribbon)">up</button>
                                    <button data-role='move-down' data-key="Ctrl+↓" title="Move one section down, past the next sibling section as a whole (Ctrl+Down on the pinned ribbon)">down</button>
                                    <button data-role='indent' title="Nest it as the last subsection of the section above">indent</button>
                                    <button data-role='outdent' title="Lift it out of its parent section, right after it">outdent</button>
                                    <button data-role='cut' data-key="Ctrl+X" title="Cut the whole section – Ctrl+V then puts it after the section of the cursor (Ctrl+X on the pinned ribbon)">cut</button>
                                    <button data-role='copy' data-key="Ctrl+C" title="Copy the whole section – Ctrl+V then puts a copy after the section of the cursor (Ctrl+C on the pinned ribbon)">copy</button>
                                </div>
                            </div>
                            <button data-role='delete' title="Delete this section AND everything inside it – all its frames and subsections (Delete on the pinned ribbon)">delete</button>
                        </div>
                        ${this._frameMenuRow}
                    </div>`

    /** <frame-preview> index in this.$framesSections – or, while a ribbon is pinned as the paste target
     * (see pasteTarget), that ribbon's own index, so the keyboard cursor can keep moving relative to it
     * instead of the real (unchanged) current frame it was pinned from. */
    _currentPos() {
        if (this.pasteTarget) {
            return this.$framesSections.index(this.pasteTarget[0])
        }
        return this.$framesSections.index(this.pl.frame.$frame)
    }


    /** @param {HTMLElement} el @returns {boolean} A frame element (article / article-map). */
    _isFrameEl(el) {
        return !!el && ["ARTICLE", "ARTICLE-MAP"].includes(el.tagName)
    }

    /** @param {HTMLElement} el @returns {boolean} A section/main ribbon with no frame anywhere inside it
     * (recursively) – the only grid positions with no frame of their own to land the cursor on. Arrow
     * navigation still needs to be able to stop here (see getFrameIndexInNextRow) so Ctrl+V has a way to
     * target a freshly inserted empty subsection without reaching for the mouse. */
    _isEmptySection(el) {
        // Native querySelectorAll, not jQuery's .find(): FRAME_SELECTOR's "main" qualifier is an ANCESTOR
        // of `el` here (a section), never a descendant of it, and jQuery's .find() – unlike querySelectorAll
        // – comes back empty for that shape of selector, always reporting empty regardless of content.
        return ["SECTION", "MAIN"].includes(el.tagName) && el.querySelectorAll(FRAME_SELECTOR).length === 0
    }

    /** @param {HTMLElement} el section/main ribbon @returns {boolean} Whether this ribbon's own row currently
     * holds nothing visible below it – either genuinely empty, or directly collapsed. Used by _buildColMap
     * and getFrameIndexInNextRow so a collapsed (non-empty) section is landable/isolates its row exactly
     * like an empty one. */
    _isRowIsolatedSection(el) {
        return this._isEmptySection(el) || this.collapsedSections.has(el)
    }

    /**
     * @param {HTMLElement} el
     * @returns {boolean} A frame living loose in its nearest section/main – not inside one of that
     * container's own subsections (possibly inside a plain layout <div>) – while that container DOES have
     * subsections. Only then does it need a "Loose frames" cue; a section with no subsections at all has
     * nothing for its own frames to look separated from.
     */
    _isOrphan(el) {
        if (!this._isFrameEl(el)) return false
        const $container = $(el).closest("section, main")
        const sc = this.pl.section_controller
        return sc.getDirectSections($container).length > 0 && sc.getDirectFrames($container).is(el)
    }

    /**
     * @param {number} i Index into this.$framesSections
     * @returns {boolean} This position starts a run of orphan frames that directly follows either an
     * in-section frame or a *different* section's ribbon (ex. an empty subsection just inserted before
     * it) – the spots where, without a cue, orphans look "glued" to whatever came right before them. A run
     * right after this frame's OWN container's ribbon needs no extra cue; that ribbon already heads it.
     */
    _orphanRunStart(i) {
        const el = this.$framesSections[i]
        const prev = this.$framesSections[i - 1]
        if (!this._isOrphan(el) || !prev) return false
        if (!this._isFrameEl(prev)) {
            return prev !== $(el).closest("section, main")[0] // some other (sub)section's ribbon, not ours
        }
        return !this._isOrphan(prev)
    }

    /**
     * Besides colMap, also builds `this.rowOf`: a visual row number per this.$framesSections index, used by
     * getFrameIndexInNextRow to jump by exactly one row regardless of how many thumbnails are in it. A row
     * is either a run of thumbnails (0..columns-1, wrapping or cut short by the next boundary) or a single
     * empty-section ribbon (its own dedicated, landable row – see _isEmptySection). A non-empty ribbon gets
     * no row of its own: it is not a landing spot, so it just tags along with whatever row preceded it,
     * while still resetting the column so the frames after it start a fresh row.
     */
    _buildColMap() {
        const colMap = []
        const rowOf = []
        let col = 0
        let row = -1
        this.$framesSections.each((i, el) => {
            if (this._isNavHidden(el)) {
                // Hidden by a collapsed ancestor or a hidden tag – not on screen at all, so it gets no
                // row/col of its own (see getFrameIndexInNextRow, which navigates purely on this map).
                colMap[i] = null
                rowOf[i] = row
                return
            }
            if (["SECTION", "MAIN"].includes(el.tagName)) {
                col = 0
                colMap[i] = null
                if (this._isRowIsolatedSection(el)) row++
                rowOf[i] = row
            } else {
                if (this._orphanRunStart(i)) col = 0 // break onto a fresh row under the loose-frames divider
                if (col === 0) row++
                colMap[i] = col
                rowOf[i] = row
                col = (col + 1) % this.columns
            }
        })
        this.rowOf = rowOf
        return colMap
    }

    _snapToRowStart(pos) {
        while (pos > 0 && this.colMap[pos] !== null && this.colMap[pos] !== 0) pos--
        return pos
    }

    /**
     * Adds the range to the grid.
     * @param {Number} from
     * @param {Number} to
     * @param {Boolean} prepend
     */
    _loadRange(from, to, prepend = false) {

        const slice = this.$framesSections.slice(from, to).toArray()
        if (prepend) slice.reverse()
        slice.forEach((frameOrSection, i) => {
            const index = prepend ? to - 1 - i : from + i
            this._addToGrid(frameOrSection, prepend, index)
        })
    }


    /**
     * This is a low-end method, pay attention we do not sanitize indices to mitigate duplicates etc.
     * @param {Number} from
     * @param {Number} count
     * @param {Boolean} prepend
     */
    _loadBatch(from, count, prepend = false) {
        const snappedFrom = this._snapToRowStart(from)
        const snappedTo = snappedFrom + count

        this._loadRange(snappedFrom, snappedTo, prepend)

        if (prepend) {
            this.loadedFrom = snappedFrom
        } else {
            this.loadedFrom = Math.max(this.loadedFrom, snappedFrom)
            this.loadedUpTo = snappedTo
        }
    }


    /** Discard frame thumbnails (and their orphan dividers) that fell far out of range – but never a
     * section/main ribbon: those are built once for the whole presentation (see load()) and stay put so
     * a sticky header is always available, however far the frame window has scrolled from them. */
    _discardFarItems(center) {
        const preload_limit = this.preload_radius * 5
        const newFrom = this._snapToRowStart(center - preload_limit)
        const newTo = center + preload_limit

        /** @type {Frame[]} */
        const dropped = []
        this.$container.children().each((_, el) => {
            if (el.tagName === "SECTION-CONTROLLER") return
            const pos = $(el).data("fsIndex")
            if (pos < newFrom || pos >= newTo) {
                if (el.tagName === "FRAME-PREVIEW") {
                    dropped.push($(el).data("frame")) // read before .remove() wipes the jQuery data
                }
                $(el).remove()
            }
        })
        this.hud.releaseTileMedia(dropped)

        // loadedFrom/loadedUpTo bound the *frame* window specifically – a permanent, far-away ribbon must
        // not widen them back out, so they are read off the surviving non-ribbon children only.
        const ch = this.$container.children().not("section-controller")
        this.loadedFrom = ch.first().data("fsIndex") ?? newFrom
        this.loadedUpTo = ch.last().data("fsIndex") ?? newTo
    }

    /**
     * Keep the container's children ordered ascending by fsIndex. Needed because section/main ribbons are
     * now built for the whole presentation up front (see load()) while frame thumbnails still stream in
     * through the lazy scroll window – a blind append/prepend would always land a windowed frame after
     * every ribbon instead of between the two it actually belongs between.
     * @param {JQuery} $el
     * @param {?number} fsIndex
     */
    _insertOrdered($el, fsIndex) {
        // Already in place – leave it be. Detaching would blur whatever has the focus inside it: a section's
        // name input, just opened by a new section and then re-added by the scroll paging, went away under
        // the presenter's fingers – the name typed into the hotkeys and its Enter closed the grid.
        const el = $el[0]
        const prev = el.previousElementSibling, next = el.nextElementSibling
        if (el.parentElement === this.$container[0]
            && (!prev || $(prev).data("fsIndex") <= fsIndex)
            && (!next || $(next).data("fsIndex") > fsIndex)) {
            return
        }
        $el.detach()
        const children = this.$container.children().toArray()
        let lo = 0, hi = children.length
        while (lo < hi) {
            const mid = (lo + hi) >> 1
            if ($(children[mid]).data("fsIndex") > fsIndex) hi = mid
            else lo = mid + 1
        }
        if (lo < children.length) {
            $el.insertBefore(children[lo])
        } else {
            $el.appendTo(this.$container)
        }
    }

    /**
     * @param {HTMLElement} frameOrSection
     */
    _addToGrid(frameOrSection, prepend = false, fsIndex = null) {
        let el
        const isRibbon = ["MAIN", "SECTION"].includes(frameOrSection.tagName)
        if (frameOrSection.tagName === "MAIN") {
            el = this._assureMain(frameOrSection)
        } else if (frameOrSection.tagName === "SECTION") {
            el = this._assureSection(frameOrSection)
        } else {
            el = this.hud.assureThumbnail($(frameOrSection).data("frame"), this.$container, prepend)
        }
        el.data("fsIndex", fsIndex)
        this._insertOrdered(el, fsIndex)
        el.toggleClass("grid-collapsed", this._isHidden(frameOrSection))
        if (!isRibbon) {
            const mode = this.pl.tag_hidden_mode
            const hidden = this._isTagHidden(frameOrSection)
            el.toggleClass("grid-tag-hidden", mode === "hide" && hidden)
            el.toggleClass("grid-tag-dimmed", (mode === "dim" || mode === "lock") && hidden)
            this._assureOrphanDivider(el, fsIndex)
        }
    }

    /**
     * Insert a full-width "loose frames" divider right before the thumbnail `$thumb` when it starts a run
     * of orphan frames – so they read as belonging to the presentation, not to the section above them.
     * Placed relative to the already-inserted thumbnail (works for both append and prepend); carries the
     * thumbnail's fsIndex so _discardFarItems reclaims it together with the frame it heads.
     * @param {JQuery} $thumb
     * @param {?number} fsIndex Index of the thumbnail's frame in this.$framesSections
     */
    _assureOrphanDivider($thumb, fsIndex) {
        if (fsIndex == null || !this._orphanRunStart(fsIndex)) return
        if ($thumb[0].previousElementSibling?.classList.contains("grid-orphan-divider")) return // already there
        const isMain = $(this.$framesSections[fsIndex]).closest("section, main").is("main")
        $("<div/>", { class: "grid-orphan-divider", text: isMain ? "Loose frames — outside any section" : "Loose frames — outside any subsection" })
            .data("fsIndex", fsIndex)
            .insertBefore($thumb)
    }

    /**
     * Insert control ribbon for the main element to the grid – or, if load() already built it (ribbons are
     * now built once for the whole presentation up front), just return that existing one. Positioning is
     * the caller's job (_addToGrid -> _insertOrdered), so this never touches this.$container itself.
     * @param {HTMLElement} main
     * @returns {JQuery}
     */
    _assureMain(main) {
        const existing = this.$container.children("section-controller[data-role='main']")
            .filter((_, el) => $(el).data("section") === main)
        if (existing.length) return existing

        const pl = this.pl
        const sc = pl.section_controller
        const $main = $(main)
        const rawTitle = presentation_name()
        const $mc = $(`<section-controller data-role="main">
                    <span class="section-title">
                        <span class="section-title-name" title="Rename the presentation (click, or F2 here)&#10;Alt+PageUp / Alt+PageDown: jump to the previous / next section">${rawTitle || "Presentation"}</span>
                        <span class="section-title-counts">(${sc.getSectionCounts($main)})</span>
                        ${this._tagCountsLabel($main)}
                    </span>
                    ${this._tagFilterBadge()}
                    ${this._menuOfMainTemplate}
                </section-controller>`)
            .data("section", main)
        this._makeTitleEditable($mc.find(".section-title-name"), rawTitle, "Presentation",
            name => pl.set_presentation_name(name))
        $mc.find(".tag-filter-badge").on("click", () => pl.set_tag_filter([]))
        this.refreshTagFilterDropdown($mc.find(".tag-filter-dropdown"))
        // Rebuilt on every hover rather than once – tags may have been added/removed directly in the
        // grid (digit hotkeys on the current frame) since this ribbon was last (re)rendered, and that
        // does not by itself trigger a grid rebuild (see Hud.tag()).
        $mc.find(".tag-filter-menu").on("mouseenter", () => this.refreshTagFilterDropdown($mc.find(".tag-filter-dropdown")))
        return $mc
    }

    /**
     * Inline "🏷 tag (N), tag (N)" breakdown of the tags used inside `$scope` (recursively, same reach
     * as `getSectionCounts`) – shown right in the section-title row so a section's tag composition
     * reads at a glance, without opening "filter by tag ▾" or regrouping anything. Same staleness rule
     * as the "N hidden" suffix in `getSectionCounts`: only refreshed on the next full grid rebuild
     * (`Hud.reset_grid()`), not live on every digit-hotkey tag toggle (see `refreshTileHiddenClass`'s
     * doc comment for why that's the existing convention for ribbon-level aggregates).
     * @param {JQuery} $scope <main> or a <section>
     * @returns {string} "" when nothing inside `$scope` is tagged
     */
    _tagCountsLabel($scope) {
        const counts = new Map()
        $scope.find(FRAME_TAGS).each((_, el) => $(el).data("frame").get_tags().forEach(t => counts.set(t, (counts.get(t) || 0) + 1)))
        if (!counts.size) {
            return ""
        }
        const names = this.pl.frame.tag_names()
        const label = [...counts.keys()].sort((a, b) => a - b)
            .map(t => `${names[t - 1] || t} (${counts.get(t)})`).join(", ")
        return `<span class="section-title-tags" title="Tags used inside, with their frame counts">🏷 ${label}</span>`
    }

    /**
     * (Re)builds the "filter by tag ▾" dropdown: one checkbox per currently used tag, with its live
     * frame count, checked to match `playback.tag_filter`. Checking/unchecking applies the filter
     * immediately (see the delegated "change" handler in Hud.init_grid).
     * @param {JQuery} $dropdown
     */
    refreshTagFilterDropdown($dropdown) {
        const pl = this.pl
        const counts = new Map()
        pl.$articles.each((_, el) => $(el).data("frame").get_tags().forEach(t => counts.set(t, (counts.get(t) || 0) + 1)))
        const usedTags = [...counts.keys()].sort((a, b) => a - b)
        if (!usedTags.length) {
            $dropdown.html(`<span class="dropdown-empty">No tags used yet</span>`)
            return
        }
        const names = pl.frame.tag_names()
        const items = usedTags.map(t => {
            const label = names[t - 1] ? `${names[t - 1]} (${t})` : String(t)
            const checked = pl.tag_filter.includes(t) ? "checked" : ""
            return `<label><input type="checkbox" value="${t}" ${checked}> ${label} (${counts.get(t)})</label>`
        }).join("")
        const clear = pl.tag_filter.length ? `<button data-role="clear-tag-filter">Clear filter</button>` : ""
        $dropdown.html(items + clear)
    }

    /**
     * Small "clear filter" badge mirroring #hud-tag-filter (see Hud.refresh_tag_filter_icon), shown next
     * to the "Presentation" title so the grid makes clear it is only showing a filtered subset.
     * @returns {string}
     */
    _tagFilterBadge() {
        const pl = this.pl
        if (!pl.tag_filter.length) {
            return ""
        }
        const names = pl.frame.tag_names()
        const label = pl.tag_filter.map(t => names[t - 1] || t).join(", ")
        return `<span class="tag-filter-badge" title="Clear tag filter">🏷 ${label} ✕</span>`
    }

    /**
     * Insert control ribbon for the section to the grid if encountered – or, if load() already built it
     * (ribbons are now built once for the whole presentation up front), just return that existing one.
     * Positioning is the caller's job (_addToGrid -> _insertOrdered), so this never touches this.$container
     * itself.
     * @param {HTMLElement} currentSection
     * @returns {JQuery}
     */
    _assureSection(currentSection) {
        const existing = this.$container.children("section-controller")
            .filter((_, el) => $(el).data("section") === currentSection)
        if (existing.length) return existing

        const sc = this.pl.section_controller
        const $section = $(currentSection)
        const depth = $section.parents("section").length // 0 for a top-level section, 1+ for a subsection
        const rawTitle = sc.getSectionTitle($section)
        const expanded = !this.collapsedSections.has(currentSection)
        const $sc = $(`<section-controller style="--depth: ${depth}" data-expanded="${expanded}">
                        <span class="section-title">
                            <span class="collapse-toggle" title="Collapse/expand this section (Alt+O; Enter on the pinned ribbon)"></span>
                            <span class="section-title-name" title="Rename (click, or F2 in the grid)&#10;Alt+PageUp / Alt+PageDown: jump to the previous / next section">${rawTitle || SectionController.PLACEHOLDER}</span>
                            <span class="section-title-counts">(${sc.getSectionCounts($section)})</span>
                            ${this._tagCountsLabel($section)}
                        </span>
                        ${this._sectionMenuTemplate}
                    </section-controller>`)
            .data("section", currentSection)
        this._makeTitleEditable($sc.find(".section-title-name"), rawTitle, SectionController.PLACEHOLDER,
            name => sc.renameSection($section, name))
        $sc.on("click", ".collapse-toggle", e => {
            e.stopPropagation()
            this.toggleSectionCollapse(currentSection)
        })
        return $sc
    }

    /**
     * Turns `$name` (a ".section-title-name" span showing the current title or `fallback`) into an
     * inline text input on click – <kbd>Enter</kbd>/blur commits via `onCommit`, <kbd>Escape</kbd> or an
     * unchanged value discards. Stops the click from bubbling to the delegated "section-controller"
     * click handler (Hud.init_grid), which would otherwise also pin/unpin this ribbon as the paste
     * target. Hotkeys are suspended for the duration (`Operation.suspendHotkeys()`) – the input lives in
     * no modal and WebHotkeys lets the non-typing keys through a text input, so without this, Ctrl+C/V
     * and the like typed into the name would still fire the grid's own hotkeys instead of editing the
     * text. (Escape would not: its handler below calls preventDefault, which keeps the fallback away.) `onCommit`
     * goes through `Changes.undoable` (see `Playback.set_presentation_name()` /
     * `SectionController.renameSection()`), whose `do_always` calls `pl.reset()` – that rebuilds the
     * whole grid, so a successful commit needs no manual DOM patch here; only the discard path does.
     * @param {JQuery} $name
     * @param {string} rawValue Current raw title (empty when unset).
     * @param {string} fallback Placeholder text, and what to restore to on discard when `rawValue` is empty.
     * @param {(value: string) => void} onCommit
     */
    _makeTitleEditable($name, rawValue, fallback, onCommit) {
        $name.off("click.rename").on("click.rename", e => {
            e.stopPropagation()
            if ($name.children("input").length) {
                return // already editing – let the input handle its own click (cursor placement)
            }
            const resumeHotkeys = this.pl.operation.suspendHotkeys()
            const $input = $("<input/>", { class: "section-title-input", value: rawValue, placeholder: fallback })
            $name.empty().append($input)
            const input = /** @type {HTMLInputElement} */ ($input[0])
            input.focus()
            input.select()
            const restore = () => $name.text(rawValue || fallback)
            $input.on("keydown", ev => {
                if (ev.key === "Enter") {
                    ev.preventDefault()
                    $input[0].blur()
                } else if (ev.key === "Escape") {
                    ev.preventDefault()
                    $input.data("discard", true)
                    $input[0].blur()
                }
            }).on("blur", () => {
                resumeHotkeys()
                const value = String($input.val()).trim()
                if ($input.data("discard") || value === rawValue) {
                    restore()
                } else {
                    onCommit(value)
                }
            })
        })
    }

    /**
     * Whether the loaded frame window's `edge` ("first" or "last" visible, non-collapsed frame-preview) is
     * within one viewport of the container's own edge – used by _bindScroll to decide whether to page more
     * frames in. Section/main ribbons are built for the WHOLE presentation up front (see load()), so the
     * container's literal scrollTop/scrollHeight no longer track the loaded frame window at all once there
     * are ribbons beyond it (a long stretch of bare headers past the last loaded thumbnail would otherwise
     * read as "nowhere near the bottom yet", and paging would simply never resume).
     * @param {"first"|"last"} edge
     */
    _nearLoadedEdge(edge) {
        const $frames = this.$container.children("frame-preview").not(".grid-collapsed, .grid-tag-hidden")
        const frame = edge === "first" ? $frames.first()[0] : $frames.last()[0]
        if (!frame) {
            // Nothing VISIBLE to gauge from – either genuinely nothing is loaded yet (bootstrap: go ahead
            // and page something in), or the whole loaded window just got hidden by collapsing its section
            // (GridController.setSectionCollapsed) – in which case there is nothing to page in for, and doing
            // so anyway would keep fetching thumbnails a collapsed section was specifically meant to spare.
            return this.$container.children("frame-preview").length === 0
        }
        const containerRect = this.$container[0].getBoundingClientRect()
        const frameRect = frame.getBoundingClientRect()
        return edge === "first"
            ? frameRect.top - containerRect.top > -containerRect.height
            : containerRect.bottom - frameRect.bottom > -containerRect.height
    }

    _bindScroll() {
        this.$container.off('scroll').on('scroll', () => this._pageOnScroll())
    }

    /** Page the next/previous batch of thumbnails in when the scroll position nears the loaded window's
     * edge – unless the tiles already queued are still fetching. Paging on regardless used to bury the
     * section actually on screen: its tiles wait for a THUMB_CONCURRENCY slot behind a section the
     * presenter has not reached yet, and the grid keeps growing underneath them, carrying the scroll far
     * past where they were looking. Held-back paging is re-tried on a timer, so it also resumes for a
     * presenter who scrolled to the edge and simply waits there. */
    _pageOnScroll() {
        clearTimeout(this._pageRetry)
        this._pageRetry = null
        this._refreshViewportIndex()

        const el = this.$container[0]
        const atBottom = this._nearLoadedEdge("last")
        const atTop = this._nearLoadedEdge("first")
        const wants = (atBottom && this.loadedUpTo < this.$framesSections.length) || (atTop && this.loadedFrom > 0)
        if (!wants) {
            return
        }
        if (this.hud.grid_loading_pending > GRID_PAGE_AHEAD_BACKLOG) {
            this._pageRetry = setTimeout(() => this.hud.grid_visible && this._pageOnScroll(), 300)
            return
        }

        if (atBottom && this.loadedUpTo < this.$framesSections.length) {
            this._loadBatch(this.loadedUpTo, this.page_size, false)
            this.hud.makeThumbnailsImportable(this.$container)
        } else {
            const scrollBefore = el.scrollHeight
            this._loadBatch(Math.max(0, this.loadedFrom - this.page_size), this.page_size, true)
            this.hud.makeThumbnailsImportable(this.$container) // duplicated row?
            el.scrollTop += el.scrollHeight - scrollBefore
        }

        const pos = this.getScrollAnchor()
        if (pos) {
            this._discardFarItems(pos.frameSectionIndex)
        }
    }

    /** Keep `viewportIndex` (the loader's priority centre) roughly in step with the scroll position.
     * Throttled – getScrollAnchor walks the loaded tiles, and a scroll event fires far more often than
     * the ranking needs to change. */
    _refreshViewportIndex() {
        const now = Date.now()
        if (now - this._viewportIndexAt < 100) {
            return
        }
        this._viewportIndexAt = now
        const anchor = this.getScrollAnchor()
        if (anchor) {
            this.viewportIndex = anchor.frameIndex
        }
    }

    /**
     * Scroll to the thumbnail if not visible
     */
    _scrollToCurrentFrame() {
        // Scroll only when the frame changed.
        // Ex: Hitting 'End' will scroll. But dragging unactive frames around would scroll you out from what you have just dragged.
        // Synchronous: measuring the tile flushes the pending DOM changes (re-ordering, a freshly loaded batch)
        // anyway. It used to wait for a setTimeout, which an arrow key held down starves – the key repeat
        // keeps the input queue busy, so the cursor walked off the screen while the grid stood still.
        const el = this.hud.getThumbnail(this.pl.frame, this.$container).get(0)
        if (!el) return
        const rect = el.getBoundingClientRect()
        if (rect.top < 0 || rect.bottom > document.documentElement.clientHeight) {
            el.scrollIntoView({ block: "center" })
        }
    }

    /** @returns {?{frameIndex: number, offsetY: number, frameSectionIndex: number}} The first VISIBLE
     * loaded thumbnail at or below the current scroll position – null if none (nothing loaded, or the
     * whole loaded window is currently hidden by a collapsed section). A hidden (.grid-collapsed) element
     * reports offsetTop 0 like it sits at the very top, which would otherwise get picked as a false anchor
     * and feed a bogus, much-too-early center into _discardFarItems. */
    getScrollAnchor() {
        const container = this.$container[0]
        let best = null

        this.$container.children("frame-preview").not(".grid-collapsed, .grid-tag-hidden").each((_, el) => {
            if (el.offsetTop >= container.scrollTop) {
                best = {
                    frameIndex: Number(el.dataset.ref),
                    offsetY: el.offsetTop - container.scrollTop,
                    frameSectionIndex: $(el).data("fsIndex")
                }
                return false
            }
        })

        return best
    }

    /**
     * Restore a scroll position previously captured by getScrollAnchor, e.g. after the grid
     * was fully reset (such as when the column count changes).
     * @param {{frameIndex: number, offsetY: number, frameSectionIndex: number}} anchor
     */
    scrollToAnchor(anchor) {
        if (!anchor) return
        const { frameIndex, offsetY, frameSectionIndex: pos } = anchor
        if (pos == null || pos === -1) return

        this._ensureLoaded(pos)

        const $thumb = this.hud.getThumbnail({ index: frameIndex }, this.$container)
        if (!$thumb.length) return

        this.$container[0].scrollTop = $thumb[0].offsetTop - offsetY
    }

    /**
     * Returns the frame index after moving by one page up/down.
     * @param {number} direction 1 = down, -1 = up
     * @returns {number|HTMLElement|null}
     */
    getFrameIndexInNextPage(direction) {
        const containerHeight = this.$container[0].clientHeight
        const thumbHeight = this.hud.getThumbnail(this.pl.frame, this.$container)[0]?.offsetHeight
        if (!thumbHeight) return this.pl.index

        const rowsPerPage = Math.max(1, Math.floor(containerHeight / thumbHeight) - 1)

        return this.getFrameIndexInNextRow(rowsPerPage * direction)
    }

    /**
     * Returns the frame index of the thumbnail that is visually rows above/below the cursor – or, if that row
     * is an empty or collapsed section's ribbon (nothing else to land on), the section element itself.
     * PageUp/PageDown and Shift+Up/Down: an ordinary ribbon is no row here, the jump passes over it (Up/Down
     * land on it, see getVerticalStop).
     * Jumps by exactly one row even when the target row has fewer thumbnails than the current column –
     * it clamps to the row's last thumbnail instead of continuing to search further rows for an exact
     * column match. The aimed-for column is sticky (see preferredCol): it keeps being pursued across
     * repeated calls even though a short row or an empty-section stop couldn't satisfy it, so e.g. landing
     * on an empty section (2 rows above a row of 5) and continuing down twice more lands back on the 3rd
     * thumbnail rather than getting stuck at whatever narrower column the empty row implied.
     * @param {number} rows Positive for down, negative for up
     * @param {boolean} [skipRibbons] Shift+Up/Down: an empty/collapsed ribbon row is passed over too, so the
     * selection goes on across the section boundary (a ribbon has no frame to select).
     * @returns {number|HTMLElement|null}
     */
    getFrameIndexInNextRow(rows, skipRibbons = false) {
        const pos = this._currentPos()
        if (pos === -1) return null

        const desiredCol = this.preferredCol ?? this.colMap[pos] ?? 0
        this.preferredCol = desiredCol
        let targetRow = this.rowOf[pos] + rows
        // An ordinary ribbon pinned by Up/Down has no row of its own, it rides along with the row above it
        // (see _buildColMap) – which is therefore already one row up.
        const el = this.$framesSections[pos]
        if (rows < 0 && this._isRibbonEl(el) && !this._isRowIsolatedSection(el)) targetRow++
        const lastRow = this.rowOf[this.rowOf.length - 1]

        for (; ; targetRow += Math.sign(rows)) {
            if (targetRow < 0) return 0
            if (targetRow > lastRow) return this.pl.$articles.length - 1

            let ribbon = null, best = null
            for (let i = 0; i < this.rowOf.length; i++) {
                if (this.rowOf[i] !== targetRow) continue
                const el = this.$framesSections[i]
                const col = this.colMap[i]
                if (col === null) {
                    // colMap is null for three different things sharing this row: a landable ribbon (isolated –
                    // empty or collapsed), an ordinary ribbon just riding along (never landable, see
                    // _buildColMap), and a frame hidden by a collapsed ancestor (also never landable). Only the
                    // first ever qualifies – in particular, an ordinary ribbon immediately following an isolated
                    // one (nothing of its own between them) must not overwrite it and null out the whole row.
                    if (this._isRibbonEl(el) && this._isRowIsolatedSection(el)) ribbon = el
                    continue
                }
                if (col <= desiredCol) best = i
                if (col >= desiredCol) break // first column reaching (or clamped past) the desired one – nearest match
            }
            if (ribbon && skipRibbons) continue
            if (ribbon) return ribbon
            return best != null ? $(this.$framesSections[best]).data("frame")?.index ?? null : null
        }
    }

    /** @param {HTMLElement} el @returns {boolean} A section/main – a ribbon in the grid. */
    _isRibbonEl(el) {
        return !!el && ["SECTION", "MAIN"].includes(el.tagName)
    }

    /**
     * Up/Down in the grid: the next visual row – and a section ribbon is a row of its own here, every one of
     * them (<main>'s and nested subsections' included, those hidden in a collapsed ancestor skipped), like a
     * group header in a file manager. Landing on it pins it (see moveCursor), so the keys of the cursor's
     * section act on it. Left/Right, PageUp/Down and Shift+Up/Down pass over an ordinary ribbon.
     * The aimed-for column (preferredCol) survives the stop on a ribbon, so Down, Down through a ribbon keeps
     * to the column; from a ribbon reached otherwise (Alt+PageUp/Down) Down enters its first frame.
     * @param {-1|1} direction
     * @returns {?number|HTMLElement} A frame index or a section/main element.
     */
    getVerticalStop(direction) {
        const pos = this._currentPos()
        if (pos === -1) return null
        const fromFrame = this._isFrameEl(this.$framesSections[pos])
        for (let i = pos + direction; i >= 0 && i < this.$framesSections.length; i += direction) {
            const el = this.$framesSections[i]
            if (this._isNavHidden(el)) continue
            if (this._isRibbonEl(el)) {
                this.preferredCol = this.preferredCol ?? this.colMap[pos] ?? 0
                return el
            }
            if (fromFrame && this.rowOf[i] === this.rowOf[pos]) continue // the rest of the cursor's own row
            return this.getFrameIndexInNextRow(direction) // a frame of another row: no ribbon in between
        }
        // nothing further that way: a pinned ribbon stays pinned, a frame does what it always did at the edge
        return fromFrame ? this.getFrameIndexInNextRow(direction) : this.$framesSections[pos]
    }

    /**
     * Adjacent frame or collapsed/empty section ribbon in document order, `direction` steps away from the
     * cursor – the grid's ArrowLeft/ArrowRight. Frames hidden inside a collapsed section are skipped
     * entirely rather than landed on one by one; the section's own ribbon (its "name") is the sole stop
     * standing in for the whole hidden run, exactly like an empty section already does for Up/Down (see
     * getFrameIndexInNextRow) – a plain, non-empty, expanded ribbon is passed straight through as before.
     * @param {number} direction 1 = forward (right), -1 = backward (left)
     * @returns {?number|HTMLElement}
     */
    getAdjacentFrameOrRibbon(direction) {
        const pos = this._currentPos()
        if (pos === -1) return null

        // A horizontal step lands on whatever column it lands on – forget any column Up/Down was
        // aiming for, so the next vertical move starts fresh from here instead of snapping back to it.
        this.preferredCol = null

        for (let i = pos + direction; i >= 0 && i < this.$framesSections.length; i += direction) {
            const el = this.$framesSections[i]
            if (this._isNavHidden(el)) continue
            if (["SECTION", "MAIN"].includes(el.tagName)) {
                if (this._isRowIsolatedSection(el)) return el
                continue
            }
            return $(el).data("frame")?.index ?? null
        }
        return direction > 0 ? this.pl.$articles.length - 1 : 0
    }

    /**
     * Alt+PageUp / Alt+PageDown in the grid: the previous / next section ribbon in document order – <main>
     * first, nested subsections included, ribbons hidden inside a collapsed ancestor skipped. Meant for
     * moveCursor, which pins it (pasteTarget) and scrolls it into view. From a frame, "previous" is the
     * ribbon heading it.
     * @param {-1|1} direction
     * @returns {?HTMLElement} null when there is no further ribbon that way
     */
    getAdjacentRibbon(direction) {
        const pos = this._currentPos()
        if (pos === -1) return null
        this.preferredCol = null
        for (let i = pos + direction; i >= 0 && i < this.$framesSections.length; i += direction) {
            const el = this.$framesSections[i]
            if (["SECTION", "MAIN"].includes(el.tagName) && !this._isNavHidden(el)) return el
        }
        return null
    }

    /**
     * Down/Right while a ribbon is pinned: enter its section – the first visible frame inside it (in a
     * subsection too). Null when there is none (collapsed, empty, everything inside hidden) or no ribbon is
     * pinned: the caller then moves as usual.
     * @returns {?number}
     */
    getFirstFrameOfPinned() {
        const section = this.pasteTarget?.[0]
        if (!section || this.collapsedSections.has(section)) return null
        for (let i = this._currentPos() + 1; i < this.$framesSections.length; i++) {
            const el = this.$framesSections[i]
            if (!section.contains(el)) return null
            if (this._isFrameEl(el) && !this._isNavHidden(el)) return $(el).data("frame")?.index ?? null
        }
        return null
    }

    /** Alt+PageUp / Alt+PageDown in the grid: pin the previous / next section ribbon (see getAdjacentRibbon).
     * @param {-1|1} direction */
    jumpToSection(direction) {
        const el = this.getAdjacentRibbon(direction)
        if (!el) {
            this.pl.shake()
            return
        }
        this.moveCursor(() => el)
    }

    // ---- Multi-selection ---------------------------------------------------------------------------
    // A file-manager style selection layered over the grid. The current frame (pl.index) doubles as the
    // selection cursor; `selection` holds the extra chosen frames and `anchor` is the fixed end of a
    // Shift-range. Bulk operations (tag / delete / move) act on the selection, falling back to the cursor
    // alone when nothing is selected. Wired to hotkeys in Operation.gridInit and clicks in Hud.init.

    /** @returns {boolean} */
    hasSelection() {
        return this.selection.size > 0
    }

    /** Drop the whole selection (and its anchor) and repaint. */
    clearSelection() {
        this.selection.clear()
        this.selectionBase.clear()
        this.anchor = null
        this.pasteTarget = null
        this._syncSelectionClass()
    }

    /**
     * The "✖ clear" action: if a cut/copy clipboard is active, drop it first (so cut/copied frames
     * un-grey without also losing the selection) – only a second call, once the clipboard is already
     * empty, clears the selection itself.
     */
    clearClipboardOrSelection() {
        if (this.clipboard) {
            this.clipboard = null
            this._syncSelectionClass()
        } else {
            this.clearSelection()
        }
    }

    /**
     * Escape in the grid: drop one layer per press – the clipboard, then the selection, then the pinned
     * ribbon (pasteTarget).
     * @returns {boolean} Whether there was anything to drop.
     */
    clearOneLayer() {
        if (this.clipboard) {
            this.clipboard = null
        } else if (this.hasSelection()) {
            this.selection.clear()
            this.selectionBase.clear()
            this.anchor = null
        } else if (this.pasteTarget) {
            this.pasteTarget = null
        } else {
            return false
        }
        this._syncSelectionClass()
        return true
    }

    /** Select every filter-visible frame (Ctrl+A). */
    selectAll() {
        this.selection.clear()
        this.pl.$articles.each((i, el) => {
            if (this.pl.frame_matches_filter($(el).data("frame"))) {
                this.selection.add(i)
            }
        })
        this.selectionBase.clear()
        this.anchor = null
        this._syncSelectionClass()
    }

    /**
     * Select every filter-visible frame inside `$section`, its subsections included – a digit then tags
     * them all (Playback.tag_current), Delete / Ctrl+X act on them as on any selection.
     * @param {JQuery} $section
     */
    selectSectionFrames($section) {
        const pl = this.pl
        const frames = $section.find(FRAME_TAGS).toArray().map(el => $(el).data("frame"))
            .filter(frame => frame && pl.frame_matches_filter(frame))
        if (!frames.length) {
            this.hud.info("No frames in this section")
            return
        }
        this.selection = new Set(frames.map(frame => frame.index))
        this.selectionBase.clear() // as Ctrl+A
        this.anchor = null
        this._syncSelectionClass()
        this.hud.info(`Selected ${frames.length} frames – ${pl.tagging_mode ? "a digit" : "tagging mode (Alt+T), then a digit"} tags them all`)
    }

    /**
     * Frames the bulk operations act on: the selection in document order, or just the cursor frame when
     * nothing is selected.
     * @returns {Frame[]}
     */
    selectedFrames() {
        const indices = this.hasSelection() ? [...this.selection] : [this.pl.index]
        return indices.sort((a, b) => a - b)
            .map(i => $(this.pl.$articles[i]).data("frame"))
            .filter(Boolean)
    }

    /**
     * Frames of the pinned ribbon's section (its subsections and collapsed parts included, as
     * selectSectionFrames), or of the whole presentation when the <main> ribbon is pinned – those the tag
     * filter hides left out, as Ctrl+A does. Empty when no ribbon is pinned.
     * @returns {Frame[]}
     */
    pinnedFrames() {
        const pl = this.pl
        return (this.pasteTarget?.find(FRAME_TAGS).toArray() ?? []).map(el => $(el).data("frame"))
            .filter(frame => frame && pl.frame_matches_filter(frame))
    }

    /** The pinned ribbon's name as shown to the user: »Den 2«, or "the presentation" for <main>. */
    _pinnedName() {
        return this.pasteTarget?.is("main") ? "the presentation" : this.quotedName(this.pasteTarget)
    }

    /** A section's name for a message, without the counts getSectionName adds: »Den 2«. @param {JQuery} $section */
    quotedName($section) {
        return `»${this.pl.section_controller.getSectionTitle($section) || SectionController.PLACEHOLDER}«`
    }

    /** Space on a pinned ribbon: add the section's frames to the selection – or, when all of them are selected
     * already, take them out. The ribbon stays pinned, so a following digit tags the same frames. */
    toggleSectionSelect() {
        const frames = this.pinnedFrames()
        if (!frames.length) {
            this.hud.info(`No frames in ${this._pinnedName()}`)
            return
        }
        const all = frames.every(f => this.selection.has(f.index))
        frames.forEach(f => all ? this.selection.delete(f.index) : this.selection.add(f.index))
        this.selectionBase = new Set(this.selection)
        this.anchor = null
        this._syncSelectionClass()
        this.hud.info(`${all ? "Deselected" : "Selected"} ${frames.length} frames of ${this._pinnedName()}`
            + (all || !this.pl.tagging_mode ? "" : " – a digit tags them all"))
    }

    /** Set the selection to selectionBase plus the (filter-visible) frame indices in the inclusive range a…b. */
    _selectRange(a, b) {
        this.selection = new Set(this.selectionBase)
        const [lo, hi] = a <= b ? [a, b] : [b, a]
        for (let i = lo; i <= hi; i++) {
            if (this.pl.frame_matches_filter($(this.pl.$articles[i]).data("frame"))) {
                this.selection.add(i)
            }
        }
    }

    /** Toggle `index` (defaults to the cursor) in/out of the selection – Ctrl+Space / Ctrl+click.
     * With no `index` while a ribbon is pinned, Space acts on the section there (see toggleSectionSelect) –
     * not on the frame the cursor left behind before it reached the ribbon, which is not even highlighted. */
    toggleSelect(index) {
        if (index === undefined && this.pasteTarget) {
            this.toggleSectionSelect()
            return
        }
        index ??= this.pl.index
        if (this.selection.has(index)) {
            this.selection.delete(index)
        } else {
            this.selection.add(index)
        }
        this.anchor = index
        this.selectionBase = new Set(this.selection)
        this.pasteTarget = null
        this._syncSelectionClass()
    }

    /**
     * Plain cursor move (arrow without a modifier): move the cursor but KEEP the selection, and re-anchor
     * to the new cursor so a following Shift+arrow extends from here. Keeping the selection lets you build a
     * scattered pick with just Space+arrows – Escape (or a plain click) is what clears it.
     * @param {function} navFn Either performs the navigation itself (previousFrame/nextFrame do that
     * internally and return undefined), or returns where to go: a frame index, or – when the target row is
     * an empty section with no frame inside it to land on – its section/main element, pinned as the paste
     * target instead (see togglePasteTarget) so Ctrl+V still has somewhere to go without a mouse click.
     * Landing on a frame snapshots the selection as the base a following Shift-range adds to (selectionBase).
     */
    moveCursor(navFn) {
        const target = navFn()
        if (target instanceof HTMLElement) {
            this.pasteTarget = $(target)
            this._syncSelectionClass()
            this._scrollToSection(this.pasteTarget)
            return
        }
        if (typeof target === "number") {
            this.pl.goToFrame(target)
        } else {
            // navFn performed its own (non-vertical, ex. previousFrame/nextFrame) move – forget the
            // remembered column so the next Up/Down starts fresh from wherever this actually landed.
            this.preferredCol = null
        }
        this.anchor = this.pl.index
        this.selectionBase = new Set(this.selection)
        this.pasteTarget = null
        this._syncSelectionClass()
    }

    /** Scroll the pinned section's ribbon into view if it is currently rendered but off-screen (a no-op
     * if it fell outside the grid's lazily-loaded window – same best-effort as _scrollToCurrentFrame). */
    _scrollToSection($section) {
        const el = this.$container.children("section-controller")
            .filter((_, e) => $(e).data("section") === $section[0]).get(0)
        if (!el) return
        const rect = el.getBoundingClientRect()
        if (rect.top < 0 || rect.bottom > document.documentElement.clientHeight) {
            el.scrollIntoView({ block: "center" })
        }
    }

    /**
     * Shift+arrow / Shift+click: the selection becomes selectionBase plus the range from the anchor to
     * `targetIndex`, and the cursor moves there. Additive – a pick made before the anchor was last set stays;
     * repeated Shift from the same anchor stretches and shrinks the range without touching the base. After a
     * plain click (base empty) it is just the range, as in a file manager; after a Ctrl+click it is the
     * file manager's Ctrl+Shift+click. A whole "Shift+Up adds the row above" falls out for free – the row's
     * frames sit in the contiguous index range between anchor and target.
     * @param {?number|HTMLElement} targetIndex
     */
    extendTo(targetIndex) {
        // An empty section has no frame to add to the selection – ignore it (getFrameIndexInNextRow may
        // return its element instead of an index when the target row is such a section).
        if (typeof targetIndex !== "number" || targetIndex < 0 || targetIndex >= this.pl.$articles.length) {
            return
        }
        if (this.anchor === null) {
            this.anchor = this.pl.index
        }
        this._selectRange(this.anchor, targetIndex)
        this.pl.goToFrame(targetIndex)
        this.pasteTarget = null
        this._syncSelectionClass()
    }

    /**
     * Paint `selected` on the chosen thumbnails, `cut` on those in a cut-clipboard (greyed, "about to
     * move") and `copied` on those in a copy-clipboard (dashed outline, "will be cloned") – so the user
     * can tell which frames are on the clipboard. Also paints `paste-target` (the pinned Ctrl+V/keyboard
     * destination – dashed outline) and `current-section` (see _currentSection – colors the ▶/▼ toggle,
     * so which section the cursor is in stays obvious while just browsing its frames too, not only while
     * pinned to a ribbon) on section-controllers – then refreshes the badge.
     */
    _syncSelectionClass() {
        const clip = this.clipboard
        const clipSet = new Set(clip ? clip.frames.map(f => f.index) : [])
        // insertion marker – exactly where paste() would put the clipboard now (see pasteDestination)
        const dest = this.pasteDestination()
        const afterRef = dest?.$after?.data("frame")?.index
        // a whole section on the clipboard: mark the ribbon its paste is relative to, and say how in words
        const sdest = clip?.section ? this._sectionPasteDestination() : null
        // "after" a section: the bar goes above the first ribbon below its whole subtree (under its own
        // ribbon it would read as "before its frames"); the words stay on its own ribbon
        const afterMark = sdest?.where === "after" && sdest.$ref.is("section")
            ? $main.find("section").toArray().find(el =>
                !$.contains(sdest.$ref[0], el) && el !== sdest.$ref[0]
                && (sdest.$ref[0].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))
            : null
        this.$container.children("frame-preview").each((_, el) => {
            const ref = Number(el.dataset.ref)
            $(el).toggleClass("selected", this.selection.has(ref))
                .toggleClass("cut", !!clip?.cut && clipSet.has(ref))
                .toggleClass("copied", !!clip && !clip.cut && clipSet.has(ref))
                .toggleClass("paste-after", afterRef === ref || sdest?.where === "after" && sdest.$ref.is(this.pl.$articles[ref]))
        })
        const $currentSection = this._currentSection()
        this.$container.children("section-controller").each((_, el) => {
            const section = $(el).data("section")
            const at = sdest?.$ref.is(section) ? sdest : null
            $(el).toggleClass("section-paste", !!at)
                .attr("data-paste-label", at ? `Ctrl+V: ${at.label}` : null)
            for (const where of ["before", "into", "after", "start"]) {
                $(el).toggleClass(`section-paste-${where}`, at?.where === where)
            }
            $(el).toggleClass("section-paste-invalid", !!at?.invalid)
                .toggleClass("section-paste-after-mark", !!afterMark && afterMark === section)
            $(el).toggleClass("paste-target", !!this.pasteTarget?.is(section))
                .toggleClass("paste-into", !!dest?.$section?.is(section))
                .toggleClass("current-section", $currentSection.length > 0 && $currentSection.is(section))
                .toggleClass("cut", !!clip?.section && clip.cut && (clip.section.is(section) || $.contains(clip.section[0], section)))
                .toggleClass("copied", !!clip?.section && !clip.cut && (clip.section.is(section) || $.contains(clip.section[0], section)))
        })
        this.hud.refresh_selection_info()
        if (typeof embed_bridge !== "undefined" && embed_bridge) {
            const ids = [...this.selection]
                .map(i => $(this.pl.$articles[i]).data("embed-id"))
                .filter(id => id !== undefined)
            embed_bridge.notifySelection(ids)
        }
    }

    /**
     * Shift/Ctrl+drag over the grid draws a rubber-band rectangle that adds every frame it touches to the
     * selection – an alternative to clicking each one. Bound once (Hud.init_grid) in the capture phase so
     * it pre-empts the per-thumbnail jQuery-UI drag (which reorders on a plain, modifier-free drag). A drag
     * shorter than the threshold is left alone, so a modifier *click* still falls through to its handler.
     */
    /** Tab / Shift+Tab pick where a section on the clipboard goes (cycleSectionPaste). Only then – otherwise,
     * and in a text field, Tab keeps moving the focus as usual. Bound once (Hud.init_grid). */
    initSectionPasteKeys() {
        document.addEventListener("keydown", e => {
            if (e.key !== "Tab" || e.ctrlKey || e.altKey || e.metaKey || !this.isDisplayed) {
                return
            }
            const t = e.target
            if (t instanceof HTMLElement && (t.isContentEditable || t.closest("input, textarea, select"))) {
                return
            }
            if (this.cycleSectionPaste(e.shiftKey ? -1 : 1)) {
                e.preventDefault()
                e.stopImmediatePropagation()
            }
        }, true)
    }

    initMarquee() {
        const container = this.$container[0]
        const THRESHOLD = 5
        let start = null, $box = null, base = null, moved = false

        container.addEventListener("mousedown", e => {
            if (e.button !== 0 || !(e.shiftKey || e.ctrlKey || e.metaKey)) {
                return
            }
            if (e.target instanceof Element && e.target.closest("button, input, a")) {
                return // let modifier-clicks on ribbon controls work normally
            }
            e.stopPropagation() // pre-empt the thumbnail's drag-to-reorder
            e.preventDefault()  // no native image/text drag ghost
            start = { x: e.clientX, y: e.clientY }
            moved = false

            const onMove = ev => {
                if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < THRESHOLD) {
                    return
                }
                if (!moved) { // threshold crossed – begin the rubber band, remembering the pre-existing pick
                    moved = true
                    base = new Set(this.selection)
                    $box = $("<div class='grid-marquee'/>").appendTo(document.body)
                }
                const x1 = Math.min(start.x, ev.clientX), y1 = Math.min(start.y, ev.clientY)
                const x2 = Math.max(start.x, ev.clientX), y2 = Math.max(start.y, ev.clientY)
                $box.css({ left: x1, top: y1, width: x2 - x1, height: y2 - y1 })
                this._applyMarquee(base, x1, y1, x2, y2)
            }
            const onUp = () => {
                document.removeEventListener("mousemove", onMove, true)
                document.removeEventListener("mouseup", onUp, true)
                if (moved) {
                    $box?.remove()
                    $box = null
                    // a click fires right after the drag – swallow it so it doesn't re-toggle/extend
                    const swallow = ce => { ce.stopImmediatePropagation(); ce.preventDefault() }
                    container.addEventListener("click", swallow, { capture: true, once: true })
                    setTimeout(() => container.removeEventListener("click", swallow, true), 0)
                }
                start = null
            }
            document.addEventListener("mousemove", onMove, true)
            document.addEventListener("mouseup", onUp, true)
        }, true)
    }

    /**
     * Union `base` with every filter-visible frame whose thumbnail intersects the client-space rectangle.
     * @param {Set<number>} base Selection to grow from (captured when the drag began)
     */
    _applyMarquee(base, x1, y1, x2, y2) {
        this.selection = new Set(base)
        this.$container.children("frame-preview").each((_, el) => {
            const r = el.getBoundingClientRect()
            if (r.left < x2 && r.right > x1 && r.top < y2 && r.bottom > y1) {
                const ref = Number(el.dataset.ref)
                if (this.pl.frame_matches_filter($(this.pl.$articles[ref]).data("frame"))) {
                    this.selection.add(ref)
                }
            }
        })
        this.selectionBase = new Set(this.selection) // a Shift-range afterwards adds to the rubber band's pick
        this._syncSelectionClass()
    }

    /**
     * One undoable that relocates the DOM nodes `$moved` via `doFn`, restores each to its original sibling
     * on undo, and once the reorder settles reselects `reselectFrames` at their fresh indices (repainting).
     * @param {string} label
     * @param {JQuery} $moved Nodes detached/reinserted by doFn – captured now for the undo restore.
     * @param {function} doFn
     * @param {Frame[]} reselectFrames Frames to re-mark selected afterwards (their .index is reassigned by reset()).
     */
    _relocate(label, $moved, doFn, reselectFrames) {
        const pl = this.pl
        // Restores replay in document order so an earlier node that was another's original prev-sibling is
        // back in place before the later one references it.
        const restores = $moved.toArray().map(el => {
            const $f = $(el), $prev = $f.prev(), $parent = $f.parent()
            return $prev.length ? () => $f.insertAfter($prev) : () => $f.prependTo($parent)
        })
        pl.changes.undoable(label, doFn, () => restores.forEach(r => r()), () => {
            // the cursor frame if it travelled, else the first moved one, is kept in view
            const focus = reselectFrames.find(f => f === pl.frame) ?? reselectFrames[0]
            pl.resetAndGo(this.isDisplayed ? focus?.$frame : null)
            this.selection = new Set(reselectFrames.map(f => f.index))
            this.selectionBase = new Set(this.selection)
            this.anchor = null
            if (this.isDisplayed) {
                this._syncSelectionClass()
            }
        })
    }

    /**
     * Move the whole selection (or the cursor frame alone) as one block, one undoable. Rather than moving
     * the block, it hops the (up to) one row's / one column's worth of NON-selected frames adjacent to the
     * block over to its far side: the block slides the opposite way and the move is perfectly symmetric, so
     * Ctrl+Down then Ctrl+Up returns to the exact original layout (may cross section boundaries).
     * @param {"up"|"down"|"left"|"right"} dir
     */
    moveSelection(dir) {
        const pl = this.pl
        if (this.pasteTarget?.is("section")) {
            // cursor pinned on a section ribbon: Ctrl+Arrow moves that whole section one sibling step
            pl.section_controller.moveSectionStep(this.pasteTarget, dir === "up" || dir === "left" ? -1 : 1)
            return
        }
        const indices = (this.hasSelection() ? [...this.selection] : [pl.index]).sort((a, b) => a - b)
        const forward = dir === "down" || dir === "right"
        const step = (dir === "up" || dir === "down") ? this.columns : 1
        const selSet = new Set(indices)
        const N = pl.$articles.length

        const pivots = []
        if (forward) {
            for (let i = indices[indices.length - 1] + 1; i < N && pivots.length < step; i++) {
                if (!selSet.has(i)) pivots.push(i)
            }
        } else {
            for (let i = indices[0] - 1; i >= 0 && pivots.length < step; i--) {
                if (!selSet.has(i)) pivots.push(i)
            }
        }
        if (!pivots.length) {
            pl.shake()
            return
        }
        pivots.sort((a, b) => a - b)

        const $pivots = $(pivots.map(i => pl.$articles[i]))
        const $blockFirst = $(pl.$articles[indices[0]])
        const $blockLast = $(pl.$articles[indices[indices.length - 1]])
        const movedFrames = indices.map(i => $(pl.$articles[i]).data("frame"))

        this._relocate(`Move ${movedFrames.length} frames`, $pivots,
            () => forward ? $blockFirst.before($pivots) : $blockLast.after($pivots),
            movedFrames)
    }

    /** Drag-drop of a multi-selection: move every selected frame next to `targetRef` (before/after it). */
    moveSelectionBeside(targetRef, before) {
        const pl = this.pl
        targetRef = Number(targetRef)
        const frames = this.selectedFrames()
        if (frames.some(f => f.index === targetRef)) {
            return // dropped onto one of the dragged frames – no-op
        }
        const $frames = $(frames.map(f => f.$frame[0]))
        const $target = $(pl.$articles[targetRef])
        this._relocate(`Move ${frames.length} frames`, $frames,
            () => $target[before ? "before" : "after"]($frames), frames)
    }

    /** Drag-drop of a multi-selection onto a section ribbon: prepend every selected frame into it. */
    putSelectionIntoSection(section) {
        const frames = this.selectedFrames()
        const $frames = $(frames.map(f => f.$frame[0]))
        this._relocate(`Move ${frames.length} frames to section`, $frames,
            () => $(section).prepend($frames), frames)
    }

    /** Move the selection (or the cursor frame alone) into a new section right after their own section, and
     * let the user name it at once. */
    selectionToNewSection() {
        this.framesToNewSection(this.selectedFrames())
    }

    /** Move `frames` into a new section (see SectionController.moveIntoNewSection), keep them selected and
     * open the new section's name for editing. @param {Frame[]} frames */
    framesToNewSection(frames) {
        this._toNewSection(`Move ${frames.length} frame${frames.length > 1 ? "s" : ""} to a new section`,
            $(frames.map(f => f.$frame[0])), frames, true)
    }

    /** "Start a new section here": the cursor frame and everything after it in its section move into a new
     * section right after that one – the section is split in two. */
    splitSectionHere() {
        const pl = this.pl
        const $frame = pl.frame.$frame
        const $container = $frame.parent().closest("section, main")
        const $top = $frame.parentsUntil($container).last() // a <div> wrapper the frame sits in, if any
        const $start = $top.length ? $top : $frame
        if (!$start.prevAll().length) {
            this.hud.info("The section already starts here")
            return
        }
        this._toNewSection(`Split section ${pl.section_controller.getSectionName($container)}`,
            $start.add($start.nextAll()), [pl.frame], false)
    }

    /**
     * @param {string} label
     * @param {JQuery} $moved
     * @param {Frame[]} frames The frames to focus (the cursor one if among them, else the first) and maybe select.
     * @param {boolean} select Whether `frames` end up selected.
     */
    _toNewSection(label, $moved, frames, select) {
        const pl = this.pl
        let first = true
        pl.section_controller.moveIntoNewSection($moved, label, section => {
            pl.resetAndGo(this.isDisplayed ? (frames.find(f => f === pl.frame) ?? frames[0])?.$frame : null)
            if (select) {
                this.selection = new Set(frames.map(f => f.index))
                this.anchor = null
            }
            if (this.isDisplayed) {
                this._syncSelectionClass()
                if (first) { // only right after the move – not on undo/redo
                    this.$container.children("section-controller").filter((_, el) => $(el).data("section") === section)
                        .find(".section-title-name").first().trigger("click")
                }
            }
            first = false
        })
    }

    /**
     * Toggle tag `n` on every selected frame as one undoable (`n` null/0 clears). Bulk-consistent: if all
     * selected frames already carry `n` it is removed from all, otherwise added to all.
     * @param {?number} n
     */
    tagSelection(n) {
        this.tagFrames(this.selectedFrames(), n)
    }

    /**
     * A digit on a pinned ribbon: tag (toggle, as tagSelection) every frame of its section – the ribbon is
     * what the cursor shows, so it wins over a selection made elsewhere. Says how many frames it touched,
     * since a stray key may change dozens of them at once.
     * @param {?number} n
     */
    tagPinned(n) {
        const frames = this.pinnedFrames()
        if (!frames.length) {
            this.hud.info(`No frames in ${this._pinnedName()}`)
            return
        }
        const label = this.tagFrames(frames, n)
        this.hud.info(`${label} of ${this._pinnedName()} – Ctrl+Z takes it back`)
    }

    /**
     * Toggle tag `n` on `frames` as one undoable (see tagSelection).
     * @param {Frame[]} frames
     * @param {?number} n
     * @returns {string} What was done, ex. "Tag 3 on 12 frames".
     */
    tagFrames(frames, n) {
        const pl = this.pl
        const snap = frames.map(f => ({ f, before: f.get_tags() }))
        let label, apply
        if (!n) {
            label = `Clear tags on ${frames.length} frames`
            apply = () => []
        } else {
            const allHave = snap.every(({ before }) => before.includes(n))
            label = `${allHave ? "Untag" : "Tag"} ${n} on ${frames.length} frames`
            apply = ({ before }) => allHave
                ? before.filter(t => t !== n)
                : (before.includes(n) ? before : [...before, n].sort((a, b) => a - b))
        }
        pl.changes.undoable(label,
            () => snap.forEach(s => s.f.write_tags(apply(s))),
            () => snap.forEach(({ f, before }) => f.write_tags(before)))
        return label
    }

    /** Delete every selected frame as one undoable, then land the cursor on a surviving frame.
     * When the cursor is pinned on a section (paste target) instead of a frame, delete that section. */
    deleteSelection() {
        const pl = this.pl
        if (this.pasteTarget) {
            pl.section_controller.deleteSection(this.pasteTarget)
            this.pasteTarget = null
            this._syncSelectionClass()
            return
        }
        const frames = this.selectedFrames()
        // Deliberately not frames[0].delete() here: that goes through Frame's debounced scheduleReset
        // (meant to coalesce rapid-fire ✖-button clicks), which lands the cursor ~150ms later. In the grid,
        // an arrow-key press right after Delete would then compute its target off the stale, pre-deletion
        // layout (colMap/rowOf/$framesSections) and jump to the wrong tile. Resetting synchronously, like
        // the multi-frame branch below already does, keeps grid navigation state consistent immediately.
        const snaps = frames.map(f => {
            const $frame = f.$frame
            const $prev = $frame.prev()
            const $parent = $frame.parent()
            return { $frame, reinsert: $prev.length ? () => $frame.insertAfter($prev) : () => $frame.prependTo($parent) }
        })
        const landing = Math.min(...frames.map(f => f.index))
        pl.changes.undoable(frames.length === 1 ? "Delete frame" : `Delete ${frames.length} frames`,
            () => snaps.forEach(s => s.$frame.detach()),
            () => snaps.forEach(s => s.reinsert()),
            () => {
                this.selection.clear()
                this.selectionBase.clear()
                this.anchor = null
                pl.reset()
                const target = pl.$articles[Math.min(landing, pl.$articles.length - 1)] ?? pl.$articles.get(-1)
                pl.goToFrame($(target).data("frame")?.index ?? 0)
                this._syncSelectionClass()
            })
    }

    // ---- Clipboard (copy / cut / paste) -----------------------------------------------------------
    // Copy serializes the selected frames so a paste inserts fresh clones; cut keeps the live frames so a
    // paste moves them. Paste drops the frames right after the current cursor frame. Both keybinding styles
    // are wired in Operation.gridInit (Ctrl+C/X/V and Ctrl+Insert / Shift+Delete / Shift+Insert).

    /**
     * Serialize frames for the clipboard, stripping the live transient state (inline position `style`,
     * `sli-preloaded`, generated `sli-templated` children) so a pasted clone loads its preview from
     * scratch instead of inheriting a "already positioned & preloaded" corpse that never renders.
     * @param {Frame[]} frames
     * @returns {string[]}
     */
    _serialize(frames) {
        return frames.map(f => {
            const $c = f.$frame.clone().removeAttr("style").removeAttr("sli-preloaded")
            $c.find("[sli-templated]").remove()
            return $c[0].outerHTML
        })
    }

    /** Remember the selection for a clone-on-paste copy – or, on a pinned section ribbon with nothing
     * selected, the whole section (see copySection). */
    copySelection() {
        if (this.pasteTarget?.is("section")) {
            this.copySection(this.pasteTarget)
            return
        }
        const frames = this.selectedFrames()
        if (!frames.length) {
            return
        }
        this.clipboard = { html: this._serialize(frames), cut: false, frames }
        this.pl.hud.info(`Copied ${frames.length} frames`)
        this._syncSelectionClass()
    }

    /** Remember the selection for a move-on-paste cut – or, on a pinned section ribbon with nothing selected,
     * the whole section (as Delete and Ctrl+Arrow act on it there). */
    cutSelection() {
        if (this.pasteTarget?.is("section")) {
            this.cutSection(this.pasteTarget)
            return
        }
        const frames = this.selectedFrames()
        if (!frames.length) {
            return
        }
        this.clipboard = { html: this._serialize(frames), cut: true, frames }
        this.pl.hud.info(`Cut ${frames.length} frames`)
        this._syncSelectionClass()
    }

    /**
     * Where a paste would put the clipboard right now – the one place that decides it, shared by paste()
     * and the insertion marker painted by _syncSelectionClass: into a pinned section ribbon (see
     * togglePasteTarget) as its first frames, otherwise right after the cursor frame.
     * @returns {?{$section?: JQuery, $after?: JQuery}} null when there is nothing to paste or no valid
     * spot (a cut whose frames are all gone, or the cursor sitting on one of the cut frames itself).
     */
    pasteDestination() {
        const clip = this.clipboard
        if (!clip?.html?.length) {
            return null
        }
        const live = clip.cut ? clip.frames.filter(f => f.$frame.parent().length) : null // still in the DOM
        if (live && !live.length) {
            return null
        }
        if (this.pasteTarget) {
            return { $section: this.pasteTarget }
        }
        const $cursor = this.pl.frame?.$frame
        if (!$cursor?.length || live?.some(f => f.index === this.pl.index)) {
            return null
        }
        return { $after: $cursor }
    }

    /** Insert the clipboard at pasteDestination() – cloning on copy, moving on cut – as one undoable.
     * The pasted frames end up selected, the cursor and the anchor on the first of them and the selection
     * base (see selectionBase) being exactly them – they stay selected like any other selection. Undo puts
     * back the state from before the paste, a cut clipboard included, so the frames can be pasted again. */
    paste() {
        const pl = this.pl
        const clip = this.clipboard
        if (clip?.section) {
            this._pasteSection()
            return
        }
        const dest = this.pasteDestination()
        if (!dest) {
            pl.shake() // nothing to paste, or pasting onto one of the cut frames itself
            return
        }
        const before = {
            frame: pl.frame, selection: new Set(this.selection), anchor: this.anchor,
            base: new Set(this.selectionBase), pasteTarget: this.pasteTarget,
        }
        const insert = $nodes => dest.$section ? dest.$section.prepend($nodes) : dest.$after.after($nodes)
        let $frames, restore
        if (clip.cut) {
            $frames = $(clip.frames.filter(f => f.$frame.parent().length).map(f => f.$frame[0]))
            // Restores replay in document order (see _relocate)
            const restores = $frames.toArray().map(el => {
                const $f = $(el), $prev = $f.prev(), $parent = $f.parent()
                return $prev.length ? () => $f.insertAfter($prev) : () => $f.prependTo($parent)
            })
            restore = () => restores.forEach(r => r())
        } else {
            $frames = $(clip.html.map(h => $(h)[0])) // fresh clones
            restore = () => $frames.detach()
        }
        let done = false
        pl.changes.undoable(`${clip.cut ? "Move" : "Paste"} ${$frames.length} frames`,
            () => {
                insert($frames)
                done = true
                if (clip.cut && this.clipboard === clip) {
                    this.clipboard = null // the cut is spent – its frames un-grey
                }
            },
            () => {
                restore()
                done = false
                if (clip.cut && !this.clipboard) {
                    this.clipboard = clip // the cut is live again – Ctrl+V can put the frames elsewhere
                }
            },
            () => {
                if (done) {
                    pl.resetAndGo(this.isDisplayed ? $frames.first() : null)
                    this.selection = new Set($frames.toArray().map(el => $(el).data("frame")?.index).filter(i => i != null))
                    this.selectionBase = new Set(this.selection)
                    this.anchor = $frames.first().data("frame")?.index ?? null // Shift+arrow extends the pasted block
                    this.pasteTarget = null
                } else {
                    pl.resetAndGo(this.isDisplayed && before.frame?.$frame.parent().length ? before.frame.$frame : null)
                    this.selection = new Set(before.selection)
                    this.anchor = before.anchor
                    this.selectionBase = new Set(before.base)
                    this.pasteTarget = before.pasteTarget
                }
                if (this.isDisplayed) {
                    this._syncSelectionClass()
                }
            })
    }

    /**
     * Put the whole `$section` on the clipboard for a move-on-paste (Ctrl+X on its pinned ribbon, or the
     * ribbon's move ▾ cut): its ribbon and frames grey out until Ctrl+V (see _pasteSection); Escape drops it.
     * @param {JQuery} $section
     */
    cutSection($section) {
        if (!$section.is("section")) {
            this.pl.shake()
            return
        }
        const frames = $section.find(FRAME_TAGS).toArray().map(el => $(el).data("frame")).filter(Boolean)
        this.clipboard = { html: [], cut: true, frames, section: $section }
        this.hud.info(`Cut section ${this.quotedName($section)} – go where it belongs, Tab picks before / into / after, Ctrl+V puts it there`)
        this._syncSelectionClass()
    }

    /**
     * Put a snapshot of the whole `$section` on the clipboard for a clone-on-paste (Ctrl+C on its pinned
     * ribbon, or the ribbon's move ▾ copy) – each Ctrl+V then inserts a fresh copy (see _pasteSection).
     * @param {JQuery} $section
     */
    copySection($section) {
        if (!$section.is("section")) {
            this.pl.shake()
            return
        }
        const frames = $section.find(FRAME_TAGS).toArray().map(el => $(el).data("frame")).filter(Boolean)
        const $clone = $section.clone()
        // the same stripping as _serialize does for single frames
        $clone.find(FRAME_TAGS).removeAttr("style").removeAttr("sli-preloaded")
        $clone.find("[sli-templated]").remove()
        this.clipboard = { html: [], cut: false, frames, section: $section, sectionHtml: $clone[0].outerHTML }
        this.hud.info(`Copied section ${this.quotedName($section)} – go where it belongs, Tab picks before / into / after, Ctrl+V puts a copy there`)
        this._syncSelectionClass()
    }

    /**
     * The places a section on the clipboard can go from where the cursor is now, the default first –
     * Tab / Shift+Tab walk them (see cycleSectionPaste):
     * - on a section's ribbon: before it, into it (as its last subsection), after it;
     * - on a frame: after its section, into it (at its end), before it – or, for a frame sitting loose in
     *   <main>, right after / before that frame;
     * - on the presentation's ribbon: at the end of the presentation, at its start.
     * @typedef {{$ref: JQuery, where: "before"|"after"|"into"|"start", label: string, invalid?: boolean}} SectionPasteOption
     * @returns {SectionPasteOption[]}
     */
    _sectionPasteOptions() {
        const name = $s => this.quotedName($s)
        /** where the slot sits, unless it is the top level: "(in »Week 1«)" */
        const within = $el => $el.parent("section").length ? ` (in ${name($el.parent())})` : ""
        const $pinned = this.pasteTarget
        /** @type {SectionPasteOption[]} */
        let options
        if ($pinned?.is("main")) {
            options = [
                { $ref: $pinned, where: "into", label: "at the end of the presentation" },
                { $ref: $pinned, where: "start", label: "at the start of the presentation" },
            ]
        } else {
            const $ref = $pinned ?? this._currentSection()
            if ($ref.length) {
                /** @type {SectionPasteOption[]} */
                const ribbon = [
                    { $ref, where: "before", label: `before ${name($ref)}${within($ref)}` },
                    { $ref, where: "into", label: `into ${name($ref)} as its last subsection` },
                    { $ref, where: "after", label: `after ${name($ref)} and all its frames${within($ref)}` },
                ]
                options = $pinned ? ribbon : [ribbon[2], ribbon[1], ribbon[0]]
            } else { // a frame loose in <main>
                const $frame = this.pl.frame.$frame
                const frame = `frame ${this.pl.index + 1}`
                options = [
                    { $ref: $frame, where: "after", label: `after ${frame}` },
                    { $ref: $frame, where: "before", label: `before ${frame}` },
                ]
            }
        }
        const $clip = this.clipboard?.section
        if (this.clipboard?.cut && $clip) {
            for (const o of options) {
                if ($clip.is(o.$ref) && o.where === "into" || $.contains($clip[0], o.$ref[0])) {
                    o.invalid = true
                    o.label = `${o.label} – not into itself`
                }
            }
        }
        return options
    }

    /** Where a section paste goes now: the option of _sectionPasteOptions Tab has chosen for this very spot
     * (a cursor move starts again from the spot's default). */
    _sectionPasteDestination() {
        const options = this._sectionPasteOptions()
        const spot = (this.pasteTarget ?? this.pl.frame.$frame)[0]
        const i = this._sectionPasteChoice?.spot === spot ? this._sectionPasteChoice.i : 0
        return options[((i % options.length) + options.length) % options.length]
    }

    /** Tab / Shift+Tab while a section is on the clipboard: the next / previous place it can go from here
     * (see _sectionPasteOptions) – shown on the ribbons and spelled out in the selection badge.
     * @param {1|-1} dir
     * @returns {boolean} False when there is no section on the clipboard (the Tab is left to the browser).
     */
    cycleSectionPaste(dir) {
        if (!this.clipboard?.section) {
            return false
        }
        const spot = (this.pasteTarget ?? this.pl.frame.$frame)[0]
        const i = this._sectionPasteChoice?.spot === spot ? this._sectionPasteChoice.i : 0
        this._sectionPasteChoice = { spot, i: i + dir }
        this._syncSelectionClass()
        this.hud.info(`Ctrl+V puts it ${this._sectionPasteDestination().label}`)
        return true
    }

    /** Paste the section clipboard (see cutSection/copySection) at _sectionPasteDestination(), one undoable:
     * a cut moves the section, a copy inserts a fresh clone and stays on the clipboard. The pasted section
     * ends up pinned (its collapsed ancestors expanded, so it is where the cursor is).
     * Undoing a moved cut brings it back to the clipboard, so it can be pasted elsewhere. */
    _pasteSection() {
        const pl = this.pl
        const clip = this.clipboard
        const $section = clip.section
        const dest = this._sectionPasteDestination()
        if (dest.invalid) {
            pl.shake()
            this.hud.info("A section cannot go into itself – move the cursor out of it")
            return
        }
        const { $ref } = dest
        // "start" of <main> = before whatever comes first there; nothing there yet = simply into it
        const $first = $ref.children(`section, ${FRAME_TAGS}`).first()
        /** @type {[JQuery, "before"|"after"|"into"]} */
        const [$to, where] = dest.where !== "start" ? [$ref, dest.where] : $first.length ? [$first, "before"] : [$ref, "into"]
        const name = this.quotedName($section)
        const land = $s => {
            this.pasteTarget = $s
            $s.parents("section").each((_, el) => { this.collapsedSections.delete(el) })
            this._refreshRibbonExpandedAttrs()
            this._refreshCollapsedVisibility()
            this._syncSelectionClass()
            this._scrollToSection($s)
        }
        if (!clip.cut) {
            const $clone = $(clip.sectionHtml)
            pl.changes.undoable(`Paste section ${name}`,
                () => where === "into" ? $clone.appendTo($to) : $to[where]($clone),
                () => $clone.detach(),
                () => {
                    pl.resetAndGo()
                    if ($clone.parent().length) {
                        this.isDisplayed && land($clone)
                    } else {
                        this.pasteTarget = null
                        this.isDisplayed && this._syncSelectionClass()
                    }
                })
            this.hud.info(`Pasted a copy of ${name} ${dest.label}`)
            return
        }
        if (!$section.parent().length) { // deleted meanwhile
            this.clipboard = null
            this._syncSelectionClass()
            pl.shake()
            return
        }
        this.clipboard = null // cleared before the move so the rebuilt grid drops the "cut" marks
        if (!pl.section_controller.moveSectionTo($section, $to, where, moved => {
            this.clipboard = moved ? null : clip // an undone move puts the cut back on the clipboard
            if (moved) {
                land($section)
            }
        })) {
            this.clipboard = clip // already right there
            this._syncSelectionClass()
            pl.shake()
            this.hud.info(`${name} already is ${dest.label}`)
            return
        }
        this.hud.info(`Moved ${name} ${dest.label} – Ctrl+Z takes it back`)
    }
}
