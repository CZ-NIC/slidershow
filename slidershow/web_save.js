/**
 * "Save to the web": a presentation whose `<main sli-save-url="…">` names a URL can be saved straight back
 * there with an HTTP PUT – an admin reorders/removes photos online and Ctrl+S stores the result on the
 * server. SlideRshow ships no server of its own; any endpoint speaking the small protocol below works
 * (see README "Save to the web"):
 * - the admin token comes in the URL hash `#server-save-token=<token>`, read before anything else touches
 *   the hash, and stays there – Session.store() keeps writing it back – so that a reload (F5) can still
 *   save. The hash is the only storage there is: the page may run in a CSP sandbox with no storage usable
 *   (and a token in storage would outlive the admin's intent anyway);
 * - GET the URL → 200 + ETag (or 404 = nothing saved yet), done at start so that a later 412 really means
 *   "somebody saved after this page was loaded";
 * - PUT the URL with `Authorization: Bearer`, `If-Match: <etag>` (`If-None-Match: *` for the first save),
 *   the body being the same HTML as the "Referenced where they are now" export, app code left as-is.
 * Without a token nothing of this shows: a visitor's Ctrl+S is the usual export.
 */
class WebSave {
    /** The hash key carrying the admin token. */
    static TOKEN_KEY = "server-save-token"

    /** @type {?string} The admin token, read from the URL as soon as this script runs. */
    static token = WebSave._take_token()

    /**
     * Reads the token from the hash – alone (`#server-save-token=…`, as the admin link has it) or among the
     * session keys (`#3?start&server-save-token=…`) – and settles it among the session keys, where
     * Session.restore() does not mistake it for a frame number or an element id. It stays in the URL (see
     * the class comment) and Session.store() keeps it there.
     * @returns {?string}
     */
    static _take_token() {
        const hash = location.hash.slice(1)
        const re = new RegExp(`(^|[?&])${WebSave.TOKEN_KEY}=([^&]*)&?`)
        const match = hash.match(re)
        const token = match ? decodeURIComponent(match[2]) || null : null
        if (token) {
            const rest = hash.replace(re, "$1").replace(/[?&]$/, "")
            history.replaceState(history.state, "", location.pathname + location.search + "#" + WebSave.hash_with_token(rest, token))
        }
        return token
    }

    /**
     * @param {string} hash Without the leading `#` and without the token.
     * @param {?string} token
     * @returns {string} `hash` with the token appended as the last session key (unchanged without a token).
     */
    static hash_with_token(hash, token = WebSave.token) {
        if (!token) {
            return hash
        }
        const key = `${WebSave.TOKEN_KEY}=${encodeURIComponent(token)}`
        return hash + (hash.includes("?") ? "&" : "?") + key
    }

    /** @param {Export} exporter */
    constructor(exporter) {
        this.export = exporter
        this.playback = exporter.playback
        /** @type {string} `<main sli-save-url>`, relative or absolute. */
        this.url = $main.attr("sli-save-url") || ""
        /** @type {?string} The version this page is based on, verbatim (a weak `W/"…"` included); null when
         * nothing has been saved there yet. */
        this.etag = null
        /** @type {?Date} When `etag` was learnt. */
        this.loaded_at = null
        /** @type {?string} Why the server state could not be learnt. */
        this.error = null
        /** @type {Promise<void>} */
        this.ready = this.available ? this.fetch_etag() : Promise.resolve()
    }

    /** The target is offered only with both the URL and the admin token. */
    get available() {
        return Boolean(this.url && WebSave.token)
    }

    /** @returns {string} */
    get href() {
        return new URL(this.url, document.baseURI).href
    }

    /** Learns the version currently stored on the server. */
    async fetch_etag() {
        this.error = null
        try {
            const resp = await fetch(this.href, { cache: "no-store", credentials: "omit" })
            if (resp.status === 404) {
                this.etag = null
            } else if (resp.ok) {
                this.etag = resp.headers.get("ETag")
                if (!this.etag) {
                    throw new Error("the server sent no ETag (or did not expose it via CORS)")
                }
            } else {
                throw new Error(`HTTP ${resp.status}`)
            }
            this.loaded_at = new Date()
        } catch (e) {
            this.error = e?.message || String(e)
        }
    }

    /**
     * The "Save to:" choice at the top of the export dialog.
     * @param {Function} onChange
     * @returns {JQuery}
     */
    destination_radio(onChange) {
        const url = new URL(this.href)
        const $status = $("<div/>", { class: "web-save-status", text: "Checking the server…" })
        this.ready.then(() => $status.text(this.error
            ? `⚠ The server could not be reached (${this.error}) – saving will try again.`
            : (this.etag
                ? `Based on the version saved there, loaded at ${this.loaded_at.toLocaleTimeString()}.`
                : "Nothing saved there yet – this will be the first version.")
            + " Saves what \"Referenced where they are now\" would; media paths and the app's code stay as they are."))
        const $group = this.export._radio_group("save-destination", "Save to:", "destination", [
            {
                value: "web", label: `On the web – ${url.host}${url.pathname}`,
                title: `PUT to ${url.href} with the admin token from the link. Ctrl+S saves there straight away.`,
                extra: $status,
            },
            { value: "file", label: "A file on this computer (settings below)",
                title: "The usual export, with the settings below." },
        ], "save-destination", onChange)
        return $group
    }

    /**
     * Media that exist only in this browser (dropped from disk, or carried inside a single-file export):
     * the server would never see them.
     * @returns {{frame: number, name: string}[]}
     */
    local_media() {
        const found = []
        this.playback.$articles.each((i, article) => {
            $(article).find("img[sli-src], video[sli-src]").each((_, el) => {
                if ($(el).data(READ_SRC)) {
                    found.push({ frame: i + 1, name: this.export._basename($(el).attr("sli-src")) })
                }
            })
        })
        return found
    }

    /**
     * What a save to the web would refuse, as far as the live page can tell without building the export:
     * media only in this browser, and blob:/data: URLs in the attributes the export keeps verbatim
     * (`src` is left out – the playback itself points a loaded medium at a blob). Empty without the token.
     * @returns {{frame: number, name: string}[]}
     */
    unsavable() {
        if (!this.available) {
            return []
        }
        const found = this.local_media()
        this.playback.$articles.each((i, article) => {
            $(article).find("[sli-src], [href], [poster]").each((_, el) => {
                for (const attr of ["sli-src", "href", "poster"]) {
                    const value = el.getAttribute(attr)
                    if (value && /^\s*(blob|data):/i.test(value)) {
                        found.push({ frame: i + 1, name: value.slice(0, 40) + (value.length > 40 ? "…" : "") })
                    }
                }
            })
        })
        return found
    }

    /**
     * blob:/data: URLs left in the exported copy (ex. an authored `<img src="data:…">`) – the server refuses
     * those just the same.
     * @param {JQuery} $contents
     * @returns {{frame: number, name: string}[]}
     */
    _embedded_urls($contents) {
        const $frames = $contents.find(FRAME_SELECTOR)
        const found = []
        $contents.find("[sli-src], [src], [href], [poster]").each((_, el) => {
            for (const attr of ["sli-src", "src", "href", "poster"]) {
                const value = el.getAttribute(attr)
                if (value && /^\s*(blob|data):/i.test(value)) {
                    const frame = $frames.index($(el).closest(FRAME_SELECTOR)) + 1
                    found.push({ frame, name: value.slice(0, 40) + (value.length > 40 ? "…" : "") })
                }
            }
        })
        return found
    }

    /**
     * Ctrl+S / the dialog's "Save to web".
     * @returns {Promise<boolean>} saved
     */
    async save() {
        await this.ready
        if (this.error) { // the start-up check failed (offline?) – one more try before giving up
            await (this.ready = this.fetch_etag())
            if (this.error) {
                this.playback.hud.ok("Not saved", `The server could not be reached: ${this._esc(this.error)}`)
                return false
            }
        }
        const local = this.local_media()
        if (local.length) {
            this._refuse_local(local, "use media only on this computer (dropped from disk)")
            return false
        }
        const { $contents, $head } = await this.export._build_export_contents(false, $main.attr("sli-path") || "", "asis")
        const embedded = this._embedded_urls($contents)
        if (embedded.length) {
            this._refuse_local(embedded, "carry data embedded in the page (blob:/data: URLs)")
            return false
        }
        const body = this.export._assemble_document(this.export._serialize_contents($contents), $head)

        /** @type {Record<string, string>} */
        const headers = {
            "Authorization": `Bearer ${WebSave.token}`,
            "Content-Type": "text/html; charset=utf-8",
        }
        if (this.etag) {
            headers["If-Match"] = this.etag
        } else {
            headers["If-None-Match"] = "*"
        }
        let resp
        try {
            resp = await fetch(this.href, { method: "PUT", headers, body, cache: "no-store", credentials: "omit" })
        } catch (e) {
            this.playback.hud.ok("Not saved", `The server could not be reached: ${this._esc(e?.message || e)}`)
            return false
        }
        return this._handle_response(resp)
    }

    /**
     * @param {Response} resp
     * @returns {Promise<boolean>} saved
     */
    async _handle_response(resp) {
        const hud = this.playback.hud
        if (resp.ok) {
            const etag = resp.headers.get("ETag")
            if (etag) {
                this.etag = etag
                this.loaded_at = new Date()
            } else {
                await this.fetch_etag() // the next save needs the new version
            }
            this.playback.changes.unblock_unload()
            hud.info("Saved to the web.")
            return true
        }
        switch (resp.status) {
            case 401:
            case 403:
                hud.ok("Not saved – token refused", "The server refused the admin token. Open the presentation "
                    + `again from its admin link (the one ending with <code>#${WebSave.TOKEN_KEY}=…</code>).`)
                break
            case 412:
                this._conflict()
                break
            case 413:
                hud.ok("Not saved – too big", "The presentation is bigger than the server accepts.")
                break
            case 422: {
                const { error, details } = await this._error_body(resp)
                hud.ok("Not saved – refused by the server", this._esc(error || "The server refused the presentation.")
                    + this._list(details))
                break
            }
            default: {
                const { error, details } = await this._error_body(resp)
                hud.ok("Not saved", `The server answered HTTP ${resp.status}.`
                    + (error ? `<br>${this._esc(error)}` : "") + this._list(details))
            }
        }
        return false
    }

    /**
     * The `{"error": "...", "details": [...]}` body of a refusal, tolerant to anything else.
     * @param {Response} resp
     * @returns {Promise<{error: string, details: string[]}>}
     */
    async _error_body(resp) {
        try {
            const json = await resp.json()
            return { error: String(json?.error || ""), details: Array.isArray(json?.details) ? json.details.map(String) : [] }
        } catch (e) {
            return { error: "", details: [] }
        }
    }

    /** 412: somebody saved after this page was loaded. */
    _conflict() {
        new $.Zebra_Dialog({
            type: "warning",
            title: "Not saved – changed on the server",
            message: "Someone saved this presentation after you opened it; saving now would overwrite their changes."
                + "<br><br><small><b>Reload</b> shows their version (your changes here are lost). "
                + "<b>Save a local copy…</b> keeps yours in a file, to merge by hand. "
                + "<b>Overwrite theirs</b> replaces their version with yours.</small>",
            buttons: [
                "Cancel",
                { caption: "Save a local copy…", callback: () => { this.export.destination = "file"; this.export.export_dialog() } },
                { caption: "Overwrite theirs", callback: () => { this.overwrite() } },
                { caption: "Reload", default_confirmation: true, callback: () => this.reload() },
            ],
        })
    }

    /** Saves over whatever the server has now. */
    async overwrite() {
        await (this.ready = this.fetch_etag())
        return this.save()
    }

    /** Reloads the page; the admin stays signed in through the token in the hash. */
    reload() {
        this.playback.changes.unblock_unload()
        location.reload() // the token is in the hash already (Session.store keeps it there)
    }

    /**
     * @param {{frame: number, name: string}[]} items
     * @param {string} why
     */
    _refuse_local(items, why) {
        const frames = [...new Set(items.map(i => i.frame))]
        new $.Zebra_Dialog({
            type: "error",
            title: "Can't save to the web",
            message: `${frames.length} frame(s) ${why} – the server would never see them:`
                + this._list(items.map(i => `${i.name} (frame ${i.frame})`))
                + "<br>Remove them, or export to a file instead (Alt+Shift+S).",
            buttons: [
                { caption: `Go to frame ${frames[0]}`, callback: () => { this.playback.goToFrame(frames[0] - 1) } },
                { caption: "Ok", default_confirmation: true },
            ],
        })
    }

    /**
     * @param {string[]} lines
     * @returns {string} an HTML list, at most ten lines shown
     */
    _list(lines) {
        if (!lines?.length) {
            return ""
        }
        const more = lines.length > 10 ? `<br>… and ${lines.length - 10} more` : ""
        return `<br><small>${lines.slice(0, 10).map(l => this._esc(l)).join("<br>")}${more}</small>`
    }

    /** @param {*} s */
    _esc(s) {
        return this.export._esc(s)
    }
}
