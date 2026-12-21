const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/basic.html")

for (const how of ["fresh", "with a frame in the link", "after playback"]) {
    test(`resizing the window on the splash screen does not show a frame behind it (${how})`, async ({ page }) => {
        await page.goto(FIXTURE + (how === "with a frame in the link" ? "#2" : ""))
        await expect(page.locator("#start")).toBeVisible()
        if (how === "after playback") {
            await page.locator("#start").click()
            await expect.poll(() => page.url()).toContain("#1")
            await page.keyboard.press("Alt+Shift+M")
            await expect(page.locator("#start")).toBeVisible()
        }
        // frames within the viewport, behind the splash (on the splash, the camera is not on any frame)
        const shown = () => page.evaluate(() => [...document.querySelectorAll("article")].filter(a => {
            const r = a.getBoundingClientRect()
            return r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight
        }).length)
        await page.waitForTimeout(300)
        const before = await shown()
        await page.setViewportSize({ width: 900, height: 500 })
        await page.waitForTimeout(500)
        await expect(page.locator("#start")).toBeVisible()
        expect(await shown()).toBe(before)
    })
}
