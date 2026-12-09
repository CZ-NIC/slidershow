/**
 * @typedef {"Frame"|"Section"|"Main"} PanelLevel A tab of the panel.
 * @typedef {Object} PropertyRow One property on one element.
 * @property {string} p Property name (ex: 'duration')
 * @property {PropertyDef} def
 * @property {PropertyLevel} level
 * @property {Element} el The element the row reads and writes.
 */

/**
 * The properties panel (Alt+P): every `sli-*` property of the current frame, its media and its ancestors,
 * rendered from `PROPERTIES` (properties.js) as level tabs (Frame / Section / Main) with collapsible groups
 * and a filter.
 *
 * The panel holds no copy of the values: a row reads the attribute when rendered and writes it through
 * `Playback.set_prop()`. Every `prop_write()` anywhere announces itself (`sli-prop` event), so the panel
 * re-renders whenever a property changes, whoever changed it (a hotkey, undo, the tagging dialog…).
 */
class PropertyPanel {
    /** Tag name of each level's element, as the rows' `data-el-tag` says. */
    static LEVEL_TAGS = /** @type {Record<PanelLevel, string[]>} */ ({ Frame: ["IMG", "VIDEO", "ARTICLE"], Section: ["SECTION"], Main: ["MAIN"] })

    /** How long a field waits after the last keystroke before it previews its value (ms). */
    static PREVIEW_DELAY = 200

    /**
     * @param {Hud} hud
     */
    constructor(hud) {
        this.hud = hud
        this.playback = hud.playback
        this.$root = hud.$hud_properties
        /** @type {PanelLevel} The tab last active – kept across re-renders and frames. */
        this.activeLevel = "Frame"
        /** @type {Set<string>} Groups open – kept across re-renders and frames. All open by default. */
        this.openGroups = new Set(PROPERTY_GROUPS)
        /** @type {Record<"step-points"|"video-points", ?PointsEditor>} The current frame's point editors. */
        this._points = { "step-points": null, "video-points": null }
        /** @type {?Frame} The frame the editors above belong to. */
        this._pointsFrame = null
        /** A re-render is scheduled (`changed()`). */
        this._scheduled = false
        /** A field is previewing its value: its own write must not re-render the panel under the typing user. */
        this._previewing = false
        /** Bumped by every property write – the rendered Section and Main tabs are reused until it moves. */
        this._generation = 0
        /**
         * The Section and Main tabs as last rendered, for the next frame under the same ancestors to reuse.
         * @type {?{key: any[], $levels: Partial<Record<PanelLevel, JQuery>>}}
         */
        this._ancestors = null

        document.addEventListener("sli-prop", e => this._on_prop(/** @type {CustomEvent} */(e).detail))
        // Capture on window: it runs before WebHotkeys' own capture listener on document, so the panel's
        // controls keep their keys.
        window.addEventListener("keydown", e => this._keydown(e), true)
    }

    get visible() {
        return this.$root.is(":visible")
    }

    /**
     * Show or hide the panel. Opening it puts the cursor into the filter.
     */
    async toggle() {
        this.$root.toggle()
        // Both the panel and the Escape menu live in the top-right corner; the class lets the
        // stylesheet move the menu column aside for as long as the panel is there (style.css).
        $hud.toggleClass("properties-open", this.visible)
        this.hud.refresh_points_badge()
        if (this.visible && this.playback.frame) {
            // when restoring session from the hash, frame is not ready yet
            await this.render()
            this.$root.find(".prop-filter").trigger("focus")
        } else if (this.$root[0].contains(document.activeElement)) {
            /** @type {HTMLElement} */ (document.activeElement).blur()
        }
        this.playback.session.store()
    }

    /**
     * Show a group of the panel – open the panel and unfold the group, even if the user had folded it, so
     * that the result of an action outside of the panel is actually visible (ex: marking a video's trim).
     * @param {string} group One of `PROPERTY_GROUPS`.
     */
    async reveal(group) {
        this.openGroups.add(group)
        if (this.visible) {
            await this.render()
        } else {
            await this.toggle()
        }
    }

    /**
     * Something changed – re-render once the current task is through (many writes come in a burst).
     */
    changed() {
        if (!this.visible || this._scheduled) {
            return
        }
        this._scheduled = true
        // a task, not a microtask: a `change` on Tab has to let the cursor move on before we look where it is
        setTimeout(() => {
            this._scheduled = false
            if (this.visible && this.playback.frame) {
                this.render(true)
            }
        }, 0)
    }

    /**
     * A `sli-*` property was written somewhere.
     * @param {{el: Element, property: string}} detail
     */
    _on_prop({ el, property }) {
        this._generation++
        // the point editors reread their list (ex: after an undo) – unless the write was their own
        for (const editor of Object.values(this._points)) {
            if (editor && property === editor.p) {
                editor.reload()
            }
        }
        if (!this._previewing) {
            this.changed()
        }
    }

    /**
     * Follow the new frame (`Hud.refresh()` on every frame change).
     * @returns {Promise<void>}
     */
    async frame_changed() {
        this._drop_points()
        if (this.visible) {
            await this.render()
        }
    }

    /** Drop the point editors of a frame we are no longer at. */
    _drop_points() {
        if (this._pointsFrame && this._pointsFrame !== this.playback.frame) {
            Object.values(this._points).forEach(editor => editor?.blur())
            this._points = { "step-points": null, "video-points": null }
            this._pointsFrame = null
        }
    }

    /** Forget everything (the presentation was reset). */
    reset() {
        this.$root.empty()
        this._points = { "step-points": null, "video-points": null }
        this._pointsFrame = null
        this._ancestors = null
    }

    /**
     * The point editor of the current frame's media – built on first need, also without the panel open
     * (the corner badge, Alt+s / Alt+v).
     * @param {"step-points"|"video-points"} p
     * @returns {?PointsEditor} Null when the frame's media cannot carry such points.
     */
    points(p) {
        const frame = this.playback.frame
        const $actor = frame?.$actor
        if (!$actor?.length || $actor.prop("tagName") !== (p === "step-points" ? "IMG" : "VIDEO")) {
            return null
        }
        if (this._pointsFrame !== frame) {
            this._drop_points()
            this._pointsFrame = frame
        }
        return this._points[p] ??= new PointsEditor(this.playback, $actor, p)
    }

    /** @returns {?PointStep} The point being live-edited (state 2), if any. */
    get editing_point() {
        return Object.values(this._points).find(editor => editor?.activePoint)?.activePoint ?? null
    }

    /** Save and leave whatever point is being live-edited. */
    save_points() {
        Object.values(this._points).forEach(editor => editor?.activePoint && editor.leave())
    }

    /** @returns {ActorKind} What the current frame shows – decides which properties are offered. */
    _kind() {
        const frame = this.playback.frame
        const $actor = frame.$actor
        return /** @type {ActorKind} */ ($actor.length ? $actor.prop("tagName").toLowerCase() : frame.$frame.is("article-map") ? "map" : "text")
    }

    /**
     * The rows of the current frame, by level: the media and the frame itself, then every section around
     * it, then main. A property appears on each level it may be set on (`PropertyDef.levels`).
     * @returns {{level: PanelLevel, el: Element, rows: PropertyRow[]}[]}
     */
    _rows() {
        const pl = this.playback
        const frame = pl.frame
        const $actor = frame.$actor
        const kind = this._kind()
        const visible = (/** @type {PropertyDef} */ def) => (!def.kinds || def.kinds.includes(kind)) && (!def.when || def.when(pl))
        const rows_of = (/** @type {PropertyLevel} */ level, /** @type {Element} */ el) => Object.entries(PROPERTIES)
            .filter(([, def]) => def.levels.includes(level) && visible(def))
            .map(([p, def]) => ({ p, def, level, el }))

        /** @type {{level: PanelLevel, el: Element, rows: PropertyRow[]}[]} */
        const blocks = [{
            level: "Frame", el: frame.$frame[0],
            rows: [...($actor.length ? rows_of("actor", $actor[0]) : []), ...rows_of("article", frame.$frame[0])],
        }]
        frame.$frame.parentsUntil($main, "section").each((_, section) => {
            blocks.push({ level: "Section", el: section, rows: rows_of("section", section) })
        })
        blocks.push({ level: "Main", el: $main[0], rows: rows_of("main", $main[0]) })
        return blocks
    }

    /**
     * Build the panel for the current frame.
     * @param {boolean} keepFocus Put the cursor back where it was (a re-render under the user's hands).
     */
    async render(keepFocus = false) {
        await this.hud.fetch_help()
        const focus = keepFocus ? this._focus_state() : null
        const scroll = this.$root.scrollTop()
        const frame = this.playback.frame
        const blocks = this._rows()
        const actorRowsShared = frame.$frame.find("video, img").length > 1
        // Browsing the frames of one section changes the Frame tab only: the Section and Main tabs are the
        // same rows of the same elements, unless a property was written since (or the frame shows another
        // kind of media, which offers other properties).
        const key = [this._generation, this._kind(), ...blocks.filter(b => b.level !== "Frame").map(b => b.el)]
        const reused = this._ancestors && arraysEqual(this._ancestors.key, key) ? this._ancestors.$levels : {}
        Object.values(reused).forEach($level => $level.detach()) // out of the way of the empty() below, events kept

        const $filter = $("<input/>", { type: "search", placeholder: "🔍 Filter properties…", "class": "prop-filter" })
            .val(this._query ?? "")
        const $tabs = $("<div/>", { "class": "prop-tabs" })
        /** @type {Partial<Record<PanelLevel, JQuery>>} */
        const $levels = {}

        for (const block of blocks) {
            if (reused[block.level]) {
                $levels[block.level] = reused[block.level]
                continue
            }
            const $level = $levels[block.level] ??= $("<div/>", { "class": "prop-tab-content", "data-level": block.level })
            if (block.level === "Section" && blocks.filter(b => b.level === "Section").length > 1) {
                const title = block.el.getAttribute("sli-title") || block.el.id || "section"
                $level.append($("<p/>", { "class": "prop-section-title", text: title }))
            }
            /** @type {Record<string, HTMLElement[]>} */
            const groups = {}
            if (block.level === "Frame") {
                groups.Notes = [this._notes_row(frame)]
                if (frame.$actor.is("video")) {
                    (groups.Video ??= []).push(this._video_cut_row(frame))
                }
            }
            for (const row of block.rows) {
                const $row = this._row(row)
                // A property of the media may also be set on its <article>, applying to every media inside –
                // relevant only with more than one of them, which is rare. Hide that duplicate row unless it
                // is in use (a "+ …" link in the group reveals it).
                if (row.level === "article" && row.def.levels.includes("actor") && !actorRowsShared && !row.el.hasAttribute(`sli-${row.p}`)) {
                    $row.addClass("frame-override").prop("hidden", true)
                }
                (groups[row.def.group] ??= []).push($row[0])
            }
            for (const group of PROPERTY_GROUPS.filter(g => groups[g]?.length)) {
                const rows = groups[group]
                const $details = $("<details/>", { "class": "prop-group", "data-group": group })
                    .prop("open", this.openGroups.has(group))
                    .append($("<summary/>", { text: group }).on("click", e => {
                        // The user's choice is taken from the click (Space/Enter on the summary click too),
                        // not from the "toggle" event: that one comes asynchronously, so it could arrive
                        // when a search has already opened every group for a while – and be ignored.
                        if (!this.$root.hasClass("searching")) {
                            this.openGroups[$details.prop("open") ? "delete" : "add"](group)
                        }
                    }), rows)
                    .appendTo($level)
                const hidden = rows.filter(row => row.hidden)
                if (hidden.length) {
                    $("<button/>", { type: "button", "class": "reveal-frame-override", "text": "+ set for the whole frame too" })
                        .on("click", e => {
                            hidden.forEach(row => { row.hidden = false })
                            $(e.currentTarget).remove()
                        })
                        .appendTo($details)
                }
            }
        }

        for (const level of /** @type {PanelLevel[]} */ (Object.keys($levels))) {
            $("<button/>", { type: "button", text: level, "data-level": level })
                .on("click", () => this._activate(level))
                .appendTo($tabs)
        }
        if (!$levels[this.activeLevel]) {
            this.activeLevel = "Frame"
        }

        this._ancestors = { key, $levels: { Section: $levels.Section, Main: $levels.Main } }
        $filter.on("input", () => this._filter(String($filter.val())))
        this.$root.empty().append(
            $("<p/>", { "class": "prop-hint", "text": "Properties panel (Alt+P) · Ctrl+↑↓ rows · Alt+PageUp/Down tabs" }),
            $filter, $tabs, ...Object.values($levels))
        this._activate(this.activeLevel)
        if (this._query) {
            this._filter(this._query)
        } else { // a reused tab: its groups follow what was folded meanwhile on another tab
            this.$root.find(".prop-group").each((_, details) => {
                /** @type {HTMLDetailsElement} */ (details).open = this.openGroups.has(details.dataset.group)
            })
        }
        this.$root.scrollTop(scroll)
        if (focus) {
            this._restore_focus(focus)
        }
    }

    /**
     * @param {PanelLevel} level
     */
    _activate(level) {
        this.activeLevel = level
        this.$root.find(".prop-tabs button").each((_, btn) => { $(btn).toggleClass("active", btn.dataset.level === level) })
        this.$root.find(".prop-tab-content").each((_, el) => { $(el).toggleClass("active", el.dataset.level === level) })
    }

    /**
     * Show only the rows matching the query, across every tab and group. Clearing it brings back the
     * groups' own open/closed state.
     * @param {string} query
     */
    _filter(query) {
        const q = query.trim().toLowerCase()
        this._query = q
        const $root = this.$root
        $root.toggleClass("searching", Boolean(q))
        $root.find(".prop-group").each((_, det) => {
            const details = /** @type {HTMLDetailsElement} */ (det)
            let any = false
            $(details).children(".prop-row").each((_, row) => {
                const match = !q || row.dataset.property.toLowerCase().includes(q)
                if (match && q && row.hidden) {
                    row.hidden = false // a search hit reveals the frame-level duplicate for good
                }
                $(row).toggle(match)
                any ||= match
            })
            $(details).toggle(any)
            details.open = q ? true : this.openGroups.has(details.dataset.group)
        })
    }

    /**
     * A property row: label, field, its hotkey badge, a reset button when the element sets the value itself.
     * @param {PropertyRow} row
     * @returns {JQuery}
     */
    _row(row) {
        const { p, def, level, el } = row
        const own = el.getAttribute(`sli-${p}`)
        // "(frame)" tells the frame's own row from the media's one – the Frame tab is the only one with two levels
        const qualifier = level === "article" && def.levels.includes("actor") ? " (frame)" : ""
        const $row = $("<div/>", { "class": "prop-row", "data-property": p, "data-el-tag": el.tagName })
            .toggleClass("prop-own", own !== null)
            .append(this._label(p, `${p}${qualifier}`), this._field(row, own))
        if (own === null && def.type !== "points") {
            // where an inherited value comes from (a mere default comes from nowhere)
            const $source = $(el).parent().closest(`[sli-${p}]`)
            if ($source.length) {
                $row.append($("<span/>", { "class": "prop-source", text: `from ${$source.prop("tagName").toLowerCase()}` }))
            }
        }
        if (def.hotkey) {
            const view_pref = this.playback.is_view_pref(el, p)
            $row.append($("<button/>", {
                type: "button", "class": "prop-hotkey", text: `⌨ ${def.hotkey}`,
                title: `Also changed by ${def.hotkey}${view_pref ? " – a viewing preference: no undo, kept in the URL" : ""}`,
            }).toggleClass("prop-view-pref", view_pref)
                .on("click", () => def.action ? def.action(this.playback) : wh.simulate(def.hotkey)))
        }
        if (def.button && level === "actor" && def.button.when(this.playback)) {
            $row.append($("<button/>", { type: "button", "class": "prop-action", text: def.button.text, title: def.button.title })
                .on("click", () => def.button.action(this.playback)))
        }
        if (own !== null && def.type !== "readonly" && def.type !== "points") {
            $row.append($("<button/>", { type: "button", "class": "prop-reset", text: "×", title: "Remove – inherit the value" })
                .on("click", () => this.playback.set_prop(el, p, null)))
        }
        if (def.type === "points") {
            this._points_row($row, row)
        }
        return $row
    }

    /**
     * @param {string} p
     * @param {string} text
     * @param {?string} help Tooltip; null queries the docs.
     * @returns {JQuery}
     */
    _label(p, text, help = null) {
        const $label = $("<label/>", { text: `${text}: `, title: help ?? this.hud.get_help(p, true, false) })
        if (help === null) {
            // ⓘ makes the otherwise invisible "the label is clickable" affordance discoverable
            $label.append($("<span/>", { "class": "prop-help-toggle", "text": "ⓘ", "title": "Documentation" }))
                .on("click", () => this._toggle_help(p, $label.parent()))
        }
        return $label
    }

    /**
     * The docs of a property, unfolded right under its row (until clicked again).
     * @param {string} p
     * @param {JQuery} $row
     */
    async _toggle_help(p, $row) {
        if ($row.children(".prop-help").remove().length) {
            return // it was open – the click closed it
        }
        await this.hud.fetch_help()
        $("<div/>", { "class": "prop-help", html: this.hud.get_help(p, false, false) }).appendTo($row)
    }

    /**
     * The field of a row, by the property's type.
     * @param {PropertyRow} row
     * @param {?string} own The element's own attribute value.
     * @returns {JQuery}
     */
    _field({ p, def, el }, own) {
        const $parent = $(el).parent()
        const inherited = $parent.length ? prop(p, $parent) : def.default
        const source = $parent.length ? prop_source(p, $parent).prop("tagName") : null
        const inherited_text = inherited === undefined || inherited === null ? "" : typeof inherited === "object" ? JSON.stringify(inherited) : String(inherited)
        const title = source ? `Inherited from ${source.toLowerCase()}: ${inherited_text}` : inherited_text ? `Default: ${inherited_text}` : ""

        if (def.type === "readonly") {
            return $("<span/>", { "class": "prop-readonly", text: own ?? (inherited_text || "–"), title })
        }
        if (def.type === "enum" || def.type === "bool") {
            const options = def.type === "bool" ? ["true", "false"] : def.options
            return $("<select/>", { "data-property": p, title })
                .append($("<option/>", { value: "", text: `inherit (${inherited_text || "–"})` }),
                    options.map(o => $("<option/>", { value: o, text: o })))
                // a bare attribute (<main sli-start>) means true
                .val(own === null ? "" : def.type === "bool" && own === "" ? "true" : own)
                .on("change", e => this.playback.set_prop(el, p, $(e.currentTarget).val() || null))
        }
        const $input = $("<input/>", {
            type: def.type === "number" ? "number" : "text",
            step: def.step,
            "data-property": p,
            placeholder: def.placeholder && !own ? def.placeholder : inherited_text,
            title,
        }).val(own ?? "")
        if (def.type === "points") {
            // JSON – committed whole, a half-typed list means nothing
            return $input.on("change", () => this._commit_points(el, p, $input))
        }
        // Preview while typing (no undo step per keystroke), one undo step for the whole edit on `change`.
        let committed = own
        let timer = null
        const value = () => {
            const v = String($input.val()).trim()
            return def.type === "number" && v !== "" && isNaN(Number(v)) ? undefined : v
        }
        return $input
            .on("input", () => {
                clearTimeout(timer)
                timer = setTimeout(() => {
                    const v = value()
                    if (v !== undefined) {
                        this._previewing = true
                        try {
                            prop_write(el, p, v)
                            this.playback.prop_applied(el, p)
                        } finally {
                            this._previewing = false
                        }
                    }
                }, PropertyPanel.PREVIEW_DELAY)
            })
            .on("change", () => {
                clearTimeout(timer)
                const v = value()
                if (v === undefined) {
                    $input.val(committed ?? "")
                    return
                }
                const before = committed
                committed = prop_serialize(p, v)
                this.playback.set_prop(el, p, v, { before })
            })
    }

    /**
     * Write a point list typed into its field as JSON.
     * @param {Element} el
     * @param {string} p
     * @param {JQuery} $input
     */
    _commit_points(el, p, $input) {
        const raw = String($input.val()).trim()
        if (raw) {
            try {
                if (!Array.isArray(JSON.parse(raw))) {
                    throw new Error("not a list")
                }
            } catch (e) {
                this.hud.info(`sli-${p}: not a JSON list of points`)
                $input.val(el.getAttribute(`sli-${p}`) ?? "")
                return
            }
        }
        this.playback.set_prop(el, p, raw || null)
    }

    /**
     * The point editor under the points row whose element the points are really in effect from: the element
     * carrying the attribute, else the media itself.
     * @param {JQuery} $row
     * @param {PropertyRow} row
     */
    _points_row($row, { p, el }) {
        const editor = this.points(/** @type {"step-points"|"video-points"} */(p))
        if (editor && editor.target === el) {
            editor.view($("<div/>", { "class": "point-wrapper" }).appendTo($row), { reorder: true })
        }
    }

    /**
     * The presenter's notes: an HTML comment, not an attribute – hence a row of its own.
     * @param {Frame} frame
     * @returns {HTMLElement}
     */
    _notes_row(frame) {
        const pl = this.playback
        let before = frame.get_notes_raw()
        const $textarea = $("<textarea/>", { rows: 5, "data-property": "notes", placeholder: "Shown in the auxiliary window (Alt+W)" })
            .val(before)
            .on("change", () => {
                const value = String($textarea.val())
                const was = before
                before = value
                const index = frame.index
                const apply = (/** @type {string} */ v, /** @type {boolean} */ restoring) => {
                    if (restoring && pl.frame !== frame) {
                        pl.goToFrame(index)
                    }
                    frame.set_notes(v || "")
                    pl.refresh_aux()
                    this.changed()
                }
                pl.changes.undoable(`Notes of frame ${index + 1}`, () => apply(value, pl.changes.performing), () => apply(was, true))
            })
        return $("<div/>", { "class": "prop-row", "data-property": "notes", "data-el-tag": "ARTICLE" })
            .append(this._label("notes", "notes", "Presenter's notes for this frame, shown in the auxiliary window (Alt+W). Markdown supported."), $textarea)[0]
    }

    /**
     * The video's trim – kept in its `sli-src` (`#t=START,STOP`), not in an attribute of its own.
     * @param {Frame} frame
     * @returns {HTMLElement}
     */
    _video_cut_row(frame) {
        const pl = this.playback
        const $actor = frame.$actor
        const cut = frame.getVideoCut($actor)
        const text = [cut.start, cut.stop].filter(v => v !== undefined).join(",")
        const parse = (/** @type {string} */ v) => v ? v.split(",").map(n => n.trim() === "" ? undefined : Number(n)) : [undefined, undefined]
        const $input = $("<input/>", { type: "text", "data-property": "video-cut", placeholder: "START[,STOP]" })
            .val(text)
            .on("change", () => {
                const [start, stop] = parse(String($input.val()))
                pl.changes.undoable(`Video cut ${$input.val() || "–"}`,
                    () => frame.setVideoCut($actor, start, stop) || this.hud.info("Not implemented changing this syntax of video URL"),
                    () => frame.setVideoCut($actor, cut.start, cut.stop),
                    () => this.changed())
            })
        return $("<div/>", { "class": "prop-row", "data-property": "video-cut", "data-el-tag": "VIDEO" })
            .append(this._label("video-cut", "video-cut"), $input)[0]
    }

    /**
     * Where the cursor is – to put it back after a re-render.
     * @returns {?{property: string, tag: string, start: ?number, end: ?number}}
     */
    _focus_state() {
        const active = /** @type {HTMLInputElement} */ (document.activeElement)
        if (!active || !this.$root[0].contains(active)) {
            return null
        }
        if (active.classList.contains("prop-filter")) {
            return { property: "", tag: "filter", start: active.selectionStart, end: active.selectionEnd }
        }
        const $row = $(active).closest(".prop-row")
        if (!$row.length) {
            return null
        }
        let start = null, end = null
        try { // only text-like inputs have a selection
            start = active.selectionStart
            end = active.selectionEnd
        } catch (e) { }
        return { property: $row.attr("data-property"), tag: $row.attr("data-el-tag"), start, end }
    }

    /**
     * @param {{property: string, tag: string, start: ?number, end: ?number}} state
     */
    _restore_focus({ property, tag, start, end }) {
        const field = /** @type {HTMLInputElement} */ (tag === "filter"
            ? this.$root.find(".prop-filter")[0]
            : this.$root.find(`.prop-row[data-property="${property}"][data-el-tag="${tag}"]`).find("input, select, textarea, button").first()[0])
        if (field) {
            field.focus()
            if (start !== null && start !== undefined) {
                try {
                    field.setSelectionRange(start, end)
                } catch (e) { }
            }
        }
    }

    /** The focusable field of every visible row, in order. */
    _fields() {
        return this.$root.find(".prop-tab-content").filter(":visible")
            .find(".prop-row:visible").map((_, row) => $(row).find("input, select, textarea, button").first()[0]).get()
            .filter(Boolean)
    }

    /**
     * Keys inside the panel. Its own controls keep the keys they use (Space on a button, letters in a
     * select's type-ahead) instead of the presentation's shortcuts getting them, and:
     *  ↓ / Enter in the filter – to the first row; Ctrl+↑↓ (plain ↑↓ in a text field or on a button) – between rows;
     *  Alt+PageUp / Alt+PageDown – the previous / next tab.
     * @param {KeyboardEvent} e
     */
    _keydown(e) {
        const target = /** @type {HTMLElement} */ (e.target)
        if (!this.visible || !(target instanceof HTMLElement) || !this.$root[0].contains(target)) {
            return
        }
        const consume = () => {
            e.preventDefault()
            e.stopImmediatePropagation()
        }
        const tag = target.tagName
        const textual = tag === "TEXTAREA" || (tag === "INPUT" && ["text", "search"].includes(/** @type {HTMLInputElement} */(target).type))
        const plain = !e.altKey && !e.ctrlKey && !e.metaKey

        if (target.classList.contains("prop-filter") && plain && (e.key === "ArrowDown" || e.key === "Enter")) {
            consume()
            this._fields()[0]?.focus()
            return
        }
        if ((e.key === "ArrowDown" || e.key === "ArrowUp")
            && ((e.ctrlKey && !e.altKey) || (plain && ((textual && tag !== "TEXTAREA") || tag === "BUTTON" || tag === "SUMMARY")))) {
            const fields = this._fields()
            const i = fields.indexOf(target)
            const next = e.key === "ArrowDown" ? fields[i + 1] : i > 0 ? fields[i - 1] : this.$root.find(".prop-filter")[0]
            if (next) {
                consume()
                next.focus()
            }
            return
        }
        if (e.altKey && !e.ctrlKey && (e.key === "PageUp" || e.key === "PageDown")) {
            const levels = this.$root.find(".prop-tabs button").map((_, b) => b.dataset.level).get()
            const i = levels.indexOf(this.activeLevel) + (e.key === "PageDown" ? 1 : -1)
            consume()
            if (levels[i]) {
                this._activate(/** @type {PanelLevel} */(levels[i]))
            }
            return
        }
        // Keys the focused control itself uses – not the presentation's: Space/Enter on a button or a
        // summary, letters for a select's type-ahead.
        if (plain && !textual && ["BUTTON", "SUMMARY", "SELECT"].includes(tag) && (e.key.length === 1 || e.key === "Enter")) {
            e.stopImmediatePropagation()
        }
    }
}
