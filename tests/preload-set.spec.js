const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/tags.html")

test.beforeEach(async ({ page }) => {
    await page.goto(FIXTURE)
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")
})

// The Set and the attributes are read in one task: the background preloading goes on between two
// separate round trips, so comparing their separate reads raced with it.
const inSync = page => page.evaluate(() => playback.preloaded.size === $("[sli-preloaded]").length)

test("playback.preloaded stays in sync with the [sli-preloaded] attribute across navigation", async ({ page }) => {
    const setSize = () => page.evaluate(() => playback.preloaded.size)

    await expect.poll(setSize).toBeGreaterThan(0)
    await expect.poll(() => inSync(page)).toBe(true)

    await page.evaluate(() => playback.nextFrame())
    // background preload/unload bookkeeping runs async – poll instead of a fixed wait, since how long it
    // actually takes varies with machine load (a flat timeout was too tight on slower CI runners)
    await expect.poll(() => inSync(page)).toBe(true)
})

test("unload() removes the frame from playback.preloaded; preload() (incl. the already-preloaded fast path) adds it back", async ({ page }) => {
    const isTracked = () => page.evaluate(() => playback.preloaded.has(playback.frame))

    await expect.poll(isTracked).toBe(true)

    // Checked in the same task as the unload: the current frame sits in the preload window, so the
    // background preloading rightly brings it back a moment later (a separate round trip raced with it).
    const afterUnload = await page.evaluate(() => {
        playback.frame.unload()
        return {
            tracked: playback.preloaded.has(playback.frame),
            attr: playback.frame.$frame.attr("sli-preloaded"),
            src: playback.frame.$actor.attr("src"),
            sliSrc: playback.frame.$actor.attr("sli-src"),
        }
    })
    expect(afterUnload.tracked).toBe(false)
    expect(afterUnload.attr).toBeUndefined()
    // The medium is path-referenced (sli-src) – src is only derived state and must not survive unload,
    // or an import the size of a real gallery leaks it back into memory (and, later, into the export).
    expect(afterUnload.src).toBeUndefined()
    expect(afterUnload.sliSrc).toBeTruthy()

    await page.evaluate(() => playback.frame.preload())
    expect(await isTracked()).toBe(true)

    // the "already preloaded" fast path (attribute set but this Frame instance not yet in the Set,
    // ex. after a duplicated frame) must still register itself
    expect(await page.evaluate(() => {
        playback.preloaded.delete(playback.frame)
        const deleted = !playback.preloaded.has(playback.frame)
        playback.frame.preload() // attribute already there -> takes the fast path
        return deleted && playback.preloaded.has(playback.frame)
    })).toBe(true)
})

test("duplicating a frame and navigating around it doesn't crash the preload/unload bookkeeping", async ({ page }) => {
    await page.evaluate(() => playback.operation.editing.enable())
    await page.locator("body").press("Alt+d")
    await expect.poll(() => page.evaluate(() => playback.$articles.length)).toBe(4)

    await page.evaluate(() => playback.nextFrame())
    await page.evaluate(() => playback.previousFrame())
    // see the "stays in sync" test above re: polling instead of a fixed wait
    await expect.poll(() => inSync(page)).toBe(true)
})

test("preloadWindow() scales down once the presentation grows past PRELOAD_LARGE_THRESHOLD", async ({ page }) => {
    // Faking $articles.length is cheaper than building a fixture with hundreds of real frames.
    const windowFor = (length) => page.evaluate((length) => {
        const original = playback.$articles
        Object.defineProperty(playback, "$articles", { value: { length }, configurable: true })
        try {
            return playback.preloadWindow()
        } finally {
            Object.defineProperty(playback, "$articles", { value: original, configurable: true })
        }
    }, length)
    const constants = await page.evaluate(() => ({
        back: PRELOAD_BACKWARD, forward: PRELOAD_FORWARD,
        backLarge: PRELOAD_BACKWARD_LARGE, forwardLarge: PRELOAD_FORWARD_LARGE,
        threshold: PRELOAD_LARGE_THRESHOLD,
    }))

    expect(await windowFor(constants.threshold)).toEqual([constants.back, constants.forward])
    expect(await windowFor(constants.threshold + 1)).toEqual([constants.backLarge, constants.forwardLarge])
})
