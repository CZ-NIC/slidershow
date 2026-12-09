const { test, expect } = require("./base")
const path = require("path")

const EDITING = "file://" + path.resolve(__dirname, "fixtures/editing.html")

// Editing a text takes the playthrough's keys away for as long as it is focused; leaving the frame from
// within the text (a toolbar button keeps the focus there) must give them back.
test("leaving a frame from within an edited text gives the playthrough keys back", async ({ page }) => {
    await page.goto(EDITING + "#1?start&editing")
    await expect.poll(() => page.evaluate(() =>
        typeof playback !== "undefined" && playback.operation?.switches?.some(h => h.enabled))).toBe(true)
    await page.evaluate(() => playback.play_pause(false))
    await page.locator("main article p").first().click() // editing the paragraph
    await expect.poll(() => page.evaluate(() => playback.operation.playthrough.some(h => h.enabled))).toBe(false)
    await page.evaluate(() => playback.goToFrame(2))
    await expect.poll(() => page.evaluate(() => playback.operation.playthrough.some(h => h.enabled))).toBe(true)
    await page.evaluate(() => document.activeElement?.blur())
    await page.keyboard.press("PageDown")
    await expect.poll(() => page.evaluate(() => playback.frame.index)).toBe(3)
})
