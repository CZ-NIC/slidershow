const { test, expect } = require("./base")
const path = require("path")
const fs = require("fs")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/map-export.html")
// Next to the fixture, so the exported file's relative <script src> still finds the local app. Gitignored.
const OUT = path.resolve(__dirname, "fixtures/exported-map.tmp.html")

test.afterAll(() => fs.rmSync(OUT, { force: true }))

test("export leaves out the live map and textFit's wrapper", async ({ page }) => {
    // The map lives inside the current <article-map> (not as a <body> child) and textFit wraps a plain
    // text frame in its <span class="textFitted">. Both got saved: the reloaded presentation showed
    // a frozen copy of the map over the live one, and the text was no longer fitted.
    await page.goto(FIXTURE)
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")
    await expect(page.locator("article span.textFitted")).toHaveCount(1)
    await page.keyboard.press("ArrowRight")
    await page.keyboard.press("ArrowRight")
    await expect(page.locator("article-map #map")).toHaveCount(1)

    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.evaluate(() => {
            menu.export.file_handler_wanted = false // <a download> instead of showSaveFilePicker
            menu.export.app_code = "asis"
            menu.export.export()
        }),
    ])
    await download.saveAs(OUT)
    const html = fs.readFileSync(OUT, "utf8")

    expect(html).not.toContain("leaflet")
    expect(html).not.toContain('id="map"')
    expect(html).not.toContain("textFitted")
    expect(html).toContain("<article>Plain text</article>")
    expect(html).toMatch(/<article-map sli-gps="48\.1374, 11\.5755"><\/article-map>/)
})
