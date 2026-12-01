const { test, expect } = require("@playwright/test")
const path = require("path")

const BASIC = "file://" + path.resolve(__dirname, "fixtures/basic.html")
const BROKEN = "file://" + path.resolve(__dirname, "fixtures/broken-media.html")

test("auto-forward passes over a deleted photo and an unplayable video", async ({ page }) => {
    await page.goto(BROKEN + "#1?duration=0.3")
    await page.locator("#start").click()

    await expect.poll(() => page.url(), { timeout: 5000 }).toContain("#2") // the missing photo
    await expect.poll(() => page.url(), { timeout: 5000 }).toContain("#3") // the missing video
    await expect.poll(() => page.url(), { timeout: 8000 }).toContain("#4")
})

const booted = page => expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index !== undefined)).toBe(true)

test("an unplayable video with no duration of its own still moves on", async ({ page }) => {
    // sli-duration=0 (the default) means "go on once the video ends" – a video that never loads never ends.
    await page.goto(BROKEN + "#3?start")
    await expect.poll(() => page.url(), { timeout: 8000 }).toContain("#4")
})

test("a failed video's delayed skip does not fire once the user has moved on manually", async ({ page }) => {
    await page.goto(BROKEN + "#1?start")
    await booted(page)
    // Both jumps in one go – the failed video's skip is still pending when we leave it again.
    await page.evaluate(async () => {
        playback.goToFrame(2, true)
        await playback.frame.loaded
        playback.goToFrame(0, true) // autoplay keeps running, as after an arrow key
    })
    await page.waitForTimeout(3500) // past the failed-video delay
    expect(await page.evaluate(() => playback.frame.index)).toBe(0)
})

test("opening the grid pauses auto-forward and closing it resumes it", async ({ page }) => {
    await page.goto(BASIC + "#1?duration=0.5")
    await page.locator("#start").click()
    await expect.poll(() => page.evaluate(() => playback.frame?.index)).toBe(0)

    await page.evaluate(() => playback.hud.toggle_grid())
    await page.waitForTimeout(1200) // well past one frame's duration
    expect(await page.evaluate(() => playback.frame.index)).toBe(0) // nothing moved under the grid

    await page.evaluate(() => playback.hud.toggle_grid())
    expect(await page.evaluate(() => playback.moving)).toBe(true)
    await expect.poll(() => page.evaluate(() => playback.frame.index), { timeout: 5000 }).toBe(1)
})

test("closing the grid keeps a paused presentation paused", async ({ page }) => {
    await page.goto(BASIC + "#1?duration=0.5")
    await page.locator("#start").click()
    await expect.poll(() => page.evaluate(() => playback.frame?.index)).toBe(0)
    await page.evaluate(() => playback.play_pause(false))

    await page.evaluate(() => playback.hud.toggle_grid())
    await page.evaluate(() => playback.hud.toggle_grid())
    expect(await page.evaluate(() => playback.moving)).toBe(false)
    await page.waitForTimeout(1200)
    expect(await page.evaluate(() => playback.frame.index)).toBe(0)
})
