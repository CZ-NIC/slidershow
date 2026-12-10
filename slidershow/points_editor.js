/**
 * @typedef {[]|[number, number, number]} ShortPoint x, y, zoom
 * @typedef {ShortPoint|[number, number, number, ?number, ?number, ?number]} PointPosition x, y, zoom, transition_duration, duration, rotate
 */

/**
 * The editor of a media's point list – `sli-step-points` of an <img>, `sli-video-points` of a <video>.
 *
 * One instance per frame and list (`PropertyPanel.points()`), owning the list as `PointStep`s. The attribute
 * is where the list is saved (`commit()`, one undo step) and reread from (`reload()`, ex. after an undo);
 * the pills in the properties panel and in the corner badge are mere views (`view()`), redrawn from here.
 *
 * A pill has three states: plain; current (state 1 – the actor sits at that point, `Frame.currentPointIndex`);
 * active (state 2 – being live-edited: the actor jumps there and every zoom/rotate/rate change of it is
 * written into the point, until the pill is clicked again or the user clicks elsewhere).
 */
class PointsEditor {

    /**
     * @param {Playback} pl
     * @param {JQuery} $actor The frame's <img> or <video>.
     * @param {"step-points"|"video-points"} p
     */
    constructor(pl, $actor, p) {
        this.pl = pl
        this.$actor = $actor
        this.p = p
        this.videoStep = p === "video-points"
        this.zoom = pl.frame.zoom
        /** @type {?PointStep} The point currently in live-edit "state 2", if any. */
        this.activePoint = null
        /** @type {?PointStep} A point just added, not yet touched – its detail row stays open once. */
        this.justAddedPoint = null
        /** @type {boolean} A video paused just for the editing of a point is resumed on blur(). */
        this.resumeAfterEdit = false
        /** @type {{$container: JQuery, reorder: boolean}[]} Where the pills are drawn. */
        this._views = []
        /** @type {?PointStep} The pill being dragged onto another one. */
        this._dragged = null
        /** @type {?string} The attribute value the points were last read from or written to. */
        this._raw = null
        /** @type {PointStep[]} */
        this.points = []
        this.reload(true)
    }

    /**
     * The element the points are in effect from: whichever carries the attribute (the media itself, or an
     * ancestor whose points apply to every image inside), else the media – where a first point goes.
     * @returns {Element}
     */
    get target() {
        return prop_source(this.p, this.$actor)[0] ?? this.$actor[0]
    }

    /**
     * Reread the points from the attribute, unless it still says what we last read or wrote.
     * The live-edit state survives, carried over by index.
     * @param {boolean} force
     */
    reload(force = false) {
        const raw = this.target.getAttribute(`sli-${this.p}`)
        if (raw === this._raw && !force) {
            return
        }
        const [active, justAdded] = [this.points.indexOf(this.activePoint), this.points.indexOf(this.justAddedPoint)]
        this._raw = raw
        this.points = JSON.parse(raw || "[]").map(p => new PointStep(!this.videoStep && p, this.videoStep && p))
        this.activePoint = this.points[active] ?? null
        this.justAddedPoint = this.points[justAdded] ?? null
        this.render()
    }

    /**
     * Save the points into the attribute as one undoable step.
     */
    commit() {
        const raw = this.points.length ? PointStep.stringify(this.points) : null
        const before = this._raw
        this._raw = raw // our own write is not to be reread, see reload()
        this.pl.set_prop(this.target, this.p, raw, { before, title: `sli-${this.p}` })
    }

    /**
     * Draw the pills into a container – and keep them redrawn from now on.
     * @param {JQuery} $container
     * @param {{reorder?: boolean}} options `reorder`: the pills can be dragged onto each other.
     */
    view($container, { reorder = false } = {}) {
        this._views = this._views.filter(v => v.$container[0].isConnected && v.$container[0] !== $container[0])
        this._views.push({ $container, reorder })
        this._render_view(this._views[this._views.length - 1])
    }

    /** Redraw every view. */
    render() {
        this._views = this._views.filter(v => v.$container[0].isConnected)
        this._views.forEach(v => this._render_view(v))
    }

    /**
     * @param {{$container: JQuery, reorder: boolean}} view
     */
    _render_view({ $container, reorder }) {
        const current = this.pl.frame?.currentPointIndex
        $container.empty()
        this.points.forEach((point, i) => {
            const $pill = this._pill(point, reorder)
                .toggleClass("current", i === current)
                .toggleClass("active", point === this.activePoint)
                .appendTo($container)
            if (point === this.activePoint || point === this.justAddedPoint) {
                this._details(point, $pill).appendTo($container)
            }
        })
        // Stop the propagation: a click anywhere on a pill activates it – this button is not a pill.
        $("<div/>", { "class": "hud-point hud-point-add", title: this.videoStep ? "Add video point… (Alt+V; Alt+S skips the dialog)" : "Add step point (Alt+S)" })
            .append($("<span/>", { text: "+" }))
            .on("click", e => {
                e.stopPropagation()
                this.videoStep ? this.pointDialog() : this.addPoint()
            })
            .appendTo($container)
    }

    /**
     * Update the label of a point in every view, in place – a live edit must not redraw the pills under
     * the user's hands (it would break the drag, or swallow a double-click).
     * @param {PointStep} point
     */
    relabel(point) {
        const i = this.points.indexOf(point)
        this._views.forEach(({ $container }) => $container.children(".hud-point:not(.hud-point-add)").eq(i).find(".hud-point-label").text(point.toString()))
    }

    /**
     * @param {string|PointStep} htmlOrPoint
     * @returns {JQuery} Hud-point
     */
    static tag(htmlOrPoint) {
        return $("<div />", {
            "html": "<span class=\"hud-point-label\">" + (htmlOrPoint instanceof PointStep ? htmlOrPoint.toString() : htmlOrPoint) + "</span>",
            "class": "hud-point"
        })
    }

    /**
     * A point's pill: click activates it (again: saves and leaves), double-click removes it, drag onto
     * another pill reorders (where `reorder`).
     * @param {PointStep} point
     * @param {boolean} reorder
     * @returns {JQuery}
     */
    _pill(point, reorder) {
        const $pill = PointsEditor.tag(point)
            .on("click", e => {
                if (this.activePoint === point) {
                    return this.leave()
                }
                this.justAddedPoint = null
                this._activate(point)
            })
            .on("dblclick", () => {
                if (this.activePoint === point) {
                    this.blur()
                }
                if (this.justAddedPoint === point) {
                    this.justAddedPoint = null
                }
                this.remove(point)
            })
        if (reorder) {
            $pill.attr("draggable", "true")
                .on("dragstart", e => {
                    this._dragged = point
                    $(e.currentTarget).addClass("dragging")
                    const drag = /** @type {DragEvent} */ (e.originalEvent)
                    drag.dataTransfer.effectAllowed = "move"
                })
                .on("dragend", e => $(e.currentTarget).removeClass("dragging"))
                .on("dragover", e => e.preventDefault()) // allow drop
                .on("drop", e => {
                    e.preventDefault()
                    this.reorder(this._dragged, point)
                })
        }
        return $pill
    }

    /**
     * Index a new point is inserted at – after the point being edited, or at the end.
     * @returns {number}
     */
    _insertIndex() {
        const i = this.points.indexOf(this.activePoint)
        return i === -1 ? this.points.length : i + 1
    }

    /**
     * Add a new point at the actor's current position/time. The "+" button and Alt+s (on a video too) / Shift+Alt+v.
     */
    addPoint() {
        this.insert(PointStep.fromActor(this, this.$actor, this.videoStep))
    }

    /**
     * @param {PointStep} point
     * @param {number} index
     */
    insert(point, index = this._insertIndex()) {
        this.points.splice(index, 0, point)
        this.justAddedPoint = point
        this.commit()
        this.render()
    }

    /**
     * @param {PointStep} point
     */
    remove(point) {
        this.points.splice(this.points.indexOf(point), 1)
        this.commit()
        this.render()
        this.pl.hud.refresh_points_badge()
    }

    /**
     * Move a dragged point next to the one it was dropped on.
     * @param {?PointStep} dragged
     * @param {PointStep} target
     */
    reorder(dragged, target) {
        const from = this.points.indexOf(dragged)
        const to = this.points.indexOf(target)
        if (from === -1 || to === -1 || from === to) {
            return
        }
        this.points.splice(from, 1)
        this.points.splice(to, 0, dragged)
        this.commit()
        this.render()
    }

    /**
     * Start the live editing of a point (state 2): the actor jumps there and follows every zoom/rotate
     * (and, for a video, every rate/mute change) until the pill is clicked again or the user clicks
     * anywhere outside a pill and outside the actor. The point becomes current (state 1) too – the actor
     * now sits at it.
     * @param {PointStep} point
     */
    _activate(point) {
        if (this.activePoint) {
            this.leave()
        }
        if (this.videoStep) {
            const video = /** @type {HTMLVideoElement} */ (this.$actor[0])
            // Editing a video point means typing into fields that describe one exact moment – a
            // running playback would carry that moment away (and the live sync installed by `enter()`
            // keeps the point at the playhead, so it would overwrite the very time being edited).
            this.resumeAfterEdit = !video.paused
            video.pause()
        }
        this.activePoint = point
        this.justAddedPoint = null
        this.pl.frame.currentPointIndex = this.points.indexOf(point)
        this._mark()
        $(window).on("resize.wzoom-properties", () => this.leave())
        // Deferred: activation can be triggered by a click that isn't itself on a pill (ex: the
        // video dialog's "Zoom live" button) – binding synchronously would catch that same click
        // as it keeps bubbling to `document` and immediately undo the activation.
        setTimeout(() => {
            $(document).off("click.point-blur").on("click.point-blur", e => {
                // Panning/zooming the actor to live-edit the point ends in a native "click" too (the
                // WZoom library cannot stop its propagation, see frame_zoom.js's onDrop comment) –
                // that must not itself end state 2, only a click genuinely elsewhere should.
                if ($(e.target).closest(".hud-point, .hud-point-details").length || $(e.target).closest(this.$actor).length) {
                    return
                }
                this.leave()
            })
        }, 0)
        point.enter(this)
    }

    /**
     * Mark the active and the current pill in every view, and give the active one its detail row –
     * in place, see `relabel()`.
     */
    _mark() {
        const current = this.pl.frame?.currentPointIndex
        this._views.forEach(({ $container }) => {
            $container.children(".hud-point-details").remove()
            $container.children(".hud-point:not(.hud-point-add)").each((i, pill) => {
                const point = this.points[i]
                $(pill).toggleClass("active", point === this.activePoint).toggleClass("current", i === current)
                if (point === this.activePoint) {
                    this._details(point, $(pill)).insertAfter(pill)
                }
            })
        })
    }

    /** Save what the live editing changed and leave state 2. */
    leave() {
        if (this.activePoint) {
            this.commit()
        }
        this.blur()
    }

    /** Leave state 2 without saving. */
    blur() {
        if (this.resumeAfterEdit) { // the video was playing when the editing started, see _activate()
            this.resumeAfterEdit = false
            const video = /** @type {HTMLVideoElement} */ (this.$actor[0])
            video.play()
        }
        this.activePoint = null
        $(window).off("resize.wzoom-properties")
        $(document).off("click.point-blur")
        this.$actor.off("zoom.points-editor actor.points-editor")
        this._mark()
    }

    /**
     * Playback rate and muted state the points before `index` have already put in effect.
     * The dialog pre-fills a rule only when the video really differs from this – repeating
     * a rate/mute that is already in force would just be noise in the point list.
     * @param {number} index
     */
    _stateBefore(index) {
        let rate = 1
        let muted = false
        for (const p of this.points.slice(0, index)) {
            if (p.rate != null) {
                rate = Number(p.rate)
            }
            if (p.mute) {
                muted = true
            }
            if (p.unmute) {
                muted = false
            }
        }
        return { rate, muted }
    }

    /**
     * A *new* video point is a whole rule set (`[startTime, "goto:…", "rate:…", …]`), which a plain
     * snapshot of what the video happens to be doing cannot express. Pause the video and ask,
     * so the point can be given its rules right where it is marked; resume afterwards so that
     * marking points does not interrupt the watching.
     *
     * Only new points: an existing one is edited in place, in the point list / corner badge (see
     * `Hud._pointDetails()`), which keeps the video itself visible while its rules are tuned. The
     * one question this dialog asks that an existing point cannot be asked – whether the marked
     * time is a point of its own or the missing half of the cut before it – exists at creation only.
     */
    pointDialog() {
        const pl = this.pl
        const video = /** @type {HTMLVideoElement} */ (this.$actor[0])
        let wasPlaying = !video.paused
        video.pause()

        const round = PointStep.roundTime
        const index = this._insertIndex()
        const before = this._stateBefore(index)
        const time = round(video.currentTime)

        // Cutting a video into excerpts takes pairs of times: the earlier point says when to jump
        // away, this one says where to. So a freshly marked time is often not a point of its own but
        // the missing half of the one before – offer that whenever the previous one still lacks a target.
        const prev = this.points[index - 1]
        const canContinue = prev?.videoStep && prev.goto == null && Number(prev.startTime) < time
        const $mode = canContinue ? this._modeRadios(prev, time) : null

        const $time = $("<input/>", { type: "number", step: 0.01, value: time })
        const $gotoOn = $("<input/>", { type: "checkbox" })
        const $goto = $("<input/>", { type: "number", step: 0.01, value: "", placeholder: "s" })
        const rate = video.playbackRate !== before.rate ? round(video.playbackRate) : null
        const $rateOn = $("<input/>", { type: "checkbox", checked: rate != null })
        const $rate = $("<input/>", { type: "number", step: 0.1, value: rate ?? video.playbackRate })
        const sound = video.muted === before.muted ? "" : video.muted ? "mute" : "unmute"
        const $sound = $("<select/>").append(
            $("<option/>", { value: "", text: "keep as is" }),
            $("<option/>", { value: "mute", text: "mute" }),
            $("<option/>", { value: "unmute", text: "unmute" }))
            .val(sound)
        const $pause = $("<input/>", { type: "checkbox" })

        // Zoom: the view the point should move to – the current one, when the user has zoomed in
        // before marking the point.
        /** @type {PointPosition} */
        let position = PointStep.fromActor(this, this.$actor, false).position
        const zoomable = !PointStep.prototype._isDefault(position) && position.length
        const $zoomOn = $("<input/>", { type: "checkbox", checked: !!zoomable })
        const $zoom = $("<code/>", { text: zoomable ? JSON.stringify(position) : "none" })
        const $take = $("<button/>", { type: "button", text: "Take current view" })
            .on("click", () => {
                position = PointStep.fromActor(this, this.$actor, false).position
                $zoom.text(JSON.stringify(position))
                $zoomOn.prop("checked", true)
            })

        const row = (/** @type {string|JQuery} */ label, /** @type {JQuery[]} */ ...content) =>
            $("<label/>").append($("<span/>", { class: "vp-label" }).append(label), ...content)

        const mnemonic = this._mnemonic.bind(this)
        $take.empty().append(mnemonic("Take current view", "t", $take))

        const $list = $("<div/>", { class: "video-point-dialog" }).append(
            $mode ?? [],
            row(mnemonic("At time", "a", $time), $time, $("<span/>", { text: " s" })),
            $("<div/>", { class: "vp-rules" }).append(
                row("", $gotoOn, mnemonic(" jump to ", "j", $gotoOn), $goto, $("<span/>", { text: " s" })),
                row("", $rateOn, mnemonic(" playback rate ", "r", $rateOn), $rate),
                row("", $pause, mnemonic(" pause", "p", $pause)),
                row(mnemonic("Sound", "s", $sound), $sound),
                row("", $zoomOn, mnemonic(" zoom to ", "z", $zoomOn), $zoom, $take),
            ))

        // In "continue" mode nothing but the time is used – it only fills in the previous point's goto.
        const continued = () => $mode ? $("input:checked", $mode).val() === "continue" : false
        const refreshMode = () => {
            $(".vp-rules", $list).toggleClass("disabled", continued())
            $mode?.trigger("time-changed", Number($time.val()))
        }
        $mode?.on("change", refreshMode)
        $time.on("input", refreshMode)
        refreshMode()

        const apply = () => {
            const t = Number($time.val())
            const cut = continued()
            if (cut) {
                prev.goto = t
            } else {
                const p = new PointStep(null, [t], null)
                p.startTime = t
                p.goto = $gotoOn.prop("checked") && $goto.val() !== "" ? Number($goto.val()) : undefined
                p.rate = $rateOn.prop("checked") && $rate.val() !== "" ? Number($rate.val()) : undefined
                p.pause = $pause.prop("checked") || undefined
                p.mute = $sound.val() === "mute"
                p.unmute = $sound.val() === "unmute"
                p.position = $zoomOn.prop("checked") ? position : []
                this.points.splice(index, 0, p)
            }
            // The point the user just shaped keeps its detail row open (a cut filled in the previous one).
            this.justAddedPoint = this.points[cut ? index - 1 : index] ?? null
            this.commit()
            this.render()
            pl.hud.refresh_points_badge()
        }

        // The pills' live editing (zoom the video and the point follows) is the only way to fine-tune
        // a position – hand over to it instead of duplicating it here.
        const zoomLive = () => {
            wasPlaying = false
            apply()
            const point = this.points[continued() ? index - 1 : index]
            if (point) {
                this._activate(point)
            }
        }

        pl.operation._confirmOnEnter($list)
        const resume = pl.operation.suspendHotkeys()
        new $.Zebra_Dialog({
            source: { inline: $list },
            type: "question",
            title: "Video point",
            onClose: () => {
                resume()
                if (wasPlaying) {
                    video.play()
                }
            },
            buttons: [
                "Cancel",
                { caption: "Zoom live", callback: zoomLive },
                { caption: "Ok", default_confirmation: true, callback: apply },
            ]
        })
        $time.focus().select()
    }

    /**
     * Underlines the first occurrence of `key` in `text` and wires `key` as the accesskey of
     * `$target`, so Alt+<key> activates the control the underlined letter belongs to.
     * @param {string} text
     * @param {string} key
     * @param {JQuery} $target
     * @returns {JQuery}
     */
    _mnemonic(text, key, $target) {
        $target.attr("accesskey", key)
        const i = text.toLowerCase().indexOf(key.toLowerCase())
        if (i === -1) {
            return $("<span/>", { text })
        }
        return $("<span/>").append(
            text.slice(0, i),
            $("<u/>", { text: text.slice(i, i + 1) }),
            text.slice(i + 1))
    }

    /**
     * "New point" / "fill in the previous point's jump target" choice – see pointDialog().
     * Defaults to continuing when the previous point carries nothing but its time; such a point
     * does nothing on its own, so it is almost certainly the start of a cut waiting to be finished.
     * @param {PointStep} prev
     * @param {number} time
     */
    _modeRadios(prev, time) {
        const bare = prev.rate == null && !prev.pause && !prev.mute && !prev.unmute && !prev.position.length
        const key = { "new": "n", "continue": "c" }
        const label = (/** @type {number} */ t) => ({
            "new": `New point at ${t} s`,
            "continue": `Cut: jump from ${prev.startTime} s here (previous point gets goto:${t})`
        })
        const radio = (/** @type {string} */ value, /** @type {boolean} */ checked) => {
            const $input = $("<input/>", { type: "radio", name: "vp-mode", value, checked })
            return $("<label/>").append($input, " ", this._mnemonic(label(time)[value], key[value], $input))
        }
        return $("<div/>", { class: "vp-mode" })
            .append(radio("new", !bare), radio("continue", bare))
            // both captions quote the time, which the "At time" field may still change
            .on("time-changed", (e, t) => {
                $("label", $(e.currentTarget)).each((_, el) => {
                    const value = String($("input", el).val())
                    $("span", el).replaceWith(this._mnemonic(label(t)[value], key[value], $("input", el)))
                })
            })
    }

    /**
     * Detail row for a state-2 (active) or just-added point: its own fields, on their own line
     * rather than squeezed into the pill, plus a remove button – shown only for that one point (see
     * `_render_view()`), so a plain pill stays uncluttered. A step-point carries just the
     * transition/duration of its zoom; a video point carries its whole rule set (see
     * `_videoPointFields()`). Live-updates the pill's label while typing (mirrors how dragging a
     * point live-updates its position, see `PointStep.enter()`) and only commits an undo
     * step on `change` (blur / spinner release / Enter) – see `PointsEditor.commit()`.
     * @param {PointStep} point
     * @param {JQuery} $pill
     * @returns {JQuery}
     */
    _details(point, $pill) {
        const attr = this.p
        const mnemonic = this._mnemonic.bind(this)
        // Live: only reflect the value in the point's own label, same as dragging a point live-
        // updates its position (PointStep.enter()) – .hud-point-label, not the plain
        // <span>s of the whole pill, since that would also catch the mnemonic <span>s.
        const relabel = () => this.relabel(point)
        // Commit: persist the whole points array to the <input> and register one undo step.
        const commit = () => this.commit()
        // A click anywhere on a pill activates it – these controls are not the pill.
        const stop = (/** @type {JQuery.Event} */ e) => e.stopPropagation()
        const number = (/** @type {*} */ value, /** @type {Object} */ attrs) => $("<input/>",
            Object.assign({ type: "number", step: 0.1, class: "hud-point-duration", value: value ?? "" }, attrs))
            .on("click", stop)

        /** transition-duration / duration of the point's zoom, ie. `position[index]` */
        const zoomField = (/** @type {string} */ label, /** @type {string} */ key, /** @type {number} */ index, /** @type {string} */ title) => {
            const $input = number(point.position[index], {
                min: 0, title,
                placeholder: prop(index === 3 ? "step-transition-duration" : "step-duration", this.$actor, { fallback: index === 3 ? "transition-duration" : "duration" }),
            })
            $input
                .on("input", () => {
                    // A default-position point's array is empty (or shorter than 3) – holes there read as
                    // `undefined` for now (FrameZoom.set()'s own defaults apply), but `JSON.stringify` turns
                    // them into real `null`s once saved, which would break the reload (null fails the `??`
                    // fallback that `undefined` passes). Fill them with the actual identity/current position
                    // first, so the point keeps meaning "default view" after a reload too.
                    if (point.position.length < 3) {
                        point.position = this.zoom.get(this.$actor)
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
                if (this.activePoint === point) {
                    this.blur()
                }
                if (this.justAddedPoint === point) {
                    this.justAddedPoint = null
                }
                this.remove(point)
            })
        if (point.videoStep) {
            return $("<div/>", { "class": "hud-point-details hud-video-point" }).append(
                ...this._videoPointFields(point, { number, mnemonic, relabel, commit, stop }),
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
     * visible while its rules are tuned (`PointsEditor._activate()` pauses the video and parks
     * it there; the zoom is taken live from whatever the user pans/zooms the video to meanwhile).
     * The Alt+v dialog is left with the one question that only a *new* point can be asked – whether
     * the marked time starts a point or finishes the cut before it.
     *
     * Only the fields whose word holds a still-unused letter get a mnemonic – most of the alphabet is
     * taken by the global Alt hotkeys (see operation.js), and a duplicate accesskey silently wins over one.
     * @param {PointStep} point
     * @param {{number: function(*, Object=): JQuery, mnemonic: function(string, string, JQuery): JQuery,
     *   relabel: function(): void, commit: function(): void, stop: function(JQuery.Event): void}} tools
     * @returns {JQuery[]}
     */
    _videoPointFields(point, { number, mnemonic, relabel, commit, stop }) {
        const video = /** @type {HTMLVideoElement} */ (this.$actor[0])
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
}

class PointStep {
    /**
     * Round a video time the way a point stores it: to hundredths. Fine enough to place a cut
     * within a frame or two, coarse enough that a typed `3` stays `3` – seeking there reports back
     * a slightly-off time (3.0000001) that would otherwise be written into the point.
     * @param {number} v
     * @returns {number}
     */
    static roundTime(v) {
        return Math.round(v * 100) / 100
    }

    /**
     * @param {PointStep[]} points
     */
    static stringify(points) {
        return "[" + points.map(p => p.toString()).join(",") + "]"
    }

    /**
     *
     * @param {number} x
     * @param {number} y
     * @param {number} zoom
     */
    replacePosition(x, y, zoom) {
        this.position[0] = x
        this.position[1] = y
        this.position[2] = zoom
    }

    /**
     * We might either construct just a position step. Or add a video data (either serialized or not) to control a video.
     * @param {?PointPosition} data
     * @param {?*} videoData
     * @param {?HTMLVideoElement} video
     */
    constructor(data = [], videoData = null, video = null) {
        this.videoStep = Boolean(videoData || video)
        /** @type {PointPosition} */
        this.position = []

        if (data) {
            this.position = data
        }
        if (video) {
            this.startTime = video.currentTime
            if (video.playbackRate !== 1) {
                this.rate = video.playbackRate
            }
            if (video.muted) {
                this.mute = true
            }
        }
        if (videoData) {
            // deserialize video params, ex: [5, "goto:7", "pause", "mute"/"unmute", "point:[classical step zoom point]"]
            this.startTime = videoData[0]
            videoData.slice(1).map(item => {
                const [key, val] = item.split(":")
                switch (key) {
                    case "goto":
                        /** @type {number} */
                        this.goto = val
                        break;
                    case "rate":
                        this.rate = val
                        break;
                    case "pause":
                        this.pause = true
                        break;
                    case "mute":
                        this.mute = true
                        break;
                    case "unmute":
                        this.unmute = true
                        break;
                    case "point":
                        this.position = JSON.parse(val)
                        break;
                    default:
                        break;
                }
            })
        }
    }

    /**
     * @param {PointsEditor} editor
     * @param {JQuery<HTMLElement>} $actor
     * @param {boolean} videoStep Either consider it as a video-step or a step-point.
     */
    static fromActor(editor, $actor, videoStep) {
        const p = new PointStep(editor.zoom.get($actor), null, videoStep ? /** @type {HTMLVideoElement} */ ($actor[0]) : null)
        const rotate = prop("rotate", $actor, { css: true })
        if (rotate) {
            p.position[5] = rotate
        }
        return p
    }

    /**
     * Is this a default position, with no rotation or any parameter added.
     * @param {PointPosition} point
     * @returns
     */
    _isDefault(point) {
        return point.length === 3 && FrameZoom.isDefault(point)
    }

    toString() {
        if (!this.videoStep) { // step-point is brief
            return this._isDefault(this.position) ? "[]" : JSON.stringify(this.position)
        }
        return JSON.stringify([
            this.startTime].concat([
                this.goto != null ? `goto:${this.goto}` : null,
                this.rate != null ? `rate:${this.rate}` : null,
                this.pause != null ? 'pause' : null,
                this.mute ? 'mute' : null,
                this.unmute ? 'unmute' : null,
                this.position.length && !this._isDefault(this.position) ?
                    `point:${JSON.stringify(this.position)}` : null
            ].filter(Boolean)))
    }

    /**
     * Go to the point and keep the point following the actor: every zoom/rotate (and, for a video, every
     * rate/mute/seek) the user makes is written into it, until the editor leaves the live editing.
     * @param {PointsEditor} editor
     */
    enter(editor) {
        const $actor = editor.$actor
        this.affect($actor, editor.zoom, true)
        $actor
            .off("zoom.points-editor actor.points-editor")
            .on("zoom.points-editor", () => {
                // replace only the position part of the point (x,y,zoom)
                this.replacePosition(...editor.zoom.get($actor))
                editor.relabel(this)
            })
            .on("actor.points-editor", (_, data) => {
                if (data.rotate !== undefined) {
                    this.position[5] = data.rotate
                }
                if (data.muted !== undefined) {
                    [this.mute, this.unmute] = [data.muted, !data.muted]
                }
                if (data.rate !== undefined) {
                    this.rate = data.rate
                }
                if (data.currentTime) {
                    this.startTime = PointStep.roundTime(data.currentTime)
                }
                editor.relabel(this)
            })
    }

    /**
     * Modify the actor according to the PointStep
     * @param {JQuery} $actor
     * @param {FrameZoom} zoom
     * @param {boolean} full If true, video is set according to the point start.
     *  (This is needed only when managing points, not while playback.)
     */
    affect($actor, zoom, full = false) {
        if (this.videoStep) {
            const video = /** @type {HTMLVideoElement} */ ($actor[0])
            if (full) {
                // While managing the point, stay at it. Following its own goto would jump the video
                // away – and the live editing, which keeps the point at the playhead, would then
                // overwrite the point's startTime with that goto target.
                video.currentTime = this.startTime
            } else if (this.goto) {
                video.currentTime = this.goto
            }
            if (this.rate) {
                video.playbackRate = this.rate || 1
            }
            if (this.mute) {
                video.muted = true
            }
            if (this.unmute) {
                video.muted = false
            }
            if (this.pause) {
                video.pause()
            }
        }
        const [left, top, scale, transition, , rotate] = this.position
        // Deferred: a synchronous move would land between the two clicks of a double-click on the pill.
        setTimeout(() => zoom.moveTo($actor, [left, top, scale], {
            transition: transition ?? prop("step-transition-duration", $actor, { fallback: "transition-duration" }),
            rotate: rotate ?? prop("rotate", $actor),
        }), 0)
    }
}
