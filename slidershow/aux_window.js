class AuxWindow {

    constructor() {
        this.instance_id = btoa(window.location.href) // Math.floor(10 ** 6 + Math.random() * 9 * 10 ** 6) // random 6digit number

        // start_listener
        this.channel = new BroadcastChannel(`slidershow=${this.instance_id}`)
        this.channel.addEventListener("message", e => this.controller_command(e.data))

        this.last_info = null

        /** @type {?Playback} Set by the Playback constructor; stays null inside an aux window. */
        this.playback = null

        /**
         * @type {string[]} Pane id per sector, indexed like AUX_SLOTS. Authored in the master
         * (it owns the URL hash) and mirrored into every aux window over the channel.
         */
        this.layout = [...AUX_LAYOUT_DEFAULT]
        /** @type {number[]} The three splits the window is divided by, see AUX_SIZE_NAMES. */
        this.sizes = [...AUX_SIZE_DEFAULT]
        /** @type {?string} Master: how the aux window pictures videos (VideoModes.MODES), null for the default.
         * Its own pick, independent of the grid's; kept in the URL hash (`aux-video`) like the layout. */
        this.video_mode = null
        /** @type {string} Aux window: the mode in effect, as the master resolved it (the data saver is his). */
        this.video = "auto"
        /** Aux window: the hover and film machinery (VideoModes). */
        this.videoModes = new VideoModes()
        /** @type {Map<string, Promise<?ImageBitmap[]>>} Aux window: the film's shots by video and cut, few. */
        this._films = new Map()
    }

    /**
     * This is an auxiliary window.
     */
    overrun(channel_id) {
        $("body").empty().append(this.get_template())  // this is just an auxiliary window, get rid of any content

        this.$aux = $("#aux_window")
        this.$status_message = $("#status_message")
        /** @type {Object} Last `info` payload; kept so that re-laying out does not need a round trip. */
        this.data = {}

        this.master = new BroadcastChannel(`slidershow=${channel_id}`)
        this.master.addEventListener("message", e => this.controller_command(e.data))
        this.master.postMessage({ "action": "get-last-state" })

        this.render()
        this.videoModes.listen(this.$aux, tile => {
            const article = tile.querySelector(":scope > article.video-thumbnail")
            const el = VideoModes.standin(article)
            const src = el?.dataset.videoSrc || (el?.tagName === "VIDEO" ? el.getAttribute("src") : "")
            return src ? { src, ...AuxWindow._cut(article) } : null
        })

        $(document).on("keydown", e => {
            // The layout dialog is being operated – its keys are not playback controls, wherever the focus
            // is (a click on the dialog's backdrop leaves it on the body). Everything else is the remote
            // control's, Escape and Enter included: they open/leave the grid on the projector.
            if ($(e.target).closest("input, select, textarea, button, .ZebraDialog").length
                || $(".ZebraDialog:visible, .ZebraDialogBackdrop:visible").length) {
                return
            }
            this.master.postMessage({
                "action": "pressed-key", "key": {
                    "key": e.key,
                    "code": e.code,
                    "shiftKey": e.shiftKey,
                    "altKey": e.altKey,
                    "ctrlKey": e.ctrlKey,
                    "metaKey": e.metaKey,
                }
            })
        })
        return this
    }


    /** Open an aux window */
    open() {
        window.open(window.location.href.split("#")[0] + `?controller=${this.instance_id}`, "Auxiliary window", "toolbar=no,menubar=no")
    }

    /**
     * Master side: adopt a new arrangement, persist it in the hash and push it to the aux windows.
     * @param {string[]} layout Pane ids, indexed like AUX_SLOTS. Unknown ids fall back to the default.
     * @param {?Array<number|string>} sizes The three splits, coerced to numbers and clamped (the hash
     *  hands them over as strings); null keeps the current ones (the hash may carry
     *  `aux` and `aux-size` in either order, so neither may clobber the other).
     * @param {boolean} store Write to the URL hash. Off while restoring from that very hash, and
     *  while a dialog previews an arrangement the user has not confirmed yet.
     * @returns {{layout: string[], sizes: number[]}} The sanitized arrangement.
     */
    set_layout(layout, sizes = null, store = true) {
        this.layout = AUX_SLOTS.map((_, i) => {
            const pane = String(layout?.[i] ?? "").trim()
            if (pane in AUX_PANES) {
                return pane
            }
            if (pane) {
                console.warn("[slidershow] Unknown aux window pane:", pane)
            }
            return AUX_LAYOUT_DEFAULT[i]
        })
        const wanted = sizes ?? this.sizes
        this.sizes = AUX_SIZE_DEFAULT.map((fallback, i) => {
            const n = Math.round(Number(wanted?.[i]))
            return isNaN(n) ? fallback : Math.min(AUX_SIZE_MAX, Math.max(AUX_SIZE_MIN, n))
        })

        const arrangement = { layout: this.layout, sizes: this.sizes }
        Object.assign(this.last_info || {}, arrangement)
        this.channel.postMessage({ "action": "layout", ...arrangement })
        if (store) {
            this.playback?.session.store()
        }
        return arrangement
    }

    /**
     * Ask for a new arrangement. The master owns the URL hash, so an aux window never applies one
     * itself – it routes the wish through him and repaints from the broadcast that comes back.
     */
    request_layout(layout, sizes, store = true) {
        if (this.$aux) {
            this.master.postMessage({ "action": "set-layout", "layout": layout, "sizes": sizes, "store": store })
        } else {
            this.set_layout(layout, sizes, store)
        }
    }

    /** Master: the aux window's video mode in effect – its own pick, else the default (see VideoModes). */
    get video_effective() {
        return this.video_mode ?? (this.playback?.dataSaver?.active ? "thumb" : "auto")
    }

    /**
     * Master: adopt the aux window's video mode and push it there.
     * @param {?string} mode One of VideoModes.MODES; anything else returns to the default.
     * @param {boolean} store Write it to the URL hash (off while restoring from it).
     */
    set_video_mode(mode, store = true) {
        this.video_mode = VideoModes.MODES.includes(mode) ? mode : null
        this.broadcast_video_mode()
        if (store) {
            this.playback?.session.store()
        }
    }

    /** Master: step to the next video mode of the aux window (Alt+Shift+I, the button in its corner). */
    cycle_video_mode() {
        const modes = VideoModes.MODES
        this.set_video_mode(modes[(modes.indexOf(this.video_effective) + 1) % modes.length])
        this.playback?.hud.info(`Auxiliary window video previews: ${VideoModes.LABELS[this.video_effective]}`)
    }

    /** Master: tell the aux windows the video mode in effect (it follows the data saver while not picked). */
    broadcast_video_mode() {
        const video = this.video_effective
        if (this.last_info) {
            this.last_info.video = video
        }
        this.channel.postMessage({ "action": "video-mode", video })
    }

    /**
     * Send the information to an aux-window.
     * @param {Frame} frame
     * @param {Frame?} following
     */
    info(frame, following) {
        const section = this.section_of(frame)
        const next_section = following ? this.section_of(following) : null
        this.last_info = {
            action: "info",
            frame: frame.get_preview(false),
            notes: frame.get_notes(),
            points: frame.get_points_summary(),
            next_frame: following?.get_preview(),
            next_notes: following?.get_notes(),
            next_points: following?.get_points_summary(),
            section: section?.title || "",
            // Only when the next frame leaves the current section – otherwise it would merely repeat it.
            next_section: next_section && next_section.el !== section?.el ? next_section.title : "",
            step: frame.get_step(),
            video_point_index: -1, // a freshly entered frame has not reached any of its cues yet
            layout: this.layout,
            sizes: this.sizes,
            video: this.video_effective
        }
        this.channel.postMessage(this.last_info)
    }

    /**
     * The section a frame belongs to, as the presenter knows it: the innermost section's display title
     * (the grid's header label). An unnamed one is shown as the path from the nearest named section
     * down, the unnamed levels by the grid's placeholder – "Petr / Section".
     * @param {Frame} frame
     * @returns {?{el: HTMLElement, title: string}} The innermost section and its label; null when no
     *  section around the frame has a title.
     */
    section_of(frame) {
        const sc = this.playback?.section_controller
        if (!sc) {
            return null
        }
        const sections = frame.$frame.parents("section").toArray() // innermost first
        const named = sections.findIndex(el => sc.getSectionTitle($(el)))
        if (named < 0) {
            return null
        }
        const title = sections.slice(0, named + 1).reverse()
            .map(el => sc.getSectionTitle($(el)) || SectionController.PLACEHOLDER)
            .join(" / ")
        return { el: sections[0], title }
    }

    /**
     * Sends a text from the main to the aux window.s
     * @param {string} text
     */
    display_message(text) {
        this.channel.postMessage({ "action": "display-message", "text": text })
    }

    /**
     * @param {Frame} frame
     */
    update_step(frame) {
        this.channel.postMessage({ "action": "update-step", "step": frame.get_step() })
    }

    /**
     * Tell the aux window which `sli-video-points` cue is currently playing, so it can bold the
     * matching entry in the points list instead of flashing a message about it.
     * @param {number} index Index of the cue reached, or -1 before the first one.
     */
    update_video_point(index) {
        this.channel.postMessage({ "action": "video-point", "index": index })
    }

    /**
     * @param {*} e Message from an aux-window
     */
    controller_command(e) {
        // Both ends share this method and both listen on the same channel, so each ignores what is
        // addressed to the other. (Also guards the master's own channel object against its own echo –
        // ex: two tabs sharing the same URL, hence the same channel name.)
        const AUX_ONLY = ["info", "update-step", "video-point", "display-message", "layout", "video-mode"]
        const MASTER_ONLY = ["get-last-state", "set-layout", "pressed-key", "cycle-video-mode"]
        if (this.$aux ? MASTER_ONLY.includes(e.action) : AUX_ONLY.includes(e.action)) {
            return
        }
        switch (e.action) {
            case "info":
            case "layout":
                if (e.action === "info") {
                    Object.assign(this.data, e)
                }
                this.layout = e.layout || this.layout
                this.sizes = e.sizes || this.sizes
                this.video = e.video || this.video
                this.render()
                break
            case "video-mode":
                this.video = e.video
                this.render()
                break
            case "cycle-video-mode":
                // the aux window's button – the master owns the hash, and the data saver the default hangs on
                this.cycle_video_mode()
                break
            case "update-step":
                this.data.step = e.step
                this.apply_step()
                this.$status_message.html("").hide()
                break
            case "video-point":
                this.data.video_point_index = e.index
                this.apply_video_point()
                break
            case "get-last-state":
                this.channel.postMessage(this.last_info
                    || { "action": "layout", "layout": this.layout, "sizes": this.sizes, "video": this.video_effective })
                break
            case "set-layout":
                // An aux window asks the master (the hash owner) to re-arrange the sectors.
                this.set_layout(e.layout, e.sizes, e.store !== false)
                break
            case "display-message":
                this.$status_message.html(e.text).toggle(Boolean(e.text))
                break
            case "pressed-key":
                wh.simulate(e.key)
                break
            default:
                console.warn("Unknown message", e)
        }
    }

    /**
     * Aux window: (re)fill every sector from `this.data`, and size them by `this.sizes`.
     */
    render() {
        this.videoModes.release() // the preview under the mouse is about to be replaced
        const d = this.data
        const started = d.action === "info"
        /** Pane id → the section name shown above it; the frame panes only. */
        const section = { "current": d.section, "next": d.next_section && `→ ${d.next_section}` }
        /** Pane id → [HTML to display, placeholder before the playback starts] */
        const content = {
            "current": [d.frame, "Start presenting to see the current frame here."],
            "next": [started ? (d.next_frame || "END") : "", ""],
            // The points summary rides along with the notes – it is the same kind of "what is about
            // to happen" information, and a frame may well carry points while having no notes at all.
            "notes": [(d.notes || "") + (d.points || ""), "Here you will see presenter's notes."],
            "next-notes": [(d.next_notes || "") + (d.next_points || ""), "Here you will see the next frame's notes."],
            "-": ["", ""]
        }

        const pane_of = slot => this.layout[AUX_SLOTS.indexOf(slot)]
        const shown = AUX_COLUMNS.map(slots => slots.filter(slot => pane_of(slot) !== "-"))
        const live_columns = shown.filter(slots => slots.length).length

        AUX_COLUMNS.forEach((slots, c) => {
            const width = c ? 100 - this.sizes[0] : this.sizes[0]
            // An emptied sector takes no space at all (CSS hides it), so whatever is left over
            // spreads – which is also how the merged full-height column comes about.
            const width_share = live_columns > 1 ? width / 100 : 1
            this.$aux.find(`.aux-column[data-column=${c}]`)
                .attr("data-empty", shown[c].length ? null : "true")
                // flex-grow, not the `flex` shorthand – jQuery would append "px" to a bare number
                // there and turn the share into a flex-basis (`flexGrow` is in its unitless list).
                .css("flex-grow", width)

            slots.forEach((slot, j) => {
                const pane = pane_of(slot)
                const height = j ? 100 - this.sizes[c + 1] : this.sizes[c + 1]
                const height_share = shown[c].length > 1 ? height / 100 : 1
                const [html, placeholder] = content[pane] || content["-"]
                this.$aux.find(`.aux-slot[data-slot=${slot}]`)
                    .attr("data-pane", pane)
                    // A frame preview is a full-blown article, so it has to be shrunk by whichever
                    // of the two shares of the window this sector got is the smaller one.
                    .css({ "flex-grow": height, "--aux-scale": Math.min(width_share, height_share) })
                    .find(".aux-section").text(started ? (section[pane] || "") : "")
                    .end().find("frame-preview").html(started ? (html || "") : placeholder)
            })
        })

        this.apply_step()
        this.apply_video_mode()
    }

    /**
     * Aux window: picture the videos of the frame panes the way the presenter picked for this window
     * (VideoModes). A frame arrives with its video as a `<video #t=…>` pointing at the still; the thumb mode
     * swaps in the sli-thumb image, the film mode the 2×2 mosaic (once its shots are taken).
     */
    apply_video_mode() {
        const modes = this.videoModes
        modes.set(this.video)
        this.$aux.find(".aux-video-mode").text("▶ " + modes.effective)
            .attr("title", `Video previews: ${VideoModes.LABELS[modes.effective]} (click or Alt+Shift+I for the next)`)
        this.$aux.find(".aux-slot frame-preview > article.video-thumbnail").each((_, article) => {
            const video = article.querySelector("video")
            const src = video?.getAttribute("src")?.split("#")[0]
            if (!video || !src) {
                return
            }
            if (modes.rest === "thumb" && article.dataset.videoThumb) {
                const img = document.createElement("img")
                VideoModes.copy_attributes(video, img)
                img.dataset.videoSrc = src // what the hover plays
                img.src = article.dataset.videoThumb
                video.replaceWith(img)
            } else if (modes.film) {
                this._film(src, AuxWindow._cut(article)).then(bitmaps => {
                    if (bitmaps && video.isConnected && this.videoModes.film) {
                        const canvas = VideoModes.film_canvas(article)
                        canvas.dataset.videoSrc = src
                        VideoModes.paint_film(canvas, bitmaps)
                    }
                })
            }
        })
    }

    /**
     * Aux window: the film's shots of a video, taken once – the same frame comes back as the next, then the
     * current one, and with every step. A handful are kept.
     * @param {string} src
     * @param {{start: ?number, stop: ?number}} cut
     * @returns {Promise<?ImageBitmap[]>}
     */
    _film(src, cut) {
        const key = `${src}#${cut.start ?? ""},${cut.stop ?? ""}`
        let film = this._films.get(key)
        if (!film) {
            film = VideoModes.grab(src, cut)
            this._films.set(key, film)
            for (const [old, promise] of this._films) {
                if (this._films.size <= 6) {
                    break
                }
                this._films.delete(old)
                promise.then(bitmaps => bitmaps?.forEach(b => b.close()))
            }
        }
        return film
    }

    /**
     * The cut of the video a preview pictures (Frame.get_preview writes it down).
     * @param {?Element} article
     * @returns {{start: ?number, stop: ?number}}
     */
    static _cut(article) {
        const data = /** @type {?HTMLElement} */ (article)?.dataset
        const read = (/** @type {string} */ name) => data?.[name] ? Number(data[name]) : null
        return { start: read("videoStart"), stop: read("videoStop") }
    }

    /** Highlight the element to be revealed in the next step. Re-applied after every render. */
    apply_step() {
        const $current = this.$aux.find(".aux-slot[data-pane=current] frame-preview")
        $current.find("[sli-step]")
            .removeClass("current-step step-hidden step-not-yet-visible")
            .filter((_, el) => Number($(el).attr("sli-step")) > this.data.step).addClass("step-not-yet-visible")
        $current.find(`[sli-step=${Number(this.data.step)}]`).addClass("current-step")
        this.apply_video_point()
    }

    /**
     * Bold the `sli-video-points` cue currently playing among the current frame's points summary.
     * Re-applied after every render, since a fresh render rebuilds the points list from scratch.
     */
    apply_video_point() {
        const $points = this.$aux.find(".aux-slot[data-pane=notes] .aux-point")
        $points.removeClass("current-point")
        const index = this.data.video_point_index
        if (index >= 0) {
            $points.filter(`[data-point-index=${index}]`).addClass("current-point")
        }
    }

    /**
     * Configure all four sectors at once – what each of them shows and how the window is divided
     * between them. Lives here rather than in `Operation` because both ends open it: the master
     * through its hotkey, the aux window through the knob in its corner.
     */
    layout_dialog() {
        const before = { layout: [...this.layout], sizes: [...this.sizes] }
        const $list = $("<div/>", { class: "aux-layout-list" })
        let answered = false

        const read = () => ({
            layout: $("select", $list).map((_, el) => String($(el).val())).get(),
            sizes: $("input[type=range]", $list).map((_, el) => Number($(el).val())).get()
        })
        // Apply straight away so the effect can be seen, but leave the URL alone until it is confirmed.
        const preview = () => {
            const wish = read()
            $("output", $list).each((i, el) => { $(el).text(`${wish.sizes[i]} : ${100 - wish.sizes[i]}`) })
            this.request_layout(wish.layout, wish.sizes, false)
        }
        const answer = wish => {
            answered = true
            this.request_layout(wish.layout, wish.sizes)
        }

        AUX_SLOT_NAMES.forEach((name, i) => $("<label/>").append(
            document.createTextNode(name + ": "),
            $("<select/>")
                .append(Object.entries(AUX_PANES).map(([id, label]) => $("<option/>", { value: id, text: label })))
                .val(this.layout[i])
                .on("change", preview)
        ).appendTo($list))

        AUX_SIZE_NAMES.forEach((name, i) => $("<label/>", { class: "aux-size" }).append(
            document.createTextNode(name + ": "),
            $("<input/>", { type: "range", min: AUX_SIZE_MIN, max: AUX_SIZE_MAX, step: 1, value: this.sizes[i] })
                .on("input", preview),
            $("<output/>", { text: `${this.sizes[i]} : ${100 - this.sizes[i]}` })
        ).appendTo($list))

        new $.Zebra_Dialog({
            message: "What the auxiliary window shows where, and how it is split. An emptied sector "
                + "disappears altogether, leaving its neighbour the whole space.",
            source: { inline: $list },
            type: "question",
            title: "Auxiliary window layout",
            onClose: () => {
                // Closed by the × or by clicking away – neither button spoke, so the live preview
                // above was never confirmed and has to be taken back. Deferred because Zebra_Dialog
                // gives no promise about running a button's callback before this.
                setTimeout(() => answered || answer(before))
            },
            buttons: [
                { caption: "Cancel", callback: () => answer(before) },
                { caption: "Ok", default_confirmation: true, callback: () => answer(read()) }
            ]
        })
    }

    /** The single knob the whole window is arranged from – one per window, not one per sector. */
    settings_button() {
        return $("<button/>", { class: "aux-settings", title: "Auxiliary window layout", html: "&#9881;" })
            .on("click", () => this.layout_dialog())
    }

    get_template() {
        // The sectors are filled and sized by render().
        const slot = name => $("<div/>", { class: "aux-slot" })
            .attr("data-slot", name)
            .append($("<div/>", { class: "aux-section" }), $("<frame-preview/>"))

        const column = (slots, c) => $("<div/>", { class: "aux-column" })
            .attr("data-column", c)
            .append(slots.map(slot))

        return $("<div/>", { id: "aux_window" }).append(
            $("<p/>", { id: "status_message" }).hide(),
            AUX_COLUMNS.map(column),
            // the window's own video mode, independent of the grid's – the master owns it (the hash)
            $("<button/>", { class: "aux-video-mode", text: "▶" })
                .on("click", () => this.master.postMessage({ "action": "cycle-video-mode" })),
            this.settings_button()
        )
    }
}
