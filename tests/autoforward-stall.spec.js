const { test, expect } = require("@playwright/test")
const path = require("path")

const BASIC = "file://" + path.resolve(__dirname, "fixtures/basic.html")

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
