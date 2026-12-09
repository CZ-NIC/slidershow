// sli-panorama: a photo much wider (or taller) than the screen is shown filling the screen and panned along,
// then zoomed out to the whole of it. Runs on FrameZoom (the step-points engine), see Frame.panorama_compute().
const { test, expect } = require("@playwright/test")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/panorama.html")

/** Open the presentation on a 16:9 screen, on the frame with the given id. */
async function open(page, id) {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto(FIXTURE + "#1?start")
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index)).toBe(0)
    await page.evaluate(id => playback.goToArticle($("#" + id)), id)
    await expect.poll(() => page.evaluate(() => playback.frame.$frame.attr("id"))).toBe(id)
    // the photo has to be loaded before the panorama can be planned
    await expect.poll(() => page.evaluate(() => playback.frame.$actor[0].complete)).toBe(true)
    return errors
}

/** The planned panorama of the current frame (null for none). */
const plan = page => page.evaluate(() => playback.frame.panorama_plan)

test("a real panorama (5:1) is panned from its left edge to the right", async ({ page }) => {
    const errors = await open(page, "f-wide")
    await expect.poll(() => plan(page)).not.toBeNull()
    const p = await plan(page)
    expect(p.start[2]).toBeCloseTo(5 / (16 / 9), 2) // zoomed to fill the screen's height
    expect(p.start[0]).toBeGreaterThan(0) // starts at the left edge (the photo shifted right)…
    expect(p.end[0]).toBeCloseTo(-p.start[0], 5) // …ends at the right one
    expect(p.start[1]).toBe(0)
    expect(await page.evaluate(() => Boolean(playback.frame.zoom.effect))).toBe(true)
    expect(errors).toEqual([])
})

test("a phone photo (2.17:1) is not a panorama – it is just fitted to the screen", async ({ page }) => {
    const errors = await open(page, "f-phone")
    await page.waitForTimeout(300)
    expect(await plan(page)).toBeNull()
    expect(await page.evaluate(() => Boolean(playback.frame.zoom.effect))).toBe(false)
    expect(errors).toEqual([])
})

test("a tall photo does not pan by default", async ({ page }) => {
    const errors = await open(page, "f-tall")
    await page.waitForTimeout(300)
    expect(await plan(page)).toBeNull()
    expect(errors).toEqual([])
})

test("a tall photo with `down` (and the default `auto`) pans from the top down", async ({ page }) => {
    const errors = await open(page, "f-tall-down")
    await expect.poll(() => plan(page)).not.toBeNull()
    const p = await plan(page)
    expect(p.start[0]).toBe(0)
    expect(p.start[1]).toBeGreaterThan(0) // the top edge first
    expect(p.end[1]).toBeLessThan(0)
    expect(errors).toEqual([])
})

test("`tall` pans only a tall photo, `wide down` does not pan it, `always` does", async ({ page }) => {
    const errors = await open(page, "f-tall-only")
    await expect.poll(() => plan(page)).not.toBeNull()
    expect((await plan(page)).start[1]).toBeGreaterThan(0) // down by default

    for (const id of ["f-wide-tall-only", "f-tall-wide-down"]) { // `tall` on a wide photo; an explicit `wide`
        await page.evaluate(id => playback.goToArticle($("#" + id)), id)
        await expect.poll(() => page.evaluate(() => playback.frame.$frame.attr("id"))).toBe(id)
        await expect.poll(() => page.evaluate(() => playback.frame.$actor[0].complete)).toBe(true)
        await page.waitForTimeout(300)
        expect(await plan(page)).toBeNull()
    }

    await page.evaluate(() => playback.goToArticle($("#f-tall-always")))
    await expect.poll(() => plan(page)).not.toBeNull()
    expect((await plan(page)).start[0]).toBe(0)
    expect(errors).toEqual([])
})

test("`both left up` on a section pans its wide photo to the left and its tall one up", async ({ page }) => {
    const errors = await open(page, "f-both-wide")
    await expect.poll(() => plan(page)).not.toBeNull()
    expect((await plan(page)).start[0]).toBeLessThan(0) // the right edge first

    await page.evaluate(() => playback.goToArticle($("#f-both-tall")))
    await expect.poll(() => plan(page)).not.toBeNull()
    const p = await plan(page)
    expect(p.start[1]).toBeLessThan(0) // the bottom edge first
    expect(p.end[1]).toBeGreaterThan(0)
    expect(errors).toEqual([])
})

test("none switches it off, always forces it even for a phone photo", async ({ page }) => {
    await open(page, "f-none")
    await page.waitForTimeout(300)
    expect(await plan(page)).toBeNull()

    await page.evaluate(() => playback.goToArticle($("#f-always")))
    await expect.poll(() => plan(page)).not.toBeNull()
})

test("a direction and a duration: `left 3s` starts on the right and takes 3 s", async ({ page }) => {
    await open(page, "f-left")
    await expect.poll(() => plan(page)).not.toBeNull()
    const p = await plan(page)
    expect(p.start[0]).toBeLessThan(0) // the right edge first
    expect(p.end[0]).toBeGreaterThan(0)
    expect(p.duration).toBe(3)
})

test("tokens are inherited one by one: the image's own `always` wins over its section's `none`", async ({ page }) => {
    await open(page, "f-inherit")
    await expect.poll(() => plan(page)).not.toBeNull()
    await page.evaluate(() => playback.goToArticle($("#f-off")))
    await expect.poll(() => page.evaluate(() => playback.frame.$frame.attr("id"))).toBe("f-off")
    await page.waitForTimeout(300)
    expect(await plan(page)).toBeNull() // the section says none

    expect(await page.evaluate(() => prop_tokens("panorama", $("#inherit"), Frame.panorama_token)))
        .toEqual({ mode: "always", threshold: "1.6" })
    expect(await page.evaluate(() => prop_tokens("panorama", $("#left"), Frame.panorama_token)))
        .toEqual({ mode: "auto", horizontal: "left", duration: "3s", threshold: "1.6" })
    expect(await page.evaluate(() => prop_tokens("panorama", $("#both-tall"), Frame.panorama_token)))
        .toEqual({ mode: "both", horizontal: "left", vertical: "up", threshold: "1.6" })
})

test("step-points on the photo win over the panorama", async ({ page }) => {
    await open(page, "f-points")
    await page.waitForTimeout(300)
    expect(await plan(page)).toBeNull()
})

test("Space skips the running panorama and lands on the whole photo, staying on the frame", async ({ page }) => {
    await open(page, "f-wide")
    await expect.poll(() => page.evaluate(() => Boolean(playback.frame.zoom.effect))).toBe(true)
    await page.keyboard.press("Space")
    await expect.poll(() => page.evaluate(() => Boolean(playback.frame.zoom.effect))).toBe(false)
    expect(await page.evaluate(() => playback.frame.$frame.attr("id"))).toBe("f-wide")
    await expect.poll(() => page.evaluate(() => playback.frame.zoom.position(playback.frame.$actor))).toEqual([0, 0, 1])
})

test("a click on the photo skips it too, without zooming in or pausing the playback", async ({ page }) => {
    await open(page, "f-wide")
    await expect.poll(() => page.evaluate(() => Boolean(playback.frame.zoom.effect))).toBe(true)
    await page.evaluate(() => playback.moving = true)
    await page.mouse.click(640, 360)
    await expect.poll(() => page.evaluate(() => Boolean(playback.frame.zoom.effect))).toBe(false)
    await expect.poll(() => page.evaluate(() => playback.frame.zoom.position(playback.frame.$actor))).toEqual([0, 0, 1])
    expect(await page.evaluate(() => playback.moving)).toBe(true)
})

test("the playback waits for the panorama, not longer once it is skipped", async ({ page }) => {
    await open(page, "f-wide")
    await expect.poll(() => page.evaluate(() => Boolean(playback.frame.zoom.effect))).toBe(true)
    const settled = page.evaluate(() => Promise.all(playback.frame.effects).then(() => "settled"))
    await page.evaluate(() => playback.frame.skip_effects())
    expect(await Promise.race([settled, new Promise(r => setTimeout(() => r("hanging"), 1500))])).toBe("settled")
})

test("→ step-points turns the panorama into editable points, undoably", async ({ page }) => {
    const errors = await open(page, "f-wide")
    await expect.poll(() => plan(page)).not.toBeNull()
    await page.keyboard.press("Alt+p")
    await page.locator("#hud-properties [data-property=panorama][data-el-tag=IMG] .prop-action").click()

    await expect.poll(() => page.evaluate(() => $("#wide").attr("sli-panorama"))).toBe("none")
    const points = JSON.parse(await page.evaluate(() => $("#wide").attr("sli-step-points")))
    expect(points).toHaveLength(3)
    expect(points[2]).toEqual([0, 0, 1, 1])
    await expect.poll(() => plan(page)).toBeNull()

    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => $("#wide").attr("sli-step-points"))).toBeUndefined()
    expect(await page.evaluate(() => $("#wide").attr("sli-panorama"))).toBeUndefined()
    await expect.poll(() => plan(page)).not.toBeNull()
    expect(errors).toEqual([])
})

test("an arrow does not spend a step on the panorama – it goes straight to the next frame", async ({ page }) => {
    await open(page, "f-wide")
    await expect.poll(() => page.evaluate(() => Boolean(playback.frame.zoom.effect))).toBe(true)
    await page.keyboard.press("ArrowRight")
    await expect.poll(() => page.evaluate(() => playback.frame.$frame.attr("id"))).toBe("f-phone")
    expect(await page.evaluate(() => Boolean($("#wide").closest("article").data("frame").zoom.effect))).toBe(false)
})

test("a window resize plans the route anew for the new proportions", async ({ page }) => {
    await open(page, "f-wide")
    await expect.poll(() => plan(page)).not.toBeNull()
    const before = await plan(page)
    await page.setViewportSize({ width: 1000, height: 750 }) // 4:3
    await expect.poll(async () => (await plan(page))?.start[2]).toBeCloseTo(5 / (4 / 3), 2)
    expect((await plan(page)).start[2]).not.toBeCloseTo(before.start[2], 2)
})
