const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/tags.html")

test.beforeEach(async ({ page }) => {
    await page.goto(FIXTURE)
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")
})

/** <main> = S1 (s1a, s1b, s1c), S2 (s2a), S3 (s3a), and the grid open. */
async function openGrid(page) {
    await page.evaluate(() => {
        const frame = t => $("<article/>").attr("data-t", t).append($("<img/>", { src: "exif.jpeg" }))
        const sec = (name, ...kids) => $("<section/>", { "sli-name": name }).append(kids)
        $main.empty().append(
            sec("S1", frame("s1a"), frame("s1b"), frame("s1c")),
            sec("S2", frame("s2a")),
            sec("S3", frame("s3a")))
        playback.reset()
        playback.hud.toggle_grid()
    })
    await page.locator("#hud-grid frame-preview").nth(4).waitFor()
    // a tile still loading may change its size – a drag would then grab the wrong spot
    await expect.poll(() => page.locator("#hud-grid frame-preview.loading").count()).toBe(0)
}

/** Every top-level section with its frames, e.g. "S1:s1a s1b|?:s1c" ("?" = a section with no name). */
const outline = page => page.evaluate(() => $main.children("section").map((_, s) =>
    (s.getAttribute("sli-name") || s.getAttribute("sli-title") || "?") + ":" +
    $(s).find("article").map((_, a) => a.dataset.t).get().join(" ")).get().join("|"))

const select = (page, ...ts) => page.evaluate(ts => {
    const grid = playback.hud.grid
    grid.selection = new Set(ts.map(t => $(`article[data-t='${t}']`).data("frame").index))
    grid._syncSelectionClass()
}, ts)

test("the selection moves into a new section right after its own, an emptied section stays, one undo", async ({ page }) => {
    await openGrid(page)
    await select(page, "s1c", "s2a")
    await page.locator("#hud-selection [data-sel=new-section]").click()
    // S2 lost its only frame – it stays, empty, to be refilled or deleted by hand
    expect(await outline(page)).toBe("S1:s1a s1b|?:s1c s2a|S2:|S3:s3a")
    // the new section's name is open for editing at once
    const input = page.locator("#hud-grid .section-title-input")
    await expect(input).toBeFocused()
    await input.fill("Day two")
    await input.press("Enter")
    expect(await outline(page)).toBe("S1:s1a s1b|Day two:s1c s2a|S2:|S3:s3a")

    await page.evaluate(() => playback.changes.undo()) // the rename
    await page.evaluate(() => playback.changes.undo()) // the move
    expect(await outline(page)).toBe("S1:s1a s1b s1c|S2:s2a|S3:s3a")
    await page.evaluate(() => playback.changes.redo())
    expect(await outline(page)).toBe("S1:s1a s1b|?:s1c s2a|S2:|S3:s3a")
})

test("Alt+Shift+x splits the section at the cursor frame", async ({ page }) => {
    await openGrid(page)
    await page.evaluate(() => playback.goToArticle($("article[data-t='s1b']")))
    await page.keyboard.press("Alt+Shift+X")
    expect(await outline(page)).toBe("S1:s1a|?:s1b s1c|S2:s2a|S3:s3a")
    await page.keyboard.press("Escape") // leave the name input
    await page.evaluate(() => playback.changes.undo())
    expect(await outline(page)).toBe("S1:s1a s1b s1c|S2:s2a|S3:s3a")
    // nothing to split at a section's first frame
    await page.evaluate(() => playback.goToArticle($("article[data-t='s1a']")))
    await page.evaluate(() => playback.hud.grid.splitSectionHere())
    expect(await outline(page)).toBe("S1:s1a s1b s1c|S2:s2a|S3:s3a")
})

test("dragging a frame shows the new-section bar; dropping on it makes the section", async ({ page }) => {
    await openGrid(page)
    const drop = page.locator("#hud-new-section-drop")
    await expect(drop).toBeHidden()
    const tile = await page.locator("#hud-grid frame-preview").nth(0).boundingBox() // s1a
    await page.mouse.move(tile.x + 20, tile.y + 20)
    await page.mouse.down()
    await page.mouse.move(tile.x + 30, tile.y + 40, { steps: 3 })
    await expect(drop).toBeVisible()
    const bar = await drop.boundingBox()
    await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2, { steps: 10 })
    await expect(drop).toHaveClass(/active/)
    await page.mouse.up()
    await expect(drop).toBeHidden()
    expect(await outline(page)).toBe("S1:s1b s1c|?:s1a|S2:s2a|S3:s3a")
})

test("a section emptied by a drop on the new-section bar stays in the grid with its name", async ({ page }) => {
    await openGrid(page)
    const drop = page.locator("#hud-new-section-drop")
    const tile = await page.locator("#hud-grid frame-preview").nth(3).boundingBox() // s2a, S2's only frame
    await page.mouse.move(tile.x + 20, tile.y + 20)
    await page.mouse.down()
    await page.mouse.move(tile.x + 30, tile.y + 40, { steps: 3 })
    await expect(drop).toBeVisible()
    const bar = await drop.boundingBox()
    await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2, { steps: 10 })
    await page.mouse.up()
    await expect(drop).toBeHidden()
    expect(await outline(page)).toBe("S1:s1a s1b s1c|S2:|?:s2a|S3:s3a")
    await expect(page.locator("#hud-grid section-controller .section-title-name", { hasText: "S2" })).toBeVisible()

    await page.evaluate(() => playback.changes.undo())
    expect(await outline(page)).toBe("S1:s1a s1b s1c|S2:s2a|S3:s3a")
})

test("Enter in the new section's name stays in the grid, Space then selects the cursor frame", async ({ page }) => {
    await openGrid(page)
    // the cursor on s1a: the new section's ribbon gets re-added by the grid's paging right after it opened
    // its name input, which used to blur it away – the name then went to the hotkeys
    await page.keyboard.press("Alt+X")
    const input = page.locator("#hud-grid .section-title-input")
    await expect(input).toBeFocused()
    await page.waitForTimeout(300) // let the paging run
    await expect(input).toBeFocused()
    await page.keyboard.type("Day two")
    await page.keyboard.press("Enter")
    expect(await outline(page)).toBe("S1:s1b s1c|Day two:s1a|S2:s2a|S3:s3a")
    // the Enter was the input's – it must not also reach the grid and enter the frame
    expect(await page.evaluate(() => playback.hud.grid_visible)).toBe(true)

    await page.evaluate(() => playback.hud.grid.selection = new Set()) // the moved frame is selected; start afresh
    await page.keyboard.press("Space")
    expect(await page.evaluate(() => [...playback.hud.grid.selection])).toEqual([await page.evaluate(() => playback.index)])

    // Escape leaves the name input alone too, the grid stays open
    await page.locator("#hud-grid .section-title-name", { hasText: "Day two" }).click()
    await expect(input).toBeFocused()
    await input.press("Escape")
    expect(await page.evaluate(() => playback.hud.grid_visible)).toBe(true)
})

test("a whole section selected moves into a NEW section after it; the old one keeps its name, empty", async ({ page }) => {
    await openGrid(page)
    await select(page, "s2a") // S2's only frame
    const button = page.locator("#hud-selection [data-sel=new-section]")
    // an icon alone, the words are in the tooltip
    await expect(button).not.toContainText(/section|\+|➕/)
    await expect(button).toHaveAttribute("title", /new section.*Alt\+X/i)
    await button.click()
    expect(await outline(page)).toBe("S1:s1a s1b s1c|S2:|?:s2a|S3:s3a")
    const input = page.locator("#hud-grid .section-title-input")
    await expect(input).toBeFocused()
    await expect(input).toHaveValue("") // the new section's name, not S2's
    await expect(page.locator("#hud-grid section-controller .section-title-name", { hasText: "S2" })).toBeVisible()
})
