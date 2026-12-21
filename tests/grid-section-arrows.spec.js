// Up/Down in the grid stop on every section ribbon (a row of its own, pinned on landing), Left/Right and
// PageUp/Down pass over it, Shift+Up/Down carry the selection on across it – see GridController.getVerticalStop.
const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/tags.html")

/**
 * Build <main> from `layout` ([name, frame count | null for an empty section, subsections?]) and open the
 * grid with 3 columns. Frames are named by their section, lowercased, + a letter: S1 → s1a, s1b…
 */
async function setup(page, layout) {
    await page.goto(FIXTURE + "#1?start&tagging")
    await expect.poll(() => page.evaluate(() =>
        typeof playback !== "undefined" && playback.operation?.switches?.some(h => h.enabled))).toBe(true)
    await page.evaluate(layout => {
        playback.play_pause(false)
        const frame = t => $("<article/>", { "data-t": t }).text(t).append($("<img/>", { src: "exif.jpeg" }))
        const sec = ([name, count, subs = []]) => $("<section/>", { "sli-name": name }).append(
            [...Array(count ?? 0).keys()].map(i => frame(name.toLowerCase() + "abcdefghij"[i])),
            subs.map(sec))
        $main.empty().append(layout.map(sec))
        playback.reset()
        playback.hud.toggle_grid()
        playback.hud.grid.changeColumnsCount(3 - playback.hud.grid.columns)
    }, layout)
    await page.locator("#hud-grid section-controller").nth(layout.length).waitFor()
}

/** S1: s1a s1b s1c / s1d, S2: s2a s2b s2c, E (empty), S3: s3a, S3-sub: s3-suba, S4: s4a */
const LAYOUT = [["S1", 4], ["S2", 3], ["E", null], ["S3", 1, [["S3-sub", 1]]], ["S4", 1]]

/** Where the grid cursor is: the pinned ribbon's section name ("main" for the presentation), else the frame. */
const at = page => page.evaluate(() => {
    const t = playback.hud.grid.pasteTarget
    if (t) return t.is("main") ? "main" : t.attr("sli-name")
    return $(playback.frame.$frame).attr("data-t")
})

const cursorTo = (page, t) => page.evaluate(t => {
    playback.goToFrame($(`article[data-t='${t}']`).data("frame").index)
    playback.hud.grid.pasteTarget = null
    playback.hud.grid.preferredCol = null
    playback.hud.grid._syncSelectionClass()
}, t)

const walk = async (page, key, n) => {
    const seen = []
    for (let i = 0; i < n; i++) {
        await page.keyboard.press(key)
        seen.push(await at(page))
    }
    return seen
}

const selected = page => page.evaluate(() => [...playback.hud.grid.selection].sort((a, b) => a - b)
    .map(i => $(playback.$articles[i]).attr("data-t")))

test("Up/Down stop on every section ribbon, main and subsections included, keeping the column", async ({ page }) => {
    await setup(page, LAYOUT)
    await cursorTo(page, "s1b")
    expect(await walk(page, "ArrowDown", 10)).toEqual(
        ["s1d", "S2", "s2b", "E", "S3", "s3a", "S3-sub", "s3-suba", "S4", "s4a"])
    await expect(page.locator("#hud-grid section-controller.paste-target")).toHaveCount(0)

    await cursorTo(page, "s2b")
    expect(await walk(page, "ArrowUp", 5)).toEqual(["S2", "s1d", "s1b", "S1", "main"])
    await page.keyboard.press("ArrowUp") // the topmost ribbon – stays
    expect(await at(page)).toBe("main")
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("ArrowDown")
    expect(await at(page)).toBe("s1b") // the column survived the stops on the ribbons
})

test("a ribbon reached by Up/Down takes the section keys", async ({ page }) => {
    await setup(page, LAYOUT)
    await cursorTo(page, "s2a")
    await page.keyboard.press("ArrowUp")
    expect(await at(page)).toBe("S2")
    await page.keyboard.press("Enter") // collapses, the grid stays open
    expect(await page.evaluate(() => playback.hud.grid.collapsedSections.has($("section[sli-name='S2']")[0]))).toBe(true)
    expect(await page.evaluate(() => playback.hud.grid_visible)).toBe(true)
    await page.keyboard.press("Control+ArrowUp") // moves the section, not a frame
    expect(await page.evaluate(() => $main.children("section").map((_, s) => s.getAttribute("sli-name")).get()))
        .toEqual(["S2", "S1", "E", "S3", "S4"])
})

test("Left/Right pass over an expanded ribbon", async ({ page }) => {
    await setup(page, LAYOUT)
    await cursorTo(page, "s1d")
    expect(await walk(page, "ArrowRight", 4)).toEqual(["s2a", "s2b", "s2c", "E"]) // the empty section stays a stop
    expect(await walk(page, "ArrowRight", 3)).toEqual(["s3a", "s3-suba", "s4a"])
    expect(await walk(page, "ArrowLeft", 3)).toEqual(["s3-suba", "s3a", "E"])
    await cursorTo(page, "s2a")
    expect(await walk(page, "ArrowLeft", 1)).toEqual(["s1d"])
})

test("Shift+Up/Down pass over the ribbons, the selection goes on across the section boundary", async ({ page }) => {
    await setup(page, LAYOUT)
    await cursorTo(page, "s1d")
    await page.keyboard.press("Shift+ArrowDown")
    expect(await at(page)).toBe("s2a")
    expect(await selected(page)).toEqual(["s1d", "s2a"])
    await page.keyboard.press("Shift+ArrowDown") // over S2's end, the empty E and S3's ribbon
    expect(await at(page)).toBe("s3a")
    expect(await selected(page)).toEqual(["s1d", "s2a", "s2b", "s2c", "s3a"])
    await page.keyboard.press("Shift+ArrowDown") // over the S3-sub ribbon
    expect(await at(page)).toBe("s3-suba")

    await cursorTo(page, "s2b")
    await page.evaluate(() => { playback.hud.grid.selection.clear(); playback.hud.grid.selectionBase.clear(); playback.hud.grid.anchor = null })
    await page.keyboard.press("Shift+ArrowUp")
    expect(await at(page)).toBe("s1d")
    expect(await selected(page)).toEqual(["s1d", "s2a", "s2b"])
    await page.keyboard.press("Shift+ArrowUp")
    expect(await at(page)).toBe("s1b")
    await expect(page.locator("#hud-grid section-controller.paste-target")).toHaveCount(0)
})

test("PageUp/PageDown still move by a screenful of frame rows, never stopping on an expanded ribbon", async ({ page }) => {
    await setup(page, [...Array(12).keys()].map(i => [`P${i}`, 3]))
    await cursorTo(page, "p0a")
    /** Frame rows a page is (the formula of getFrameIndexInNextPage) and the cursor's frame row. */
    const state = () => page.evaluate(() => {
        const g = playback.hud.grid
        const thumb = g.hud.getThumbnail(playback.frame, g.$container)[0].offsetHeight
        return {
            page: Math.max(1, Math.floor(g.$container[0].clientHeight / thumb) - 1),
            row: g.rowOf[g._currentPos()],
            pinned: !!g.pasteTarget,
        }
    })
    const before = await state()
    expect(before.page).toBeLessThan(11) // the jump has some way to go before the end
    await page.keyboard.press("PageDown")
    const down = await state()
    expect(down.pinned).toBe(false)
    expect(down.row - before.row).toBe(before.page) // every section is one row of frames: its ribbon is no row
    expect(await at(page)).toBe(`p${before.page}a`)
    await page.keyboard.press("PageUp")
    expect(await at(page)).toBe("p0a")
    expect((await state()).pinned).toBe(false)
})
