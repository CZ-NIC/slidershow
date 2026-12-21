class Session {
    /** @param {Playback} playback */
    constructor(playback) {
        this.playback = playback
    }

    restore(init = false) {
        const pl = this.playback
        const hash = window.location.hash.substring(1)
        const [indexPart, paramsPart] = hash.split("?")

        // Parse state from URLSearchParams (e.g., #6?duration=5&progress&editing)
        if (paramsPart) {
            this.restore_state(new URLSearchParams(paramsPart))
        }

        pl.index = Math.min(Math.max(0, Number(indexPart) - 1), pl.$articles.length - 1)

        // a real DOM element ID attribute in hash, not a frame number
        if (isNaN(pl.index)) {  // ex : #foo <section id=foo>
            // Why the reg? For security feeling, leave just signs allowed in the ID attr.
            let $anchor = $("#" + indexPart.replace(/[^a-zA-Z0-9_\-\.]/g, ''))
            pl.goToArticle($anchor.is("section") ? $anchor.find(FRAME_TAGS) : $anchor)
            return
        }

        if (init) {
            pl.goToFrame(pl.index, true, true)
        } else {
            pl.goToFrame(pl.index)
        }
    }

    /** @param {URLSearchParams} searchParams */
    restore_state(searchParams) {
        const pl = this.playback
        let tag_filter_values = []

        // Iterate over all parameters; keys may appear multiple times (e.g. tag-filter=1&tag-filter=2)
        for (const [key, value] of searchParams) {
            switch (key) {
                case "duration":
                    // Auto-forward from the hash. Overrides the authored default by
                    // setting `sli-duration` on <main>, where prop() ends its walk.
                    if (!isNaN(parseFloat(value))) {
                        prop_write($main, "duration", parseFloat(value))
                    }
                    break;
                case "editing":
                    pl.editing_mode = true
                    pl.operation.sync_groups()
                    break;
                case "tagging":
                    pl.tagging_mode = true
                    pl.operation.sync_groups()
                    break;
                case "tag-filter":
                    // Collect all tag-filter values (may appear multiple times)
                    const tagId = Number(value)
                    if (!isNaN(tagId)) {
                        tag_filter_values.push(tagId)
                    }
                    break;
                case "tag-names":
                    prop_write($main, "tag-names", value)
                    break;
                case "loop-presentation":
                    // Wrap from the last frame back to the first (kiosk playback). Sets the same
                    // <main sli-loop-presentation> the toggle command and the menu "Kiosk" button write.
                    prop_write($main, "loop-presentation", "true")
                    break;
                case "backdrop":
                    // Blurred backdrop behind photos: auto/blur/none, the same <main sli-backdrop> Shift+B cycles.
                    prop_write($main, "backdrop", value)
                    break;
                case "transition":
                    // Frame transition move/fade/none – the same <main sli-transition> the authored default sits on.
                    prop_write($main, "transition", value)
                    break;
                case "transition-duration":
                    if (!isNaN(parseFloat(value))) {
                        prop_write($main, "transition-duration", parseFloat(value))
                    }
                    break;
                case "tag-hidden-mode":
                    // Presenter's live override of how hidden-tag frames are treated (Operation._cycleTagHiddenMode).
                    // Sets the same <main sli-tag-hidden-mode> the cycle command writes.
                    prop_write($main, "tag-hidden-mode", value)
                    break;
                case "progress":
                    // Countdown-to-next bar. Off by default; presetting it from the hash mirrors thumbnails/grid.
                    if (!pl.hud.progress_visible) {
                        pl.hud.toggle_progress()
                    }
                    break;
                case "print-pdf":
                    // reveal.js parity: a URL that lays the presentation out for the browser's own
                    // "Save as PDF". Deferred – the frames are not positioned (nor is the playback
                    // even started) at the time the hash is parsed. `print-pdf=0` flattens the steps.
                    setTimeout(() => pl.menu.pdf.build({ include_steps: value !== "0" }))
                    break;
                case "no-steps":
                    pl.step_disabled = true
                    break
                case "save-data":
                    // Explicit in the hash, so it must not be overridden by the connection's own
                    // Save-Data header on the next `change` event (see DataSaver.listen).
                    pl.dataSaver._explicit = true
                    pl.dataSaver.set(value !== "0")
                    break;
                case "thumbnails":
                    if (!pl.hud.thumbnails_visible) {
                        pl.hud.toggle_thumbnails()
                    }
                    break;
                case "grid":
                    if (!pl.hud.grid_visible) {
                        pl.hud.toggle_grid()
                    }
                    break;
                case "properties":
                    if (!pl.hud.properties_visible) {
                        pl.hud.toggle_properties()
                    }
                    break;
                case "aux":
                    // Auxiliary window sector→pane assignment (AuxWindow.set_layout). Like the grid's
                    // view options this belongs to whoever is presenting, not to the presentation.
                    pl.aux_window.set_layout(value.split(","), null, false)
                    break;
                case "aux-size":
                    // …and the three splits it is divided by. Independent of `aux` and may come in
                    // either order, hence passing the layout back in unchanged.
                    pl.aux_window.set_layout(pl.aux_window.layout, value.split(","), false)
                    break;
                case "grid-tile":
                    // Grid tile shape (GridController.cycleTileShape). Session-only by design: a view
                    // preference of whoever is browsing, never written into the presentation itself.
                    pl.hud.grid.setTileShape(value)
                    break;
                case "grid-labels":
                    pl.hud.grid.setTileLabels(value)
                    break;
                case "grid-fit":
                    pl.hud.grid.setTileFit(value)
                    break;
                case "grid-video":
                    // How the grid's and the ribbon's video tiles picture the video (Hud.cycle_video_mode).
                    pl.hud.set_video_mode(value, false)
                    break;
                case "aux-video":
                    // …and the aux window's own pick (AuxWindow.cycle_video_mode).
                    pl.aux_window.set_video_mode(value, false)
                    break;
                case "map-disabled":
                    // already handled at program start
                    // NOTE undocumented feature: Append this to file name to disable maps `#6?map-disabled`
                    break;
                case "start":
                    // Hash-triggered autostart flag (actual start happens in Menu constructor to skip splash)
                    break;
                case WebSave.TOKEN_KEY: // read by web_save.js already
                    break;
                default:
                    console.warn("[slidershow] Unknown hash key:" + key)
                    break;
            }
        }

        // Apply collected tag-filter values (replace, don't append)
        if (tag_filter_values.length) {
            pl.tag_filter = tag_filter_values
            pl.hud.refresh_tag_filter_icon()
        }
    }


    store() {
        const index = this.playback.index + 1
        const params = new URLSearchParams()

        const duration = $main.attr("sli-duration")
        if (duration !== undefined) {
            params.set("duration", duration)
        }
        if (prop("loop-presentation", $main)) {
            params.set("loop-presentation", "")
        }
        const backdrop = $main.attr("sli-backdrop")
        if (backdrop !== undefined) {
            params.set("backdrop", backdrop)
        }
        for (const key of ["transition", "transition-duration"]) {
            const value = $main.attr("sli-" + key)
            if (value !== undefined) {
                params.set(key, value)
            }
        }
        if (this.playback.hud.progress_visible) {
            params.set("progress", "")
        }
        if (this.playback.editing_mode) {
            params.set("editing", "")
        }
        if (this.playback.tagging_mode) {
            params.set("tagging", "")
        }
        if (this.playback.tag_filter.length) {
            this.playback.tag_filter.forEach(tagId => {
                params.append("tag-filter", String(tagId))
            })
        }
        if (this.playback.tag_hidden_mode !== "dim") {
            params.set("tag-hidden-mode", this.playback.tag_hidden_mode)
        }
        if (this.playback.frame.tag_names().length) {
            // Pipe-delimited with backslash-escape (see formatPipeList in static.js)
            params.set("tag-names", formatPipeList(this.playback.frame.tag_names()))
        }
        if (this.playback.step_disabled) {
            params.set("no-steps", "")
        }
        if (this.playback.dataSaver.active) {
            params.set("save-data", "")
        }
        if (this.playback.hud.$hud_thumbnails.is(":visible")) {
            params.set("thumbnails", "")
        }
        if (this.playback.hud.$hud_grid.is(":visible")) {
            params.set("grid", "")
        }
        if (this.playback.hud.$hud_properties.is(":visible")) {
            params.set("properties", "")
        }
        // The auxiliary window's sector→pane assignment – the presenter's own view preference, hence
        // the hash and not the document. Trailing sectors left at their default are dropped (a missing
        // one restores to that very default), so the built-in layout serializes to nothing at all.
        const aux = [...this.playback.aux_window.layout]
        while (aux.length && aux[aux.length - 1] === AUX_LAYOUT_DEFAULT[aux.length - 1]) {
            aux.pop()
        }
        if (aux.length) {
            params.set("aux", aux.join(","))
        }
        const aux_size = this.playback.aux_window.sizes
        if (aux_size.join(",") !== AUX_SIZE_DEFAULT.join(",")) {
            params.set("aux-size", aux_size.join(","))
        }
        // The grid's view options – all three are the browsing person's, never the presentation's (see
        // GridController.tile_shape), so they ride in the hash and only when off their default.
        const grid = this.playback.hud.grid
        if (grid.tile_shape) {
            params.set("grid-tile", grid.tile_shape)
        }
        if (grid.tile_labels !== "off") {
            params.set("grid-labels", grid.tile_labels)
        }
        if (grid.tile_fit !== "cover") {
            params.set("grid-fit", grid.tile_fit)
        }
        // The video modes – only a pick is kept, so the default can keep following the data saver.
        if (this.playback.hud.videoModes.mode) {
            params.set("grid-video", this.playback.hud.videoModes.mode)
        }
        if (this.playback.aux_window.video_mode) {
            params.set("aux-video", this.playback.aux_window.video_mode)
        }
        if (!MAP_ENABLE) {
            params.set("map-disabled", "")
        }

        const paramString = params.toString()
        // The save-to-web admin token (web_save.js) rides along last, so that a reload can still save.
        const hash = WebSave.hash_with_token(index + (paramString ? `?${paramString}` : ""))
        // update the hash without triggering hashchange event
        history.replaceState(null, null, document.location.pathname + document.location.search + '#' + hash)
    }

    get docname() {
        return docname()
    }

    /** Name for the exported/downloaded file – follows the presentation name (see `export_filename()`). */
    get export_filename() {
        return export_filename()
    }

}