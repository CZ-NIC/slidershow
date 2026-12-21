const { test, expect } = require("./base")
const path = require("path")
const fs = require("fs")
const os = require("os")

const BASIC = "file://" + path.resolve(__dirname, "fixtures/basic.html")
const STEPS = "file://" + path.resolve(__dirname, "fixtures/steps.html")
const TEMPLATE = "file://" + path.resolve(__dirname, "fixtures/template.html")

/** Starts the presentation and lays the print pages out. @returns {Promise<number>} page count */
async function layout(page, url, options = {}) {
    await page.goto(url)
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")
    return await page.evaluate(opts => menu.pdf.build(opts), options)
}

test("one page per frame, every step flattened", async ({ page }) => {
    const pages = await layout(page, BASIC, { include_steps: false })
    expect(pages).toBe(3)
    await expect(page.locator("print-page")).toHaveCount(3)
    // The live presentation is hidden, the print tree is what shows.
    await expect(page.locator("main h1")).toBeHidden()
    await expect(page.locator("print-page:first-child article")).toBeVisible()
    await expect(page.locator("print-page").first()).toContainText("Frame one")
    await expect(page.locator("print-page").last()).toContainText("Frame three")
})

test("with steps, each step gets its own page carrying its own state", async ({ page }) => {
    // steps.html: frame 1 has two steps (3 pages), frame 2 has none (1 page)
    const pages = await layout(page, STEPS, { include_steps: true })
    expect(pages).toBe(4)

    const shown = await page.evaluate(() => [...document.querySelectorAll("print-page")]
        .map(p => [...p.querySelectorAll("[sli-step].step-shown")].map(el => el.id)))
    expect(shown).toEqual([[], ["s1"], ["s1", "s2"], []])
})

test("the page is sized to the paper and the slide letterboxed into it", async ({ page }) => {
    await layout(page, BASIC, { include_steps: false, page_size: "16:9" })
    const box = await page.locator("print-page").first().boundingBox()
    expect(Math.round(box.width)).toBe(1280)
    expect(Math.round(box.height)).toBe(720)

    const { scaled_w, page_w } = await page.evaluate(() => {
        const article = document.querySelector("print-page > article")
        return { scaled_w: article.getBoundingClientRect().width, page_w: 1280 }
    })
    expect(scaled_w).toBeLessThanOrEqual(page_w + 1)
})

test("teardown puts the presentation back", async ({ page }) => {
    await layout(page, STEPS, { include_steps: true })
    await page.evaluate(() => menu.pdf.teardown())
    await expect(page.locator("print-page")).toHaveCount(0)
    await expect(page.locator("main #s1")).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.hasAttribute("sli-print"))).toBe(false)
    expect(await page.evaluate(() => playback.step_disabled)).toBe(false)
    // Back on the frame we started from, its steps reset the way the Home key resets them.
    expect(page.url()).toContain("#1")
    await expect(page.locator("#s1")).toHaveClass(/step-shown/)
    await expect(page.locator("#s2")).toHaveClass(/step-hidden/)
})

test("print media hides the HUD and keeps the pages", async ({ page }) => {
    await layout(page, BASIC, { include_steps: false })
    await page.emulateMedia({ media: "print" })
    await expect(page.locator("print-page")).toHaveCount(3)
    await expect(page.locator("#hud")).toBeHidden()
    await expect(page.locator("print-toolbar")).toBeHidden()
})

test("the browser writes a PDF with one sheet per page", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "page.pdf() is Chromium-only")
    await layout(page, BASIC, { include_steps: false })
    const file = path.join(os.tmpdir(), `slidershow-test-${process.pid}.pdf`)
    await page.pdf({ path: file, preferCSSPageSize: true })
    const sheets = fs.readFileSync(file, "latin1").match(/\/Type\s*\/Page[^s]/g) || []
    expect(sheets.length).toBe(3)
    fs.unlinkSync(file)
})

test("the print-pdf hash lays the presentation out on its own", async ({ page }) => {
    await page.goto(STEPS + "#1?print-pdf")
    await page.locator("#start").click()
    // Generous: the layout walks (and loads) the whole presentation before the pages appear.
    await expect(page.locator("print-page")).toHaveCount(4, { timeout: 20000 })
})

test("a panorama does not hold up the export, its page shows the whole photo", async ({ page }) => {
    const PANORAMA = "file://" + path.resolve(__dirname, "fixtures/panorama.html")
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto(PANORAMA)
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")
    // only the first frame (a 5:1 panorama, ~10 s of panning) is printed
    await page.evaluate(() => $("article").not("#f-wide").remove())
    await page.evaluate(() => playback.reset())
    const t = Date.now()
    expect(await page.evaluate(() => menu.pdf.build({ include_steps: false }))).toBe(1)
    expect(Date.now() - t).toBeLessThan(4000)
    expect(await page.evaluate(() => document.querySelector("print-page img").style.scale)).toBe("")
})

test("the template's footer is printed on every page, unless switched off", async ({ page }) => {
    await layout(page, TEMPLATE, { include_steps: false })
    await expect(page.locator("print-page footer.templated-footer")).toHaveCount(2)
    await page.evaluate(() => menu.pdf.build({ include_steps: false, keep_template: false }))
    await expect(page.locator("print-page")).toHaveCount(2)
    await expect(page.locator("print-page footer.templated-footer")).toHaveCount(0)
})

test("Ctrl+P opens the export dialog, then prints the laid-out pages", async ({ page }) => {
    await page.goto(BASIC)
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")
    await page.keyboard.press("Control+p")
    await expect(page.locator(".ZebraDialog", { hasText: "Export to PDF" })).toBeVisible()
    await page.getByRole("link", { name: "Lay out" }).click()
    await expect(page.locator("print-page")).toHaveCount(3)

    await page.evaluate(() => { window.print = () => { window.__printed = true } })
    await page.keyboard.press("Control+p")
    await expect.poll(() => page.evaluate(() => window.__printed)).toBe(true)
})

test("printing with no pages laid out says how to get them instead of a blank sheet", async ({ page }) => {
    await page.goto(BASIC)
    await page.locator("#start").click()
    await page.emulateMedia({ media: "print" })
    const hint = await page.evaluate(() => getComputedStyle(document.body, "::before").content)
    expect(hint).toContain("Export to PDF")
})

test("Ctrl+P on the splash screen opens the export dialog too, not the browser's print", async ({ page }) => {
    await page.goto(BASIC)
    await expect(page.locator("#start")).toBeVisible()
    await page.evaluate(() => { window.print = () => { window.__printed = true } })
    await page.keyboard.press("Control+p")
    await expect(page.locator(".ZebraDialog", { hasText: "Export to PDF" })).toBeVisible()
    expect(await page.evaluate(() => window.__printed)).toBeFalsy()
    await page.getByRole("link", { name: "Lay out" }).click()
    await expect(page.locator("print-page")).toHaveCount(3)
})
