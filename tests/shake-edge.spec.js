const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/tags.html")

test("hammering the arrows at the edges never leaves the camera off the current frame", async ({ page }) => {
    await page.goto(FIXTURE)
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")
    const last = await page.evaluate(() => playback.$articles.length - 1)
    // bounce between the first frame and past both edges fast enough to hit mid-transition / mid-shake
    for (let i = 0; i < 3; i++) {
        await page.evaluate(() => playback.goToFrame(0))
        for (const k of ["ArrowLeft", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowLeft"]) {
            await page.keyboard.press(k)
            await page.waitForTimeout(30)
        }
    }
    await page.evaluate(n => playback.goToFrame(n), last)
    for (const k of ["ArrowRight", "ArrowRight", "ArrowLeft", "ArrowRight", "ArrowRight"]) {
        await page.keyboard.press(k)
        await page.waitForTimeout(30)
    }
    // once everything settles, the current frame sits in the viewport origin
    await expect.poll(() => page.evaluate(() => {
        const r = playback.$current[0].getBoundingClientRect()
        return [Math.round(r.left), Math.round(r.top)]
    }), { timeout: 5000 }).toEqual([0, 0])
})
