const { test, expect } = require("./base")
const path = require("path")

// A grid long enough to scroll, focused (yellow) on frame 6 – far above wherever the user drags things.
const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/grid-long.html")

/** Open the long grid, let its thumbnails settle, scroll down like a user would (so the lazy window follows)
 * and tag every tile. Returns two frames visible on screen: `from` high up, `to` a few rows below it. */
async function openScrolled(page) {
    await page.goto(FIXTURE + "#6?start&grid")
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.operation?.switches?.some(h => h.enabled))).toBe(true)
    await expect.poll(() => page.locator("#hud-grid frame-preview.loading").count()).toBe(0)
    await expect.poll(() => page.evaluate(() => {
        const c = document.querySelector("#hud-grid")
        c.scrollTop = 1100
        return c.scrollTop > 1000
    })).toBe(true)
    await expect.poll(() => page.locator("#hud-grid frame-preview.loading").count()).toBe(0)
    await markTiles(page)
    return await page.evaluate(() => {
        const refs = [...document.querySelectorAll("#hud-grid frame-preview")]
            .filter(el => { const r = el.getBoundingClientRect(); return r.top > 120 && r.bottom < innerHeight })
            .map(el => Number(el.dataset.ref))
        return { from: refs[1], to: refs[refs.length - 2] }
    })
}

const markTiles = page => page.evaluate(() => {
    const tiles = [...document.querySelectorAll("#hud-grid frame-preview")]
    tiles.forEach((el, n) => el.dataset.mark = String(n))
    const refs = tiles.map(el => Number(el.dataset.ref))
    window.__marked = [Math.min(...refs), Math.max(...refs)]
})

/** What the user sees of the grid: scroll offset, tiles that are spinning, tiles re-created since openScrolled(). */
const state = page => page.evaluate(() => ({
    scrollTop: Math.round(document.querySelector("#hud-grid").scrollTop),
    loading: document.querySelectorAll("#hud-grid frame-preview.loading").length,
    // re-created inside the window that was already loaded (the lazy loader may legitimately add tiles beyond it)
    fresh: [...document.querySelectorAll("#hud-grid frame-preview")]
        .filter(el => !el.dataset.mark && Number(el.dataset.ref) >= window.__marked[0] && Number(el.dataset.ref) <= window.__marked[1]).length,
    current: playback.index,
    currentVisible: (() => {
        const r = playback.hud.getThumbnail(playback.frame, playback.hud.grid.$container)[0]?.getBoundingClientRect()
        return !!r && r.top >= 0 && r.bottom <= innerHeight
    })(),
}))

/** Record the most tiles that were spinning at once (a flash is enough to look janky). */
const watchLoaders = page => page.evaluate(() => {
    window.__sawLoading = 0
    new MutationObserver(() => {
        window.__sawLoading = Math.max(window.__sawLoading, document.querySelectorAll("#hud-grid frame-preview.loading").length)
    }).observe(document.querySelector("#hud-grid"), { subtree: true, attributes: true, childList: true })
})
const sawLoading = page => page.evaluate(() => window.__sawLoading)

test("a dropped frame becomes the focused one; the grid stays scrolled and no thumbnail respins", async ({ page }) => {
    const { from, to } = await openScrolled(page)
    const before = await state(page)
    expect(before.scrollTop).toBeGreaterThan(900)
    expect(before.current).toBe(5)
    // a frame's load state moves on independently of its tile (navigation preloads/unloads media) – it
    // must not make the tile look changed
    await page.evaluate(() => [...playback.preloaded].forEach(f => f.unload()))
    await watchLoaders(page)

    await page.evaluate(([from, to]) => playback.section_controller.moveFrame(from, to, false), [from, to])
    await page.waitForTimeout(600)

    const after = await state(page)
    expect(Math.abs(after.scrollTop - before.scrollTop)).toBeLessThan(5) // no jump back up to frame 6
    expect(after.current).toBe(to) // the dropped frame is the yellow one now …
    expect(after.currentVisible).toBe(true) // … and in view
    expect(after.loading).toBe(0)
    expect(await sawLoading(page)).toBe(0)
    expect(after.fresh).toBe(0)
})

test("undo and redo of a frame drag keep every thumbnail and do not scroll when the frame is in view", async ({ page }) => {
    const { from, to } = await openScrolled(page)
    await page.evaluate(([from, to]) => playback.section_controller.moveFrame(from, to, false), [from, to])
    await page.waitForTimeout(600)
    // the user is looking at the dropped frame; from here on, nothing of undo/redo should disturb the view
    await page.evaluate(() => document.querySelector("#hud-grid").scrollTop = 1100)
    await expect.poll(() => page.locator("#hud-grid frame-preview.loading").count()).toBe(0)
    await markTiles(page)
    await watchLoaders(page)
    const before = await state(page)

    for (const op of ["undo", "redo"]) {
        await page.evaluate(op => playback.changes[op](), op)
        await page.waitForTimeout(600)
        const after = await state(page)
        expect(Math.abs(after.scrollTop - before.scrollTop), op).toBeLessThan(5)
        expect(after.currentVisible, op).toBe(true)
        expect(after.loading, op).toBe(0)
        expect(after.fresh, op).toBe(0)
        expect(await sawLoading(page), op).toBe(0)
    }
})

test("undo of a drag scrolls the moved frame into view when the user has scrolled away", async ({ page }) => {
    const { from, to } = await openScrolled(page)
    await page.evaluate(([from, to]) => playback.section_controller.moveFrame(from, to, false), [from, to])
    await page.waitForTimeout(400)
    await page.evaluate(() => document.querySelector("#hud-grid").scrollTop = 0) // wanders off to the top
    await page.waitForTimeout(300)
    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => {
        const r = playback.hud.getThumbnail(playback.frame, playback.hud.grid.$container)[0]?.getBoundingClientRect()
        return !!r && r.top >= 0 && r.bottom <= innerHeight
    })).toBe(true)
    expect(await page.evaluate(() => playback.index)).toBe(from)
})

test("tiles still loading when a frame is dropped keep loading in place instead of starting over", async ({ page }) => {
    const { from, to } = await openScrolled(page)
    // from now on thumbnails hang until the gate opens – like big photos on a slow disk
    await page.evaluate(() => {
        let open
        window.__gate = new Promise(r => open = r)
        window.__openGate = open
        const original = Frame.prototype.get_preview_thumb
        Frame.prototype.get_preview_thumb = async function (...args) {
            await window.__gate
            return original.apply(this, args)
        }
        playback.hud.previewCache.clear()
        playback.hud.grid.$container[0].scrollTop = playback.hud.grid.$container[0].scrollHeight // more tiles stream in
    })
    await expect.poll(() => page.locator("#hud-grid frame-preview.loading").count()).toBeGreaterThan(5)
    await markTiles(page)
    const spinning = await page.locator("#hud-grid frame-preview.loading").count()

    await page.evaluate(([from, to]) => playback.section_controller.moveFrame(from, to, false), [from, to])
    await page.waitForTimeout(400)
    expect(await page.locator("#hud-grid frame-preview.loading").count()).toBe(spinning)
    expect(await page.locator("#hud-grid frame-preview:not([data-mark])").count()).toBe(0) // same elements, none re-created

    await page.evaluate(() => window.__openGate())
    await expect.poll(() => page.locator("#hud-grid frame-preview.loading").count()).toBe(0)
})
