class Operation {
    /**
     *
     * @param {Playback} playback
     */
    constructor(playback) {
        this.playback = playback
        /** The presentation runs (not the splash screen) – see `sync_groups()`. */
        this.presenting = false
        /** A text of the frame is being edited (editing mode, its element focused) – see `sync_groups()`. */
        this.typing = false
        this.global_shortcuts = this.globalInit()
        this.switches = this.switchesInit()
        this.playthrough = this.playthroughInit()
        this.general = this.generalInit()
        this.tagging = this.taggingInit()
        this.editing = this.editingInit()
        this.media = this.mediaInit()
        this.properties = this.propertiesInit()
        this.grid = this.gridInit()

        this.playback.hud.registerMenu()
    }

    /**
     * @param {string} group_name
     * @returns {(item: Button) => ?[string|string[], string, HTMLElement]} Will create a button or label and return values suitable for a Hotkey (or null for labels)
     */
    _button(group_name) {
        const $group = $("<div/>", { "data-hotkey-group": group_name }).appendTo(this.playback.hud.$hud_menu)
        /**@param {Button} item */
        return ([hotkey, symbol, hint, fn, role = null]) => {
            // null hotkey means this is a non-interactive label
            if (hotkey === null) {
                $group.append($("<span/>", { class: "hud-menu-label", text: symbol, "aria-hidden": "true" }))
                return null
            }
            return [hotkey, hint,
                $("<button/>", { "title": hint, "data-hotkey": hotkey, "html": symbol, "data-role": role })
                    .on("click", fn)
                    // A toolbar: a mouse click does not take the focus (an edited text keeps its cursor),
                    // so the next Enter does not press the button again. Tab + Enter/Space still work.
                    .on("mousedown", e => e.preventDefault())
                    .appendTo($group)[0]
            ]
        }
    }

    /**
     *
     * @typedef {[hotkey: string|string[], symbol: string, hint: string, fn: (...args: any[]) => any, role?: string|null]} Button
     * @typedef {[hotkey: string|string[], hint: string, fn: Function, options?: {scope?: string, inInput?: boolean}]} Shortcut
     * @typedef {[hint: string, fn: Function, isEnabled: Function, group_name: string]} MenuCommand
     *
     * Register a shortcut in the command palette, as hotkeys, and possibly as a GUI button
     *
     * @param {string} group_name
     * @param {?Shortcut[]} shortcuts Shortcuts without a GUI button
     * @param {Button[]} buttons Shortcuts with a GUI button.
     * @param {?MenuCommand[]} commands Commands without shortcuts.
     * @returns
     */
    _group(group_name, shortcuts, buttons, commands = null) {
        if (!shortcuts) {
            shortcuts = []
        } else {
            // separate shortcuts with multiple hotkeys into two shortcuts
            shortcuts = shortcuts.flatMap(shortcut => {
                const [hotkey, ...rest] = shortcut
                if (Array.isArray(hotkey)) {
                    return hotkey.map(hk => /** @type {Shortcut} */ ([hk, ...rest]))
                }
                return [shortcut]
            })
        }

        // separate buttons with multiple hotkeys:
        // first hotkey will become button, other shortcuts
        // Ex. ['/', '?'] -> Button with '/', alternate shortcut with '/'
        const normalizedButtons = buttons.map(button => {
            const [hotkey, symbol, hint, fn, role = null] = button
            if (hotkey === null) {
                return button // labels pass through unchanged
            }
            if (Array.isArray(hotkey)) {
                const [primaryHotkey, ...otherHotkeys] = hotkey
                otherHotkeys.forEach(hk => shortcuts.push([hk, hint, fn]))
                return /** @type {Button} */ ([primaryHotkey, symbol, hint, fn, role])
            }
            return button
        })

        const group = wh.group(group_name, normalizedButtons.map(this._button(group_name)).filter(Boolean))
        if (shortcuts.length) {
            wh.group(group_name, shortcuts)
        }
        for (const hotkey of group) {
            const callback = hotkey.element ? () => hotkey.element.click() : hotkey.action
            this.playback.hud.palette.register(hotkey.hint, callback, () => hotkey.enabled, () => hotkey.clue, group_name)
        }
        for (const cmd of commands || []) {
            this.playback.hud.palette.register(cmd[0], cmd[1], cmd[2], null, group_name + " > " + cmd[3])
        }
        return group
    }

    taggingInit() {
        const pl = this.playback
        return this._group("Tagging", [
            [["Numpad4", "Digit4"], "Tag 4", () => pl.tag_current(4)],
            [["Numpad5", "Digit5"], "Tag 5", () => pl.tag_current(5)],
            [["Numpad6", "Digit6"], "Tag 6", () => pl.tag_current(6)],
            [["Numpad7", "Digit7"], "Tag 7", () => pl.tag_current(7)],
            [["Numpad8", "Digit8"], "Tag 8", () => pl.tag_current(8)],
            [["Numpad9", "Digit9"], "Tag 9", () => pl.tag_current(9)],
            ["Alt+Numpad0", "Tag 10", () => pl.tag_current(10)],
            ["Alt+Numpad1", "Tag 11", () => pl.tag_current(11)],
            ["Alt+Numpad2", "Tag 12", () => pl.tag_current(12)],
            ["Alt+Numpad3", "Tag 13", () => pl.tag_current(13)],
            ["Alt+Numpad4", "Tag 14", () => pl.tag_current(14)],
            ["Alt+Numpad5", "Tag 15", () => pl.tag_current(15)],
            ["Alt+Numpad6", "Tag 16", () => pl.tag_current(16)],
            ["Alt+Numpad7", "Tag 17", () => pl.tag_current(17)],
            ["Alt+Numpad8", "Tag 18", () => pl.tag_current(18)],
            ["Alt+Numpad9", "Tag 19", () => pl.tag_current(19)],
        ],
            [
                ["Alt+Shift+g", "🔀", "Group frames according to their tag", () => pl.section_controller.group()],
                ["Alt+Shift+t", "🔤", "Name tags…", () => this._nameTagsDialog()],
                ["Alt+Shift+h", "🙈", "Cycle hidden-tag view (dim / hide / show)", () => this._cycleTagHiddenMode()],
                [["Numpad0", "Digit0"], "⛔", "Tag 0", () => pl.tag_current(null)],
                [["Numpad1", "Digit1"], "1", "Tag 1", () => pl.tag_current(1)],
                [["Numpad2", "Digit2"], "2", "Tag 2", () => pl.tag_current(2)],
                [["Numpad3", "Digit3"], "3", "Tag 3", () => pl.tag_current(3)],
            ],
            [
                ["Filter by tag…", () => this._filterByTagDialog(), () => true, "Filter by tag"],
            ]).toggle(pl.tagging_mode)
    }

    /**
     * Switch the hotkey groups on and off by the state alone – call it after any change of a mode, of the
     * grid or of the frame. The list is ordered by precedence: a group later in it takes the keys it shares
     * with an earlier one over (the grid's arrows, Space and Delete over the playthrough's and editing's), so
     * a group switched on re-asserts every live group after it (WebHotkeys tries the last enabled first).
     */
    sync_groups() {
        const pl = this.playback
        const on = this.presenting
        /** @type {[HotkeyGroup, boolean][]} */
        const wanted = [
            [this.playthrough, on && !this.typing],
            [this.general, on && !this.typing],
            [this.switches, on],
            [this.properties, on],
            [this.media, on && Boolean(pl.frame?.$actor?.length)],
            [this.tagging, on && pl.tagging_mode],
            [this.editing, on && pl.editing_mode],
            [this.grid, on && pl.hud.grid_visible],
        ]
        let reassert = false
        for (const [group, want] of wanted) {
            const live = group.some(hotkey => hotkey.enabled)
            if (want && (!live || reassert)) {
                if (live) {
                    group.disable()
                }
                group.enable()
                reassert = true
            } else if (!want && live) {
                group.disable()
            }
        }
        this.displaceSeeking(pl.tagging_mode)
    }

    /**
     * Tagging mode claims Digit0-9 for the tags, so the video seeking steps behind Shift for as long as it
     * lasts (Shift+1 = seek to 10 %) instead of going dead – the HUD button titles and the command palette
     * follow the move on their own. Only the seeking is displaced: 'r' (rotate) would land on the group's
     * own 'Shift+r'.
     * @param {boolean} displace
     */
    displaceSeeking(displace) {
        this.media.filter(hotkey => hotkey.hint.startsWith("Seek")).displace(displace ? "Shift" : null)
    }

    /**
     * Keys that belong to something else than the hotkeys right now – WebHotkeys' `ignore` (launch.js) leaves
     * them alone, to their own listener or to the focused element's native action:
     *  - on a control of a HUD element with controls of its own (`[data-key-scope]`: the properties panel,
     *    the points badge), a plain single-character key, Space or Enter is the control's – its click, a
     *    select's type-ahead – never a presentation shortcut (a button's "m" must not toggle the map);
     *  - a plain arrow panning a zoomed-in photo (`FrameZoom.owns()`), not stepping the playback.
     * @param {?HTMLElement} active The focused element.
     * @param {KeyboardEvent} e
     * @returns {boolean}
     */
    static keyOwnedElsewhere(active, e) {
        if (!(e instanceof KeyboardEvent)) {
            return false // wh.simulate() – ex: the hotkey badge of a panel row, clicked
        }
        if (active instanceof HTMLElement && active.closest("[data-key-scope]") && !(e.altKey || e.ctrlKey || e.metaKey)
            && (e.key.length === 1 || e.key === "Enter")
            && $(active).is(":input, summary, a[href], [tabindex]")) {
            return true
        }
        return Boolean(typeof playback !== "undefined" && playback?.frame?.zoom?.owns(e))
    }

    /**
     * Silence every hotkey until the returned release() is called – for an input living outside of any
     * modal (the inline section rename in the grid), where WebHotkeys would still let Ctrl+C/V, digits
     * and the other non-typing keys through. A Zebra_Dialog modal needs nothing of this: the `modal`
     * option (slidershow.js) keeps the hotkeys away from it while its backdrop is shown.
     * Nests (the hotkeys come back with the last release) and keeps the groups' enabled state and order;
     * calling release() twice does nothing.
     * @returns {function(): void}
     */
    suspendHotkeys() {
        return wh.suspend()
    }

    /**
     * Enter confirms the dialog (clicks its "Ok" button) even when focus is on a checkbox. Zebra_Dialog's
     * own Enter-confirms-default-button wiring listens for `keypress`, which browsers don't reliably fire
     * for Enter while a checkbox is focused (unlike a text input) – `keydown` always fires.
     * @param {JQuery} $container The dialog's inline content (passed as `source: {inline: ...}`).
     * @param {string} [caption] Caption of the button to click (defaults to "Ok").
     */
    _confirmOnEnter($container, caption = "Ok") {
        $container.on("keydown", e => {
            if (e.key === "Enter") {
                e.preventDefault()
                $container.closest(".ZebraDialog").find("a").filter((_, el) => $(el).text().trim() === caption).trigger("click")
            }
        })
    }

    /**
     * Ctrl+Enter confirms the dialog (clicks its "Ok" button). Useful for multi-line text inputs
     * where Enter alone would add a newline.
     * @param {JQuery} $container The dialog's inline content (passed as `source: {inline: ...}`).
     * @param {string} [caption] Caption of the button to click (defaults to "Ok").
     */
    _confirmOnCtrlEnter($container, caption = "Ok") {
        $container.on("keydown", e => {
            if (e.ctrlKey && e.key === "Enter") {
                e.preventDefault()
                $container.closest(".ZebraDialog").find("a").filter((_, el) => $(el).text().trim() === caption).trigger("click")
            }
        })
    }

    /**
     * Arrow Up/Down move focus between `selector` elements inside $container – dialog rows are plain
     * <label> wrappers (not a native <select>/radio-group), so the browser gives no such navigation for free.
     * @param {JQuery} $container
     * @param {string} selector
     */
    _arrowNavigate($container, selector) {
        $container.on("keydown", e => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") {
                return
            }
            const $items = $container.find(selector)
            const i = $items.index(document.activeElement)
            if (i === -1) {
                return
            }
            e.preventDefault()
            $items.eq((i + (e.key === "ArrowDown" ? 1 : -1) + $items.length) % $items.length).focus()
        })
    }

    /**
     * All tag digits currently applied to at least one frame, ascending.
     * @returns {number[]}
     */
    _usedTags() {
        const set = new Set()
        this.playback.$articles.each((_, el) => $(el).data("frame").get_tags().forEach(t => set.add(t)))
        return [...set].sort((a, b) => a - b)
    }

    /**
     * Number of frames carrying each tag digit.
     * @returns {Map<number, number>}
     */
    _tagCounts() {
        const counts = new Map()
        this.playback.$articles.each((_, el) =>
            $(el).data("frame").get_tags().forEach(t => counts.set(t, (counts.get(t) || 0) + 1)))
        return counts
    }

    /**
     * Number of frames carrying no tag at all – counterpart of _tagCounts() for the "untagged" pseudo-tag
     * row in _nameTagsDialog.
     * @returns {number}
     */
    _untaggedCount() {
        let count = 0
        this.playback.$articles.each((_, el) => { if (!$(el).data("frame").get_tags().length) count++ })
        return count
    }

    /**
     * Checkbox list (one per used tag) to show only frames carrying any of the checked tags (OR) –
     * applies to both the grid and normal navigation, see Playback.set_tag_filter. A "Clear filter"
     * button resets it; the small icon next to the frame counter does the same in one click.
     */
    _filterByTagDialog() {
        const pl = this.playback
        const usedTags = this._usedTags()
        if (!usedTags.length) {
            pl.hud.ok("Filter by tag", "No tags are used yet.")
            return
        }
        const names = pl.frame.tag_names()
        const $list = $("<div/>", { class: "tag-filter-list" })
        usedTags.forEach(t => {
            const label = names[t - 1] ? `${names[t - 1]} (${t})` : String(t)
            $("<label/>").append(
                $("<input/>", { type: "checkbox", value: t, checked: pl.tag_filter.includes(t) }),
                document.createTextNode(" " + label)
            ).appendTo($list)
        })

        this._confirmOnEnter($list)
        this._arrowNavigate($list, "input[type=checkbox]")

        new $.Zebra_Dialog({
            message: "Show only frames carrying any of the checked tags:",
            source: { inline: $list },
            type: "question",
            title: "Filter by tag",
            buttons: [
                { caption: "Clear filter", callback: () => pl.set_tag_filter([]) },
                "Cancel",
                {
                    caption: "Ok",
                    default_confirmation: true,
                    callback: () => pl.set_tag_filter($("input:checked", $list).map((_, el) => Number($(el).val())).get())
                }
            ]
        })
        $("input", $list).first().focus()
    }

    /**
     * Column of number+name inputs (`<main sli-tag-names="rodiče|vedoucí">`), undoable. Rows cover every
     * currently used tag and every already-named tag, so a name is never silently dropped. Pipe-delimited;
     * backslash-escaped for literal pipes: `name\|with\|pipes | other`.
     *
     * Each row also carries a "🙈 Nezobrazovat v prezentaci" checkbox, plus one pinned row for the
     * untagged pseudo-tag – together they write `<main sli-tag-hidden="0 2">` (`0` = untagged, see
     * Frame.is_tag_hidden). What "hidden" actually does in the grid/during playback is controlled
     * separately by the dim/hide/show cycle, see taggingInit()'s "Cycle hidden-tag view" command.
     */
    _nameTagsDialog() {
        const pl = this.playback
        const tagStr = ($main.attr("sli-tag-names") || "")
        const existing = tagStr ? parsePipeList(tagStr) : []
        const counts = this._tagCounts()
        const maxTag = Math.max(9, existing.length, ...this._usedTags())
        const hidden = new Set((($main.attr("sli-tag-hidden") || "").split(/\s+/).filter(Boolean).map(Number)))
        const HIDDEN_HINT = "Nezobrazovat v prezentaci"

        const $hiddenCheckbox = (value, checked) =>
            $("<label/>", { class: "tag-hidden-toggle", title: HIDDEN_HINT }).append(
                $("<input/>", { type: "checkbox", class: "tag-hidden-checkbox", value, checked }),
                document.createTextNode(" 🙈")
            )

        const $list = $("<div/>", { class: "tag-names-list" })
        for (let t = 1; t <= maxTag; t++) {
            const count = counts.get(t) || 0
            $("<label/>").append(
                document.createTextNode(t + ": "),
                $("<input/>", { type: "text", value: existing[t - 1] || "" }),
                $("<span/>", { class: "tag-count", text: count ? ` (${count})` : "" }),
                $hiddenCheckbox(t, hidden.has(t))
            ).appendTo($list)
        }
        // Pinned last (not first) so it never shifts the tag-digit rows' order/index – ex. tests and the
        // frame-count dialog both index rows by "row N == tag N".
        const untaggedCount = this._untaggedCount()
        $("<label/>", { class: "tag-untagged-row" }).append(
            document.createTextNode("Netagováno: "),
            $("<span/>", { class: "tag-count", text: untaggedCount ? ` (${untaggedCount})` : "" }),
            $hiddenCheckbox(0, hidden.has(0))
        ).appendTo($list)

        const apply = () => {
            const names = $("input[type=text]", $list).map((_, el) => String($(el).val()).trim()).get()
            while (names.length && !names[names.length - 1]) {
                names.pop() // trim trailing empty rows
            }
            // : & and + break the #hash=state encoding (key:value pairs split on ":", entries split on "&").
            const invalid = names.filter(n => /[:&+]/.test(n))
            if (invalid.length) {
                pl.hud.ok("Name tags", `Remove : & or + from: ${invalid.join(", ")}.`)
                return
            }
            const value = formatPipeList(names)
            const before = $main.attr("sli-tag-names") || ""
            const key = tag_names_key()
            const hiddenValue = $(".tag-hidden-checkbox:checked", $list).map((_, el) => Number($(el).val())).get().join(" ")
            const hiddenBefore = $main.attr("sli-tag-hidden") || ""
            pl.changes.undoable("Name & hide tags",
                () => {
                    prop_write($main, "tag-names", value)
                    value ? localStorage.setItem(key, value) : localStorage.removeItem(key)
                    prop_write($main, "tag-hidden", hiddenValue)
                    pl.hud.reset_grid()
                    pl.goToFrame(pl.index)
                },
                () => {
                    prop_write($main, "tag-names", before)
                    before ? localStorage.setItem(key, before) : localStorage.removeItem(key)
                    prop_write($main, "tag-hidden", hiddenBefore)
                    pl.hud.reset_grid()
                    pl.goToFrame(pl.index)
                })
        }
        this._confirmOnEnter($list)

        new $.Zebra_Dialog({
            message: "Name your tags (position = digit). Check 🙈 to keep them out of the presentation:",
            source: { inline: $list },
            type: "question",
            title: "Name tags",
            buttons: ["Cancel", {
                caption: "Ok",
                default_confirmation: true,
                callback: apply
            }]
        })
        $("input", $list).first().focus()
    }

    /**
     * Step to the next hidden-tag view: "dim" (default, shown greyed-out in the grid, but its cursor/click
     * navigation still reaches it) → "hide" (dropped from the grid too, same reachability) → "show" (hiding
     * suppressed everywhere, incl. playback) → "lock" (greyed-out like "dim", but the grid's own navigation
     * can no longer land on it either – a hard exclusion for presenters who don't want it just an
     * Alt+Shift+H away) → back to "dim". Written directly to `<main sli-tag-hidden-mode>` like the "Loop
     * presentation" switch – a live viewing preference, not an undoable content edit – and mirrored into
     * the URL hash by session.store() so a presenter can flip it mid-show without touching the saved file
     * (see session.js "tag-hidden-mode").
     */
    _cycleTagHiddenMode() {
        const pl = this.playback
        const modes = ["dim", "hide", "show", "lock"]
        const next = modes[(modes.indexOf(pl.tag_hidden_mode) + 1) % modes.length]
        pl.set_prop($main, "tag-hidden-mode", next) // a viewing preference: no undo, kept in the URL hash
        pl.hud.info(`Hidden tags: ${next}`)
    }

    editingInit() {
        const pl = this.playback
        const cc = pl.changes
        // The element being edited (Frame.make_editable). Its keys are typing for WebHotkeys, so these
        // shortcuts need inInput – and the scope keeps them there, away from the other fields.
        const editedOnly = { scope: EDITABLE_ELEMENTS.split(",").map(tag => `main ${tag}[contenteditable=true]`).join(","), inInput: true }
        /** Remove the element being edited, undoably; the next sibling takes over the editing. @param {JQuery} $el */
        const removeElement = $el => {
            $el.next().focus()
            const $parent = $el.parent()
            const originalIndex = $el.index()

            cc.undoable("Deleted item " + $el.text().substring(0, 10),
                () => $el.hide(cc.HIDE_DURATION, () => $el.detach()),
                () => {
                    pl.goToArticle($parent.closest(FRAME_SELECTOR))
                    pl.promise.then(() => {
                        const $position = $parent.children().eq(originalIndex)
                        const $inserted = $position.length ? $el.insertBefore($position) : $el.appendTo($parent)
                        $inserted.show(cc.HIDE_DURATION).focus()
                    })
                })
        }
        const removeFocused = () => {
            const $el = pl.getFocused()
            $el ? removeElement($el) : pl.shake()
        }
        return this._group("Editing", [
            // Enter in a list item adds the next one; in a heading or a paragraph it ends the editing
            // instead of the browser's own <div><br></div> (Shift+Enter, untouched, breaks the line).
            ["Enter", "Insert new list item / stop editing", () => {
                const $el = pl.getFocused()
                if ($el?.is("li")) {
                    const $new = $("<li/>").attr("contenteditable", "true")
                    cc.undoable("Inserted new &lt;li&gt;",
                        () => $new.insertAfter($el).focus(),
                        () => $new.detach() && $el.focus()
                    )
                } else {
                    $el?.blur()
                }
            }, editedOnly],
            // Delete within a text deletes a character, as usual; only an emptied element goes away.
            ["Delete", "Remove the element being edited if empty", () => {
                const $el = pl.getFocused()
                if ($el?.text().trim() !== "") {
                    return false
                }
                removeElement($el)
            }, editedOnly],
            ["Shift+Delete", "Remove the element being edited", removeFocused, editedOnly],
        ], [
            ["Alt+d", "🐐🐐", "Duplicate frame", () => {
                const f = pl.frame
                f.leave() // assure the frame is fully unloaded so that we do not inherit ex: common wzoom object
                f.left()
                f.unload()
                const $root = f.$frame
                const $frame = f.$frame.clone()

                cc.undoable("Duplicating frame",
                    () => {
                        $frame.insertAfter($root)
                        pl.reset()
                        pl.goToArticle($frame)
                    }, () => {
                        $frame.remove()
                        pl.reset()
                        pl.goToArticle($root)
                    })
            }],
            ["Alt+n", "➕", "Insert new frame", () => pl.section_controller.insertNewFrame()],
            // The buttons: clicked (the focus stays in the edited element, see _button) or keyed outside
            // of any edited element, where Delete removes the frame.
            ["Shift+Delete", "❌", "Remove element even if not empty", removeFocused],
            ["Delete", "❎", "Remove element", () => {
                const $el = pl.getFocused()
                if ($el?.text().trim() === "") {
                    removeElement($el)
                } else if (!$el) { // Removing frame
                    pl.frame.delete()
                }
            }],
            ["Alt+Shift+n", "&#128221;", "Presenter's notes…", () => this._notesDialog()],
            // Only an affordance of the Escape dispatcher (back()), which leaves the edited element: the
            // button is enabled while editing only (Frame.make_editable), and a click keeps the focus there.
            ["Escape", "✔️", "Stop editing", () => this.back(), "stop-editing"]
        ]).toggle(pl.editing_mode)
    }

    /**
     * Edit the frame's presenter's notes in a roomy textarea. (The Properties panel has the same
     * field inline; this is the comfortable way in for anything longer than a sentence.)
     */
    _notesDialog() {
        const pl = this.playback
        const frame = pl.frame
        const before = frame.get_notes_raw()
        const $list = $("<div/>", { class: "notes-editor" }).append($("<textarea/>", { rows: 12, text: before }))

        const apply = () => {
            const value = String($("textarea", $list).val()).trim()
            if (value === before) {
                return
            }
            pl.changes.undoable(`Notes of frame ${frame.slide_index + 1}`,
                () => frame.set_notes(value),
                () => frame.set_notes(before),
                () => {
                    pl.refresh_aux()
                    pl.hud.propertyPanel.changed()
                })
        }

        this._confirmOnCtrlEnter($list)

        new $.Zebra_Dialog({
            message: "Shown in the auxiliary window (Alt+W). Markdown supported.",
            source: { inline: $list },
            type: "question",
            title: "Presenter's notes",
            buttons: ["Cancel", {
                caption: "Ok",
                default_confirmation: true,
                callback: apply
            }]
        })
        $("textarea", $list).focus()
    }

    playthroughInit() {
        const pl = this.playback
        return this._group("Playthrough", [
            ["Ctrl+Space", "Play/Pause", () => { // undocumented
                pl.play_pause(!pl.moving)
            }]],
            [
                ["Home", "⏮", "Go to the first", () => pl.goToFrame(0, false, false, true)],
                ["Alt+PageUp", "◀◀", "Prev section", () => pl.previousSection()],
                ["Shift+PageUp", "◀", "Prev frame", () => pl.previousFrame()],
                ["p", "◁", "Prev step", () => pl.goPrev(), "prev-step"],
                ["PageUp", "◁", "Prev step", () => pl.goPrev(), "prev-step"],
                ["ArrowLeft", "◁", "Prev step", () => pl.goPrev(), "prev-step not-video"],
                ["Space", "⏯", "Next", () => {
                    if (pl.frame.skip_effects()) { // ex: the panorama
                        return
                    } else if (!pl.frame.getDuration()) { // the frame would stay indefinitely, go straight further
                        pl.goNext()
                    } else { // toggle play and pause
                        pl.play_pause(!pl.moving)
                    }
                }, "not-video mobile"],
                ["Shift+Alt+f", "⌚", "Set auto-forward", () => {
                    const durMain = prop("duration", $main)
                    const dur = pl.frame.getDuration()
                    let text = "How many seconds to auto-forward?"
                    if (durMain !== undefined) {
                        text += ` Current is ${durMain} s.`
                    }
                    if (dur && dur !== durMain) {
                        text += ` But current frame inherits ${dur} s.`
                    }
                    text += "<small><br>Note: this sets the `duration` property of the MAIN. Use properties panel (Alt+P) to configure sections etc.</small>"
                    new $.Zebra_Dialog(text, {
                        title: "Set auto-forward",
                        type: "prompt",
                        buttons: ["Cancel", {
                            caption: "Ok",
                            default_confirmation: true,
                            callback: (_, seconds) => {
                                // If playback was moving, no icon would be displayed.
                                // If not, this icon will be replaced by pl.play_pause internally.
                                pl.hud.playback_icon(`▶`)
                                pl.set_prop($main, "duration", parseFloat(seconds) || null, { title: `Auto-forward ${seconds} s` })
                                pl.goNext()
                            }
                        }]
                    })
                }],
                ["ArrowRight", "▷", "Next step", () => pl.goNext(), "next-step not-video"],
                ["PageDown", "▷", "Next step", () => pl.goNext(), "next-step"],
                ["n", "▷", "Next step", () => pl.goNext(), "next-step"],
                ["Shift+PageDown", "▶", "Next frame", () => pl.nextFrame()],
                ["Alt+PageDown", "▶▶", "Next section", () => pl.nextSection()],
                ["End", "⏭", "Go to end", () => pl.goToFrame(pl.$articles.length - 1)],
            ]).disable()
    }

    generalInit() {
        const pl = this.playback
        const group = this._group("General", null,
            [
                ["m", "🗺", "Toggle hud map", () => pl.hud_map.toggle(true), "not-video mobile"],
                ["i", "ℹ", "Toggle file info", () => $("#hud-fileinfo").toggle(), "mobile"],
                [null, "🔍", null, null],
                ["z", "⤢", "Photo or video zoom (cycle)", () => zoom()],
                ["Shift+z", "+", "Photo or video little zoom in", () => zoom(true), "magnify-little"],
                ["Shift+x", "−", "Photo or video little zoom out", () => zoom(-1), "magnify-little"],
                ["Shift+Alt+z", "⊘", "Zoom out", () => zoom(false)],
                ["Alt+g", "⇗", "Go to frame", () => {
                    new $.Zebra_Dialog(`You are now at ${pl.frame.slide_index + 1} / ${pl.slide_count}`, {
                        title: "Go to slide number",
                        type: "prompt",
                        buttons: ["Cancel", {
                            caption: "Ok",
                            default_confirmation: true,
                            callback: (_, slide_number) => pl.goToSlide(slide_number)
                        }]
                    })
                }],
                // Sets the same `sli-rotate` property the Properties panel would set on <main> – every
                // frame's actor inherits it (prop() cascade) and rotates itself the same way "Rotate right
                // 90°" rotates a single photo, zoom-compensated. Refresh the current one right away; frames
                // navigated to afterwards pick it up on their own via Frame.prepare() → refresh_actor().
                ["Alt+r", "🔄", "Rotate whole view 90°", () => {
                    const old = Number($main.attr("sli-rotate")) || 0
                    pl.set_prop($main, "rotate", (old + 90) % 360 || null, { title: "Rotate whole view 90°" })
                }, "mobile"],
            ],
            [
                ["Notification history", () => pl.hud.show_notification_history(), () => true, "Notification history"],
            ])

        group.disable()

        return group

        function zoom(little) {
            const $actor = pl.frame.$actor
            if (!$actor?.length) {
                return
            }
            pl.frame.zoom.keyZoom($actor, little === true ? "in" : little === -1 ? "out" : little === false ? "reset" : "cycle")
        }
    }

    mediaInit() {
        const pl = this.playback
        return this._group("Media", null,
            [
                ["NumpadAdd", "🐰", "Faster video", () => playback_change(0.1), "only-video"],
                ["NumpadSubtract", "🐢", "Slower video", () => playback_change(-0.1), "only-video"],
                ["Alt+m", "🔇", "Toggle muted", () => {
                    act().trigger('actor.slidershow', { muted: media().muted = !media().muted })
                }, "only-video"],
                ["Shift+r", "⤿", "Rotate left", () => rotate(-5)],
                ["Shift+Alt+r", "⤾", "Rotate right", () => rotate(5)],
                ["r", "⊾", "Rotate right 90°", () => rotate(90)],
                ["Digit0", "0️⃣", "Seek to 0 %", () => seek(0), "only-video"],
                ["Digit1", "1️⃣", "Seek to 10 %", () => seek(0.1), "only-video"],
                ["Digit2", "2️⃣", "Seek to 20 %", () => seek(0.2), "only-video"],
                ["Digit3", "3️⃣", "Seek to 30 %", () => seek(0.3), "only-video"],
                ["Digit4", "4️⃣", "Seek to 40 %", () => seek(0.4), "only-video"],
                ["Digit5", "5️⃣", "Seek to 50 %", () => seek(0.5), "only-video"],
                ["Digit6", "6️⃣", "Seek to 60 %", () => seek(0.6), "only-video"],
                ["Digit7", "7️⃣", "Seek to 70 %", () => seek(0.7), "only-video"],
                ["Digit8", "8️⃣", "Seek to 80 %", () => seek(0.8), "only-video"],
                ["Digit9", "9️⃣", "Seek to 90 %", () => seek(0.9), "only-video"],
            ]).disable()

        function act() {
            return pl.frame.$actor
        }

        /** @returns {HTMLMediaElement} */
        function media() {
            return /** @type {HTMLMediaElement} */ (act()[0])
        }

        function playback_change(step) {
            const r = media().playbackRate = Math.round((media().playbackRate + step) * 10) / 10
            pl.hud.playback_icon(r + " ×")
            act().trigger('actor.slidershow', { rate: r })
        }

        function seek(fraction) {
            const video = /** @type {HTMLVideoElement} */ (act()[0])
            video.currentTime = video.duration * fraction
        }

        function rotate(deg) {
            const old = prop("rotate", act(), { css: true })
            pl.set_prop(act(), "rotate", (old + deg) % 360, { title: `Rotate ${deg}°` })
        }
    }

    /**
     * Adds a point to the current media, with or without the properties panel open (the corner badge
     * shows the result). The Alt+v / Shift+Alt+v shortcuts, Alt+s through addPointHere().
     * @param {"step-points"|"video-points"} p
     * @param {boolean} dialog Ask for a video point's rules first.
     */
    addPoint(p, dialog = false) {
        const pl = this.playback
        const editor = pl.hud.propertyPanel.points(p)
        if (!editor) {
            return pl.hud.info(p === "step-points"
                ? "Step points can only be added to an image"
                : "Video points can only be added to a video")
        }
        if (dialog) { // the dialog persists (and refreshes the badge) itself, once confirmed
            return editor.pointDialog()
        }
        editor.addPoint()
        pl.hud.refresh_points_badge()
    }

    /**
     * Alt+s: a point at wherever the current media stands – a step point on an image, a video point at
     * the current time on a video (no dialog, like Shift+Alt+v). One key for "mark this", whatever is shown.
     */
    addPointHere() {
        const $actor = this.playback.frame?.$actor
        if ($actor?.is("video")) {
            return this.addPoint("video-points")
        }
        if (!$actor?.is("img")) {
            return this.playback.hud.info("Points can only be added to an image or a video")
        }
        this.addPoint("step-points")
    }

    propertiesInit() {
        const pl = this.playback
        // Unlike the other groups below, this one is NOT gated to "panel open" (or any other mode) –
        // every one of these shortcuts opens the panel itself on demand, so they must stay reachable
        // however that panel currently sits. Only the splash screen turns it off (Playback.start/stop).
        const group = this._group("Properties", null,
            [
                ["Alt+s", "📸", "Add point – step point on an image, video point on a video", () => this.addPointHere()],
                ["Alt+v", "🎬", "Add video point…", () => this.addPoint("video-points", true)],
                ["Shift+Alt+v", "🎬", "Add video point (no dialog)", () => this.addPoint("video-points")],
                ["Alt+,", "⏱", "Mark video trim start", () => setTrim("start")],
                ["Alt+.", "⏱", "Mark video trim end", () => setTrim("stop")],
            ]).disable()
        return group

        function setTrim(which) {
            const frame = pl.frame
            const $actor = frame.$actor
            if (!$actor?.length || $actor.prop("tagName") !== "VIDEO") {
                pl.hud.info("Mark trim start/end only works on a video")
                return
            }
            const before = frame.getVideoCut($actor)
            const video = /** @type {HTMLVideoElement} */ ($actor[0])
            const time = Math.round(video.currentTime * 10) / 10
            const after = { ...before, [which]: time }

            pl.changes.undoable(`Mark video trim ${which} ${time}s`,
                () => {
                    frame.setVideoCut($actor, after.start, after.stop)
                    pl.hud.playback_icon(`${which === "start" ? "⏱▶" : "⏱■"} ${time}s`)
                    pl.hud.propertyPanel.reveal("Video")
                },
                () => {
                    frame.setVideoCut($actor, before.start, before.stop)
                    pl.hud.propertyPanel.reveal("Video")
                })
        }
    }

    gridInit() {
        const pl = this.playback
        /** @returns {GridController} */
        const g = () => pl.hud.grid
        // Enter and Escape of the grid are the Global group's dispatchers (back(), enter()).
        return this._group("Grid", [
            // Ctrl+Arrow – move the whole selection (or the cursor frame alone) as one block
            ["Ctrl+ArrowUp", "Move selection up", () => g().moveSelection("up")],
            ["Ctrl+ArrowDown", "Move selection down", () => g().moveSelection("down")],
            ["Ctrl+ArrowLeft", "Move selection left", () => g().moveSelection("left")],
            ["Ctrl+ArrowRight", "Move selection right", () => g().moveSelection("right")],

            // Shift+Arrow – stretch/shrink the selection from the anchor (Shift+Up adds the row above)
            ["Shift+ArrowUp", "Extend selection up", () => g().extendTo(g().getFrameIndexInNextRow(-1, true))],
            ["Shift+ArrowDown", "Extend selection down", () => g().extendTo(g().getFrameIndexInNextRow(1, true))],
            ["Shift+ArrowLeft", "Extend selection left", () => g().extendTo(pl.index - 1)],
            ["Shift+ArrowRight", "Extend selection right", () => g().extendTo(pl.index + 1)],

            // Space / Ctrl+Space – add/remove the current frame from the selection (Space keeps the cursor
            // free to move on with plain arrows, so a scattered pick can be built by Space+arrows alone)
            ["Space", "Toggle frame in selection", () => g().toggleSelect()],
            ["Ctrl+Space", "Toggle frame in selection", () => g().toggleSelect()],
            ["Ctrl+a", "Select all", () => g().selectAll()],
            ["Delete", "Delete selection", () => g().deleteSelection()],
            ["Alt+x", "Move selection to a new section", () => g().selectionToNewSection()],
            ["Alt+Shift+x", "Start a new section here", () => g().splitSectionHere()],

            // Clipboard – both the Ctrl+letter and the classic Insert/Delete styles
            ["Ctrl+c", "Copy selection", () => g().copySelection()],
            ["Ctrl+Insert", "Copy selection", () => g().copySelection()],
            ["Ctrl+x", "Cut selection", () => g().cutSelection()],
            ["Shift+Delete", "Cut selection", () => g().cutSelection()],
            ["Ctrl+v", "Paste selection", () => g().paste()],
            ["Shift+Insert", "Paste selection", () => g().paste()],

            // plain Arrow – move the cursor, KEEPING the selection (Escape clears it). Up/Down stop on every
            // section ribbon (a row of its own), Left/Right pass over it; Right on a pinned ribbon enters its
            // section (its first visible frame).
            ["ArrowUp", "Go up", () => g().moveCursor(() => g().getVerticalStop(-1))],
            ["ArrowDown", "Go down", () => g().moveCursor(() => g().getVerticalStop(1))],
            // grid-aware stepping (not pl.previousFrame()/nextFrame() – those are plain linear index math
            // with no notion of a collapsed section, which would otherwise step through its hidden frames
            // one keypress at a time instead of passing over its ribbon, see getAdjacentFrameOrRibbon)
            ["ArrowLeft", "Go left", () => g().moveCursor(() => g().getAdjacentFrameOrRibbon(-1))],
            ["ArrowRight", "Go right", () => g().moveCursor(() => g().getFirstFrameOfPinned() ?? g().getAdjacentFrameOrRibbon(1))],

            ["PageUp", "Page up", () => g().moveCursor(() => g().getFrameIndexInNextPage(-1))],
            ["PageDown", "Page down", () => g().moveCursor(() => g().getFrameIndexInNextPage(1))],
            // the playthrough's Prev/Next section, aimed at the ribbons: pins the previous/next one
            ["Alt+PageUp", "Go to the previous section", () => g().jumpToSection(-1)],
            ["Alt+PageDown", "Go to the next section", () => g().jumpToSection(1)],

            // The section the cursor is at (the pinned ribbon's, else the cursor frame's), see
            // GridController.currentSectionAction. On a pinned ribbon Ctrl+C/X/V, Ctrl+Arrow, Delete and
            // Enter act on the section itself; F2 (the Global dispatcher) renames it. Alt+Shift+A selects
            // its frames the way Ctrl+A does all (Ctrl+Shift+A is the browser's tab search).
            ["Alt+Shift+a", "Select all frames of this section", () => g().currentSectionAction("select-frames")],
        ],
            [
                ["Alt+?", "✥", "Navigation help", () =>
                    new $.Zebra_Dialog("Arrows move the cursor; Up/Down also stop on each section ribbon.<br>Shift+Arrow selects a range (Shift+Up grabs the row above, across section ribbons), Space / Ctrl+Space toggle one frame; Shift/Ctrl+click do the same with the mouse. Ctrl+Arrow moves the frame / selection.<br>Over a selection: a digit tags all, 0 untags, Delete removes; Ctrl+C/X/V (or Ctrl+Insert / Shift+Delete / Shift+Insert) copy / cut / paste.<br>Shift-selections add up: a plain arrow keeps the selection, so Shift+Arrow from another spot adds a second range (a plain click starts afresh).<br>PageUp/Down, Home/End. Alt+PageUp/Down jump to the previous / next section ribbon; Down/Right enter it.<br>Enter to access the frame (on a section ribbon: collapse / expand it).<br>The section of the cursor: F2 renames it (the presentation when on its ribbon or a loose frame), Alt+O collapses / expands it, Alt+Shift+A selects its frames (a digit then tags them all). On its pinned ribbon the keys act on the whole section, even with frames selected elsewhere: Space selects / deselects all its frames, a digit tags them all, Ctrl+Up/Down moves it, Delete removes it, Ctrl+X / Ctrl+C cut / copy it whole – then go where it belongs: Ctrl+V puts it before the section whose ribbon you stand on (after the section of a frame), Tab / Shift+Tab switch to into it / after it / before it, on the Presentation ribbon to the end / start. The ribbon and the badge on top say where it would land.<br>Escape drops the clipboard, the selection, the pinned section, one per press; then it closes the grid back on the frame you came from.<br>F10 (or Alt+h) toggles the menu.", {
                        title: "Grid navigation help",
                        buttons: false
                    })],
                ["NumpadAdd", "+", "More thumbnails on a row", () => pl.hud.grid.changeColumnsCount(1)],
                ["NumpadSubtract", "-", "Less thumbnails on a row", () => pl.hud.grid.changeColumnsCount(-1)],
                // Alt+ rather than bare letters: the grid also listens for digits (tagging) and single
                // letters read as too grabby here. Alt+t, the obvious mnemonic, is Tagging mode already.
                ["Alt+a", "▭", "Tile shape", () => pl.hud.grid.cycleTileShape()],
                ["Alt+f", "Aa", "Tile captions", () => pl.hud.grid.cycleTileLabels()],
                ["Alt+c", "&#9974;", "Show whole frames", () => pl.hud.grid.toggleTileFit()],
                // Alt+v, the obvious mnemonic, adds a video point (Properties, live in the grid too)
                ["Alt+i", "▶", "Video previews (auto / scrub / play / four shots / thumbnail)", () => pl.hud.cycle_video_mode()],
                ["Alt+o", "⊟", "Collapse/expand section", () => pl.hud.grid.toggleCurrentSectionCollapse()],
                ["Alt+Shift+o", "⊟⊟", "Collapse/expand all subsections here", () => pl.hud.grid.toggleCurrentSectionCollapseAll()],

            ], pl.hud.grid.getHotkeys()).disable()
    }

    switchesInit() {
        const pl = this.playback
        return this._group("Switches", [
            ["Ctrl+Alt+d", "Debug", () => { // undocumented
                const zoom = $main.css("zoom")
                $main.css({ "zoom": zoom == "1" ? "0.05" : "1" })
                pl.debug = !pl.debug
            }]],
            [
                // a text field keeps Ctrl+Z/Y for its own typing, the Alt variants work from within it too
                [["Ctrl+z", "Ctrl+Alt+z"], "⟲", "Undo change", () => pl.changes.undo(), "undo"],
                [["Ctrl+Shift+z", "Ctrl+y", "Ctrl+Alt+Shift+z"], "⟳", "Redo change", () => pl.changes.redo(), "redo"],
                ["j", "🎞️", "Thumbnails", () => pl.hud.toggle_thumbnails()],
                ["g", "▦", "Grid", () => pl.hud.toggle_grid()],
                ["Alt+p", "⚙️", "Properties", () => pl.hud.toggle_properties()],
                ["Ctrl+Alt+s", "👣", "Steps", () => pl.toggle_steps()],
                ["Shift+l", "&#128257;", "Loop presentation", () => {
                    const on = !prop("loop-presentation", $main)
                    pl.set_prop($main, "loop-presentation", on ? "true" : "false") // a viewing preference: no undo, kept in the URL hash
                    pl.hud.info(`Loop presentation ${on ? "enabled" : "disabled."}`)
                }],
                ["Shift+b", "🌫️", "Blurred backdrop (auto / always / off)", () => pl.cycle_backdrop()],
                ["Shift+c", "&#9203;", "Countdown bar", () => pl.hud.toggle_progress()],
                ["Alt+b", "🐢", "Data saver", () => pl.dataSaver.toggle()],
                ["Alt+l", "⤓", "Load this frame fully", () => pl.dataSaver.load_current_frame(), "saver-only"],
                ["Shift+Alt+b", "🐢?", "How much the data saver saved", () => pl.dataSaver.report(), "saver-only"],
                ["Alt+e", "&#9998;", "Editing mode", () => {
                    pl.editing_mode = !pl.editing_mode
                    pl.operation.sync_groups()
                    pl.editing_mode ? pl.frame.make_editable() : pl.frame.unmake_editable()
                    pl.hud.reset_thumbnails()
                    if (pl.hud.thumbnails_visible) {
                        pl.hud.display_thumbnails()
                    }
                    pl.hud.reset_grid()
                    pl.hud.refresh_points_badge() // the badge is an editing-mode affordance only
                    pl.hud.info(`Editing mode ${pl.editing_mode ? "enabled" : "disabled."}`)
                    pl.session.store()
                }],
                ["Alt+t", "🏷", "Tagging mode", () => {
                    pl.tagging_mode = !pl.tagging_mode
                    pl.operation.sync_groups()
                    pl.hud.info(`Tagging mode ${pl.tagging_mode ? "enabled" : "disabled."}`)
                    pl.session.store()
                }]
            ]).disable()
    }

    globalInit() {
        const menu = this.playback.menu
        return this._group("Global", [
            // The one Escape and the one Enter of the whole application – their priority
            // follows the steps in back() / enter(), not the order the groups got enabled in.
            ["Escape", "Back: close, clear, or go to the grid", () => this.back()],
            ["Enter", "Open the grid / enter the frame", () => this.enter()],
            // The browser's own print would show nothing but the dark background: the live presentation is
            // not printable (see PdfExport), only the laid-out pages are. So Ctrl+P offers to lay them out,
            // and prints them once they are.
            ["Ctrl+p", "Print (lays the pages out first)", () => menu.pdf.print_or_dialog()],
        ], [
            // F10 is the usual menu key (Chromium and Firefox let a page take it over); Alt+h for keyboards
            // without handy F-keys. Both are taken over in the embed too, where the menu stays hidden.
            [["F10", "Alt+h"], "☰", "Toggle menu", () => embed_bridge || onSplash() ? false : this.playback.hud.toggleMenu()],
            [["/", "?"], "🎨", "Command palette", () => this.playback.hud.palette.focus()],
            // Embedded mode has no splash/menu screen to fall back to, and its recent-presentations list /
            // drag&drop-upload zone have no business appearing inside a foreign page's embed.
            // Not Alt+m – that is Media's "Toggle muted"; a slip there must not end the presentation.
            ["Alt+Shift+m", "🧰", "Show splashscreen", () => embed_bridge || onSplash() ? null : menu.stop_playback()],
            ["Alt+w", "&#127916;", "Auxiliary window", () => menu.aux_window.open()],
            // the very same dialog the aux window opens from the knob in its corner
            ["Alt+Shift+w", "&#10697;", "Auxiliary window layout…", () => this.playback.aux_window.layout_dialog()],
            // its own pick, independent of the grid's Alt+I – pressed in the aux window, it reaches here too
            ["Alt+Shift+i", "▶", "Auxiliary window video previews (auto / scrub / play / four shots / thumbnail)", () => this.playback.aux_window.cycle_video_mode()],
            // F2, the usual rename key (not Alt+n, that is Editing's "Insert new frame"). In the grid it renames
            // the section of the cursor instead (GridController.renameCurrent) – one key, so a dispatcher here
            // rather than a second F2 in the Grid group.
            ["F2", "&#9998;", "Rename presentation… (in the grid: the cursor's section)", () => this.playback.hud.grid_visible ? this.playback.hud.grid.renameCurrent() : new $.Zebra_Dialog("Name this presentation (used as the export filename and shown in Recent):", {
                title: "Presentation name",
                type: "prompt",
                default_value: presentation_name(),
                buttons: ["Cancel", {
                    caption: "Ok",
                    default_confirmation: true,
                    callback: (_, name) => this.playback.set_presentation_name(name)
                }]
            })],
            // Re-exports straight away once a save target is already known (a remembered file:// handle
            // with permission still granted) – no point re-asking settings that haven't changed. Falls
            // back to the dialog below otherwise (first save, Firefox, a hosted origin, …) – see
            // Export.quick_save().
            ['Ctrl+s', "&#128190;", "Save", () => menu.export.quick_save()],
            ['Alt+Shift+s', "&#128228;", "Export…", () => menu.export.export_dialog()],
            ['Ctrl+Shift+s', "&#128193;", "Export tags to folders…", () => menu.export.export_tags_dialog()],
            // Not Alt+p – that is the properties panel. Ctrl+P (above) leads here too.
            ['Alt+Shift+p', "&#128424;", "Export to PDF…", () => menu.pdf.dialog()],
            ['F1', "&#9432;", "Help", () => menu.help()],
        ], [
            // Section commands that make sense outside the grid as well (the ribbons' own buttons are
            // mirrored by GridController.getHotkeys() while the grid is open).
            ["Add section here", () => {
                // An empty section right after the cursor frame (or the pinned ribbon's section) – pinned in
                // the grid, so Ctrl+V fills it at once.
                const pl = this.playback, grid = pl.hud.grid
                const $after = grid.isDisplayed && grid.pasteTarget?.is("section") ? grid.pasteTarget : pl.frame.$frame
                const $section = pl.section_controller.insertNewSection($main, false, $after)
                if (grid.isDisplayed) {
                    grid.pasteTarget = null
                    grid.togglePasteTarget($section)
                }
            }, () => true, "section"],
            // In the grid, the presentation ribbon offers the same as "Add subsection to the beginning/end of the presentation".
            ["Add section at the beginning", () => this.playback.section_controller.insertNewSection($main, true), () => !this.playback.hud.grid_visible, "section"],
            ["Add section at the end", () => this.playback.section_controller.insertNewSection($main), () => !this.playback.hud.grid_visible, "section"],
            ["Clear tag filter", () => this.playback.set_tag_filter([]), () => this.playback.tag_filter.length > 0, "tags"],
            ["Retry downloading this frame", () => this.playback.hud._retryCurrentFrame(), () => !!this.playback.frame?.load_failed, "loading"],
            ["Retry failed grid thumbnails", () => this.playback.hud._retryGridFrames(), () => this.playback.hud._grid_failed.size > 0, "loading"],
        ])

        function onSplash() {
            return menu.$menu.is(":visible")
        }
    }

    /**
     * Run the first step whose condition holds; a step acting returns anything but false.
     * @param {[condition: () => any, action: () => any][]} steps
     * @returns {boolean} false when no step acted – the key then goes on natively.
     */
    _dispatch(steps) {
        for (const [condition, action] of steps) {
            if (condition()) {
                return action() !== false
            }
        }
        return false
    }

    /**
     * Escape: close the innermost thing that is open, one per press; with nothing left, head
     * for the grid. A modal dialog never gets here – the `modal` option of WebHotkeys keeps every hotkey
     * away from it (slidershow.js) – nor does a field handling its Escape itself (the command palette,
     * the inline editors, a search field holding a text): WebHotkeys gives the field the key first.
     * @returns {boolean}
     */
    back() {
        const pl = this.playback
        const hud = pl.hud
        const grid = hud.grid
        return this._dispatch([
            // the splash screen: nothing
            [() => pl.menu.$menu.is(":visible"), () => false],
            // the overlays, one per press: the palette (shown alone), the menu (the palette with it)...
            [() => hud.palette_visible && !hud.menu_visible, () => hud.palette.hide()],
            [() => hud.menu_visible, () => hud.show_menu(false)],
            // ...a field without an Escape of its own, or any control of the panel: leave it (ex: the panel's
            // filter, focused on opening), the keys are the presentation's again...
            [() => Operation.isTextField(document.activeElement) || hud.$hud_properties[0].contains(document.activeElement),
                () => /** @type {HTMLElement} */ (document.activeElement).blur()],
            // ...the panel
            [() => hud.properties_visible, () => hud.toggle_properties()],
            // a zoomed-in photo or video
            [() => !hud.grid_visible && this._zoomedIn(), () => pl.frame.zoom.wzoom_of(pl.frame.$actor).maxZoomDown()],
            // the grid: the clipboard, the selection, the pinned ribbon, one per press...
            [() => hud.grid_visible && grid.clearOneLayer(), () => true],
            // ...then close the embed, or the grid back onto the frame it was opened from
            [() => hud.grid_visible && embed_bridge, () => embed_bridge.cancel()],
            [() => hud.grid_visible, () => hud.close_grid_back()],
            // the playback: the embed closes at once, unless the visitor has used the grid since it opened
            [() => embed_bridge && !embed_bridge.gridUsed, () => embed_bridge.cancel()],
            [() => true, () => hud.toggle_grid()],
        ])
    }

    /**
     * Enter: the grid and the frame are a toggle – the playback opens the grid on the current
     * frame, the grid enters the frame under the cursor. A field gets its Enter (WebHotkeys leaves it to
     * it, the editing Enter of an edited text is an `inInput` hotkey of its own), so does a focused button.
     * @returns {boolean}
     */
    enter() {
        const pl = this.playback
        const hud = pl.hud
        return this._dispatch([
            // the splash screen: the browser's own (the focused Start button)
            [() => pl.menu.$menu.is(":visible"), () => false],
            // (a control of the properties panel never gets here, it keeps its Enter: keyOwnedElsewhere)
            // The cursor pinned on a ribbon (pasteTarget – an empty/collapsed section with no frame to land
            // on, see GridController._currentSection) has no frame to enter: toggle the section's collapse.
            [() => hud.grid_visible && hud.grid.pasteTarget, () => hud.grid.toggleCurrentSectionCollapse()],
            // the embed picker: Enter confirms the pick (Escape cancels it)
            [() => embed_bridge?.pickerMode, () => embed_bridge.close()],
            [() => true, () => hud.toggle_grid()],
        ])
    }

    /**
     * Whether Escape should leave this element: a text field or an edited text, where the keys are typing.
     * @param {?Element} el
     * @returns {boolean}
     */
    static isTextField(el) {
        return el instanceof HTMLElement && (el.isContentEditable
            || $(el).is("textarea, select, input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=reset], [type=range], [type=color], [type=file])"))
    }

    /**
     * The current frame's photo or video is zoomed in by the user. A photo with step points is left out:
     * its zoom is the presentation's own (the step), not something to undo. So is a running panorama.
     * @returns {boolean}
     */
    _zoomedIn() {
        const frame = this.playback.frame
        const $actor = frame.$actor
        const wzoom = $actor?.length ? frame.zoom.wzoom_of($actor) : null
        return Boolean(wzoom && wzoom.content.currentScale > 1 && !frame.zoom.effect && !frame.prop("step-points", $actor)?.length)
    }
}
