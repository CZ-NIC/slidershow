let MAP_USE_CACHE = true

class Place {
    static from_coordinates(latitude = null, longitude = null) {
        const p = new Place(null)
        p.coordinates = { lon: longitude, lat: latitude }
        return p
    }

    /**
     *
     * @param {?String} name Place name. If null, consider using Place.from_coordinates factory instead.
     */
    constructor(name = null) {
        this.name = name
        this.coordinates = {}

        if (!MAP_USE_CACHE || !this.name) return

        const itemName = "sli:place:" + this.name
        let cache = {}

        try {
            cache = JSON.parse(localStorage.getItem(itemName)) || {}
        } catch (e) {
            console.warn("Something wrong with the map cache", e)
        }

        const { lon, lat } = cache.coordinates ?? {}
        if (lon && lat) {
            this.coordinates = cache.coordinates
        } else if (Object.keys(cache).length) { // an empty cache just means not geocoded yet
            console.warn("Cache error for", this.name, cache)
            localStorage.removeItem(itemName)
        }
    }

    /** @returns {boolean} The coordinates are known (given or already geocoded). */
    known() {
        return Boolean(this.coordinates && Object.keys(this.coordinates).length)
    }

    /**
     * return true if coordinates already exist
     * */
    assure_coord() {
        if (this.known()) {
            return true
        }

        const query = encodeURIComponent(this.name)
        const url = `https://api.mapy.com/v1/geocode?query=${query}&apikey=${MAPY_TOKEN}`

        return fetch(url)
            .then(res => res.json())
            .then(data => {
                if (!data || !data.items || data.items.length < 1) {
                    console.warn("Coordinates error", this.name, data)
                    return
                }

                this.coordinates = data.items[0].position
                this.cache_self()
            })
            .catch(e => console.warn("Geocoding failed", this.name, e))
    }

    /**
     * Return coordinates as plain object [lat, lon]
     * @returns {L.LatLng}
     */
    coord() {
        if (!this.coordinates || !Object.keys(this.coordinates).length) {
            console.warn("Unknown coordinates of", this.name)
            return L.latLng(0, 0)
        }
        return L.latLng(this.coordinates.lat, this.coordinates.lon)
    }

    // XX route to another place
    // compute_distance(place) {
    //     if (this.distances[place.name]) { // we already have this distance
    //         return true;
    //     }
    //     return (new SMap.Route([this.coord(), place.coord()], (route) => {
    //         const [time, len] = [route._results.time, route._results.length]
    //         console.log(`${this.name} -> ${place.name}: ${len} m, ${time} s`)
    //         if (time && len) {
    //             Place._show_route_on_map(route) // XX looks amazing but slows down, might make it togglable in UI
    //             this.distances[place.name] = { "time": time, "length": len }
    //             this.cache_self()
    //         }
    //     })).getPromise()
    // }

    // static _show_route_on_map(route) {
    //     var coords = route.getResults().geometry
    //     // m.setCenterZoom(...m.computeCenterZoom(coords))
    //     var g = new SMap.Geometry(SMap.GEOMETRY_POLYLINE, null, coords)
    //     geometry_layer.clear()
    //     geometry_layer.addGeometry(g)
    // }

    cache_self() {
        if (this.name) {
            localStorage.setItem("sli:place:" + this.name, JSON.stringify(this))
        }
    }
}