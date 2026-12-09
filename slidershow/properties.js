/**
 * Everything about the `sli-*` properties in one place: what each one is (`PROPERTIES`), how it is read
 * (`prop()`, inheriting element → `<article>` → `<section>` → `<main>`) and how it is written
 * (`prop_write()`; the undoable, refreshing variant is `Playback.set_prop()`).
 *
 * The properties panel (Alt+P) is rendered straight from `PROPERTIES`, so a new property is one entry here.
 */

/**
 * @typedef {"text"|"number"|"enum"|"bool"|"tokens"|"points"|"readonly"} PropertyType
 *  `enum`/`bool` render as a <select> whose first option means "inherit", `points` as the point editor.
 * @typedef {"actor"|"article"|"section"|"main"} PropertyLevel
 *  `actor` is the frame's main <img>/<video>; `article` the frame itself.
 * @typedef {"img"|"video"|"text"|"map"} ActorKind What the frame shows: a photo, a video, a map (`<article-map>`)
 *  or neither (text/HTML).
 * @typedef {Object} PropertyDef
 * @property {PropertyType} type
 * @property {string} group Panel group (`PROPERTY_GROUPS`).
 * @property {PropertyLevel[]} levels Where the property may be set; it inherits from the levels above.
 * @property {*} [default] Value when no level sets it.
 * @property {string[]} [options] Values of an `enum`.
 * @property {ActorKind[]} [kinds] Shown only for frames of these kinds (default: all).
 * @property {(pl: Playback) => boolean} [when] Shown only when this holds (ex: `x`, `y` only for a diagonal layout).
 * @property {string} [hotkey] The key that changes the property outside the panel – shown as a badge on the row.
 * @property {(pl: Playback) => void} [action] What the hotkey badge does when clicked (default: simulates the hotkey).
 * @property {boolean} [view_pref] On `<main>`, a live viewing preference rather than content: written there without
 *  undo and kept in the URL hash (see session.js). Ex: loop-presentation, the backdrop's Shift+B. Set on a lower
 *  level, the property is content as any other (undoable).
 * @property {boolean} [nonscalar] Stored as JSON (point lists).
 * @property {string} [placeholder] Hint in an empty field instead of the inherited value.
 * @property {number} [step] `<input type=number>` step.
 * @property {(pl: Playback, el: Element) => void} [applied] Side effect after a write (re-layout, repaint…);
 *  the actor's own refresh (`Frame.refresh_actor`) runs for every property anyway.
 * @property {{text: string, title: string, when: (pl: Playback) => boolean, action: (pl: Playback) => void}} [button]
 *  An extra button on the media's own row.
 */

/** Panel groups in their display order. */
const PROPERTY_GROUPS = ["Notes", "Transform", "Media", "Video", "Map", "Timing", "Layout", "Tags"]

/** Where a property set on the frame's media may live. */
const ACTOR_LEVELS = /** @type {PropertyLevel[]} */ (["actor", "article", "section", "main"])
/** Where a property of the frame itself may live. */
const FRAME_LEVELS = /** @type {PropertyLevel[]} */ (["article", "section", "main"])

/** @type {Record<string, PropertyDef>} */
const PROPERTIES = {
    // Transform
    "rotate": { type: "number", group: "Transform", levels: ACTOR_LEVELS, default: 0, step: 1, hotkey: "r" },
    "panorama": {
        type: "tokens", group: "Transform", levels: ACTOR_LEVELS, kinds: ["img"], default: "auto 1.6",
        placeholder: "auto | wide | tall | both | always | none · left right · up down · 1.6 · 8s",
        button: {
            text: "→ step-points", title: "Turn this panorama into step-points to fine-tune it by hand",
            when: pl => Boolean(pl.frame.panorama_plan), action: pl => pl.frame.panorama_to_points(),
        },
    },
    "step-points": { type: "points", group: "Transform", levels: ACTOR_LEVELS, kinds: ["img"], nonscalar: true, hotkey: "Alt+s" },
    "video-points": { type: "points", group: "Video", levels: ACTOR_LEVELS, kinds: ["video"], nonscalar: true, hotkey: "Alt+v" },

    // Media
    "backdrop": {
        type: "enum", group: "Media", levels: FRAME_LEVELS, options: ["auto", "none", "blur"], default: "auto", hotkey: "Shift+b",
        view_pref: true, applied: pl => pl.repaint_backdrops(),
    },
    "thumb": { type: "text", group: "Media", levels: ACTOR_LEVELS, kinds: ["img", "video"], default: "", placeholder: "thumbs/{name}.webp" },
    "fallback": { type: "text", group: "Media", levels: ACTOR_LEVELS, kinds: ["img", "video"], default: "", placeholder: "converted/{name}.jpg" },
    "datetime": { type: "text", group: "Media", levels: ["actor"], kinds: ["img", "video"] },
    // filled in on import (EXIF, the dropped folder) – the grouping reads them
    "device": { type: "readonly", group: "Media", levels: ["actor"], kinds: ["img", "video"] },
    "folder": { type: "readonly", group: "Media", levels: ["actor"], kinds: ["img", "video"] },

    // Video
    "playback-rate": { type: "number", group: "Video", levels: ACTOR_LEVELS, kinds: ["video"], default: 1, step: 0.1 },
    "video": { type: "tokens", group: "Video", levels: ACTOR_LEVELS, kinds: ["video"], default: "autoplay controls" },

    // Map
    "map-zoom": { type: "number", group: "Map", levels: FRAME_LEVELS, kinds: ["map"], step: 1 },
    "map-animate": { type: "bool", group: "Map", levels: FRAME_LEVELS, kinds: ["map"], default: true },
    "map-geometry-show": { type: "bool", group: "Map", levels: FRAME_LEVELS, kinds: ["map"], default: false },
    "map-geometry-criterion": {
        type: "enum", group: "Map", levels: FRAME_LEVELS, kinds: ["map"], default: "",
        options: ["car_fast", "car_fast_traffic", "car_short", "foot_fast", "foot_hiking", "bike_road", "bike_mountain"],
    },
    "map-geometry-clear": { type: "bool", group: "Map", levels: FRAME_LEVELS, kinds: ["map"], default: true },
    "map-markers-show": { type: "bool", group: "Map", levels: FRAME_LEVELS, kinds: ["map"], default: false },
    "map-markers-clear": { type: "bool", group: "Map", levels: FRAME_LEVELS, kinds: ["map"], default: true },

    // Timing
    "duration": { type: "number", group: "Timing", levels: FRAME_LEVELS, default: 0, step: 0.1, hotkey: "Shift+Alt+f" },
    "transition": { type: "enum", group: "Timing", levels: FRAME_LEVELS, options: ["move", "fade", "none"], default: "move" },
    "transition-duration": { type: "number", group: "Timing", levels: FRAME_LEVELS, default: 0, step: 0.1 },
    "step-li": { type: "bool", group: "Timing", levels: FRAME_LEVELS, default: false },
    "step-duration": { type: "number", group: "Timing", levels: FRAME_LEVELS, default: 0, step: 0.1 },
    "step-class": { type: "text", group: "Timing", levels: FRAME_LEVELS },
    "step-shown": { type: "bool", group: "Timing", levels: FRAME_LEVELS, default: false },
    "step-transition-duration": { type: "number", group: "Timing", levels: FRAME_LEVELS, default: 1, step: 0.1 },

    // Layout
    "fit": {
        type: "enum", group: "Layout", levels: FRAME_LEVELS, options: ["auto", "true", "false"], default: "auto", kinds: ["text"],
        applied: pl => pl.goToFrame(pl.index),
    },
    "loop": { type: "bool", group: "Layout", levels: ["article"] },
    "x": {
        type: "number", group: "Layout", levels: ["article"], step: 1,
        when: pl => prop("spread-frames", $main) === "diagonal", applied: pl => pl.reset(),
    },
    "y": {
        type: "number", group: "Layout", levels: ["article"], step: 1,
        when: pl => prop("spread-frames", $main) === "diagonal", applied: pl => pl.reset(),
    },
    "title": { type: "text", group: "Layout", levels: ["section", "main"] },
    "spread-frames": {
        type: "enum", group: "Layout", levels: ["main"], options: ["spiral", "diagonal", "row", "column"], default: "spiral",
        applied: pl => pl.reset(),
    },
    "start": { type: "bool", group: "Layout", levels: ["main"], default: false },
    "loop-presentation": { type: "bool", group: "Layout", levels: ["main"], default: false, hotkey: "Shift+l", view_pref: true },

    // Tags – written by the tagging features (their own dialogs keep the side tables in sync), shown here read-only
    "tag": { type: "readonly", group: "Tags", levels: ["actor", "article"], hotkey: "Alt+t" },
    "tag-names": {
        type: "readonly", group: "Tags", levels: ["main"], default: "", hotkey: "Alt+Shift+t",
        action: pl => pl.operation._nameTagsDialog(),
    },
    "tag-hidden": {
        type: "readonly", group: "Tags", levels: ["main"], hotkey: "Alt+Shift+t",
        action: pl => pl.operation._nameTagsDialog(),
    },
    "tag-hidden-mode": {
        type: "enum", group: "Tags", levels: ["main"], options: ["dim", "hide", "show", "lock"], default: "dim",
        hotkey: "Alt+Shift+h", view_pref: true, applied: pl => pl.tag_hidden_mode_applied(),
    },
}

// For the media, infer the property from the CSS, not from the DOM.
const PROP_CALLBACKS = {
    // A step-point may rotate the actor (`FrameZoom.moveTo`) without touching its `sli-rotate`, which is
    // its rotation outside of any step. The CSS knows the rotation the viewer is looking at right now.
    "rotate": $el => {
        // computed `rotate` is "none" for a never-rotated element -> parseFloat gives NaN,
        // which must not short-circuit the DOM walk in prop()
        const deg = parseFloat($el.css("rotate"))
        return isNaN(deg) ? undefined : deg
    }
}

// prop() memoization store, see prop() / prop_invalidate() for the caching contract.
/** @type {WeakMap<Element, Map<string, {gen:number, def:any, fallback:?string, value:any}>>} */
const _propCache = new WeakMap()
let _propGen = 0

/**
 * Invalidate the prop() memoization. O(1) (just bumps a generation counter), so callers over-invalidate
 * freely: bumping too often only lowers the cache hit-rate, it can never return a stale value.
 * `prop_write()` does it for you; call it yourself only after structural DOM changes (reset/regroup)
 * that could move which ancestor a lookup resolves to.
 */
function prop_invalidate() { _propGen++ }

/**
 * Drop the memoized prop() lookups of a single element (its whole property map). Use this instead of the
 * global prop_invalidate() when only one element's own `sli-*` changed and no ancestor moved – ex. an async
 * EXIF write sets `sli-datetime` on one leaf actor, so bumping the global generation (and losing every other
 * frame's cache during a bulk import) is wasteful. Safe because actors are leaves: nothing resolves through them.
 * @param {Element} el
 */
function prop_invalidate_el(el) { _propCache.delete(el) }

/**
 * Return closest prop, defined in the step or DOM.
 * Ex: prop("rotate", img) -> checks img[sli-rotate], then article[sli-rotate], then sections[sli-rotate],
 *  then main[sli-rotate]
 * (Zero aware, you can safely set `sli-prop=0`.)
 * A point list (`nonscalar`) comes back deep-frozen: it is shared by every caller through the cache.
 * @param {string} property Ex: for "sli-start" use just "start"
 * @param {JQuery<any>} $el What element to check the prop of.
 * @param {{def?: any, fallback?: ?string, css?: boolean}} options
 *  `def`: the value when set neither in the DOM nor via `fallback`, instead of the `PROPERTIES` default
 *   (ex: `x` of a diagonal layout defaults to the frame's index).
 *  `fallback`: name of a property whose value is used when this one is not set but the fallback is (ex: step-duration → duration);
 *   set neither, this property's own default applies.
 *  `css`: check the element's CSS first (`PROP_CALLBACKS`) – the actor's live state, ex. a step-point's rotation.
 * @returns {*} Undefined if set neither in the DOM, nor in `def`, nor in `PROPERTIES`.
 */
function prop(property, $el, { def = null, fallback = null, css = false } = {}) {
    // First, we might have to check the CSS. This has sense for actors only.
    // The CSS might have been altered by a step so that the value in the DOM
    // is not relevant.
    if (css) {
        const val = PROP_CALLBACKS[property]?.($el)
        if (val !== undefined) {
            return val
        }
    }
    // Memoize the closest()+attr() DOM walk (a single goToFrame does dozens of prop() reads, ex.
    // positionFrames reads the constant `spread-frames` once per frame). Never cache a live-CSS read
    // (css=true with a PROP_CALLBACKS entry depends on computed style, not the DOM) nor a multi/zero
    // element set.
    const el = ($el.length === 1 && !(css && PROP_CALLBACKS[property])) ? $el[0] : null
    if (el) {
        const hit = _propCache.get(el)?.get(property)
        if (hit && hit.gen === _propGen && hit.def === def && hit.fallback === fallback) {
            return hit.value
        }
    }
    const value = _prop_resolve(property, $el, def, fallback)
    if (el) {
        let byProp = _propCache.get(el)
        if (!byProp) {
            _propCache.set(el, byProp = new Map())
        }
        byProp.set(property, { gen: _propGen, def, fallback, value })
    }
    return value
}

/**
 * The element that sets `property` for `$el` – itself or its closest ancestor carrying the attribute.
 * @param {string} property
 * @param {JQuery} $el
 * @returns {JQuery} Empty when nothing sets it.
 */
function prop_source(property, $el) {
    return $el.closest(`[sli-${property}]`)
}

function _prop_resolve(property, $el, def, fallback) {
    const $found = prop_source(property, $el)
    const v = $found.length ? $found.attr(`sli-${property}`) : undefined
    if (v !== undefined && PROPERTIES[property]?.nonscalar) {
        // ex: step-points, video-points - array-valued attributes, stored as JSON in the DOM.
        // Returned right away – the scalar coercions below stringify their argument, so a
        // single-number point list would come back as a number ([[2]] -> "2" -> 2) and [[]] as true.
        return _deep_freeze(JSON.parse(v))
    }
    if (v === undefined) {
        if (fallback && prop_source(fallback, $el).length) {
            // the fallback only when it is set; otherwise this property's own default (ex: step-transition-duration 1, not transition-duration 0)
            return prop(fallback, $el, { def })
        }
        return def ?? PROPERTIES[property]?.default
    }
    return prop_parse(v)
}

/**
 * Coerce a raw attribute value the way `prop()` does.
 * @param {string} v
 * @returns {string|number|boolean}
 */
function prop_parse(v) {
    switch (v) {
        case "false": // <main sli-start='false'> -> false
            return false
        case "":
        // mere presence of an attribute resolves to true: <main sli-start>
        // (unfortunately undistinguishable from `<main sli-start=''>` both in Chrome and FF)
        case "true": // <main sli-start='true'> -> true
            return true;
        default:
            const numeric_only = /^[-+]?\d*\.?\d+$/
            if (numeric_only.test(v)) { // <main sli-start='0'> -> Boolean(Number(0)) === false
                return parseFloat(v)
            } else {
                return v
            }
    }
}

/**
 * @template T
 * @param {T} o
 * @returns {T}
 */
function _deep_freeze(o) {
    if (o && typeof o === "object") {
        Object.values(o).forEach(_deep_freeze)
        Object.freeze(o)
    }
    return o
}

/**
 * Space-separated tokens of a property (ex: `sli-panorama="always right 8s"`), each token resolved on its
 * own: a token the element does not mention is taken from the closest ancestor that does. So
 * `<article sli-panorama="right">` under `<main sli-panorama="auto 2">` means `auto 2 right`.
 *
 * Tokens are classified by `classify` into slots (ex: "mode", "horizontal", "threshold", "duration");
 * a token whose slot returns null is ignored. The defaults (`PROPERTIES[p].default`) fill the rest.
 * @param {string} property
 * @param {JQuery} $el
 * @param {(token: string) => ?string} classify
 * @returns {Record<string, string>} slot → token
 */
function prop_tokens(property, $el, classify) {
    /** @type {Record<string, string>} */
    const slots = {}
    const take = (/** @type {*} */ raw) => String(raw ?? "").split(/\s+/).filter(Boolean).forEach(token => {
        const slot = classify(token)
        if (slot && !(slot in slots)) {
            slots[slot] = token
        }
    })
    // closest first: the element's own tokens win over its ancestors'
    $el.parents().addBack().filter(`[sli-${property}]`).get().reverse().forEach(el => take(el.getAttribute(`sli-${property}`)))
    take(PROPERTIES[property]?.default)
    return slots
}

/**
 * Serialize a value the way the attribute stores it.
 * @param {string} property
 * @param {*} value `null`, `undefined` or `""` mean "remove the attribute" (inherit).
 * @returns {?string} null for no attribute
 */
function prop_serialize(property, value) {
    if (value === null || value === undefined || value === "") {
        return null
    }
    if (PROPERTIES[property]?.nonscalar && typeof value !== "string") {
        return value.length ? JSON.stringify(value) : null
    }
    return String(value)
}

/**
 * The single low-level writer of a `sli-*` property: sets (or removes) the attribute and invalidates the
 * prop() cache. No undo, no refresh – use `Playback.set_prop()` for a user's edit.
 * @param {Element|JQuery} el
 * @param {string} property
 * @param {*} value See `prop_serialize()`; a raw string is written as it is.
 */
function prop_write(el, property, value) {
    const element = el instanceof Element ? el : el[0]
    const raw = prop_serialize(property, value)
    if (raw === null) {
        element.removeAttribute(`sli-${property}`)
    } else {
        element.setAttribute(`sli-${property}`, raw)
    }
    prop_invalidate()
    // whoever shows the property (the properties panel, the point editors) stays in sync, whoever wrote it
    document.dispatchEvent(new CustomEvent("sli-prop", { detail: { el: element, property } }))
}
