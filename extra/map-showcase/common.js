/*
 * Shared scaffolding for the map showcase pages (extra/map-showcase/*.html).
 * Standalone – does not load SlideRshow; each page only decides how the camera moves
 * and which layers stay on the map. Leaflet 1.9.4 must be loaded before this file.
 */

/* global L */
const MAPY_TOKEN = "G2Tz6lgHdd2FpdZCwuU3yvbggGKSwcVkv8ptLos3Mn8" // public key, same as slidershow/slidershow.js

/**
 * The user's real trip (kapverdy.html). `via` = how we got to this stop from the previous one,
 * `zoom` = the sli-map-zoom the real presentation uses (6 is inherited from the parent frame).
 */
const TRIP = [
    { label: "Praha", query: "Praha", zoom: 6 },
    { label: "Záluží (Sušice)", gps: [49.20952, 13.54813], via: "road", zoom: 6 },
    { label: "Mnichov", query: "Mnichov", via: "road", zoom: 6 },
    { label: "Lisabon", query: "Lisabon", via: "flight", zoom: 6 },
    { label: "Letiště Amílcar Cabral, Sal", gps: [16.7388, -22.95113], via: "flight", zoom: 11 },
    { label: "Brisa Suites, Santa Maria", gps: [16.60076, -22.90349], via: "road", zoom: 14 },
    { label: "Airbnb Orquidea, Santa Maria", gps: [16.5973626, -22.9026675], via: "road", zoom: 16 },
]

/** Way back (page 5 only) – same paths as the outbound trip, reversed. */
const RETURN_TRIP = [
    { label: "Letiště Amílcar Cabral, Sal (zpět)", gps: [16.7388, -22.95113], via: "road", zoom: 11, back: true },
    { label: "Lisabon (zpět)", query: "Lisabon", via: "flight", zoom: 6, back: true },
    { label: "Mnichov (zpět)", query: "Mnichov", via: "flight", zoom: 6, back: true },
    { label: "Praha (zpět)", query: "Praha", via: "road", zoom: 6, back: true },
]

/** Fit padding: the caption box sits bottom-left, the counter on top. */
const PADDING = { paddingTopLeft: [60, 70], paddingBottomRight: [60, 210] }

const VIA_ICON = { road: "🚗", flight: "✈" }

/** Today's look of sli-map-geometry-show: "route" = blue geoJSON, "line" = default L.polyline. */
const STYLE_ROAD = { color: "#007bff", weight: 4 }
const STYLE_LINE_TODAY = {} // Leaflet default (#3388ff, weight 3)

const LS_PREFIX = "map-showcase:"

function cacheGet(key) {
    try { return JSON.parse(localStorage.getItem(LS_PREFIX + key)) } catch { return null }
}
function cacheSet(key, value) {
    try { localStorage.setItem(LS_PREFIX + key, JSON.stringify(value)) } catch (e) { console.warn("cache full", e) }
}

/** @returns {Promise<L.LatLng>} */
async function geocode(query) {
    const cached = cacheGet("geo:" + query)
    if (cached) return L.latLng(cached)
    const res = await fetch(`https://api.mapy.com/v1/geocode?query=${encodeURIComponent(query)}&lang=cs&limit=1&apikey=${MAPY_TOKEN}`)
    const data = await res.json()
    const pos = data?.items?.[0]?.position
    if (!pos) throw new Error("geocode failed: " + query)
    cacheSet("geo:" + query, [pos.lat, pos.lon])
    return L.latLng(pos.lat, pos.lon)
}

const _routeMemory = new Map()
/**
 * Road route between two points, cached in memory and localStorage (coordinates rounded to 5 decimals).
 * @returns {Promise<?L.LatLng[]>} null on failure
 */
function route(from, to) {
    const key = `route:${from.lat.toFixed(5)},${from.lng.toFixed(5)}|${to.lat.toFixed(5)},${to.lng.toFixed(5)}`
    if (_routeMemory.has(key)) return _routeMemory.get(key)
    const promise = (async () => {
        let coords = cacheGet(key)
        if (!coords) {
            const url = new URL("https://api.mapy.com/v1/routing/route")
            url.searchParams.set("start", `${from.lng},${from.lat}`)
            url.searchParams.set("end", `${to.lng},${to.lat}`)
            url.searchParams.set("routeType", "car_fast")
            url.searchParams.set("format", "geojson")
            url.searchParams.set("apikey", MAPY_TOKEN)
            try {
                const res = await fetch(url)
                const data = await res.json()
                if (!res.ok || !data.geometry) throw new Error("routing failed " + res.status)
                coords = data.geometry.geometry?.coordinates || data.geometry.coordinates
                coords = coords.map(([lon, lat]) => [+lat.toFixed(5), +lon.toFixed(5)])
                cacheSet(key, coords)
            } catch (e) {
                console.error("Routing error", e)
                _routeMemory.delete(key) // allow retry later
                return null
            }
        }
        return coords.map(c => L.latLng(c))
    })()
    _routeMemory.set(key, promise)
    return promise
}

/** Great-circle (orthodrome) points between a and b. */
function greatCircle(a, b, n = 64) {
    const rad = Math.PI / 180
    const [φ1, λ1, φ2, λ2] = [a.lat * rad, a.lng * rad, b.lat * rad, b.lng * rad]
    const d = 2 * Math.asin(Math.sqrt(Math.sin((φ2 - φ1) / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin((λ2 - λ1) / 2) ** 2))
    if (!d) return [a, b]
    const out = []
    for (let i = 0; i <= n; i++) {
        const f = i / n
        const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d)
        const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2)
        const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2)
        const z = A * Math.sin(φ1) + B * Math.sin(φ2)
        out.push(L.latLng(Math.atan2(z, Math.hypot(x, y)) / rad, Math.atan2(y, x) / rad))
    }
    return out
}

/**
 * A curved "flight arc": quadratic Bézier in Web-Mercator space, bulging to the RIGHT of the travel
 * direction. A return flight (b → a) therefore automatically bulges to the other side.
 * @param {number} bend control-point offset relative to the segment length
 */
function bezierArc(a, b, bend = 0.25, n = 64) {
    const crs = L.CRS.EPSG3857
    const p = crs.latLngToPoint(a, 0), q = crs.latLngToPoint(b, 0)
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2
    const dx = q.x - p.x, dy = q.y - p.y
    // right-hand normal in screen coordinates (y grows downwards)
    const c = L.point(mx - dy * bend, my + dx * bend)
    const out = []
    for (let i = 0; i <= n; i++) {
        const t = i / n, u = 1 - t
        out.push(crs.pointToLatLng(L.point(u * u * p.x + 2 * u * t * c.x + t * t * q.x, u * u * p.y + 2 * u * t * c.y + t * t * q.y), 0))
    }
    return out
}

/** Reveal a polyline gradually over `ms` (by path length). Returns the layer immediately. */
function growPolyline(latlngs, style, ms) {
    const line = L.polyline([latlngs[0]], style)
    const cum = [0]
    for (let i = 1; i < latlngs.length; i++) cum.push(cum[i - 1] + latlngs[i - 1].distanceTo(latlngs[i]))
    const total = cum[cum.length - 1] || 1
    const t0 = performance.now()
    const tick = now => {
        if (!line._map && now - t0 > 50) return // removed meanwhile
        const f = Math.min(1, (now - t0) / ms)
        const k = cum.findIndex(c => c >= f * total)
        line.setLatLngs(f >= 1 || k < 0 ? latlngs : latlngs.slice(0, Math.max(k, 1) + 1))
        if (f < 1) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    return line
}

/**
 * Page scaffolding: map, slides, keyboard, counter, caption.
 *
 * Keys: → ↓ PageDown Space = next, ← ↑ PageUp = back, Home/End, digits 1–9 = jump to slide N
 * (simulates a jump from the grid), the URL hash keeps the position so reload lands in the middle.
 */
class Showcase {
    /**
     * @param {object} o
     * @param {string} o.title
     * @param {string} o.caption HTML, Czech, what to watch
     * @param {object[]} [o.stops]
     * @param {boolean} [o.fitAll] add a final overview slide
     * @param {object} [o.mapOptions]
     * @param {boolean} [o.keepScaledVectors] do not fix the line scaling during flyTo (= Leaflet default)
     * @param {(k:string) => void} [o.onKey] extra keys
     * @param {(i:number, prev:number, how:string) => void} o.onSlide how = next | prev | jump | load
     */
    constructor(o) {
        this.o = o
        document.title = o.title
        this.index = -1
        this._ui()
        this.map = L.map("map", { zoomSnap: 0.25, ...o.mapOptions })
        L.tileLayer(`https://api.mapy.com/v1/maptiles/basic/256/{z}/{x}/{y}?apikey=${MAPY_TOKEN}`, {
            maxZoom: 18, attribution: "© Seznam.cz, a.s.",
        }).addTo(this.map)
        if (!o.keepScaledVectors) {
            // During flyTo Leaflet only CSS-scales the vector layers (redraws them at moveend). Over 10+ zoom levels
            // a 4px line becomes a screen-filling blob → re-project the vectors on every animation frame.
            this.map.on("zoom", () => {
                if (this.map._animatingZoom) return // plain zoom animation (±1 level) is fine
                const renderers = new Set()
                this.map.eachLayer(l => l._renderer && renderers.add(l._renderer))
                renderers.forEach(r => r._reset())
            })
        }
        this.map.on("movestart", () => this.$state.textContent = "⏵ pohyb")
        this.map.on("moveend", () => this.$state.textContent = "")
        this.ready = this._load()
    }

    _ui() {
        document.body.insertAdjacentHTML("beforeend", `
            <div id="map"></div>
            <div class="sc-counter"><span class="sc-num"></span> <span class="sc-label"></span> <span class="sc-state"></span></div>
            <div class="sc-caption"><a href="index.html">← přehled</a> <b>${this.o.title}</b><div>${this.o.caption}</div>
                <small>← → listování · číslice = skok (jako z gridu) · reload drží pozici · H skrýt</small></div>`)
        this.$num = document.querySelector(".sc-num")
        this.$label = document.querySelector(".sc-label")
        this.$state = document.querySelector(".sc-state")
        this.$caption = document.querySelector(".sc-caption")
    }

    async _load() {
        this.$label.textContent = "načítám souřadnice…"
        const stops = this.o.stops || TRIP
        const points = await Promise.all(stops.map(s => s.gps ? L.latLng(s.gps) : geocode(s.query)))
        /** @type {{label:string, point:L.LatLng, from:?L.LatLng, via:?string, zoom:number, back?:boolean, fitAll?:boolean}[]} */
        this.slides = stops.map((s, i) => ({ ...s, point: points[i], from: i ? points[i - 1] : null, via: i ? s.via : null }))
        if (this.o.fitAll) {
            this.slides.push({ label: "Celá cesta (přehled)", fitAll: true, point: null, from: null, via: null, zoom: null })
        }
        // warm the route cache in the background so later slides are instant
        this.slides.forEach(s => s.via === "road" && route(s.from, s.point))

        addEventListener("keydown", e => this.key(e.key))
        addEventListener("message", e => e.data?.showcaseKey && this.key(e.data.showcaseKey))
        const start = Math.min(Math.max(parseInt(location.hash.slice(1)) || 1, 1), this.slides.length) - 1
        this.go(start, "load")
    }

    key(k) {
        if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(k)) this.go(this.index + 1, "next")
        else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(k)) this.go(this.index - 1, "prev")
        else if (k === "Home") this.go(0, "jump")
        else if (k === "End") this.go(this.slides.length - 1, "jump")
        else if (/^[1-9]$/.test(k)) this.go(+k - 1, "jump")
        else if (k === "h" || k === "H") this.$caption.hidden = !this.$caption.hidden
        else this.o.onKey?.(k)
    }

    go(i, how) {
        if (i < 0 || i >= this.slides.length || i === this.index) return
        const prev = this.index
        this.index = i
        const s = this.slides[i]
        this.$num.textContent = `${i + 1} / ${this.slides.length}`
        this.$label.textContent = `${s.via ? VIA_ICON[s.via] + " " : ""}${s.label}`
        history.replaceState(null, "", "#" + (i + 1))
        this.o.onSlide(i, prev, how)
    }

    /** Points of all stops (for fit-all). */
    allPoints() {
        return this.slides.filter(s => s.point).map(s => s.point)
    }

    /** Camera without animation – for reload and jumps (from the grid), where flying across the world only delays. */
    snapFit(i) {
        const s = this.slides[i]
        if (s.fitAll) this.map.fitBounds(L.latLngBounds(this.allPoints()), PADDING)
        else if (s.from) this.map.fitBounds(L.latLngBounds([s.from, s.point]), { ...PADDING, maxZoom: Math.max(s.zoom, 15) })
        else this.map.setView(s.point, s.zoom)
    }

    /** Camera: fly so that the previous and the current stop (and the road between them) fit in. */
    async flyFit(i, opts = {}) {
        const s = this.slides[i]
        const pad = PADDING
        if (s.fitAll) {
            return this.map.flyToBounds(L.latLngBounds(this.allPoints()), { ...pad, ...opts })
        }
        if (!s.from) {
            return this.map.flyTo(s.point, s.zoom, opts)
        }
        const pts = [s.from, s.point]
        const bounds = L.latLngBounds(pts)
        if (s.via === "road") {
            // the road may bulge out of the from–to box; use it if it's already cached (no waiting)
            const r = await Promise.race([route(s.from, s.point), new Promise(r => setTimeout(r, 150))])
            r && bounds.extend(L.latLngBounds(r))
        }
        if (this.index !== i) return
        this.map.flyToBounds(bounds, { ...pad, maxZoom: opts.maxZoom ?? Math.max(s.zoom, 15), ...opts })
    }
}

/**
 * Model A – "the map is a function of the position": layers for segments 1..i (and markers 0..i) are
 * diffed against what is on the map. Back removes the last segment, jump/reload show the right state.
 */
class SegmentSync {
    /**
     * @param {Showcase} sc
     * @param {(slide, i) => Promise<?L.Layer>|?L.Layer} makeLayer
     */
    constructor(sc, makeLayer) {
        this.sc = sc
        this.makeLayer = makeLayer
        /** @type {Map<number, L.Layer|Promise>} */
        this.segments = new Map()
        this.markers = new Map()
        this.group = L.layerGroup().addTo(sc.map)
    }

    sync(i) {
        const want = new Set()
        for (let k = 0; k <= i; k++) if (this.sc.slides[k].point) want.add(k)
        // remove
        for (const [k, layer] of this.segments) if (!want.has(k)) { this.group.removeLayer(layer); this.segments.delete(k) }
        for (const [k, m] of this.markers) if (!want.has(k)) { this.group.removeLayer(m); this.markers.delete(k) }
        // add
        for (const k of want) {
            const s = this.sc.slides[k]
            if (!this.markers.has(k)) this.markers.set(k, L.circleMarker(s.point, { radius: 5, color: "#c00", fillOpacity: 1 }).bindTooltip(s.label).addTo(this.group))
            if (s.via && !this.segments.has(k)) {
                const placeholder = L.layerGroup()
                this.segments.set(k, placeholder)
                Promise.resolve(this.makeLayer(s, k)).then(layer => {
                    // still wanted? (the user may have gone back while the route was loading)
                    if (layer && this.segments.get(k) === placeholder) {
                        this.segments.set(k, layer)
                        this.group.addLayer(layer)
                    }
                })
            }
        }
    }

    reset() {
        this.group.clearLayers()
        this.segments.clear()
        this.markers.clear()
    }
}

/** Default segment look used by pages 2–4: today's colours (road = blue route, flight = plain line). */
async function todaySegment(s) {
    if (s.via === "road") {
        const r = await route(s.from, s.point)
        return L.polyline(r || [s.from, s.point], STYLE_ROAD)
    }
    return L.polyline([s.from, s.point], STYLE_LINE_TODAY)
}
