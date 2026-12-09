// The hover menus of a grid section ribbon: they must not reflow the photos, must not cover the section's
// name, and every item must be reachable by simply moving the mouse to it from the title.
const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/tags.html")

async function openGrid(page, width) {
    await page.setViewportSize({ width, height: 720 })
    await page.goto(FIXTURE)
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")
    await page.evaluate(() => {
        const frame = t => $("<article/>").text(t).append($("<img/>", { src: "exif.jpeg" }))
        const sec = (name, ...kids) => $("<section/>", { "sli-name": name }).append(kids)
        $main.empty().append(
            sec("First section", frame("a"), frame("b"), frame("c"), frame("d")),
            sec("Second section with a rather long name", frame("e"), frame("f"), frame("g"), frame("h")),
            sec("Third", frame("i")))
        playback.reset()
        playback.hud.toggle_grid()
    })
    const ribbon = page.locator("#hud-grid section-controller").filter({ has: page.locator(`.section-title-name:text-is("Second section with a rather long name")`) })
    await ribbon.waitFor()
    return ribbon
}

/** Glide the real mouse from the ribbon's title to `target`'s centre. @returns Whether it is under the pointer then. */
async function glide(page, ribbon, target) {
    const t = await ribbon.locator(".section-title-name").boundingBox()
    await page.mouse.move(t.x + 5, t.y + t.height / 2)
    const b = await target.boundingBox()
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2]
    await page.mouse.move(x, y, { steps: 25 })
    return target.evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x, y)), [x, y])
}

for (const width of [1280, 640]) {
    test(`${width}px: every menu label is reachable from the title, the photos do not move, the name stays visible`, async ({ page }) => {
        const ribbon = await openGrid(page, width)
        const tile = page.locator("#hud-grid frame-preview").nth(5)
        const before = await tile.boundingBox()
        const labels = ribbon.locator(".section-menu > span, .section-menu-row > button")
        const count = await labels.count()
        expect(count).toBeGreaterThan(8)
        for (let i = 0; i < count; i++) {
            const label = labels.nth(i)
            // straight from the title, like a hand would – not along a path that happens to stay on the ribbon
            expect(await glide(page, ribbon, label), await label.textContent()).toBe(true)
        }
        expect(await tile.boundingBox()).toEqual(before) // hovering never pushed the photos down
        const name = await ribbon.locator(".section-title-counts").boundingBox()
        const menus = await ribbon.locator(".section-menus").boundingBox()
        // the menus float beside or below the name and counts, never over them
        expect(name.x + name.width <= menus.x || name.y + name.height <= menus.y).toBe(true)
    })
}

test("a frames dropdown opens and its item can be clicked", async ({ page }) => {
    const ribbon = await openGrid(page, 1280)
    const add = ribbon.locator(".section-menu-row").last().locator(".section-menu > span:text-is('add ▾')")
    expect(await glide(page, ribbon, add)).toBe(true)
    const item = ribbon.locator("button[data-role='new-frame']")
    await expect(item).toBeVisible()
    const b = await item.boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 })
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
    await expect.poll(() => page.evaluate(() => $("main > section").eq(1).children("article").length)).toBe(5)
})

test("a narrow window: a dropdown above a wrapped line opens once the pointer rests on its label", async ({ page }) => {
    const ribbon = await openGrid(page, 640)
    const sort = ribbon.locator(".section-menu-row").first().locator(".section-menu > span:text-is('sort ▾')")
    expect(await glide(page, ribbon, sort)).toBe(true)
    const item = ribbon.locator("button[data-role='sort-sections'][data-param='asc']")
    await expect(item).toBeVisible()
    // and it does not cover the frames line below it
    const frames = await ribbon.locator(".section-menu-row").last().boundingBox()
    const dropdown = await item.locator("xpath=..").boundingBox()
    expect(dropdown.y).toBeGreaterThanOrEqual(frames.y + frames.height - 2)
})
