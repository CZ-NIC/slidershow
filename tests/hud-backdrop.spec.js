const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/hud-backdrop.html")

/** Whether the icons / the file info lie beside the photo, without their pill: [icons, file info]. */
const offPhoto = page => page.evaluate(() => ["#control-icons", "#hud-fileinfo"].map(s => $(s).hasClass("off-photo")))

/** The pill's computed background of the given panel. */
const pill = (page, selector) => page.locator(selector).evaluate(el => getComputedStyle(el).backgroundColor)

test.use({ viewport: { width: 1280, height: 800 } })

async function open(page, n) {
    await page.goto(FIXTURE + `#${n}?start`)
    await expect.poll(() => page.evaluate(n => typeof playback !== "undefined" && playback.frame?.index === n - 1, n)).toBe(true)
    await page.evaluate(() => playback.frame.loaded)
}

test("a panel beside the photo has no pill, one reaching into it has the whole pill, a slide keeps both", async ({ page }) => {
    await open(page, 1) // portrait: both panels in the stripe on the right
    await expect.poll(() => offPhoto(page)).toEqual([true, true])
    expect(await pill(page, "#hud-fileinfo")).toBe("rgba(0, 0, 0, 0)")

    // a wide photo: the icons sit in the stripe above it, the file info reaches into it
    await page.evaluate(() => playback.goNext())
    await expect.poll(() => offPhoto(page)).toEqual([true, false])
    expect(await pill(page, "#hud-fileinfo")).not.toBe("rgba(0, 0, 0, 0)")

    await page.evaluate(() => playback.goNext())
    await expect.poll(() => offPhoto(page)).toEqual([false, false])
})

test("zooming into the portrait photo or a narrow window brings the whole pill back", async ({ page }) => {
    await open(page, 1)
    await expect.poll(() => offPhoto(page)).toEqual([true, true])

    // Z steps a smooth zoom (settling only after its transition): the first step still leaves the stripe
    // free, the second fills the screen, the fourth zooms out
    await page.keyboard.press("z")
    await page.waitForTimeout(400)
    expect(await offPhoto(page)).toEqual([true, true])
    await page.keyboard.press("z")
    await expect.poll(() => offPhoto(page)).toEqual([false, false])
    await page.keyboard.press("z")
    await page.waitForTimeout(400)
    await page.keyboard.press("z")
    await expect.poll(() => offPhoto(page)).toEqual([true, true])

    await page.setViewportSize({ width: 400, height: 800 }) // the photo now spans the whole width
    await expect.poll(() => offPhoto(page)).toEqual([false, false])
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => offPhoto(page)).toEqual([true, true])
})

test("the file info hidden by `i` comes back with the right pill", async ({ page }) => {
    await open(page, 3)
    await expect.poll(() => offPhoto(page)).toEqual([false, false])
    await page.keyboard.press("i")
    await expect(page.locator("#hud-fileinfo")).toBeHidden()
    await page.evaluate(() => playback.goToFrame(0))
    await expect.poll(() => offPhoto(page)).toEqual([true, true])
    await page.keyboard.press("i")
    await expect(page.locator("#hud-fileinfo")).toBeVisible()
    expect(await offPhoto(page)).toEqual([true, true])
})
