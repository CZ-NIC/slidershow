// Grid of a big photo album without sli-thumb: the download queue, the "stuck" badge, the cursor following
// a held arrow key, and the downscaled tile copies (TileScaler).
const { test, expect } = require("./base")
const path = require("path")
const http = require("http")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/grid-long.html")
/** 40×20 JPEG, left half red, right half blue, EXIF orientation 6 (shown rotated: 20×40, red on top). */
const ROTATED_JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAUACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD4vooor+Uz/fw8h/aq/wCYD/29f+0a8hr179qr/mA/9vX/ALRryGv9/voS/wDKMWQf9zX/AKm4k/xD+l9/ykTnf/ct/wComHCiiiv6qP5rPryiiiv+Vc/6UDyH9qr/AJgP/b1/7RryGiiv9/voS/8AKMWQf9zX/qbiT/EP6X3/ACkTnf8A3Lf+omHCiiiv6qP5rP/Z"

/** grid-long.html with every photo turned into a not-yet-loaded original (`sli-src` only, no sli-thumb). */
async function openAlbum(page, src = "exif.jpeg", thumb = null) {
    await page.goto(FIXTURE)
    await page.waitForFunction(() => document.querySelectorAll("article").length === 120)
    await page.evaluate(([src, thumb]) => {
        $("article img").removeAttr("src").attr("sli-src", src)
        if (thumb) $("main").attr("sli-thumb", thumb)
    }, [src, thumb])
    await page.locator("#start").click()
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.operation?.switches?.some(h => h.enabled))).toBe(true)
    // let the playback's own read-ahead settle, so that the download slots are ours
    await page.waitForTimeout(300)
    await expect.poll(() => page.evaluate(() => playback.original_loader.active + playback.original_loader.queue.length)).toBe(0)
}

/** Occupy every original-download slot, so that everything else waits in the queue. */
const blockOriginals = page => page.evaluate(async () => {
    const sem = playback.original_loader
    window.__releases = await Promise.all([...Array(sem.limit)].map(() => sem.acquire(() => -1e9)))
})
const unblockOriginals = page => page.evaluate(() => window.__releases.forEach(r => r()))

test("a tile waiting for a download slot is never flagged as stuck; its clock starts with the slot", async ({ page }) => {
    await openAlbum(page)
    await blockOriginals(page)
    await page.evaluate(() => playback.hud.toggle_grid())
    await expect.poll(() => page.evaluate(() => playback.hud._grid_pending_since.size)).toBeGreaterThan(3)

    const queued = await page.evaluate(() => {
        const realNow = Date.now
        Date.now = () => realNow() + 60000 // a minute in the queue
        try {
            playback.hud._checkStuckGridFrames()
        } finally {
            Date.now = realNow
        }
        return { failed: playback.hud._grid_failed.size, timed: [...playback.hud._grid_pending_since.values()].filter(e => e.since !== null).length }
    })
    expect(queued.failed).toBe(0)
    expect(queued.timed).toBeLessThanOrEqual(1) // at most the current frame, which never queues

    await unblockOriginals(page)
    await expect.poll(() => page.evaluate(() => playback.hud.grid_loading_pending)).toBe(0)
    expect(await page.evaluate(() => playback.hud._grid_failed.size)).toBe(0)
})

test("a frame flagged as stuck leaves the Retry badge once its tile loads after all", async ({ page }) => {
    await openAlbum(page)
    await blockOriginals(page)
    await page.evaluate(() => playback.hud.toggle_grid())
    // tiles still waiting for a download slot – those cannot load before the slots are given back (the frames
    // around the current one the playback preloads itself, may have their download under way already)
    const queued = () => page.evaluate(() => [...playback.hud._grid_pending_since.values()].filter(({ frame, since }) => since === null && Math.abs(frame.index - playback.index) > Math.max(...playback.preloadWindow())).length)
    await expect.poll(queued).toBeGreaterThan(3)
    await page.evaluate(() => {
        const hud = playback.hud
        for (const { frame } of [...hud._grid_pending_since.values()].filter(({ frame, since }) => since === null && Math.abs(frame.index - playback.index) > Math.max(...playback.preloadWindow())).slice(0, 3)) {
            hud._grid_failed.add(frame)
        }
        hud._updateGridRetryBadge()
    })
    await expect(page.locator("#hud-grid-retry")).toHaveText(/Retry 3 frames/)
    await unblockOriginals(page)
    await expect.poll(() => page.evaluate(() => playback.hud._grid_failed.size)).toBe(0)
    await expect(page.locator("#hud-grid-retry")).toBeHidden()
})

test("a frame unloaded while queued gives its slot back without loading or failing", async ({ page }) => {
    await openAlbum(page)
    await blockOriginals(page)
    const result = await page.evaluate(async () => {
        const frame = $(playback.$articles[90]).data("frame")
        frame.preload()
        frame.unload()
        window.__releases.forEach(r => r())
        await new Promise(r => setTimeout(r, 300))
        return { src: frame.$actor.attr("src") ?? null, failed: frame.load_failed, active: playback.original_loader.active }
    })
    expect(result.src).toBe(null)
    expect(result.failed).toBe(false)
    expect(result.active).toBe(0)
})

test("unloading a frame whose original is mid-download frees the download slot", async ({ page }) => {
    // A server that sends headers and then nothing: the <img> request never finishes on its own.
    const stalled = []
    const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "image/jpeg" }); res.write("\xff\xd8"); stalled.push(res) })
    await new Promise(r => server.listen(0, "127.0.0.1", r))
    try {
        await openAlbum(page)
        const url = `http://127.0.0.1:${server.address().port}/slow.jpg`
        const result = await page.evaluate(async url => {
            const frame = $(playback.$articles[90]).data("frame")
            frame.$actor.attr("sli-src", url)
            const loads = await frame.preload() // the _load_media() promises, settled once each gave its slot back
            const deadline = Date.now() + 5000
            while (!frame.$actor.data("load-started") && Date.now() < deadline) {
                await new Promise(r => setTimeout(r, 20))
            }
            const started = !!frame.$actor.data("load-started")
            frame.unload()
            const outcome = await Promise.race([
                Promise.all(loads).then(() => "settled"),
                new Promise(r => setTimeout(() => r("hung"), 3000)),
            ])
            return { started, outcome }
        }, url)
        expect(result.started).toBe(true)
        expect(result.outcome).toBe("settled")
    } finally {
        stalled.forEach(res => res.destroy())
        server.close()
    }
})

test("the grid scrolls along with the cursor at once, also while an arrow key is held down", async ({ page }) => {
    await openAlbum(page)
    await page.evaluate(() => playback.hud.toggle_grid())
    await page.waitForTimeout(300)
    // the scroll happens within the very move, not in a later task
    const sync = await page.evaluate(() => {
        const g = playback.hud.grid
        for (let i = 0; i < 8; i++) g.moveCursor(() => g.getFrameIndexInNextRow(1))
        const el = playback.hud.getThumbnail(playback.frame, playback.hud.$hud_grid)[0]
        const r = el.getBoundingClientRect()
        return { index: playback.index, inView: r.top >= 0 && r.bottom <= innerHeight }
    })
    expect(sync.index).toBeGreaterThan(40)
    expect(sync.inView).toBe(true)

    // held key: auto-repeated keydowns ~30/s, sampled while still held
    const offscreen = []
    for (let i = 0; i < 30; i++) {
        await page.keyboard.down("ArrowUp")
        if (i % 3 === 2) {
            offscreen.push(await page.evaluate(() => {
                const r = playback.hud.getThumbnail(playback.frame, playback.hud.$hud_grid)[0].getBoundingClientRect()
                return r.bottom < 0 || r.top > innerHeight
            }))
        }
        await page.waitForTimeout(30)
    }
    await page.keyboard.up("ArrowUp")
    expect(offscreen.filter(Boolean)).toEqual([])
})

test("a photo without sli-thumb gets a downscaled copy in its grid tile and its original is released", async ({ page }) => {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await openAlbum(page, "wide.png")
    await page.evaluate(() => playback.hud.toggle_grid())
    await expect.poll(() => page.evaluate(() => document.querySelectorAll("#hud-grid frame-preview.loading, #hud-grid frame-preview.scaling").length
        + playback.hud.tileScaler.queue.size), { timeout: 20000 }).toBe(0)
    const result = await page.evaluate(() => {
        const tiles = [...document.querySelectorAll("#hud-grid frame-preview")]
        const painted = tiles.every(t => !t.classList.contains("scaling"))
        const canvases = tiles.map(t => t.querySelector("canvas.sli-tile-scaled")).filter(Boolean)
        const c = canvases[0]
        const tile = c.closest("frame-preview")
        return {
            tiles: tiles.length, canvases: canvases.length, imgs: document.querySelectorAll("#hud-grid frame-preview img").length,
            painted,
            small: c.width < 4000 && c.width >= tile.clientWidth * devicePixelRatio * .9,
            mediaOnly: tile.classList.contains("media-only"),
            fit: getComputedStyle(c).objectFit,
            preloaded: playback.preloaded.size, released: playback.hud.tileScaler.counts.released,
            cacheBytes: playback.hud.tileScaler.cacheBytes,
        }
    })
    expect(result.canvases).toBe(result.tiles)
    expect(result.imgs).toBe(0)
    expect(result.painted).toBe(true)
    expect(result.small).toBe(true)
    expect(result.mediaOnly).toBe(true)
    expect(result.fit).toBe("cover")
    expect(result.released).toBeGreaterThan(0)
    expect(result.preloaded).toBeLessThan(result.tiles)
    expect(result.cacheBytes).toBeGreaterThan(0)

    // a drag helper (a clone of the tile) shows the picture too
    const helperPainted = await page.evaluate(() => {
        const tile = document.querySelector("#hud-grid frame-preview")
        const clone = tile.cloneNode(true)
        TileScaler.copyPixels(tile, clone)
        return clone.querySelector("canvas").width > 0
    })
    expect(helperPainted).toBe(true)

    // a grid rebuild (Hud.reset) keeps the copies – no tile spins again
    await page.evaluate(() => playback.hud.reset())
    expect(await page.evaluate(() => document.querySelectorAll("#hud-grid frame-preview.loading, #hud-grid frame-preview.scaling").length)).toBe(0)
    expect(await page.evaluate(() => document.querySelectorAll("#hud-grid frame-preview canvas.sli-tile-scaled").length)).toBeGreaterThan(0)
    expect(errors).toEqual([])
})

test("the copy follows the photo's EXIF orientation", async ({ page }) => {
    await openAlbum(page, ROTATED_JPEG)
    await page.evaluate(() => playback.hud.toggle_grid())
    const painted = () => [...document.querySelectorAll("#hud-grid frame-preview:not(.scaling) canvas.sli-tile-scaled")]
    await expect.poll(() => page.evaluate(painted => eval(painted)().length, String(painted)), { timeout: 20000 }).toBeGreaterThan(0)
    const px = await page.evaluate(() => {
        const c = document.querySelector("#hud-grid frame-preview:not(.scaling) canvas.sli-tile-scaled")
        const ctx = c.getContext("2d")
        const at = (x, y) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)]
        return { w: c.width, h: c.height, top: at(c.width / 2, c.height * .2), bottom: at(c.width / 2, c.height * .8) }
    })
    expect(px.h).toBeGreaterThan(px.w) // portrait, as displayed
    expect(px.top[0]).toBeGreaterThan(200) // red on top
    expect(px.bottom[2]).toBeGreaterThan(200) // blue at the bottom
})

test("when downscaling fails, the tile shows the original photo instead", async ({ page }) => {
    await openAlbum(page, "wide.png")
    await page.evaluate(() => { HTMLImageElement.prototype.decode = () => Promise.reject(new Error("no decode for you")) })
    await page.evaluate(() => playback.hud.toggle_grid())
    await expect.poll(() => page.evaluate(() => document.querySelectorAll("#hud-grid frame-preview img").length), { timeout: 20000 }).toBeGreaterThan(5)
    await expect.poll(() => page.evaluate(() => document.querySelectorAll("#hud-grid frame-preview.scaling").length), { timeout: 20000 }).toBe(0)
    const shown = await page.evaluate(() => [...document.querySelectorAll("#hud-grid frame-preview img")].every(i => i.getAttribute("src")))
    expect(shown).toBe(true)
})

test("with TILE_SCALE off the tiles keep their plain <img>", async ({ page }) => {
    await openAlbum(page, "wide.png")
    await page.evaluate(() => { TILE_SCALE = false })
    await page.evaluate(() => playback.hud.toggle_grid())
    await expect.poll(() => page.evaluate(() => document.querySelectorAll("#hud-grid frame-preview img").length), { timeout: 20000 }).toBeGreaterThan(5)
    expect(await page.evaluate(() => document.querySelectorAll("#hud-grid canvas").length)).toBe(0)
})

test("photos with a sli-thumb keep their thumbnail <img> tiles", async ({ page }) => {
    await openAlbum(page, "wide.png", "exif.jpeg")
    await page.evaluate(() => playback.hud.toggle_grid())
    await expect.poll(() => page.evaluate(() => document.querySelectorAll("#hud-grid frame-preview img[src='exif.jpeg']").length), { timeout: 20000 }).toBeGreaterThan(5)
    expect(await page.evaluate(() => document.querySelectorAll("#hud-grid canvas").length)).toBe(0)
})
