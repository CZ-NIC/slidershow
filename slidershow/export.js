class Export {
    /**
     *
     * @param {Menu} menu
     */
    constructor(menu) {
        this.menu = menu
        this.playback = menu.playback

        this.file_handler_allowed = Boolean(window.showSaveFilePicker)
        this.file_handler_wanted = this.file_handler_allowed
        this.file_handler = null

        /** @type {"cdn"|"inline"|"folder"|"local"|"asis"} How the app's own code (vendor libs + local
         * slidershow/*.js + style.css) is attached to the exported file: fetched from the CDN again on
         * next open ("cdn"), inlined verbatim into the exported HTML itself ("inline"), copied as
         * separate files into vendor/+slidershow/ folders next to it ("folder"), simply pointed at a
         * folder that already holds such a copy ("local"), or left exactly as this session currently has
         * it ("asis"). Applies to every media target except "Split into folders by tags" (which writes
         * no presentation file at all) – independent of what happens to the media itself.
         * Defaulted per session by `_default_app_code()`, not hardcoded – see there for why. */
        this.app_code = this._default_app_code()

        /** @type {string} "local" app-code only: a relative (or absolute) directory the exported file
         * should load SlideRshow from, instead of the CDN. Nothing is copied – the folder is expected to
         * already hold a copy (one made earlier by "Copy into a folder", typically). */
        this.app_code_ref = "slidershow/"

        /** @type {"asis"|"absolute"|"relative"} How a media path already referenced by `sli-src` (not
         * embedded raw bytes) is rewritten before export: left exactly as-is (the default), forced into
         * an absolute https URL against this page's own address, or forced into one relative to it.
         * Only meaningful for "Referenced where they are now" – the other media targets copy the actual
         * bytes instead, so no path is left to rewrite. */
        this.media_paths = "asis"

        /** @type {"reference"|"single"|"folder"|"tags"} What happens to the media itself – the choice
         * that used to be spread over five separate dialog buttons: left referenced wherever they are
         * ("reference", the default; a tiny exported file), carried inside the one exported file
         * ("single"), copied as real files into a `media/` folder next to it ("folder"), or split into
         * one folder per tag ("tags"). */
        this.media_target = "reference"

        /** @type {string} "reference" only: where the exported presentation will look for the media,
         * i.e. what used to be the "Another folder" prompt. Empty = the same folder as the export.
         * Persisted on `<main sli-path>`. */
        this.media_path = ""

        /** @type {boolean} "single"/"folder" only: also carry what `sli-thumb` and `sli-fallback` point to
         * (a fast preview, a browser-compatible copy of a HEIC/HEVC original) – see `_copy_derivatives()`
         * and `_inline_fallbacks()`. */
        this.derivatives_wanted = true

        /** "Save to the web" (`<main sli-save-url>` + the admin token from the link) – see web_save.js. */
        this.web = new WebSave(this)

        /** @type {"web"|"file"} Where Ctrl+S and the dialog save: back to the web when that target is
         * available, otherwise (and always for a visitor without the token) the usual file export. */
        this.destination = this.web.available ? "web" : "file"
    }

    /**
     * "single"/"folder" only: whether the media's `sli-thumb` previews and `sli-fallback` copies travel
     * with the originals (see `this.derivatives_wanted`). Not shown when the presentation sets neither.
     * @returns {JQuery|string}
     */
    derivatives_checkbox() {
        if (!$main.is("[sli-thumb], [sli-fallback]") && !$main.find("[sli-thumb], [sli-fallback]").length) {
            return "" // nothing to carry – don't bother the user with an option that does nothing
        }
        return $("<label/>", {
            class: "export-derivatives",
            text: "Also carry previews and browser-compatible copies (sli-thumb, sli-fallback)",
            title: "Copied into a media/ folder: the previews go to media/thumb/, the compatible copies (ex: a "
                + "JPEG of a HEIC photo, an H.264 MP4 of an iPhone video) to media/fallback/, and the exported "
                + "file points at them. All inside one single file: only the compatible copies are embedded. "
                + "Candidates that do not exist are skipped.",
        }).prepend($("<input/>", { type: "checkbox", checked: this.derivatives_wanted })
            .on("change", e => { this.derivatives_wanted = $(e.target).prop("checked") }))
    }

    /**
     * Only applies to the media targets that write one file ("Referenced where they are now" and "All
     * inside one single file") – those download it normally (Downloads folder, `(1)`/`(2)` suffix on
     * repeat exports) unless this is checked, which asks – via `assure_handler()`, on the *next* export –
     * where to save it once, then keeps overwriting that exact file, with no further prompts. The two
     * folder targets always use a directory picker instead and are unaffected either way.
     */
    file_handler_checkbox() {
        if (!this.file_handler_allowed) {
            return "(Chrome only – this browser can't rewrite local files, so exports always download normally.)"
        }
        return $("<label />", {
            "text": "Save to a file you pick, then keep overwriting it?",
            "title": "Applies to the media targets that write one file – \"Referenced where they are now\" "
                + "and \"All inside one single file\" (the two folder targets always ask for a folder anyway). "
                + "Instead of a normal browser download "
                + "(Downloads folder, `(1)`/`(2)` suffix on repeat exports), asks where to save on the next "
                + "export click, then reuses that exact file for every export after – no further prompts."
        })
            .prepend(
                $("<input />", { "type": "checkbox", "checked": this.file_handler_wanted })
                    .on("click", (e) => {
                        this.file_handler_wanted = $(e.target).prop("checked")
                    })
            )
    }

    /**
     * Shows which file `Ctrl+S` currently writes to (if any), so choosing another file in the native
     * picker is visibly a "save as" rather than a silent switch – see BACKLOG.md "Persisted export target"
     * step 4. Empty on a hosted origin (`_target_key()` is null there – nothing is remembered).
     */
    _export_target_row() {
        const key = this._target_key()
        if (!key || !this.file_handler_allowed) {
            return ""
        }
        const $row = $("<div/>", { class: "export-target-row" })
        this._load_export_target().then(target => {
            $row.empty()
            if (!target) {
                return
            }
            $("<span/>", { class: "export-target-name", text: `Saved as: ${target.name}` }).appendTo($row)
            $("<button/>", { type: "button", text: "Forget", title: "Forget the remembered file – the next export asks again." })
                .on("click", () => this.forget_export_target().then(() => $row.empty()))
                .appendTo($row)
        })
        return $row
    }

    /**
     * Picks how the app's own code (vendor libs + local slidershow/*.js + style.css) is attached to the
     * exported file, independent of what happens to the media. Applies to every media target except
     * "Split into folders by tags". Mutually exclusive options only – "cdn", "asis", "inline", "folder",
     * "local" – so a radio group, not a checkbox. Kept near the bottom of the dialog: it's the setting
     * people change least (`_default_app_code()` picks a sensible starting choice already).
     */
    app_code_radio(onChange) {
        const file_blocked = this._is_file_protocol()
        const dir_supported = Boolean(window.showDirectoryPicker)
        const folder_blocked = file_blocked || !dir_supported
        // Only unsupported browsers need telling – Chrome/Edge already know they're Chrome/Edge.
        const folder_suffix = !dir_supported ? " (Chrome only)" : (file_blocked ? " (blocked)" : "")
        return this._radio_group("app-code", "App's own code:", "app_code", [
            { value: "cdn", label: "Load from CDN",
                title: "Nothing extra happens. The exported file fetches jQuery/etc. and slidershow's own "
                    + "code from the CDN again on next open – needs network for that, just like this presentation." },
            { value: "asis", label: "Leave as-is",
                title: "Keeps the exported bootstrap <script src> exactly as this presentation currently has "
                    + "it – unlike \"Load from CDN\", which forces it back to the public CDN whenever it isn't "
                    + "already there. Only offered as the default on what looks like your own dev machine "
                    + "(presenter.html opened via file://, or a localhost dev server); a real self-hosted embed "
                    + "still defaults to the CDN rewrite so an export opened elsewhere doesn't 404." },
            { value: "inline", label: "Inline into the file" + (file_blocked ? " (blocked)" : ""),
                title: "Embeds that code right inside the exported HTML itself, so opening it later needs no "
                    + "network at all (except the map, which always needs one). Makes the file bigger and the "
                    + "export itself slower."
                    + (file_blocked ? " Currently blocked: see the warning below." : ""), blocked: file_blocked },
            { value: "folder", label: "Copy into a folder" + folder_suffix,
                title: "Copies that code as separate files into vendor/+slidershow/ folders next to the "
                    + "exported file and points it at those instead of the CDN – nothing is inlined, so the "
                    + "exported HTML itself stays as small as a normal export."
                    + (!dir_supported ? " Only available in Chrome/Edge." : "")
                    + (file_blocked ? " Currently blocked: see the warning below." : ""), blocked: folder_blocked },
            { value: "local", label: "Point at a copy I already have",
                title: "Copies nothing. The exported file simply loads SlideRshow from the folder you name "
                    + "below – handy when several presentations sit next to one offline copy made earlier "
                    + "with \"Copy into a folder\". Nothing is fetched during the export, so this one works "
                    + "from file:// too.",
                extra: this._app_code_ref_field() },
        ], "", onChange)
    }

    /**
     * "Point at a copy I already have" only: the directory the exported file will load SlideRshow from.
     * Unlike "Copy into a folder" this writes nothing – it just retargets the bootstrap `<script src>` –
     * so it needs no directory picker, no network and no readable sibling files, which makes it the one
     * offline option that also works from a `file://` presentation.
     */
    _app_code_ref_field() {
        const $input = $("<input/>", {
            type: "text", value: this.app_code_ref, placeholder: "slidershow/",
            class: "app-code-ref", name: "app-code-ref",
            title: "Directory holding slidershow.js – relative to the exported file (ex: \"slidershow/\", "
                + "\"../lib/slidershow/\") or an absolute URL. Pasting the full path to slidershow.js itself "
                + "(ex: \"../lib/slidershow/slidershow.js\") works too. Nothing is copied there; it has to be "
                + "a copy you already made.",
        }).on("input", () => { this.app_code_ref = String($input.val()) })
        return $("<div/>", { class: "media-target-detail app-code-ref-row" })
            .append($("<label/>", { text: "Load SlideRshow from: " }).append($input))
    }

    /**
     * Retarget the exported bootstrap `<script src>` at `this.app_code_ref` (see `_app_code_ref_field`).
     * The integrity/crossorigin attributes go with it – they belong to the CDN copy it no longer points
     * at, and would make the browser refuse the local file.
     * @param {JQuery} $head
     */
    _point_app_code_at_local($head) {
        // Lenient towards a value that already ends in the filename (ex. "../lib/slidershow/slidershow.js"
        // instead of the expected directory "../lib/slidershow/") – without this, it doubles up into
        // ".../slidershow.js/slidershow.js".
        const dir = this.app_code_ref.trim().replace(/\/*$/, "").replace(/\/?slidershow\.js$/, "") + "/"
        $head.find("script[src$='slidershow.js']")
            .attr("src", `${dir}slidershow.js`)
            .removeAttr("integrity crossorigin referrerpolicy")
    }

    /**
     * True on a machine that's plausibly the developer's own – opened straight from disk (`presenter.html`,
     * `file://`) or served by a throwaway local dev server (`localhost`/`127.0.0.1`). A self-hosted embed
     * (ex. the WordPress plugin) always lives on a real domain, dev or not, so this stays false for it –
     * the two scenarios otherwise look identical from the script `src` alone (see `_default_app_code()`).
     * @returns {boolean}
     */
    _is_dev_environment() {
        return this._is_file_protocol() || /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)
    }

    /**
     * The "App's own code" radio's starting value, computed once per dialog open rather than hardcoded to
     * "cdn": mirrors whatever this session is *already* doing, except where that would silently reintroduce
     * the self-hosted-embed bug `_point_app_code_at_cdn` exists to prevent (see its own doc comment).
     * - Already on jsdelivr → "cdn" (a no-op rewrite; keeps whatever tag was pinned).
     * - Not on jsdelivr, but this looks like the developer's own machine (`_is_dev_environment()`, ex.
     *   `presenter.html` opened via `file://`) → "asis": the whole point is exporting from there shouldn't
     *   silently discard that you're pinned to a local dev copy.
     * - Not on jsdelivr and not a dev environment → "cdn", same as before this default became dynamic: a
     *   real self-hosted embed on a live domain still gets force-rewritten to the public CDN, so an export
     *   opened elsewhere doesn't 404 on a plugin-only relative path.
     * @returns {"cdn"|"asis"}
     */
    _default_app_code() {
        const current = $("head script[src$='slidershow.js']").attr("src") || ""
        if (/^https?:\/\/cdn\.jsdelivr\.net\//i.test(current)) {
            return "cdn"
        }
        return this._is_dev_environment() ? "asis" : "cdn"
    }

    /** @type {string} The canonical bootstrap URL "cdn" app-code points the exported file at. */
    static DEFAULT_CDN_SRC = "https://cdn.jsdelivr.net/gh/CZ-NIC/slidershow@latest/slidershow/slidershow.js"

    /**
     * Retarget the exported bootstrap `<script src>` at the public CDN, unless it's already pointing
     * at one. "cdn" app-code used to just leave the current `<script src>` untouched, silently
     * assuming it was already the CDN copy – true for a normal CDN-loaded session (whatever tag it
     * happens to pin, ex. some deployment intentionally on `@main` or a pinned version rather than
     * `@latest` – left exactly as-is, since that pin was presumably deliberate), but not for a
     * self-hosted embed (ex. a WordPress plugin vendoring its own copy at a relative path): exporting
     * there left the exported file pointing at that plugin-only relative path, broken once opened
     * anywhere else. Only a non-jsdelivr `src` (relative path, or some other host entirely) gets
     * rewritten, and only to the `@latest` default – there is no other tag to infer for a src that
     * was never on jsdelivr to begin with.
     * @param {JQuery} $head
     */
    _point_app_code_at_cdn($head) {
        const $script = $head.find("script[src$='slidershow.js']")
        const current = $script.attr("src") || ""
        if (!/^https?:\/\/cdn\.jsdelivr\.net\//i.test(current)) {
            $script.attr("src", Export.DEFAULT_CDN_SRC).removeAttr("integrity crossorigin referrerpolicy")
        }
    }

    /**
     * Applies only to "Referenced where they are now" – picks whether an already-referenced media path is
     * rewritten before export. The other media targets copy the actual bytes instead, so this doesn't
     * reach them (`export_dialog()` greys it out then). Indented (style.css): narrower in scope than
     * "App's own code" below it.
     */
    media_paths_radio() {
        const file_protocol = this._is_file_protocol()
        const counts = this._media_path_counts()
        // Counted against the two rewrite targets, not the default – "Keep as-is" changes nothing by
        // definition, so a count next to it would only ever read "0 changed", which says nothing new.
        const relative_hint = counts.total === 0 ? ""
            : counts.absolute ? ` (${counts.absolute} absolute → relative)` : " (all already relative)"
        const absolute_hint = counts.total === 0 ? ""
            : counts.relative ? ` (${counts.relative} relative → absolute)` : " (all already absolute)"
        const scope = "referenced media only"
            + (counts.dragdropped ? `; ${counts.dragdropped} drag-and-dropped file(s) unaffected` : ", not drag-and-dropped files")
        return this._radio_group("media-paths", `Media paths (${scope}):`, "media_paths", [
            { value: "asis", label: "Keep as-is (default)",
                title: "Leaves every photo/video path exactly as it is now, whether that's relative or absolute." },
            { value: "relative", label: "Force relative" + relative_hint,
                title: "Strips the origin off any media path that currently points at this same server, turning "
                    + "it back into a path relative to wherever the exported file ends up – useful when you're "
                    + "about to host the export (and its media) somewhere else with the same folder layout. "
                    + "Doesn't touch a file still only in memory (drag-dropped, not yet backed by a real URL)." },
            { value: "absolute", label: "Force absolute (https)" + absolute_hint + (file_protocol ? " (blocked)" : ""),
                title: "Rewrites every relative media path into an absolute URL against this page's own address – "
                    + "useful when this presentation is served from a local/dev server whose URL won't be the "
                    + "final one, but the media will still be reachable at today's address. Doesn't touch a file "
                    + "still only in memory (drag-dropped, not yet backed by a real URL) – there's nothing real "
                    + "to resolve those against."
                    + (file_protocol ? " Blocked on file:// – there's no address to make paths absolute against." : ""),
                blocked: file_protocol },
        ], "media-paths-radio")
    }

    /**
     * Shared renderer for `app_code_radio()`/`media_paths_radio()` – a labelled group of mutually
     * exclusive radios, one per `options` entry, writing the clicked value back to `this[prop]`.
     * @param {string} name radio `name` attribute, groups the inputs so only one can be checked
     * @param {string} legend heading shown above the group
     * @param {string} prop property on `this` read for the initial checked value and written on click
     * @param {{value: string, label: string, title: string, blocked?: boolean, extra?: JQuery}[]} options
     * @param {string} css_class extra class on the wrapping `<div>`, for scope-specific styling (style.css)
     * @param {?Function} onChange Called after a radio is picked – lets a group enable/disable the
     *  other groups its choice governs (see `export_dialog()`).
     */
    _radio_group(name, legend, prop, options, css_class = "", onChange = null) {
        const $group = $("<div/>", { class: css_class }).append($("<strong/>", { text: legend }), "<br>")
        for (const opt of options) {
            $group.append(
                $("<label/>", { text: opt.label, title: opt.title }).prepend(
                    $("<input/>", {
                        "type": "radio", "name": name, "value": opt.value,
                        "checked": this[prop] === opt.value, "disabled": opt.blocked,
                    }).on("click", () => { this[prop] = opt.value; onChange?.() })
                ),
                opt.extra ?? "",
                "<br>"
            )
        }
        return $group
    }

    /**
     * The former five export buttons, as the one thing they actually differed in: what happens to the
     * media. A single "Export" button then runs whichever is picked (`_export_selected()`), so the
     * dialog reads as "here are the settings, now export" instead of "pick one of five buttons, each
     * silently governed by a different subset of the radios above it".
     */
    media_target_radio(onChange) {
        const dir_supported = Boolean(window.showDirectoryPicker)
        const chrome_only = dir_supported ? "" : " (Chrome only)"
        return this._radio_group("media-target", "Media:", "media_target", [
            {
                value: "reference", label: "Referenced where they are now (default)",
                title: "Writes just the tiny presentation file; every photo/video stays where it already "
                    + "lives and is only linked to. Say below where the exported file should look for them.",
                // Both sub-settings that apply to this option only, nested under it rather than left
                // floating below the last radio (where they read as belonging to "folders by tags").
                extra: $("<div/>", { class: "media-target-detail" })
                    .append(this._media_path_field(), this.media_paths_radio()),
            },
            {
                value: "single", label: "All inside one single file (huge RAM demand)",
                title: "Embeds every photo/video into the exported HTML itself as a data URI – one "
                    + "self-contained file that needs nothing else, at the cost of a big file and a lot of "
                    + "memory while exporting.",
            },
            {
                value: "folder", label: "Copied into a media/ folder next to the file" + chrome_only,
                title: "Writes the presentation plus a media/ folder holding real copies of every "
                    + "photo/video – self-contained like a single file, but without the huge HTML."
                    + (dir_supported ? "" : " Only available in Chrome/Edge."),
                blocked: !dir_supported,
            },
            {
                value: "tags", label: "Split into folders by tags" + chrome_only,
                title: "One folder per tag, each with the media tagged that way – an album export rather "
                    + "than a presentation export. Opens its own dialog."
                    + (dir_supported ? "" : " Only available in Chrome/Edge."),
                blocked: !dir_supported,
            },
        ], "media-target-radio", onChange)
    }

    /**
     * "Referenced where they are now" only: where the exported file will look for the media – what used
     * to be a second prompt dialog behind the "Another folder" button. Empty means the export's own
     * folder, which is what "Same folder" did, so the two buttons collapse into this one field.
     */
    _media_path_field() {
        this.media_path = $main.attr("sli-path") || String($("[name=path]", "#defaults").val() || "")
        const $input = $("<input/>", {
            type: "text", value: this.media_path, placeholder: "./ (the same folder as the exported file)",
            class: "export-path", name: "export-path",
            title: "A path (relative to the exported file, or absolute) where the presentation will find "
                + "its media folder. Leave empty to look right next to the exported file. Stored as "
                + "<main sli-path>.",
        }).on("input", () => { this.media_path = String($input.val()) })
        return $("<div/>", { class: "export-path-row" })
            .append($("<label/>", { text: "Media folder path: " }).append($input))
    }

    /** Runs the export the way `this.media_target` says. */
    _export_selected() {
        if (this.destination === "web" && this.web.available) {
            return this.web.save()
        }
        switch (this.media_target) {
            case "single":
                return this._run_export(true, "")
            case "folder":
                return this.export_media_folder()
            case "tags":
                return this.export_tags_dialog()
            default: {
                const path = this.media_path.trim()
                // Remembered on <main> so the next export (and the exported file itself) starts from it.
                path ? $main.attr("sli-path", path) : $main.removeAttr("sli-path")
                return this._run_export(false, path)
            }
        }
    }

    /**
     * The "inline"/"folder" app-code options both need to re-read this presentation's own local files
     * (style.css, slidershow/*.js) – always refused by Chrome under a `file://` origin (this presentation
     * opened directly from disk) unless started with `--allow-file-access-from-files`; vendor libs,
     * fetched from a CDN over https, are unaffected either way. Known upfront, not just discovered on
     * click, so the dialog can say so instead of the radio silently failing per file / leaving a
     * half-written folder behind (see `_is_file_protocol`, `_offline_file_error`, `export_offline_folder`).
     * @returns {string} empty when not applicable
     */
    _file_protocol_warning() {
        return this._is_file_protocol()
            ? "<br>⚠ This presentation is open directly from disk (file://) – the \"inline\"/\"folder\" app code "
            + "options above need network access blocked from there by Chrome. Host it over http(s) instead "
            + "(a plain local dev server is enough) to use them."
            : ""
    }

    /**
     * Runs the export for the given media handling (`compact_file`/`path`, see `export()`), routed
     * through whichever app-code delivery (`this.app_code`) is currently selected.
     * @param {boolean} compact_file
     * @param {string} path
     */
    _run_export(compact_file, path) {
        return this.app_code === "folder" ? this.export_offline_folder(compact_file, path) : this.export(compact_file, path)
    }

    /**
     * Editable presentation-name field at the top of the export dialog – the same name as the splash
     * field / grid ribbon (`Playback.set_presentation_name()`), surfaced here too since it's what
     * decides the export filename (see `export_filename()`).
     * @returns {JQuery}
     */
    presentation_name_field() {
        const $input = $("<input/>", {
            type: "text", value: presentation_name(), placeholder: "Untitled presentation", class: "export-name",
            title: "Name this presentation – used as the export filename and shown in the splash's Recent list",
        }).on("change", () => this.playback.set_presentation_name(String($input.val())))
        return $("<div/>", { class: "export-name-row" }).append($input)
    }

    export_dialog() {
        // Every group below governs only some of the media targets; refresh() greys out the ones the
        // current choice doesn't apply to, so the dialog says what it does instead of the user having to
        // remember which of five buttons each radio used to reach.
        const refresh = () => {
            const referenced = this.media_target === "reference"
            $(".export-path", $body).prop("disabled", !referenced)
            $(".media-paths-radio", $body).toggleClass("inapplicable", !referenced)
                .find("input").prop("disabled", !referenced)
            // "Split into folders by tags" exports media only – there is no presentation file to attach
            // the app's own code to.
            const app_code_used = this.media_target !== "tags"
            $(".app-code-footer", $body).toggleClass("inapplicable", !app_code_used)
                .find("input").each((_, el) => {
                    $(el).prop("disabled", !app_code_used || $(el).data("blocked"))
                })
            $(".app-code-ref", $body).prop("disabled", !app_code_used || this.app_code !== "local")
            const derivatives_used = this.media_target === "single" || this.media_target === "folder"
            $(".export-derivatives", $body).toggleClass("inapplicable", !derivatives_used)
                .find("input").prop("disabled", !derivatives_used)

            // Saving to the web takes none of the file settings – grey them all out.
            const web = this.destination === "web" && this.web.available
            if (web) {
                $file.addClass("inapplicable").find("input").prop("disabled", true)
            } else if ($file.hasClass("inapplicable")) {
                $file.removeClass("inapplicable").find("input").each((_, el) => {
                    $(el).prop("disabled", $(el).data("blocked") || false)
                })
                return refresh() // the per-target rules above, again over the re-enabled inputs
            }
            dialog?.dialog.find(".ZebraDialog_Buttons a").last().text(web ? "Save to web" : "Export")
        }

        // Everything the file export is set up by – inapplicable when saving to the web.
        const $file = $("<div/>", { class: "export-file-settings" }).append(
            this.media_target_radio(refresh),
            this.derivatives_checkbox(),
            $("<div/>", { class: "app-code-footer" }).append(this.app_code_radio(refresh), this._file_protocol_warning()),
            $("<div/>", { class: "export-handler-row" }).append(this.file_handler_checkbox()),
            this._export_target_row(),
        )
        const $body = $("<div/>").append(
            this.presentation_name_field(),
            this.web.available ? this.web.destination_radio(refresh) : "",
            $file,
        )
        // Remember which radios are unavailable for their own reasons (file://, no Chrome), so refresh()
        // can re-enable only the ones it actually disabled.
        $body.find("input:disabled").data("blocked", true)
        /** @type {?any} */
        let dialog = null
        refresh()
        const op = this.playback.operation
        op._confirmOnEnter($body, "Export")
        op._confirmOnEnter($body, "Save to web") // the same button, when saving to the web

        dialog = new $.Zebra_Dialog({
            type: false, // no icon – it reserves left padding this already-busy dialog can't spare
            width: 720, // wider than the 450px default – this dialog has grown too tall to also be narrow
            source: { inline: $body },
            title: "Export",
            auto_focus_button: 1, // focus "Export" (index 1), not "Cancel" (index 0, Zebra_Dialog's default)
            buttons: ["Cancel", {
                caption: this.destination === "web" && this.web.available ? "Save to web" : "Export",
                default_confirmation: true,
                callback: () => this._export_selected()
            }]
        })
        // Zebra_Dialog centers the dialog vertically from its height at construction time; this body is
        // tall enough that a mis-measure would run it off the bottom edge, so pin it explicitly.
        dialog.dialog.css("top", `${Math.max(20, (window.innerHeight - dialog.dialog[0].offsetHeight) / 2)}px`)
    }

    /**
     * Builds the exported `$contents`/`$head` (not yet serialized), shared by `export()`,
     * `export_offline_folder()` and `export_media_folder()` – everything up to the point where they
     * diverge on how the app's own code/media get attached (inlined / copied into a folder / left as a
     * data URI or path reference).
     * @param {boolean} compact_file
     * @param {string} path
     * @param {"asis"|"absolute"|"relative"} media_paths see `this.media_paths`
     * @returns {Promise<{$contents: JQuery, $head: JQuery, inlineStats: ?InlineStats}>}
     */
    async _build_export_contents(compact_file, path, media_paths = this.media_paths) {
        // The working copy is cloned into an *inert* document (one with no browsing context), never
        // round-tripped through `body.outerHTML` and a re-parse the way this used to be done. Parsing
        // that string in this very document instantiates every `<img>`/`<video>` it carries – including
        // the hundreds of grid thumbnails the HUD has piled up (its loaded window only ever grows) –
        // and the browser starts fetching and decoding them all at once, only to have them thrown away
        // by the `#hud` removal two lines below. That is why exporting one and the same presentation
        // could take a second once and eat gigabytes the next time: the difference was how much of the
        // grid had been scrolled through meanwhile. An inert document loads nothing, and cloning skips
        // building the (potentially huge) intermediate HTML string altogether.
        const inert = document.implementation.createHTMLDocument("")
        const $contents = $(inert.importNode(document.body, true))

        // reduce parameters
        // The HUD & co. go first – stripping `style` off a subtree that is about to be deleted is pure
        // work, and on a big grid that subtree dwarfs the presentation itself.
        $contents.find("> #map, > #map-hud, > #map-wrapper, > #hud, > #preblink-prevention, > menu, > .ZebraDialog, > .ZebraDialogBackdrop, > print-root, > print-progress, > #progress").remove()
        // The Leaflet map is not always a <body> child: MapWidget.adapt() moves it into the current
        // <article-map>. Left there, it got saved with its tiles and routes and on the next load sat
        // frozen above the live map.
        $contents.find("#map").remove()
        // textFit wraps a text frame's content in its own <span class="textFitted">. Saved, the span
        // makes the frame no longer "plain text" (sli-fit=auto looks for no child tag), so the text
        // stopped being fitted after a reload – and an empty <article-map> got an empty span.
        $contents.find("span.textFitted").each((_, el) => el.replaceWith(...el.childNodes))
        // The app injected those with whitespace text nodes in between, which outlive the removal and pile
        // up at the end of <body> – every export → reload → export round trip grew the file by blank lines.
        // _assemble_document() closes <body> on a fresh newline of its own.
        Export._trim_trailing_whitespace($contents[0])
        await Frame.finalize_frames($contents, this.playback.$articles, compact_file, path, this.menu.display_progress(this.playback.$articles.length))
        // After finalize_frames, which may still set some inline style itself (step `.show()`, unloading media).
        Export._restore_authored_style($contents)
        $contents.find("[class='']").removeAttr("class") // left behind by removeClass() – of the steps etc.
        let inlineStats = null
        if (compact_file) {
            // "All inside one single file": drag-dropped media already carry their bytes by now, but
            // server-hosted media referenced by a path still don't – fetch and inline those too.
            inlineStats = await this._inline_referenced_media($contents)
            if (this.derivatives_wanted) {
                inlineStats.fallbacks = await this._inline_fallbacks($contents)
            }
        } else {
            this._rewrite_media_paths($contents, media_paths)
        }

        // Prepare the original head.
        // Why not use HEAD=document.head.innerHTML cached at the application start in slidershow.js?
        // As the document is not ready yet, it would not show whole header but only the part the parser is it.
        // Consider this head: `<script slidershow.js><link href=custom.css>`
        // While accessing document.head in slidershow.js, link is still invisible. The slidershow.js needed to be
        // the very last tag in the head. Which would cover different problems:
        // CSS order, user might want to add another script accessing slidershow properties...
        let $head = $("<div>" + $("head").prop('outerHTML') + "</div>")
        $head.find("[sli-templated]").remove() // remove all dynamically added libraries
        $head.find("[src^='https://api.mapy.cz'],[href^='https://api.mapy.cz']").remove() // including vendor libraries that does not our honour [sli-templated] attr
        Export._trim_trailing_whitespace($head[0]) // (same as <body> above; the removed libraries leave theirs)
        // A blank-line run right after <head> (a file bloated by the earlier exports) collapses to one line
        // break, keeping the first tag's indentation.
        const first = $head[0].firstChild
        if (first?.nodeType === Node.TEXT_NODE) {
            first.nodeValue = first.nodeValue.replace(/^\s*\n/, "\n")
        }

        // Let the page undo its own DOM changes (a syntax highlighter's spans, a rendered diagram…) on the
        // inert copy. Synchronous: the listeners run before we serialize.
        document.dispatchEvent(new CustomEvent("sli-export", { detail: { body: $contents[0], head: $head[0] } }))

        return { $contents, $head, inlineStats }
    }

    /**
     * Every inline `style` the app set at runtime (zoom, rotation, backdrop picture…) is dropped; the author's
     * own `style`, remembered at launch in `AUTHORED_STYLE`, is put back as it was written.
     * @param {JQuery} $contents
     */
    static _restore_authored_style($contents) {
        $contents.find("*").addBack().each((_, el) => {
            const authored = el.getAttribute(AUTHORED_STYLE)
            if (authored === null) {
                el.removeAttribute("style")
            } else {
                el.setAttribute("style", authored)
                el.removeAttribute(AUTHORED_STYLE)
            }
        })
    }

    /**
     * The exported `<html>` keeps the page's own attributes (`lang`…), without the runtime ones.
     * @param {boolean} offline
     * @returns {string} e.g. `<html lang="cs" sli-offline>`
     */
    static _html_open_tag(offline) {
        const attrs = [...document.documentElement.attributes]
            .filter(a => !["style", "sli-offline", "sli-print"].includes(a.name))
            .map(a => ` ${a.name}="${a.value.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"`).join("")
        return `<html${attrs}${offline ? " sli-offline" : ""}>`
    }

    /**
     * Drop the whitespace-only text nodes at the end of `el`.
     * Done on the DOM copy, not on the serialized string, which may be hundreds of MB (see _assemble_document).
     * @param {Node} el
     */
    static _trim_trailing_whitespace(el) {
        while (el.lastChild?.nodeType === Node.TEXT_NODE && !el.lastChild.nodeValue.trim()) {
            el.removeChild(el.lastChild)
        }
    }

    /**
     * @param {JQuery} $contents
     * @returns {string}
     */
    _serialize_contents($contents) {
        return $contents.prop("innerHTML").replaceAll(EXPORT_SRC, "src")
    }

    /**
     * @param {boolean} compact_file
     * @param {string} path
     * @returns {Promise<{html: string, $head: JQuery, inlineStats: ?InlineStats}>}
     */
    async _build_export_parts(compact_file, path) {
        const { $contents, $head, inlineStats } = await this._build_export_contents(compact_file, path)
        return { html: this._serialize_contents($contents), $head, inlineStats }
    }

    /**
     * Wraps the serialized body in its `<html>`/`<head>` and hands it over as a `Blob` – never as one
     * concatenated string. `html` is already the single largest object in the process (the whole
     * presentation, media bytes and all when exporting a single file); `head + html + tail` would make
     * a full second copy of it, and handing that to `write()` a third. A `Blob` merely references the
     * parts, and a JS string also has a hard ceiling (~512M chars in V8) that a big single-file export
     * can genuinely hit, throwing mid-export rather than reporting anything useful.
     * @param {string} html
     * @param {JQuery} $head
     * @param {boolean} offline Mark the exported `<html sli-offline>` (app code inlined).
     * @returns {Blob}
     */
    _assemble_document(html, $head, offline = false) {
        return new Blob([
            // No line break of ours after <head> – the head's own leading whitespace is kept, adding one grew it by a line per export.
            `<!DOCTYPE html>${Export._html_open_tag(offline)}<head>${$head[0].innerHTML}\n</head>\n<body>`,
            html,
            "\n</body>\n</html>",
        ], { type: "text/plain" })
    }

    /**
     * @typedef {{embedded: number, failed: number, failedNames: string[], fallbacks?: number}} InlineStats
     */

    /**
     * "All inside one single file" only: fetch every photo/video still referenced by a path (server-
     * hosted media that carries no in-memory bytes) and inline it as a data URI, so the one exported file
     * is genuinely self-contained. Drag-dropped media already carry their bytes by now (`EXPORT_SRC_BYTES`,
     * set by `Frame.finalize_frames`) and are skipped. Media that can't be fetched – a relative path on a
     * `file://` presentation, a cross-origin URL blocked by CORS, a 404 – is left referencing its path and
     * counted, so the caller can report how many actually made it in. This is the only way Firefox (which
     * has no folder export – `showDirectoryPicker` is Chrome/Edge-only) can bundle server media at all.
     *
     * The bytes go into `EXPORT_SRC_BYTES` (not straight into `src`), mirroring the drag-dropped path, so
     * the exported file lazy-loads each medium through the `READ_SRC` reader `launch.js` restores – a big
     * video then doesn't block a fluent walkthrough. Any stale `src` left on the copied element (a path a
     * live/preloaded frame had already loaded) is stripped, or the browser would fetch it over the network
     * and shadow the inlined bytes.
     * @param {JQuery} $contents
     * @returns {Promise<InlineStats>}
     */
    async _inline_referenced_media($contents) {
        const $media = $contents.find("img[sli-src], video[sli-src]")
            .filter((_, el) => !el.hasAttribute(EXPORT_SRC_BYTES) && !el.hasAttribute(EXPORT_SRC))
        let embedded = 0
        const failedNames = []
        const semaphore = new Semaphore(4)
        // A separate progress ring from finalize_frames' (that one has already finished counting frames
        // by now) – fetching the bytes is the actually-slow, network-bound part, so it gets its own.
        const progress = $media.length ? this.menu.display_progress($media.length) : null
        await Promise.all($media.toArray().map(async el => {
            const release = await semaphore.acquire()
            try {
                const $el = $(el)
                const src = $el.attr("sli-src")
                if (/^data:/i.test(src || "")) {
                    return // already inline – nothing to fetch, and not a failure to report
                }
                const url = this._inline_url(src)
                if (!url) {
                    failedNames.push(this._basename(src))
                    return
                }
                const dataUrl = await this._fetch_data_url(url)
                $el.attr(EXPORT_SRC_BYTES, dataUrl).removeAttr("src")
                embedded++
            } catch (e) {
                failedNames.push(this._basename($(el).attr("sli-src")))
            } finally {
                release()
                progress?.()
            }
        }))
        return { embedded, failed: failedNames.length, failedNames }
    }

    /**
     * The URL a path-referenced medium can be fetched from for inlining, or null when it can't be:
     * absolute `http(s):`/`blob:` are used as-is; a relative path resolves against this page only when the
     * page itself is served over http(s) (a `file://` presentation has no address to resolve against, so
     * such a medium simply can't be fetched). An already-inline `data:` URI is treated as un-fetchable
     * too – it needs no inlining, so the caller counts it as "left as a link" rather than re-embedding it.
     * @param {string} src
     * @returns {?string}
     */
    _inline_url(src) {
        if (!src || /^data:/i.test(src)) {
            return null
        }
        if (/^(https?:|blob:)/i.test(src)) {
            return src
        }
        if (!/^https?:$/i.test(location.protocol)) {
            return null
        }
        try {
            return new URL(src, document.baseURI).href
        } catch (e) {
            return null
        }
    }

    /**
     * Fetches `url` and returns its bytes as a `data:` URI. Rejects on a non-ok response so the caller
     * counts it as a failed inline rather than embedding an error page's bytes.
     * @param {string} url
     * @returns {Promise<string>}
     */
    async _fetch_data_url(url) {
        const resp = await fetch(url)
        if (!resp.ok) {
            throw new Error(`${url}: HTTP ${resp.status}`)
        }
        return await this._blob_to_data_url(await resp.blob())
    }

    /**
     * @param {Blob} blob
     * @returns {Promise<string>}
     */
    _blob_to_data_url(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result))
            reader.onerror = () => reject(reader.error)
            reader.readAsDataURL(blob)
        })
    }

    /**
     * "All inside one single file" with `derivatives_wanted`: embed, for every photo/video, the first of
     * its `sli-fallback` candidates that exists, as a data URI on the element itself – so a HEIC photo or
     * an HEVC video still shows in a browser that can't decode the embedded original. Previews
     * (`sli-thumb`) are not embedded: everything is local in one file already, they would only add weight.
     * A medium with no existing candidate keeps its inherited template untouched.
     * @param {JQuery} $contents
     * @returns {Promise<number>} How many compatible copies were embedded.
     */
    async _inline_fallbacks($contents) {
        const $originals = this.playback.$articles.find("img[sli-src], video[sli-src]")
        const $copies = $contents.find("img[sli-src], video[sli-src]")
        const jobs = $originals.toArray()
            .map((el, i) => ({ $copy: $($copies[i]), candidates: Frame.get_fallback_src($(el)) }))
            .filter(job => job.candidates.length)
        let embedded = 0
        const semaphore = new Semaphore(4)
        const progress = jobs.length ? this.menu.display_progress(jobs.length) : null
        await Promise.all(jobs.map(async ({ $copy, candidates }) => {
            const release = await semaphore.acquire()
            try {
                for (const src of candidates) {
                    if (/^data:/i.test(src)) {
                        $copy.attr("sli-fallback", src) // already inline
                        return
                    }
                    const url = this._inline_url(src)
                    const blob = url && await this._fetch_derivative(url)
                    if (blob) {
                        $copy.attr("sli-fallback", await this._blob_to_data_url(blob))
                        embedded++
                        return
                    }
                }
            } finally {
                release()
                progress?.()
            }
        }))
        return embedded
    }

    /**
     * The bytes of a `sli-thumb`/`sli-fallback` file, or null when it does not exist – candidates are
     * guesses (ex: a `.jpg` and an `.mp4` fallback template for every medium), so a miss is expected and
     * silent. An HTML answer counts as a miss too (a server's "not found" page sent with 200).
     * @param {string} url
     * @returns {Promise<?Blob>}
     */
    async _fetch_derivative(url) {
        try {
            const resp = await fetch(url)
            if (!resp.ok) {
                return null
            }
            const blob = await resp.blob()
            return blob.type.startsWith("text/html") ? null : blob
        } catch (e) {
            return null
        }
    }

    /**
     * @param {string} [src]
     * @returns {string}
     */
    _basename(src) {
        return src ? src.split(/[?#]/)[0].split("/").pop() || src : "(no source)"
    }

    /**
     * After a single-file export, tell the user how much media was inlined – and, more importantly, name
     * what couldn't be (so a partly-referenced export isn't mistaken for a self-contained one).
     * @param {?InlineStats} stats
     */
    _report_inline_stats(stats) {
        if (!stats || (!stats.embedded && !stats.failed && !stats.fallbacks)) {
            return
        }
        const n = stats.fallbacks || 0
        const embedded = `Embedded ${stats.embedded} media file(s)`
            + (n ? ` and ${n} browser-compatible cop${n === 1 ? "y" : "ies"}` : "") + " into the export."
        if (!stats.failed) {
            this.playback.hud.info(embedded)
            return
        }
        const shown = stats.failedNames.slice(0, 10).map(n => this._esc(n)).join("<br>")
        const more = stats.failedNames.length > 10 ? `<br>… and ${stats.failedNames.length - 10} more` : ""
        this.playback.hud.ok("Export – some media kept as links",
            `${embedded}<br>`
            + `${stats.failed} couldn't be fetched and were left as links `
            + `(a relative path from a file:// presentation, or a cross-origin URL):`
            + `<br><small>${shown}${more}</small>`)
    }

    /**
     * Rewrites every `sli-src` still referencing a path (not raw bytes – irrelevant for "Pack into one
     * file") per `mode`: "asis" leaves it untouched, "absolute" resolves a relative path into an
     * absolute URL against this page's own address, "relative" strips the origin off a path that
     * already points at this same server. Cross-origin absolute paths (ex. a CDN-hosted photo) are left
     * alone either way – there's no address to resolve/reduce them against.
     *
     * Frames still only in memory (drag-dropped, not yet backed by any real URL – `READ_SRC`) are
     * skipped entirely: their `sli-src` is just a filename label `Frame.finalize_frames()` prefixes
     * with the media-folder `path`, not a real address – resolving that against *this* page (whatever
     * `path` turns out to mean once the export actually lands somewhere) would be a coin flip at best.
     * @param {JQuery} $contents
     * @param {"asis"|"absolute"|"relative"} mode
     */
    _rewrite_media_paths($contents, mode) {
        if (mode === "asis") {
            return
        }
        const $originals = this.playback.$articles.find("img[sli-src], video[sli-src]")
        $contents.find("img[sli-src], video[sli-src]").each((i, el) => {
            const $el = $(el)
            if ($($originals[i]).data(READ_SRC)) {
                return
            }
            const value = $el.attr("sli-src")
            if (!value) {
                return
            }
            try {
                if (mode === "absolute" && !this._is_absolute_path(value) && location.protocol !== "file:") {
                    $el.attr("sli-src", new URL(value, document.baseURI).href)
                } else if (mode === "relative" && this._is_absolute_path(value)) {
                    const url = new URL(value, document.baseURI)
                    if (url.origin === location.origin) {
                        $el.attr("sli-src", url.pathname + url.search + url.hash)
                    }
                }
            } catch (e) {
                // malformed sli-src – leave it untouched rather than exporting garbage
            }
        })
    }

    /**
     * @param {string} v
     * @returns {boolean}
     */
    _is_absolute_path(v) {
        return /^[a-z][a-z0-9+.-]*:\/\//i.test(v) || v.startsWith("//")
    }

    /**
     * How many of the presentation's photos/videos currently have a relative vs. an absolute `sli-src`
     * – shown next to "Force relative"/"Force absolute" in `media_paths_radio()` so the number isn't a
     * guess. `dragdropped` is called out separately since `_rewrite_media_paths()` skips those either way.
     * @returns {{relative: number, absolute: number, dragdropped: number, total: number}}
     */
    _media_path_counts() {
        let relative = 0, absolute = 0, dragdropped = 0
        this.playback.$articles.find("img[sli-src], video[sli-src]").each((_, el) => {
            const $el = $(el)
            if ($el.data(READ_SRC)) {
                dragdropped++
                return
            }
            const value = $el.attr("sli-src")
            if (value && this._is_absolute_path(value)) {
                absolute++
            } else {
                relative++
            }
        })
        return { relative, absolute, dragdropped, total: relative + absolute + dragdropped }
    }

    async export(compact_file = false, path = "") {
        const { html, $head, inlineStats } = await this._build_export_parts(compact_file, path)
        if (!html.length) {
            this.playback.hud.ok("Export failed", "Cannot export a single file – too big.")
            return
        }

        const inline_wanted = this.app_code === "inline"
        if (inline_wanted) {
            try {
                await this._inline_offline_assets($head)
            } catch (e) {
                this._offline_file_error(e)
                return
            }
        } else if (this.app_code === "local") {
            this._point_app_code_at_local($head)
        } else if (this.app_code === "cdn") {
            this._point_app_code_at_cdn($head)
        }

        // Export the data blob
        const data = this._assemble_document(html, $head, inline_wanted)

        if (this.file_handler_wanted && window.showSaveFilePicker) {
            const newHandle = await this.assure_handler(compact_file)
            const fileStream = await newHandle.createWritable()
            // Streamed in chunks, not written in one go: the whole file never has to sit in the renderer
            // a second time on its way out. pipeTo closes the stream itself and only settles once it is
            // closed – otherwise "Saved" would show while the file is still flushing.
            await data.stream().pipeTo(fileStream)
            await this._record_export_target(newHandle, compact_file)

            this.menu.playback.hud.info(`Saved → ${newHandle.name}`)
        } else {
            this.download(data)
        }

        this._report_inline_stats(inlineStats)

        // Changes saved, allow leaving
        this.playback.changes.unblock_unload()
    }

    // --- Offline export (bundle the app's own code so the export needs no network but for map tiles) ---

    /**
     * Shown when an offline export's own `_fetch_text()` call fails – by far the most likely cause is
     * this presentation being opened directly from disk (`file://`): Chrome refuses XHR to *other* local
     * files that way unless started with `--allow-file-access-from-files` (vendor libraries, fetched
     * from a CDN over https, are unaffected – only this presentation's own local files trip on it).
     * @param {*} e
     */
    _offline_file_error(e) {
        const fileHint = location.protocol === "file:"
            ? "This presentation is open directly from disk (<code>file://</code>) – Chrome refuses to read "
            + "its own sibling files that way unless started with <code>--allow-file-access-from-files</code>. "
            + "Host it over http(s) instead (a plain local dev server is enough), then try again."
            : "Check the browser console for details."
        this.playback.hud.ok("Offline export failed", `${fileHint}<br><br><small>${this._esc(e?.message || e)}</small>`)
    }

    /**
     * Reads `url`'s body as text. Uses XHR rather than `fetch()` because `fetch()` flatly refuses
     * `file:` URLs ("URL scheme is not supported") – XHR still handles them, same as exif-js's own
     * re-fetch already relies on (a real end-user's default Chrome install still blocks `file:` URLs to
     * *other* files without `--allow-file-access-from-files`; https(s) URLs work everywhere either way).
     * @param {string} url
     * @returns {Promise<string>}
     */
    _fetch_text(url) {
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest()
            xhr.open("GET", url)
            xhr.onload = () => xhr.status === 0 || xhr.status === 200 ? resolve(xhr.responseText) : reject(new Error(`${url}: HTTP ${xhr.status}`))
            xhr.onerror = () => reject(new Error(`${url}: could not be fetched`))
            xhr.send()
        })
    }

    /**
     * Every vendor/local script or style currently loaded dynamically (marked `sli-templated` by
     * slidershow.js's loader), ready to be fetched again and embedded/copied for an offline export.
     * Leaflet IS included: the map's *tiles* stay online-only (the tile server needs network regardless),
     * but the library itself must be bundled – it loads by default (`MAP_ENABLE`), and a failed network
     * load of it aborts the whole boot (`Promise.all` in slidershow.js rejects), so an offline export
     * without it just shows a black screen. Bundled, the app boots offline and the map merely lacks tiles.
     * @returns {{url: string, key: string, isLocal: boolean}[]} `key` is the bare filename for the
     * app's own local files (matches how DIR-less offline loading looks them up) or the full URL for
     * vendor libraries. `url`/`el.src`/`el.href` are always browser-resolved absolute URLs, but the
     * global `DIR` may still be the literal (possibly relative, ex. "../../slidershow/") `src` attribute
     * of the bootstrap tag – resolve it against the document before comparing, or every local file would
     * fail to match and get keyed (wrongly) by its full URL like a vendor one.
     */
    _offline_asset_descriptors() {
        const dir = new URL(DIR, document.baseURI).href
        return $("script[sli-templated], link[sli-templated]").toArray()
            .map(el => /** @type {HTMLScriptElement|HTMLLinkElement} */(el))
            .map(el => "src" in el ? el.src : el.href)
            .filter(url => url)
            .map(url => url.startsWith(dir)
                ? { url, key: url.slice(dir.length), isLocal: true }
                : { url, key: url, isLocal: false })
    }

    /**
     * @returns {Promise<Object<string, string>>} descriptor key → fetched source text
     */
    async _fetch_offline_assets() {
        const descriptors = this._offline_asset_descriptors()
        const entries = await Promise.all(descriptors.map(async d => [d.key, await this._fetch_text(d.url)]))
        return Object.fromEntries(entries)
    }

    /**
     * Inlines the app's own code into `$head` for the "one file" offline export: the bootstrap
     * `<script src=".../slidershow.js">` tag becomes a literal inline script (so it runs with no
     * network at all), and every other vendor/local asset is embedded as JSON in a
     * `#sli-offline-assets` tag that the inlined slidershow.js reads before falling back to the network.
     * `</script` is escaped in both – left as-is it would prematurely close the tag once this becomes
     * literal HTML text (harmless inside JS strings/comments: `<\/script` evaluates to the same string).
     * @param {JQuery} $head
     */
    async _inline_offline_assets($head) {
        const assets = await this._fetch_offline_assets()
        const $self = $head.find("script[src$='slidershow.js']")

        // Must land *before* $self in the head: script tags execute in document order as the parser
        // meets them, and slidershow.js reads #sli-offline-assets at its very top.
        const json = JSON.stringify(assets).replace(/</g, "\\u003c")
        $("<script>", { id: "sli-offline-assets", type: "application/json" }).text(json).insertBefore($self)

        const selfSrc = $self.attr("src")
        const selfSource = selfSrc ? await this._fetch_text(selfSrc) : ""
        $self.removeAttr("src integrity crossorigin referrerpolicy")
            .text(selfSource.replace(/<\/script/gi, "<\\/script"))
    }

    /**
     * Chrome-only: writes the exported presentation next to a copy of the app's own code (vendor libs
     * under `vendor/`, local `slidershow/*.js` + `style.css` under `slidershow/`) into one folder picked
     * by the user, rewriting the head's bootstrap script to the local relative path instead of the CDN
     * URL. Unlike the "inline" app-code option, nothing is inlined – the exported HTML stays as small as
     * a normal export, just re-hosted locally instead of fetched from a CDN.
     */
    /** Broken out only so tests can stub it – simulating a different origin isn't otherwise possible. */
    _is_file_protocol() {
        return location.protocol === "file:"
    }

    /**
     * @param {boolean} compact_file same meaning as in `export()` – everything in one file vs. the media
     *  staying referenced by path
     * @param {string} path same meaning as in `export()` – where the presentation will find the media folder
     */
    async export_offline_folder(compact_file = false, path = "") {
        if (!window.showDirectoryPicker) {
            this.playback.hud.ok("Offline export", "Writing a local folder works only in Chrome/Edge.<br>Use \"Inline into the file\" (the app code radio) instead.")
            return
        }
        if (this._is_file_protocol()) {
            // Checked upfront, not just caught: this presentation's own local files (style.css,
            // slidershow/*.js) get re-fetched via XHR to copy them, which Chrome always refuses from a
            // file:// origin without --allow-file-access-from-files (vendor libs, fetched from a CDN over
            // https, are unaffected). Left uncaught, that aborts the export mid-loop with empty
            // vendor/slidershow folders and no exported HTML to show for it – exactly what happened before
            // this check existed. The "inline" app-code option hits the same XHR restriction but fails
            // gracefully (single fetch, not a loop against a half-written folder), so it isn't gated here.
            this.playback.hud.ok("Offline export", "This presentation is open directly from disk (file://) – "
                + "Chrome refuses to read its own sibling files that way (needed to copy them into the "
                + "folder), unless started with --allow-file-access-from-files. Host this presentation over "
                + "http(s) instead (a plain local dev server is enough), then try again. \"Inline into the "
                + "file\" (the app code radio) has the same restriction but at least fails with a clear "
                + "message instead of a half-written folder.")
            return
        }
        let targetDir
        try {
            targetDir = await window.showDirectoryPicker({ mode: "readwrite", id: "slidershow-offline-target", startIn: "pictures" })
        } catch (e) {
            return // user cancelled
        }

        const { html, $head, inlineStats } = await this._build_export_parts(compact_file, path)
        if (!html.length) {
            this.playback.hud.ok("Export failed", "Cannot export a single file – too big.")
            return
        }

        try {
            await this._copy_app_code_to_folder($head, targetDir)
        } catch (e) {
            this._offline_file_error(e)
            return // the empty vendor/slidershow folders are left behind – harmless, user can delete them
        }

        const data = this._assemble_document(html, $head)
        await this._write_text(targetDir, this.playback.session.export_filename, data)
        this.playback.hud.info("Offline folder written.")
        this._report_inline_stats(inlineStats)
        this.playback.changes.unblock_unload()
    }

    /**
     * Copies the app's own code (vendor libs, local `slidershow/*.js` + `style.css`) as separate files
     * into `vendor/`/`slidershow/` folders under `targetDir`, and rewrites `$head`'s bootstrap script
     * (and its hardcoded vendor CDN URLs) to point at those local copies instead of the CDN. Shared by
     * `export_offline_folder()` and `export_media_folder()` (when `this.app_code === "folder"`).
     * @param {JQuery} $head
     * @param {FileSystemDirectoryHandle} targetDir
     */
    async _copy_app_code_to_folder($head, targetDir) {
        const descriptors = this._offline_asset_descriptors()
        const appDir = await targetDir.getDirectoryHandle("slidershow", { create: true })
        const vendorDir = await targetDir.getDirectoryHandle("vendor", { create: true })
        const usedVendorNames = new Set()
        /** @type {Object<string, string>} original URL → relative path from the exported HTML */
        const rewrites = {}

        for (const d of descriptors) {
            if (d.isLocal) {
                const text = await this._fetch_text(d.url)
                await this._write_text(appDir, d.key, text)
                rewrites[d.url] = `slidershow/${d.key}`
            } else {
                const basename = this._unique_name(usedVendorNames, d.url.split("/").pop().split("?")[0])
                const text = await this._fetch_text(d.url)
                await this._write_text(vendorDir, basename, text)
                rewrites[d.url] = `vendor/${basename}`
            }
        }

        // Ship a customized copy of slidershow.js with its hardcoded vendor CDN URLs rewritten to the
        // local relative paths above – local files/style.css need no such rewrite, DIR already resolves
        // them relatively once the bootstrap tag below points at slidershow/slidershow.js.
        const $self = $head.find("script[src$='slidershow.js']")
        const selfSrc = $self.attr("src")
        if (selfSrc) {
            let selfSource = await this._fetch_text(selfSrc)
            for (const d of descriptors) {
                if (!d.isLocal) {
                    selfSource = selfSource.split(d.url).join(rewrites[d.url])
                }
            }
            await this._write_text(appDir, "slidershow.js", selfSource)
            $self.attr("src", "slidershow/slidershow.js").removeAttr("integrity crossorigin referrerpolicy")
        }
    }

    /**
     * Chrome-only: like "All inside one single file", except every photo/video is written as a real file
     * into a `media/` folder next to the exported HTML instead of embedded as a data URI – keeps the HTML
     * itself small while still making the whole export self-contained (unlike "Referenced where they are
     * now", which only ever references wherever the media already lives). Frames not currently
     * reachable (no in-memory File, not fetchable over http) fall back to the same "pick a source
     * folder" prompt as "Export tags to folders…"; any that still can't be found are reported, and
     * their `sli-src` is left untouched. Respects `this.app_code` exactly like the other export
     * buttons, sharing this same target folder for the "folder" option.
     */
    async export_media_folder() {
        if (!window.showDirectoryPicker) {
            this.playback.hud.ok("Media export", "Writing a local folder works only in Chrome/Edge.<br>Pick \"All inside one single file\" instead.")
            return
        }
        if (this.app_code === "folder" && this._is_file_protocol()) {
            // Same restriction/rationale as export_offline_folder() – checked upfront here too so a
            // failed app-code copy doesn't leave the media/ folder written but no exported HTML to show for it.
            this.playback.hud.ok("Media export", "This presentation is open directly from disk (file://) – "
                + "Chrome refuses to read its own sibling files that way (needed to copy the app's own code "
                + "into the folder), unless started with --allow-file-access-from-files. Host this presentation "
                + "over http(s) instead (a plain local dev server is enough), or pick \"Load from CDN\"/\"Inline "
                + "into the file\" for the app's own code instead, then try again.")
            return
        }

        const allFrames = this.all_frames()
        const mediaFrames = allFrames.filter(f => f.get_filename())
        let sourceIndex = null
        if (mediaFrames.some(f => this._frame_needs_source(f))) {
            const sourceDir = await this._get_source_dir_handle()
            if (!sourceDir) {
                return // user cancelled the source folder picker
            }
            sourceIndex = await this._build_source_index(sourceDir)
        }

        let targetDir
        try {
            targetDir = await window.showDirectoryPicker({ mode: "readwrite", id: "slidershow-media-target", startIn: "pictures" })
        } catch (e) {
            return // user cancelled
        }

        const mediaDir = await targetDir.getDirectoryHandle("media", { create: true })
        const nameByFrame = await this._copy_media_folder(mediaFrames, mediaDir, sourceIndex, new Semaphore(4))
        const derivatives = this.derivatives_wanted
            ? await this._copy_derivatives(mediaFrames, nameByFrame, mediaDir, sourceIndex, new Semaphore(4))
            : null

        const { $contents, $head } = await this._build_export_contents(false, "")
        const $exportedFrames = $contents.find(FRAME_SELECTOR)
        allFrames.forEach((frame, i) => {
            const name = nameByFrame.get(frame)
            if (name) {
                $($exportedFrames[i]).find("img[sli-src], video[sli-src]").attr("sli-src", `media/${name}`)
            }
        })
        if (derivatives) {
            this._rewrite_derivative_templates($contents, allFrames, nameByFrame, derivatives.verbatim)
        }

        const html = this._serialize_contents($contents)
        if (!html.length) {
            this.playback.hud.ok("Export failed", "Cannot export a single file – too big.")
            return
        }

        const inline_wanted = this.app_code === "inline"
        try {
            if (inline_wanted) {
                await this._inline_offline_assets($head)
            } else if (this.app_code === "folder") {
                await this._copy_app_code_to_folder($head, targetDir)
            } else if (this.app_code === "local") {
                this._point_app_code_at_local($head)
            } else if (this.app_code === "cdn") {
                this._point_app_code_at_cdn($head)
            }
        } catch (e) {
            this._offline_file_error(e)
            return
        }

        const data = this._assemble_document(html, $head, inline_wanted)
        await this._write_text(targetDir, this.playback.session.export_filename, data)

        const missing = mediaFrames.length - nameByFrame.size
        const extras = derivatives && (derivatives.thumb || derivatives.fallback)
            ? ` With ${derivatives.thumb} preview(s) and ${derivatives.fallback} browser-compatible cop${derivatives.fallback === 1 ? "y" : "ies"}.`
            : ""
        this.playback.hud.info((missing ? `Media folder written (${missing} file(s) missing).` : "Media folder written.") + extras)
        this.playback.changes.unblock_unload()
    }

    /** @param {Blob|string} data */
    download(data) {
        this._trigger_download(data instanceof Blob ? data : new Blob([data], { type: "text/plain" }), this.playback.session.export_filename)
    }

    /**
     * @param {Blob} blob
     * @param {string} filename
     */
    _trigger_download(blob, filename) {
        const url = URL.createObjectURL(blob)
        const link = document.createElement("a")
        link.href = url
        link.download = filename
        document.body.appendChild(link)
        link.click()
        URL.revokeObjectURL(url)
        document.body.removeChild(link)
    }

    /**
     * @param {string} filename
     * @param {string} text
     * @param {string} type
     */
    _download_text(filename, text, type = "text/plain") {
        this._trigger_download(new Blob([text], { type }), filename)
    }

    /**
     * Browsers without `showDirectoryPicker` (Firefox) can't copy media into folders, but the tag
     * lists themselves are cheap to produce from `groups` alone – no copying involved.
     * @param {TagGroup[]} groups
     */
    _download_manifest(groups) {
        const manifest = Object.fromEntries(groups.map(g => [g.name, g.frames.map(f => f.get_filename())]))
        this._download_text("tags.json", JSON.stringify(manifest, null, 2), "application/json")
    }

    /**
     * @param {TagGroup[]} groups
     */
    _download_txts(groups) {
        groups.forEach(g => this._download_text(`${g.name}.txt`, g.frames.map(f => f.get_filename()).join("\n")))
    }

    // --- Tag export (one folder per named tag) ---

    /**
     * @typedef {{tag: number, name: string, frames: Frame[]}} TagGroup
     */

    /**
     * @returns {Frame[]} Every frame in the presentation, in document order – unlike `union_frames()`,
     * not filtered by tag.
     */
    all_frames() {
        return this.playback.$articles.map((_, el) => $(el).data("frame")).get()
    }

    /**
     * @returns {TagGroup[]} One entry per tag in use, ascending. Named tags use their name as the folder;
     * unnamed tags fall back to `tag-<digit>` (so tagging without naming still exports something useful).
     */
    collect_tag_groups() {
        const pl = this.playback
        const names = pl.frame.tag_names()
        /** @type {Map<number, Frame[]>} */
        const byTag = new Map()
        pl.$articles.each((_, el) => {
            const frame = $(el).data("frame")
            frame.get_tags().forEach(t => {
                if (!byTag.has(t)) {
                    byTag.set(t, [])
                }
                byTag.get(t).push(frame)
            })
        })
        return [...byTag.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([tag, frames]) => ({ tag, name: names[tag - 1] || `tag-${tag}`, frames }))
    }

    /**
     * @param {TagGroup[]} groups
     * @returns {Frame[]} Every frame belonging to at least one tag group, deduplicated.
     */
    union_frames(groups) {
        const seen = new Set()
        const result = []
        groups.forEach(a => a.frames.forEach(f => {
            if (!seen.has(f)) {
                seen.add(f)
                result.push(f)
            }
        }))
        return result
    }

    /**
     * Longest common directory prefix of `frames`' `sli-src`/`src` paths (empty if none has a path,
     * ex. plain filenames or data URLs) – shown as a hint of which folder to pick as the source.
     * @param {Frame[]} frames
     * @returns {string}
     */
    _common_path_hint(frames) {
        const dirs = frames
            .map(f => String(f.$actor.attr("sli-src") || f.$actor.attr("src") || ""))
            .filter(p => p.includes("/"))
            .map(p => p.slice(0, p.lastIndexOf("/")))
        if (!dirs.length) {
            return ""
        }
        return dirs.reduce((a, b) => {
            let i = 0
            while (i < a.length && a[i] === b[i]) {
                i++
            }
            return a.slice(0, i)
        })
    }

    /**
     * Guards against tag names that would corrupt the export: two tags sharing a name end up copied
     * into the very same folder – later files silently overwrite earlier ones and
     * `tags.json`/`<tag>.txt` collapse to the last one written, since both are keyed by name. A `/`
     * or `\` would also make `getDirectoryHandle(name, {create:true})` throw mid-export (an unhandled
     * rejection, not a dialog).
     * @param {TagGroup[]} groups
     * @returns {string[]} Human-readable problems, empty if `groups` are all export-safe.
     */
    _validate_tag_groups(groups) {
        const problems = []
        const seenNames = new Map()
        for (const group of groups) {
            if (/[/\\]/.test(group.name)) {
                problems.push(`Tag name "${group.name}" contains a path separator – rename it.`)
            }
            const key = group.name.toLowerCase()
            if (seenNames.has(key)) {
                problems.push(`Tags named "${seenNames.get(key)}" and "${group.name}" would collide into the same folder – rename one.`)
            } else {
                seenNames.set(key, group.name)
            }
        }
        return problems
    }

    /**
     * Entry point for Ctrl+Shift+S: browser-support check, named-tags/validation checks, then a summary
     * dialog (per-tag counts, a source-folder hint if some files aren't in memory) with an "Export" button.
     */
    export_tags_dialog() {
        const groups = this.collect_tag_groups()
        if (!groups.length) {
            this.playback.hud.ok("Export tags", "No tags used yet. Tag some frames first (Alt+T, then a digit).")
            return
        }
        const problems = this._validate_tag_groups(groups)
        if (problems.length) {
            this.playback.hud.ok("Export tags", `Fix tag names before exporting:<br>${problems.join("<br>")}`)
            return
        }
        if (!window.showDirectoryPicker) {
            new $.Zebra_Dialog({
                message: "Exporting media to folders works only in Chrome/Edge.<br>"
                    + "Your tags are saved inside the presentation – export it with <kbd>Ctrl+S</kbd>, "
                    + "open the exported file in Chrome, and run this again (<kbd>Ctrl+Shift+S</kbd>).<br><br>"
                    + "Meanwhile, you can still grab just the tag lists below (no photos).",
                title: "Export tags",
                type: "information",
                buttons: [
                    "Cancel",
                    { caption: "Download tags.json", callback: () => this._download_manifest(groups) },
                    { caption: "Download .txt files", callback: () => this._download_txts(groups) }
                ]
            })
            return
        }
        const allFrames = this.union_frames(groups)
        // A relative-path frame on a file:// presentation isn't fetchable on its own, but becomes so once
        // the user supplies a base URL – offer that field instead of forcing a source folder for it.
        const baseCandidates = allFrames.filter(f =>
            !f.$actor.data("file") && !this._frame_http_url(f, "") && !!this._frame_http_url(f, "http://x/"))
        // Truly need a local source folder: no in-memory File, not fetchable over http even with a base.
        const missingFrames = allFrames.filter(f =>
            !f.$actor.data("file") && !this._frame_http_url(f, "") && !baseCandidates.includes(f))
        const pathHint = this._common_path_hint(missingFrames)

        // Total size is free only for in-memory Files (File.size); http/path files would each cost a
        // network HEAD/getFile() to measure, so they're only counted, not summed.
        let knownBytes = 0
        let unknownCount = 0
        allFrames.forEach(f => {
            const file = f.$actor.data("file")
            if (file && typeof file.size === "number") {
                knownBytes += file.size
            } else {
                unknownCount++
            }
        })
        const sizeLine = unknownCount === allFrames.length
            ? `Total size: unknown (${unknownCount} file(s) not in memory)`
            : `Total size: ${formatBytes(knownBytes)}` + (unknownCount ? ` (+ ${unknownCount} file(s) of unknown size)` : "")

        const rows = groups.map(a => ({ name: a.name, count: a.frames.length }))
            .map(({ name, count }) => `<tr><td>${this._esc(name)}</td><td>${count}</td></tr>`).join("")
        const summary = `<table class="tag-summary">${rows}</table>${sizeLine}<br>`
            + (baseCandidates.length
                ? `<br>${baseCandidates.length} file(s) are referenced by a relative path – give the base URL below to download them over http.`
                : "")
            + (missingFrames.length
                ? `<br>${missingFrames.length} file(s) aren't in memory and can't be fetched over http`
                + ` – you'll be asked for a "source folder" to read them from (its subfolders are searched too).`
                + (pathHint ? `<br>Hint: their path looks like <code>${this._esc(pathHint)}/…</code> – pick that folder, or a parent of it.` : "")
                : "")

        const $extra = $("<div/>", { class: "tag-export-extra" })
        let $baseInput = null
        if (baseCandidates.length) {
            $baseInput = $("<input/>", {
                type: "text",
                value: localStorage.getItem("sli:export-base-url") || "",
                placeholder: "https://example.com/photos/",
                style: "width:100%"
            })
            $("<label/>").append(document.createTextNode("Base URL: "), $baseInput).appendTo($extra)
        }
        const $writeJson = $("<input/>", { type: "checkbox", checked: true })
        const $writeTxt = $("<input/>", { type: "checkbox", checked: true })
        $("<label/>").append($writeJson, " Write tags.json").appendTo($extra)
        $("<label/>").append($writeTxt, " Write a <tag>.txt file per tag").appendTo($extra)

        new $.Zebra_Dialog({
            message: summary,
            source: { inline: $extra },
            title: "Export tags to folders",
            type: "question",
            buttons: [
                "Cancel",
                { caption: "Export as single file instead…", callback: () => this.export_dialog() },
                ...(missingFrames.length ? [{
                    caption: "Change source folder…",
                    callback: () => this._change_source_dir_handle().then(() => this.export_tags_dialog())
                }] : []),
                {
                    caption: "Export",
                    default_confirmation: true,
                    callback: () => {
                        const baseUrl = $baseInput ? String($baseInput.val()).trim() : ""
                        if (baseUrl) {
                            localStorage.setItem("sli:export-base-url", baseUrl)
                        }
                        this.export_tags(groups, allFrames, baseUrl, $writeJson.prop("checked"), $writeTxt.prop("checked"))
                    }
                }
            ]
        })
    }

    /**
     * Minimal HTML escaping for names/paths interpolated into a dialog's message string.
     * @param {string} s
     * @returns {string}
     */
    _esc(s) {
        return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    }

    /**
     * @param {TagGroup[]} groups
     * @param {Frame[]} allFrames
     * @param {string} baseUrl Base URL for relative-path frames on a file:// presentation (empty otherwise).
     * @param {boolean} writeJson Whether to write a combined `tags.json` alongside the folders.
     * @param {boolean} writeTxt Whether to write one `<tag>.txt` per tag alongside the folders.
     */
    async export_tags(groups, allFrames, baseUrl = "", writeJson = true, writeTxt = true) {
        let sourceIndex = null
        if (allFrames.some(f => this._frame_needs_source(f, baseUrl))) {
            const sourceDir = await this._get_source_dir_handle()
            if (!sourceDir) {
                return // user cancelled the source folder picker
            }
            sourceIndex = await this._build_source_index(sourceDir)
        }

        let targetDir
        try {
            targetDir = await window.showDirectoryPicker({ mode: "readwrite", id: "sli:tags-target", startIn: "pictures" })
        } catch (e) {
            return // user cancelled the target folder picker
        }

        const folderNames = groups.map(a => a.name)
        // Loose files from a previous export (tags.json, <tag>.txt) must abort too, not just the
        // subfolders – otherwise they're silently overwritten by the fresh run.
        const fileNames = [
            ...(writeJson ? ["tags.json"] : []),
            ...(writeTxt ? groups.map(a => `${a.name}.txt`) : []),
        ]
        const conflicts = []
        for (const name of folderNames) {
            const exists = await targetDir.getDirectoryHandle(name).then(() => true, () => false)
            if (exists) {
                conflicts.push(name)
            }
        }
        for (const name of fileNames) {
            const exists = await targetDir.getFileHandle(name).then(() => true, () => false)
            if (exists) {
                conflicts.push(name)
            }
        }
        if (conflicts.length) {
            this.playback.hud.ok("Export tags", `Target folder already contains: ${conflicts.join(", ")}. Pick an empty folder.`)
            return
        }

        const semaphore = new Semaphore(4)
        /** @type {Object<string, FileSystemDirectoryHandle>} */
        const dirHandles = {}
        /** @type {Object<string, {copiedNames: string[], missing: string[]}>} */
        const results = {}

        for (const group of groups) {
            dirHandles[group.name] = await targetDir.getDirectoryHandle(group.name, { create: true })
            results[group.name] = await this._copy_frames(group.frames, dirHandles[group.name], sourceIndex, semaphore, baseUrl)
        }

        await this._write_manifest(targetDir, results, writeJson, writeTxt)
        this._show_export_summary(targetDir, groups, dirHandles, results, semaphore, baseUrl, writeJson, writeTxt)
    }

    /**
     * @param {FileSystemDirectoryHandle} targetDir
     * @param {Object<string, {copiedNames: string[], missing: string[]}>} results
     * @param {boolean} writeJson
     * @param {boolean} writeTxt
     */
    async _write_manifest(targetDir, results, writeJson = true, writeTxt = true) {
        if (writeJson) {
            const manifest = Object.fromEntries(Object.entries(results).map(([name, r]) => [name, r.copiedNames]))
            await this._write_text(targetDir, "tags.json", JSON.stringify(manifest, null, 2))
        }
        if (writeTxt) {
            for (const [name, r] of Object.entries(results)) {
                await this._write_text(targetDir, `${name}.txt`, r.copiedNames.join("\n"))
            }
        }
    }

    /**
     * @param {FileSystemDirectoryHandle} targetDir
     * @param {TagGroup[]} groups
     * @param {Object<string, FileSystemDirectoryHandle>} dirHandles
     * @param {Object<string, {copiedNames: string[], missing: string[]}>} results
     * @param {Semaphore} semaphore
     * @param {string} baseUrl
     * @param {boolean} writeJson
     * @param {boolean} writeTxt
     */
    _show_export_summary(targetDir, groups, dirHandles, results, semaphore, baseUrl = "", writeJson = true, writeTxt = true) {
        const summary = Object.entries(results)
            .map(([name, r]) => `${name}: ${r.copiedNames.length} copied` + (r.missing.length ? `, ${r.missing.length} missing` : ""))
            .join("<br>")
        this.playback.hud._pushHistory(summary)

        const missingCount = Object.values(results).reduce((sum, r) => sum + r.missing.length, 0)
        new $.Zebra_Dialog(summary, {
            title: "Tag export finished",
            type: missingCount ? "question" : "information",
            buttons: missingCount ? [{ caption: "Done" }, {
                caption: "Change source folder & retry",
                callback: async () => {
                    const sourceDir = await this._change_source_dir_handle()
                    if (!sourceDir) {
                        return
                    }
                    const sourceIndex = await this._build_source_index(sourceDir)
                    for (const [name, dirHandle] of Object.entries(dirHandles)) {
                        const frames = groups.find(a => a.name === name).frames
                            .filter(f => results[name].missing.includes(f.get_filename()))
                        if (!frames.length) {
                            continue
                        }
                        const retried = await this._copy_frames(frames, dirHandle, sourceIndex, semaphore, baseUrl)
                        results[name].copiedNames.push(...retried.copiedNames)
                        results[name].missing = retried.missing
                    }
                    await this._write_manifest(targetDir, results, writeJson, writeTxt)
                    this._show_export_summary(targetDir, groups, dirHandles, results, semaphore, baseUrl, writeJson, writeTxt)
                }
            }] : false
        })
    }

    /**
     * @param {Frame[]} frames
     * @param {FileSystemDirectoryHandle} dirHandle
     * @param {?Map<string, FileSystemFileHandle>} sourceIndex
     * @param {Semaphore} semaphore
     * @param {string} baseUrl
     * @returns {Promise<{copiedNames: string[], missing: string[]}>}
     */
    async _copy_frames(frames, dirHandle, sourceIndex, semaphore, baseUrl = "") {
        const copiedNames = []
        const missing = []
        const usedNames = new Set()

        await Promise.all(frames.map(async frame => {
            const release = await semaphore.acquire()
            try {
                const file = await this._frame_file(frame, sourceIndex, baseUrl)
                if (!file) {
                    missing.push(frame.get_filename())
                    return
                }
                const name = this._unique_name(usedNames, frame.get_filename())
                const handle = await dirHandle.getFileHandle(name, { create: true })
                const writable = await handle.createWritable()
                await file.stream().pipeTo(writable)
                copiedNames.push(name)
            } catch (e) {
                missing.push(frame.get_filename())
            } finally {
                release()
            }
        }))
        return { copiedNames, missing }
    }

    /**
     * Like `_copy_frames()`, but for `export_media_folder()`: every frame goes into the same flat
     * `dirHandle` (no per-tag subfolders) and the result maps each successfully-copied frame back to
     * its written name, so the caller can rewrite that exact frame's `sli-src` – `_copy_frames()`'s
     * `copiedNames` array can't be used for that, its order is completion order, not frame order.
     * @param {Frame[]} frames
     * @param {FileSystemDirectoryHandle} dirHandle
     * @param {?Map<string, FileSystemFileHandle>} sourceIndex
     * @param {Semaphore} semaphore
     * @returns {Promise<Map<Frame, string>>} frame → the name it was written under; missing frames are absent
     */
    async _copy_media_folder(frames, dirHandle, sourceIndex, semaphore) {
        const usedNames = new Set()
        const nameByFrame = new Map()

        await Promise.all(frames.map(async frame => {
            const release = await semaphore.acquire()
            try {
                const file = await this._frame_file(frame, sourceIndex, "")
                if (!file) {
                    return
                }
                const name = this._unique_name(usedNames, frame.get_filename())
                const handle = await dirHandle.getFileHandle(name, { create: true })
                const writable = await handle.createWritable()
                await file.stream().pipeTo(writable)
                nameByFrame.set(frame, name)
            } catch (e) {
                // left out of nameByFrame – its sli-src stays untouched, reported as "missing" by the caller
            } finally {
                release()
            }
        }))
        return nameByFrame
    }

    /** The placeholders a `sli-thumb`/`sli-fallback` template may hold – see `Frame._resolve_placeholders()`. */
    static PLACEHOLDERS = /{dir}|{file}|{name}|{ext}/g

    /**
     * What a template token leaves after its last placeholder, made usable as a file-name suffix:
     * `/cache/preview/{name}.{ext}.webp?v=2` → `.webp`. The copied preview of `media/IMG.HEIC` is then
     * `media/thumb/IMG.HEIC.webp` – named after the (already unique) copied original, never clashing.
     * @param {string} token
     * @returns {string}
     */
    _derivative_suffix(token) {
        const last = [...token.matchAll(Export.PLACEHOLDERS)].pop()
        return last ? token.slice(last.index + last[0].length).split(/[?#]/)[0].replaceAll("/", "_") : ""
    }

    /**
     * "Copied into a media/ folder" with `derivatives_wanted`: next to each copied original, copy what its
     * `sli-thumb` resolves to into `media/thumb/` and its `sli-fallback` candidates into `media/fallback/`.
     * A candidate that does not exist is skipped silently (several are usually guessed per medium, ex: a
     * `.jpg` and an `.mp4`). The bytes come from the server, else from the picked source folder by name.
     *
     * A template with placeholders gives `<copied original name><suffix>` (see `_derivative_suffix()`), so
     * `_rewrite_derivative_templates()` can turn the template itself into `{dir}thumb/{file}<suffix>` –
     * one attribute on `<main>` keeps covering every medium. A verbatim one (no placeholders, ex: set on
     * one `<img>`) is copied under its own basename and returned in `verbatim` for the rewrite.
     * @param {Frame[]} frames
     * @param {Map<Frame, string>} nameByFrame frame → the name its original was copied under
     * @param {FileSystemDirectoryHandle} mediaDir
     * @param {?Map<string, FileSystemFileHandle>} sourceIndex
     * @param {Semaphore} semaphore
     * @returns {Promise<{thumb: number, fallback: number, verbatim: Map<string, string>}>} Counts of copied
     *  files per kind; `verbatim` maps "<kind> <template>" → its path in the export.
     */
    async _copy_derivatives(frames, nameByFrame, mediaDir, sourceIndex, semaphore) {
        /** @type {Map<string, {kind: "thumb"|"fallback", dest: string, sources: string[], token?: string}>} */
        const jobs = new Map() // "<kind>/<dest>" → candidates in order; the first that exists wins
        const verbatim = new Map()
        /** @type {Record<string, Set<string>>} */
        const used = { thumb: new Set(), fallback: new Set() }
        /** @type {Array<{kind: "thumb"|"fallback", token: string}>} */
        const pending_verbatim = []
        for (const frame of frames) {
            const name = nameByFrame.get(frame)
            if (!name) {
                continue
            }
            for (const kind of /** @type {const} */(["thumb", "fallback"])) {
                for (const token of String(prop(kind, frame.$actor) || "").split(/\s+/).filter(Boolean)) {
                    const src = Frame._resolve_placeholders(token, frame.$actor)
                    if (!src || /^data:/i.test(src)) {
                        continue // nothing to copy – a data: URI travels inside the attribute
                    }
                    if (token.match(Export.PLACEHOLDERS)) {
                        const dest = name + this._derivative_suffix(token)
                        const key = `${kind}/${dest}`
                        used[kind].add(dest)
                        jobs.has(key) ? jobs.get(key).sources.push(src) : jobs.set(key, { kind, dest, sources: [src] })
                    } else {
                        pending_verbatim.push({ kind, token })
                    }
                }
            }
        }
        // After the templated names, so a verbatim basename can only ever yield to them, not the other way round.
        for (const { kind, token } of pending_verbatim) {
            if (!verbatim.has(`${kind} ${token}`)) {
                const dest = this._unique_name(used[kind], this._basename(token))
                verbatim.set(`${kind} ${token}`, `media/${kind}/${dest}`)
                jobs.set(`${kind}/${dest}`, { kind, dest, sources: [token], token })
            }
        }

        /** @type {Record<string, Promise<FileSystemDirectoryHandle>>} created on the first copied file only */
        const dirs = {}
        const counts = { thumb: 0, fallback: 0 }
        const progress = jobs.size ? this.menu.display_progress(jobs.size) : null
        await Promise.all([...jobs.values()].map(async job => {
            const release = await semaphore.acquire()
            try {
                for (const src of job.sources) {
                    const url = this._inline_url(src)
                    const blob = (url && await this._fetch_derivative(url))
                        || await sourceIndex?.get(this._basename(src))?.getFile().catch(() => null)
                    if (blob) {
                        dirs[job.kind] ??= mediaDir.getDirectoryHandle(job.kind, { create: true })
                        const handle = await (await dirs[job.kind]).getFileHandle(job.dest, { create: true })
                        await blob.stream().pipeTo(await handle.createWritable())
                        counts[job.kind]++
                        return
                    }
                }
                if (job.token) {
                    verbatim.delete(`${job.kind} ${job.token}`) // not found – keep pointing where it did
                }
            } catch (e) {
                // a write failure leaves this one out, like a missing candidate
            } finally {
                release()
                progress?.()
            }
        }))
        return { ...counts, verbatim }
    }

    /**
     * Points the exported `sli-thumb`/`sli-fallback` at what `_copy_derivatives()` wrote: a template with
     * placeholders becomes `{dir}<kind>/{file}<suffix>` (`{dir}` of a copied medium is `media/`), a verbatim
     * one its copy (if it was found). Media whose original could not be copied keep their old `sli-src` –
     * they get their previous previews/copies pinned on themselves, so the rewritten inherited templates
     * don't send them looking into `media/`.
     * @param {JQuery} $contents
     * @param {Frame[]} allFrames in the order of `$contents`' frames
     * @param {Map<Frame, string>} nameByFrame
     * @param {Map<string, string>} verbatim see `_copy_derivatives()`
     */
    _rewrite_derivative_templates($contents, allFrames, nameByFrame, verbatim) {
        $contents.find("[sli-thumb], [sli-fallback]").each((_, el) => {
            for (const kind of ["thumb", "fallback"]) {
                const value = el.getAttribute(`sli-${kind}`)
                if (value !== null) {
                    el.setAttribute(`sli-${kind}`, value.split(/\s+/).filter(Boolean).map(token => token.match(Export.PLACEHOLDERS)
                        ? `{dir}${kind}/{file}${this._derivative_suffix(token)}`
                        : verbatim.get(`${kind} ${token}`) ?? token).join(" "))
                }
            }
        })
        const $exportedFrames = $contents.find(FRAME_SELECTOR)
        allFrames.forEach((frame, i) => {
            if (!frame.get_filename() || nameByFrame.has(frame)) {
                return
            }
            const $media = $($exportedFrames[i]).find("img[sli-src], video[sli-src]")
            const thumb = Frame.get_thumb_src(frame.$actor)
            const fallbacks = Frame.get_fallback_src(frame.$actor)
            thumb && $media.attr("sli-thumb", thumb)
            fallbacks.length && $media.attr("sli-fallback", fallbacks.join(" "))
        })
    }

    /**
     * Basename collision within one tag's folder → `_2`, `_3`, … suffix, never a silent overwrite.
     */
    _unique_name(usedNames, filename) {
        let name = filename
        let i = 2
        while (usedNames.has(name)) {
            const dot = filename.lastIndexOf(".")
            name = dot === -1 ? `${filename}_${i}` : `${filename.slice(0, dot)}_${i}${filename.slice(dot)}`
            i++
        }
        usedNames.add(name)
        return name
    }

    /**
     * Recursively index every file under `dir` by basename, so the source folder can be a common
     * ancestor of photos spread across several subfolders (first match wins on a duplicate basename –
     * same caveat as the localStorage tag/name lookup elsewhere in the app).
     * @param {FileSystemDirectoryHandle} dir
     * @returns {Promise<Map<string, FileSystemFileHandle>>}
     */
    async _build_source_index(dir) {
        const index = new Map()
        const walk = async (dirHandle) => {
            for await (const [name, handle] of dirHandle.entries()) {
                if (handle.kind === "file") {
                    if (!index.has(name)) {
                        index.set(name, handle)
                    }
                } else if (handle.kind === "directory") {
                    await walk(handle)
                }
            }
        }
        await walk(dir)
        return index
    }

    /**
     * The bytes to write for a frame, tried in order: the in-memory File (dragged/opened from disk),
     * an http(s) fetch (files served over the web), then a picked source folder (path-based frames
     * whose media lives on disk).
     * @param {Frame} frame
     * @param {?Map<string, FileSystemFileHandle>} sourceIndex
     * @param {string} baseUrl Base URL for relative-path frames on a file:// presentation.
     * @returns {Promise<?(File|Blob)>}
     */
    async _frame_file(frame, sourceIndex, baseUrl = "") {
        const stashed = frame.$actor.data("file")
        if (stashed) {
            return stashed
        }
        const url = this._frame_http_url(frame, baseUrl)
        if (url) {
            try {
                const resp = await fetch(url)
                if (resp.ok) {
                    return await resp.blob()
                }
            } catch (e) {
                // fall through to the source folder (e.g. offline, CORS, or a stale URL)
            }
        }
        const handle = sourceIndex?.get(frame.get_filename())
        if (!handle) {
            return null
        }
        try {
            return await handle.getFile()
        } catch (e) {
            return null
        }
    }

    /**
     * The http(s) URL a frame's media can be fetched from, or null when it isn't fetchable over the
     * network. An absolute `http(s):`/`data:`/`blob:` `sli-src`/`src` is used as-is; a relative path
     * resolves against the current document when *it* is served over http(s), otherwise against
     * `baseUrl` (the field the dialog offers when the presentation is opened from disk).
     * @param {Frame} frame
     * @param {string} baseUrl
     * @returns {?string}
     */
    _frame_http_url(frame, baseUrl = "") {
        const src = String(frame.$actor.attr("sli-src") || frame.$actor.attr("src") || $("source", frame.$actor).attr("src") || "")
        if (!src) {
            return null
        }
        if (/^(https?:|data:|blob:)/i.test(src)) {
            return src
        }
        const base = /^https?:$/i.test(location.protocol) ? document.baseURI : baseUrl
        if (!base) {
            return null
        }
        try {
            return new URL(src, base).href
        } catch (e) {
            return null
        }
    }

    /**
     * Whether a frame can only be read from a local source folder – no in-memory File and not fetchable
     * over http (even with `baseUrl`). Such frames drive the "pick a source folder" prompt.
     * @param {Frame} frame
     * @param {string} baseUrl
     * @returns {boolean}
     */
    _frame_needs_source(frame, baseUrl = "") {
        return !frame.$actor.data("file") && !this._frame_http_url(frame, baseUrl)
    }

    /**
     * @param {FileSystemDirectoryHandle} dirHandle
     * @param {string} name
     * @param {string|Blob} text A `Blob` is streamed in chunks instead of being written in one piece –
     *  see _assemble_document() for why the exported presentation arrives as one.
     */
    async _write_text(dirHandle, name, text) {
        const handle = await dirHandle.getFileHandle(name, { create: true })
        const writable = await handle.createWritable()
        if (text instanceof Blob) {
            await text.stream().pipeTo(writable)
            return // pipeTo closes the stream itself
        }
        await writable.write(text)
        await writable.close()
    }

    /**
     * Directory to read source media from when a frame has no in-memory File (path-based / reopened
     * presentation). Persisted in IndexedDB so a later session only needs a one-click permission re-grant.
     * @returns {Promise<?FileSystemDirectoryHandle>} Null if the user cancels the picker.
     */
    async _get_source_dir_handle() {
        let handle = await this._load_persisted_handle()
        if (handle) {
            const granted = await handle.queryPermission({ mode: "read" }) === "granted"
                || await handle.requestPermission({ mode: "read" }) === "granted"
            if (granted) {
                return handle
            }
        }
        try {
            handle = await window.showDirectoryPicker({ mode: "read", id: "slidershow-source", startIn: "pictures" })
        } catch (e) {
            return null
        }
        await this._persist_handle(handle)
        return handle
    }

    /**
     * Always opens the picker (skips the persisted-handle fast path in _get_source_dir_handle), so the
     * user can pick a different folder even after one was already persisted from a previous export.
     * @returns {Promise<?FileSystemDirectoryHandle>} Null if the user cancels the picker.
     */
    async _change_source_dir_handle() {
        try {
            const handle = await window.showDirectoryPicker({ mode: "read", id: "slidershow-source", startIn: "pictures" })
            await this._persist_handle(handle)
            this.playback.hud.info("Source folder updated.")
            return handle
        } catch (e) {
            return null
        }
    }

    /**
     * @param {FileSystemDirectoryHandle} handle
     */
    async _persist_handle(handle) {
        const db = await this._open_handle_db()
        const tx = db.transaction("handles", "readwrite")
        tx.objectStore("handles").put(handle, "source")
        return new Promise(resolve => tx.oncomplete = resolve)
    }

    /**
     * @returns {Promise<?FileSystemDirectoryHandle>} Null if nothing was ever persisted, or on any IndexedDB error.
     */
    async _load_persisted_handle() {
        try {
            const db = await this._open_handle_db()
            const tx = db.transaction("handles", "readonly")
            return await new Promise(resolve => {
                const req = tx.objectStore("handles").get("source")
                req.onsuccess = () => resolve(req.result || null)
                req.onerror = () => resolve(null)
            })
        } catch (e) {
            return null
        }
    }

    /**
     * @returns {Promise<IDBDatabase>}
     */
    _open_handle_db() {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open("sli:tag-export", 2)
            req.onupgradeneeded = () => {
                const db = req.result
                if (!db.objectStoreNames.contains("handles")) {
                    db.createObjectStore("handles")
                }
                if (!db.objectStoreNames.contains("targets")) {
                    // Key = Export._target_key() (on-disk identity, gated to file:// documents).
                    db.createObjectStore("targets")
                }
            }
            req.onsuccess = () => resolve(req.result)
            req.onerror = () => reject(req.error)
        })
    }

    // --- Persisted export target (Ctrl+S without the picker, see BACKLOG.md) ---

    /**
     * `presentation_key()`, gated to `file:` documents only – on a hosted origin the document is a fresh
     * copy from the server on every load, so writing it onto a local file that has diverged would destroy
     * exactly the local edits the server never had (there, Ctrl+S is an export, not a save). Routed
     * through `_is_file_protocol()`, not a raw `location.protocol` check, so tests can stub it the same
     * way they already stub the app-code/offline-export file:// checks.
     * @returns {?string}
     */
    _target_key() {
        return this._is_file_protocol() ? presentation_key() : null
    }

    /**
     * The remembered export target for the current presentation, if any.
     * @returns {Promise<?{handle: FileSystemFileHandle, name: string, size: number, mtime: number,
     *  app_code: string, compact: boolean, saved_at: number}>}
     */
    async _load_export_target() {
        const key = this._target_key()
        if (!key) {
            return null
        }
        try {
            const db = await this._open_handle_db()
            const tx = db.transaction("targets", "readonly")
            return await new Promise(resolve => {
                const req = tx.objectStore("targets").get(key)
                req.onsuccess = () => resolve(req.result || null)
                req.onerror = () => resolve(null)
            })
        } catch (e) {
            return null
        }
    }

    /**
     * @param {{handle: FileSystemFileHandle, name: string, size: number, mtime: number, app_code: string,
     *  compact: boolean, saved_at: number}} entry
     */
    async _save_export_target(entry) {
        const key = this._target_key()
        if (!key) {
            return
        }
        const db = await this._open_handle_db()
        const tx = db.transaction("targets", "readwrite")
        tx.objectStore("targets").put(entry, key)
        await new Promise(resolve => tx.oncomplete = resolve)
        await this._trim_export_targets(db)
    }

    async forget_export_target() {
        const key = this._target_key()
        if (!key) {
            return
        }
        const db = await this._open_handle_db()
        const tx = db.transaction("targets", "readwrite")
        tx.objectStore("targets").delete(key)
        this.file_handler = null
        return new Promise(resolve => tx.oncomplete = resolve)
    }

    /**
     * Keeps the `targets` store from growing without bound (a presentation opened once a year should
     * still remember its target, so this is a plain LRU cap, not time-based).
     * @param {IDBDatabase} db
     */
    async _trim_export_targets(db, limit = 50) {
        const tx = db.transaction("targets", "readwrite")
        const store = tx.objectStore("targets")
        const entries = await new Promise(resolve => {
            const keys = []
            const req = store.openCursor()
            req.onsuccess = () => {
                const cursor = req.result
                if (cursor) {
                    keys.push({ key: cursor.primaryKey, saved_at: cursor.value.saved_at || 0 })
                    cursor.continue()
                } else {
                    resolve(keys)
                }
            }
            req.onerror = () => resolve([])
        })
        entries.sort((a, b) => b.saved_at - a.saved_at)
        entries.slice(limit).forEach(e => store.delete(e.key))
        return new Promise(resolve => tx.oncomplete = resolve)
    }

    /**
     * A yes/no confirmation dialog, resolving `true` only when the affirmative button is clicked.
     * @param {string} title
     * @param {string} message
     * @param {string} confirmCaption
     * @returns {Promise<boolean>}
     */
    _confirm(title, message, confirmCaption) {
        return new Promise(resolve => {
            new $.Zebra_Dialog({
                message, title, type: "question",
                buttons: [
                    { caption: "Cancel", callback: () => resolve(false) },
                    { caption: confirmCaption, default_confirmation: true, callback: () => resolve(true) },
                ],
            })
        })
    }

    /**
     * Resolves the file handle to write on Ctrl+S: reuses the persisted target for this presentation when
     * it's still valid, otherwise falls back to `showSaveFilePicker`. Guard order:
     *   no _target_key()            → picker (hosted origin – see _target_key())
     *   no entry under the key      → picker
     *   getFile() → NotFoundError   → picker (file moved/renamed/deleted)
     *   size/mtime ≠ recorded       → confirm "changed outside the app"
     *   app_code/compact ≠ recorded → confirm "different export mode"
     *   otherwise                   → silent reuse
     * @param {boolean} compact_file Same meaning as `export()`'s parameter – whether this export bundles
     *  everything into one file ("single" media target).
     * @returns {Promise<FileSystemFileHandle>}
     */
    async assure_handler(compact_file = false) {
        if (this.file_handler) {
            return this.file_handler
        }
        const target = await this._load_export_target()
        if (target) {
            try {
                const granted = await target.handle.queryPermission({ mode: "readwrite" }) === "granted"
                    || await target.handle.requestPermission({ mode: "readwrite" }) === "granted"
                if (granted) {
                    const file = await target.handle.getFile()
                    const changed = file.size !== target.size || file.lastModified !== target.mtime
                    if (changed && !await this._confirm("Save",
                        `"${target.name}" changed outside the app since it was last saved. Overwrite it anyway?`,
                        "Overwrite")) {
                        return this._pick_new_handler()
                    }
                    const modeChanged = target.app_code !== this.app_code || target.compact !== compact_file
                    if (modeChanged && !await this._confirm("Save",
                        `"${target.name}" was last saved with a different export mode. Overwrite it anyway?`,
                        "Overwrite")) {
                        return this._pick_new_handler()
                    }
                    this.file_handler = target.handle
                    return this.file_handler
                }
            } catch (e) {
                // NotFoundError (moved/renamed/deleted) or a denied permission dance – fall through to the picker.
            }
        }
        return this._pick_new_handler()
    }

    /** @returns {Promise<FileSystemFileHandle>} */
    async _pick_new_handler() {
        this.file_handler = await window.showSaveFilePicker({ suggestedName: this.playback.session.export_filename })
        return this.file_handler
    }

    /**
     * `Ctrl+S`: re-exports straight away with the settings already in effect when a target is already
     * known and reachable without asking – either this session already picked a handle, or a persisted
     * one (see "Persisted export target" above) still has readwrite permission granted, with no user
     * gesture needed to check that. Otherwise falls back to `export_dialog()` exactly as before – first
     * `Ctrl+S` on a presentation (no handle yet), Firefox (no `showSaveFilePicker`), a hosted origin (no
     * persisted target – `_target_key()` is null there), or "Split into folders by tags"/"Copied into a
     * media/ folder" (always ask via `showDirectoryPicker`, never through `file_handler`).
     * With "Save to the web" available (web_save.js), saves there straight away instead.
     */
    async quick_save() {
        if (this.destination === "web" && this.web.available) {
            this.web.save()
            return
        }
        if (this.media_target !== "folder" && this.media_target !== "tags" && await this._can_quick_save()) {
            this._export_selected()
            return
        }
        this.export_dialog()
    }

    /** @returns {Promise<boolean>} */
    async _can_quick_save() {
        if (!this.file_handler_wanted || !window.showSaveFilePicker) {
            return false
        }
        if (this.file_handler) {
            return true
        }
        const target = await this._load_export_target()
        if (!target) {
            return false
        }
        try {
            // queryPermission alone (never requestPermission here) – asking would need a user gesture and,
            // more importantly, could pop the permission prompt with no dialog open to explain why.
            return await target.handle.queryPermission({ mode: "readwrite" }) === "granted"
        } catch (e) {
            return false
        }
    }

    /**
     * Called once the write to `handle` has actually flushed – records the identity the next Ctrl+S
     * checks against. No-op on a hosted origin (`_target_key()` is null there, see its doc).
     * @param {FileSystemFileHandle} handle
     * @param {boolean} compact_file
     */
    async _record_export_target(handle, compact_file) {
        if (!this._target_key()) {
            return
        }
        const file = await handle.getFile()
        await this._save_export_target({
            handle, name: handle.name, size: file.size, mtime: file.lastModified,
            app_code: this.app_code, compact: compact_file, saved_at: Date.now(),
        })
    }

}