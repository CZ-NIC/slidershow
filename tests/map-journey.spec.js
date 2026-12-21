const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/map-journey.html")
// frame indices of the fixture
const [PRAGUE, MUNICH, LISBON, SAL, BRISA, ORQUIDEA, OVERVIEW, END] = [1, 2, 3, 4, 5, 6, 7, 8]
const PLACES = {
    prague: [50.0875, 14.4214], munich: [48.1374, 11.5755], lisbon: [38.7223, -9.1393], sal: [16.7388, -22.95113],
    brisa: [16.60076, -22.90349], orquidea: [16.5973626, -22.9026675],
}
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64")

/**
 * The map services are mocked, the tests never touch the network: tiles are blank, Munich is geocoded,
 * a road route is a bent line through a point between the ends. Returns the routing requests.
 */
async function mockMapy(page, failRouting = false) {
    const routing = []
    await page.route("https://api.mapy.com/v1/maptiles/**", route => route.fulfill({ body: PNG, contentType: "image/png" }))
    await page.route("https://api.mapy.com/v1/geocode**", route => route.fulfill({
        json: { items: [{ position: { lat: PLACES.munich[0], lon: PLACES.munich[1] } }] },
    }))
    await page.route("https://api.mapy.com/v1/routing/**", route => {
        const url = new URL(route.request().url())
        routing.push(url.searchParams.get("routeType"))
        if (failRouting) {
            return route.fulfill({ status: 500, json: { detail: [{ msg: "down" }] } })
        }
        const [s, e] = ["start", "end"].map(k => url.searchParams.get(k).split(",").map(Number))
        const middle = [(s[0] + e[0]) / 2 + .3, (s[1] + e[1]) / 2]
        return route.fulfill({ json: { geometry: { type: "Feature", geometry: { type: "LineString", coordinates: [s, middle, e] } } } })
    })
    return routing
}

async function open(page, index, failRouting = false) {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    const routing = await mockMapy(page, failRouting)
    await page.goto(FIXTURE)
    await page.locator("#start").click()
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index !== undefined)).toBe(true)
    await page.evaluate(() => playback.play_pause(false))
    await go(page, index)
    return { errors, routing }
}

/** Go to a frame like a jump from the grid and wait for the map to settle. */
async function go(page, index) {
    await page.evaluate(i => playback.goToFrame(i), index)
    await settle(page, index)
}

/** Step with the arrow key and wait for the map to settle. */
async function step(page, key, index) {
    await page.keyboard.press(key)
    await settle(page, index)
}

async function settle(page, index) {
    await expect.poll(() => page.evaluate(() => playback.frame.index)).toBe(index)
    await page.evaluate(async () => {
        await playback.map.finished
        await Promise.all([...MapWidget.routes.values()])
        await new Promise(r => setTimeout(r, 50))
    })
}

/** What the fullscreen map shows: zoom, which places are in view, the lines drawn (dashed or not, their points). */
function view(page) {
    return page.evaluate(places => {
        const map = playback.map.map
        const bounds = map.getBounds()
        const visible = Object.keys(places).filter(name => bounds.contains(places[name]))
        const lines = []
        const markers = []
        playback.map.drawing.eachLayer(group => group.eachLayer(layer => {
            if (layer instanceof L.Marker) {
                markers.push(layer.getLatLng())
            } else {
                lines.push({ dashed: Boolean(layer.options.dashArray), points: layer.getLatLngs().length })
            }
        }))
        const center = map.getCenter()
        return { zoom: map.getZoom(), visible, lines, markers: markers.length, center: [center.lat, center.lng] }
    }, PLACES)
}

test("stepping forward draws the journey: a road, then flight arcs, each segment in view up to the zoom cap", async ({ page }) => {
    const { errors, routing } = await open(page, PRAGUE)
    let v = await view(page)
    expect(v.zoom).toBe(6) // a single place: the cap is the zoom
    expect(v.lines).toEqual([])
    expect(v.markers).toBe(1)

    await step(page, "ArrowRight", MUNICH) // geocoded, by car
    v = await view(page)
    expect(routing).toEqual(["car_fast"])
    expect(v.lines).toEqual([{ dashed: false, points: 3 }]) // the routed road
    expect(v.visible).toEqual(expect.arrayContaining(["prague", "munich"]))
    expect(v.zoom).toBeLessThanOrEqual(6)
    expect(v.markers).toBe(2)

    await step(page, "ArrowRight", LISBON) // a flight: a dashed arc, no routing
    v = await view(page)
    expect(routing).toEqual(["car_fast"])
    expect(v.lines).toEqual([{ dashed: false, points: 3 }, { dashed: true, points: 65 }])
    expect(v.visible).toEqual(expect.arrayContaining(["munich", "lisbon"]))
    expect(errors).toEqual([])
})

test("sli-map-zoom caps the fitted zoom, with sli-map-camera=target it is the exact zoom", async ({ page }) => {
    const { errors } = await open(page, LISBON)
    await step(page, "ArrowRight", SAL) // camera=target: Sal only, at exactly 11 despite the long flight
    let v = await view(page)
    expect(v.zoom).toBe(11)
    expect(v.center[0]).toBeCloseTo(PLACES.sal[0], 2)
    expect(v.center[1]).toBeCloseTo(PLACES.sal[1], 2)
    expect(v.visible).not.toContain("lisbon")

    await step(page, "ArrowRight", BRISA) // segment of 16 km: fitted, below its cap 14
    v = await view(page)
    expect(v.visible).toEqual(expect.arrayContaining(["sal", "brisa"]))
    expect(v.zoom).toBeLessThan(14)

    await step(page, "ArrowRight", ORQUIDEA) // segment of 400 m would zoom to the street – the cap 12 stops it
    v = await view(page)
    expect(v.zoom).toBe(12)
    expect(v.lines.at(-1)).toEqual({ dashed: false, points: 2 }) // via=line: a straight line
    expect(errors).toEqual([])
})

test("the map is drawn from the position: going back removes the segment, a jump or reload draws all before", async ({ page }) => {
    const { errors } = await open(page, ORQUIDEA) // a jump into the middle of the journey
    let v = await view(page)
    // prague→munich road, two flights, sal→brisa road (via=car inherited), brisa→orquidea line
    expect(v.lines.map(l => l.dashed)).toEqual([false, true, true, false, false])
    expect(v.markers).toBe(6)

    await step(page, "ArrowLeft", BRISA)
    v = await view(page)
    expect(v.lines).toHaveLength(4)
    expect(v.markers).toBe(5)

    await step(page, "ArrowLeft", SAL)
    await step(page, "ArrowLeft", LISBON)
    v = await view(page)
    expect(v.lines.map(l => l.dashed)).toEqual([false, true])

    await page.goto("about:blank") // a reload in the middle of the journey (the hash keeps the position)
    await page.goto(`${FIXTURE}#${LISBON + 1}?start`)
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index)).toBe(LISBON)
    await settle(page, LISBON)
    v = await view(page)
    expect(v.lines.map(l => l.dashed)).toEqual([false, true])
    expect(errors).toEqual([])
})

test("an empty <article-map> shows the whole journey drawn so far", async ({ page }) => {
    const { errors } = await open(page, OVERVIEW)
    const v = await view(page)
    expect(v.visible.sort()).toEqual(Object.keys(PLACES).sort())
    expect(v.lines).toHaveLength(5)
    expect(v.zoom).toBeLessThanOrEqual(6)

    await step(page, "ArrowRight", END) // leaving the journey keeps nothing over the next frames
    expect(errors).toEqual([])
})

test("sli-map-camera=trip shows the whole group from the start and stands still, drawn shows only what is drawn", async ({ page }) => {
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () =>
        document.getElementById("prague").setAttribute("sli-map-camera", "trip")))
    const { errors } = await open(page, PRAGUE)
    const first = await view(page)
    expect(first.visible.sort()).toEqual(Object.keys(PLACES).sort()) // the future places too
    await step(page, "ArrowRight", MUNICH)
    const second = await view(page)
    expect(second.zoom).toBe(first.zoom)
    expect(second.center[0]).toBeCloseTo(first.center[0], 4)
    expect(second.center[1]).toBeCloseTo(first.center[1], 4)

    await page.evaluate(() => { prop_write($("#prague"), "map-camera", "drawn") })
    await step(page, "ArrowRight", LISBON)
    const drawn = await view(page)
    expect(drawn.visible).toEqual(expect.arrayContaining(["prague", "munich", "lisbon"]))
    expect(drawn.visible).not.toContain("sal")
    expect(errors).toEqual([])
})

test("stepping forward flies and grows the new line meanwhile, sli-map-animate=false jumps", async ({ page }) => {
    const { errors } = await open(page, MUNICH)
    await page.keyboard.press("ArrowRight")
    await expect.poll(() => page.evaluate(() => playback.frame.index)).toBe(LISBON)
    // mid-flight: the arc is only partly drawn and the camera is still on its way
    await page.waitForTimeout(800)
    const mid = await view(page)
    expect(mid.lines[1].points).toBeGreaterThan(1)
    expect(mid.lines[1].points).toBeLessThan(65)
    await settle(page, LISBON)
    expect((await view(page)).lines[1].points).toBe(65)

    await page.evaluate(() => { prop_write($("#prague"), "map-animate", false) })
    await page.keyboard.press("ArrowRight")
    await expect.poll(() => page.evaluate(() => playback.frame.index)).toBe(SAL)
    await page.waitForTimeout(100)
    const jumped = await view(page)
    expect(jumped.zoom).toBe(11) // there at once
    expect(jumped.lines.at(-1).points).toBe(65) // drawn whole
    expect(errors).toEqual([])
})

test("a failed routing still connects the places with a straight line", async ({ page }) => {
    const { errors } = await open(page, MUNICH, true)
    const v = await view(page)
    expect(v.lines).toEqual([{ dashed: false, points: 2 }])
    expect(errors).toEqual([])
})
