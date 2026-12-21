/** How long the camera flies from one place to the next, in seconds. The new part of the line grows meanwhile. */
const MAP_FLIGHT_S = 2.5

/** `sli-map-via` → the mapy.com routing `routeType`. The other values (none, line, flight) need no routing. */
const MAP_ROUTE_TYPES = { car: "car_fast", foot: "foot_fast", hiking: "foot_hiking", bike: "bike_road", mtb: "bike_mountain" }

const MAP_ROUTE_STYLE = { color: "#007bff", weight: 4 }
const MAP_LINE_STYLE = { color: "#007bff", weight: 3 }
const MAP_FLIGHT_STYLE = { color: "#007bff", weight: 3, dashArray: "8 8" }

/**
 * One frame of a journey: its own places and how we got to them.
 * @typedef {Object} MapStop
 * @property {Place[]} places Own places of the frame (`sli-places`, `sli-gps`), possibly none.
 * @property {string} via `sli-map-via` of the frame: how the line leads to its places.
 * @property {boolean} markers `sli-map-markers` of the frame.
 */

/**
 * What the map should show: the whole group (the outermost frame and the frames nested in it = one journey)
 * and where in it we are. The map is a function of this – going back, a jump from the grid or a reload
 * draw the very same picture as stepping forward did.
 * @typedef {Object} MapJourney
 * @property {MapStop[]} stops The frames of the group, in order.
 * @property {number} at Index of the current frame in `stops`.
 * @property {string} camera `sli-map-camera`: segment | trip | drawn | target
 * @property {number} zoom `sli-map-zoom`: the maximum zoom (with `target`, the exact zoom).
 * @property {boolean} animate `sli-map-animate`: fly (true) or jump (false).
 * @property {"forward"|"back"|"jump"} move How we came: a step forward (the new line grows during the flight),
 *  a step back (fly only) or a jump (grid, reload, resize: no animation).
 */

/**
 * A segment of the journey: a line between two consecutive places.
 * @typedef {Object} MapSegment
 * @property {string} key Identifies the drawn layer, so that what is already on the map stays.
 * @property {L.LatLng} from
 * @property {L.LatLng} to
 * @property {string} via
 * @property {boolean} fresh Leads to the current frame's place.
 */

class MapWidget {
    /**
     * @type {L.Map}
     */
    map

    /** @type {L.LayerGroup} Every line and marker. */
    drawing

    /** Road routes by `routeType|from|to`, shared by both maps. Promise of the points, null when routing failed.
     * @type {Map<string, Promise<?L.LatLng[]>>} */
    static routes = new Map()
    /** The resolved `routes` (to fit the camera on the road without waiting). @type {Map<string, ?L.LatLng[]>} */
    static routes_done = new Map()

    /**
     *
     * @param {JQuery} $map
     * @param {Playback} playback
     */
    constructor($map, playback) {

        /** Save API calls */
        this._started = false
        this.$map = $map
        this.playback = playback

        /** @type {?Promise} Whether the camera has arrived. */
        this.finished = null

        /** @type {Map<string, L.LayerGroup>} What is drawn, by `MapSegment.key` / marker key. */
        this._layers = new Map()

        /** Bumped by every engage – a late route or geocoding answer of a frame we have already left is dropped. */
        this._gen = 0

        /** @type {number} performance.now() when the current flight lands. */
        this._landing = 0

        /** @type {Boolean} Whether the map has shown anything yet (only then there is something to fly from). */
        this.used = false

        /** Display suppressed by the user */
        this.blocked = false

        /** @type {?Function} postponed engage due to the blockage */
        this.postponed = null
    }

    _ensureStarted() {
        if (!this._started) {
            this.map_start()
        }
    }

    /**
     *
     * @returns MapWidget
     */
    map_start() {
        if (!MAP_ENABLE) {
            return this
        }
        this._started = true
        this.$map.show(0)

        const center = L.latLng(50.12655, 14.41790)
        // Whole zoom levels only: a fractional zoom scales the tiles, which leaves hairline seams between them.
        const map = this.map = L.map(this.$map[0]).setView(center, 13)

        L.tileLayer(`https://api.mapy.com/v1/maptiles/basic/256/{z}/{x}/{y}?apikey=${MAPY_TOKEN}`, {
            maxZoom: 18,
            attribution: '© Seznam.cz, a.s.'
        }).addTo(map)

        this.drawing = L.layerGroup().addTo(map)

        // During a flight Leaflet only CSS-scales the lines and redraws them when it lands. Across many zoom levels
        // a 4 px line became a screen-filling blob → re-project them on every frame of the flight.
        map.on("zoom", () => {
            if (/** @type {*} */ (map)._animatingZoom) {
                return // a plain zoom animation (±1 level) is fine
            }
            const renderers = new Set()
            map.eachLayer(layer => /** @type {*} */ (layer)._renderer && renderers.add(/** @type {*} */ (layer)._renderer))
            renderers.forEach(renderer => renderer._reset())
        })
        return this
    }

    /**
     * The map is displayed either at the background at the fixed position
     *  (and you cannot interact with by controls like mouse, the frame above takes the control)
     * or in a place of a frame you give here.
     * @param {Frame|null} frame Frame or null (fixed, non interactive position)
     */
    adapt(frame = null) {
        this._ensureStarted()

        let $frame
        if (frame) {
            if (frame.parent) {
                if (this.$map.parent().data("frame") === frame.parent) {
                    return
                } else {
                    $frame = frame.parent.$frame
                }
            } else {
                $frame = frame.$frame
            }
        }

        if ($frame) {
            this.$map.prependTo($frame)

        } else {
            // this.$map.prependTo($("#map-wrapper")) // XX not used in the moment, fullscreen background -> map_hud used instead
            this.$map.prependTo($("body")) // XX not used in the moment, fullscreen background
        }
    }

    toggle(force = false) {
        this._ensureStarted()
        this.$map.toggle()
        this.blocked = force && this.$map.is(":hidden")
        if (force && !this.blocked && this.postponed) {
            this.postponed()
        }
    }
    hide() {
        this.$map.hide()
    }
    destroy() {
        this.map?.remove()
        this.$map.remove()
    }

    /**
     * Show the journey at the given position (if not blocked by the user action).
     * @param {MapJourney} journey
     */
    async engage(journey) {
        if (!MAP_ENABLE) {
            return
        }
        this._ensureStarted()
        this.postponed = () => this._engage(journey)
        if (!this.blocked) {
            this.$map.show(0)
            this.postponed()
        }
    }

    /**
     * @param {MapJourney} journey
     */
    async _engage(journey) {
        this.postponed = null
        const gen = ++this._gen
        const { stops, at, camera, animate, move } = journey
        const zoom = Number(journey.zoom)
        /** @type {Function} */
        let resolve_finished = () => { }
        this.finished = new Promise(resolve => resolve_finished = resolve)

        // resolve the places – the future ones only when the camera wants to see the whole trip
        const needed = camera === "trip" ? stops : stops.slice(0, at + 1)
        await Promise.all(needed.flatMap(stop => stop.places.map(place => place.assure_coord())))
        if (gen !== this._gen) {
            return resolve_finished()
        }

        const { segments, markers, before } = MapWidget._plan(stops, at)
        const current = MapWidget._points(stops[at])
        const fly = Boolean(animate) && this.used && move !== "jump"
        const grow = fly && move === "forward"
        this._landing = grow ? performance.now() + MAP_FLIGHT_S * 1000 : 0
        this._draw(segments, markers, grow, gen)

        // the camera
        this.map.invalidateSize({ pan: false }) // the map might have just moved into another frame
        /** @type {L.LatLng[]} */
        let view
        if (!current.length) { // an empty <article-map>: overview of the journey so far
            view = this._shape(segments, markers, stops, at)
        } else if (camera === "target") {
            view = current
        } else if (camera === "trip") {
            view = stops.flatMap(MapWidget._points)
        } else if (camera === "drawn") {
            view = this._shape(segments, markers, stops, at)
        } else { // segment: the previous place and the new one, including the road between them if already known
            const fresh = segments.filter(s => s.fresh)
            await Promise.race([
                Promise.all(fresh.map(s => this._route_of(s))),
                new Promise(resolve => setTimeout(resolve, 300)),
            ])
            if (gen !== this._gen) {
                return resolve_finished()
            }
            view = [...(before ? [before] : []), ...current, ...fresh.flatMap(s => this._known_shape(s))]
        }

        if (!view.length) { // nothing to look at (an empty map without anything drawn before)
            return resolve_finished()
        }
        const options = /** @type {L.FitBoundsOptions} */ ({ padding: L.point(this._padding(), this._padding()), maxZoom: zoom })
        if (camera === "target" && current.length) {
            const center = L.latLngBounds(view).getCenter()
            if (fly) {
                this.map.once("moveend", () => resolve_finished())
                this.map.flyTo(center, zoom, { duration: MAP_FLIGHT_S })
            } else {
                this.map.setView(center, zoom, { animate: false })
            }
        } else if (fly) {
            this.map.once("moveend", () => resolve_finished())
            this.map.flyToBounds(L.latLngBounds(view), { ...options, duration: MAP_FLIGHT_S })
        } else {
            this.map.fitBounds(L.latLngBounds(view), { ...options, animate: false })
        }
        if (fly) { // in case the flight never lands (ex: nothing to move), do not hold the auto-forward back
            setTimeout(resolve_finished, MAP_FLIGHT_S * 1000 + 1000)
        } else {
            resolve_finished()
        }
        this.used = true
    }

    /**
     * Lines and markers of the journey from its start up to the stop `at`.
     * @param {MapStop[]} stops
     * @param {number} at
     * @returns {{segments: MapSegment[], markers: {key: string, point: L.LatLng, name: ?string}[], before: ?L.LatLng}}
     *  `before` is the last place before the stop `at`.
     */
    static _plan(stops, at) {
        /** @type {MapSegment[]} */
        const segments = []
        const markers = []
        /** @type {?L.LatLng} */
        let previous = null
        let before = null
        stops.slice(0, at + 1).forEach((stop, j) => {
            if (j === at) {
                before = previous
            }
            stop.places.filter(place => place.known()).forEach((place, p) => {
                const point = place.coord()
                if (previous && stop.via && stop.via !== "none") {
                    const key = `${j}:${p}:${stop.via}:${previous.lat},${previous.lng}>${point.lat},${point.lng}`
                    segments.push({ key, from: previous, to: point, via: stop.via, fresh: j === at })
                }
                if (stop.markers) {
                    markers.push({ key: `marker:${point.lat},${point.lng}`, point, name: place.name })
                }
                previous = point
            })
        })
        return { segments, markers, before }
    }

    /**
     * @param {MapStop} stop
     * @returns {L.LatLng[]}
     */
    static _points(stop) {
        return stop.places.filter(place => place.known()).map(place => place.coord())
    }

    /**
     * Everything drawn so far: the places and the lines' shapes (a flight's arc, a road already routed).
     * @param {MapSegment[]} segments
     * @param {{point: L.LatLng}[]} markers
     * @param {MapStop[]} stops
     * @param {number} at
     * @returns {L.LatLng[]}
     */
    _shape(segments, markers, stops, at) {
        return [...stops.slice(0, at + 1).flatMap(MapWidget._points), ...segments.flatMap(s => this._known_shape(s))]
    }

    /**
     * Points of a segment's line that are known right now (a road not yet routed: just its ends).
     * @param {MapSegment} segment
     * @returns {L.LatLng[]}
     */
    _known_shape(segment) {
        if (segment.via === "flight") {
            return MapWidget._arc(segment.from, segment.to)
        }
        if (MAP_ROUTE_TYPES[segment.via]) {
            return MapWidget.routes_done.get(MapWidget._route_key(segment)) || [segment.from, segment.to]
        }
        return [segment.from, segment.to]
    }

    /** @returns {number} Pixels kept free around the fitted places. */
    _padding() {
        const size = this.map.getSize()
        return Math.round(Math.min(50, Math.min(size.x, size.y) * .1))
    }

    /**
     * Make the map show exactly these lines and markers: keep what is already drawn, remove the rest, add the missing.
     * @param {MapSegment[]} segments
     * @param {{key: string, point: L.LatLng, name: ?string}[]} markers
     * @param {boolean} grow The current frame's new lines grow during the flight.
     * @param {number} gen
     */
    _draw(segments, markers, grow, gen) {
        const wanted = new Set([...segments.map(s => s.key), ...markers.map(m => m.key)])
        for (const [key, layer] of this._layers) {
            if (!wanted.has(key)) {
                this.drawing.removeLayer(layer)
                this._layers.delete(key)
            }
        }
        markers.filter(m => !this._layers.has(m.key)).forEach(m => {
            const marker = L.marker(m.point)
            if (m.name) {
                marker.bindPopup(m.name)
            }
            this._add(m.key).addLayer(marker)
        })
        segments.filter(s => !this._layers.has(s.key)).forEach(segment => {
            const group = this._add(segment.key)
            const put = (/** @type {L.LatLng[]} */ points, /** @type {L.PolylineOptions} */ style) => {
                if (this._layers.get(segment.key) !== group) {
                    return // gone meanwhile (the presenter went back)
                }
                const remaining = this._landing - performance.now()
                group.addLayer(grow && segment.fresh && gen === this._gen && remaining > 0
                    ? MapWidget._growing(points, style, Math.max(remaining, 300))
                    : L.polyline(points, style))
            }
            if (segment.via === "flight") {
                put(MapWidget._arc(segment.from, segment.to), MAP_FLIGHT_STYLE)
            } else if (MAP_ROUTE_TYPES[segment.via]) {
                this._route_of(segment).then(points => points
                    ? put(points, MAP_ROUTE_STYLE)
                    : put([segment.from, segment.to], MAP_LINE_STYLE)) // routing failed: at least a straight line
            } else { // line
                put([segment.from, segment.to], MAP_LINE_STYLE)
            }
        })
    }

    /** @param {string} key @returns {L.LayerGroup} */
    _add(key) {
        const group = L.layerGroup()
        this._layers.set(key, group)
        this.drawing.addLayer(group)
        return group
    }

    /** @param {MapSegment} segment */
    static _route_key(segment) {
        const ll = (/** @type {L.LatLng} */ p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`
        return `${MAP_ROUTE_TYPES[segment.via]}|${ll(segment.from)}|${ll(segment.to)}`
    }

    /**
     * The road between the segment's ends, asked once (cached in memory and in the localStorage).
     * @param {MapSegment} segment
     * @returns {Promise<?L.LatLng[]>} null when the routing failed
     */
    _route_of(segment) {
        if (!MAP_ROUTE_TYPES[segment.via]) {
            return Promise.resolve(null)
        }
        const key = MapWidget._route_key(segment)
        const known = MapWidget.routes.get(key)
        if (known) {
            return known
        }
        const storage_key = "sli:route:" + key
        const done = (/** @type {?number[][]} */ coords) => {
            const points = coords && coords.map(c => L.latLng(c[0], c[1]))
            MapWidget.routes_done.set(key, points)
            return points
        }
        const promise = (async () => {
            if (MAP_USE_CACHE) {
                try {
                    const cached = JSON.parse(localStorage.getItem(storage_key))
                    if (cached?.length) {
                        return done(cached)
                    }
                } catch (e) { /* localStorage unavailable – route again */ }
            }
            const { from, to } = segment
            const url = new URL('https://api.mapy.com/v1/routing/route')
            url.searchParams.set('start', `${from.lng},${from.lat}`)
            url.searchParams.set('end', `${to.lng},${to.lat}`)
            url.searchParams.set('routeType', MAP_ROUTE_TYPES[segment.via])
            url.searchParams.set('format', 'geojson')
            url.searchParams.set('apikey', MAPY_TOKEN)
            try {
                const res = await fetch(url.toString())
                const data = await res.json()
                if (!res.ok) {
                    if (data?.detail?.length) {
                        this.playback.hud.info(`Routing API error<br>${data.detail[0].msg}`)
                    }
                    throw new Error("Routing API error")
                }
                /** @type {number[][]} [lon, lat] pairs */
                const lonlat = data?.geometry?.geometry?.coordinates || data?.geometry?.coordinates
                if (!lonlat?.length) {
                    throw new Error("Routing API returned no geometry")
                }
                const coords = lonlat.map(([lon, lat]) => [+lat.toFixed(5), +lon.toFixed(5)])
                if (MAP_USE_CACHE) {
                    try {
                        localStorage.setItem(storage_key, JSON.stringify(coords))
                    } catch (e) { /* full – the route stays in memory only */ }
                }
                return done(coords)
            } catch (e) {
                console.error("Routing error", e)
                MapWidget.routes.delete(key) // try again next time
                return done(null)
            }
        })()
        MapWidget.routes.set(key, promise)
        return promise
    }

    /**
     * A flight's arc: a quadratic Bézier curve (in the map's projection) bulging to the right of the direction
     * of travel – so the flight back bulges to the other side by itself.
     * @param {L.LatLng} a
     * @param {L.LatLng} b
     * @param {number} bend Offset of the control point relative to the distance.
     * @param {number} n Number of the pieces.
     * @returns {L.LatLng[]}
     */
    static _arc(a, b, bend = .2, n = 64) {
        const crs = L.CRS.EPSG3857
        const p = crs.latLngToPoint(a, 0), q = crs.latLngToPoint(b, 0)
        const [dx, dy] = [q.x - p.x, q.y - p.y]
        const c = L.point((p.x + q.x) / 2 - dy * bend, (p.y + q.y) / 2 + dx * bend) // right-hand normal (y grows down)
        const out = []
        for (let i = 0; i <= n; i++) {
            const t = i / n, u = 1 - t
            out.push(crs.pointToLatLng(L.point(u * u * p.x + 2 * u * t * c.x + t * t * q.x, u * u * p.y + 2 * u * t * c.y + t * t * q.y), 0))
        }
        return out
    }

    /**
     * A line that draws itself gradually (by its length) over `ms`.
     * @param {L.LatLng[]} points
     * @param {L.PolylineOptions} style
     * @param {number} ms
     * @returns {L.Polyline}
     */
    static _growing(points, style, ms) {
        const line = L.polyline(points.slice(0, 1), style)
        const lengths = [0]
        for (let i = 1; i < points.length; i++) {
            lengths.push(lengths[i - 1] + points[i - 1].distanceTo(points[i]))
        }
        const total = lengths[lengths.length - 1] || 1
        const start = performance.now()
        const tick = (/** @type {number} */ now) => {
            if (!/** @type {*} */ (line)._map && now - start > 50) {
                return // removed meanwhile
            }
            const f = Math.min(1, (now - start) / ms)
            const k = lengths.findIndex(length => length >= f * total)
            line.setLatLngs(f >= 1 || k < 0 ? points : points.slice(0, Math.max(k, 1) + 1))
            if (f < 1) {
                requestAnimationFrame(tick)
            }
        }
        requestAnimationFrame(tick)
        return line
    }
}
