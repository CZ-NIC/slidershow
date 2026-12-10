const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/tags.html")

// Grid cut/copy/paste driven by the keyboard: undoing a paste brings the cut back, the pasted frames stay
// selected (cursor and anchor on the first of them), and an insertion marker shows where Ctrl+V would land.

test.beforeEach(async ({ page }) => {
    await page.goto(FIXTURE)
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")

    // section A: 0..3.jpg, section B: 4.jpg, 5.jpg, section C: empty
    await page.evaluate(() => {
        const frame = n => $("<article/>").append($("<img/>", { src: "exif.jpeg", "sli-src": n + ".jpg" }))
        $main.empty()
        const $a = $("<section sli-name='A'/>").appendTo($main)
        const $b = $("<section sli-name='B'/>").appendTo($main)
        $("<section sli-name='C'/>").appendTo($main)
        for (let i = 0; i < 4; i++) frame(i).appendTo($a)
        for (let i = 4; i < 6; i++) frame(i).appendTo($b)
        playback.reset()
        const $first = $("main article").first()
        playback.frame = $first.data("frame")
        playback.$current = $first
        playback.index = 0
        playback.hud.toggle_grid()
    })
    await expect.poll(() => page.evaluate(() =>
        playback.operation?.switches?.some(h => h.enabled) && playback.hud.grid_visible)).toBe(true)
})

const filenames = page => page.evaluate(() =>
    playback.$articles.toArray().map(el => $(el).data("frame").get_filename()))
const selection = page => page.evaluate(() =>
    [...playback.hud.grid.selection].sort((a, b) => a - b))
const cursor = page => page.evaluate(() => playback.index)
const badge = page => page.locator("#hud-selection .sel-count")
/** data-ref of every tile carrying the insertion marker */
const markers = page => page.evaluate(() =>
    $("#hud-grid frame-preview.paste-after").toArray().map(el => Number(el.dataset.ref)))
const ribbonMarkers = page => page.evaluate(() =>
    $("#hud-grid section-controller.paste-into").toArray().map(el => $($(el).data("section")).attr("sli-name") ?? "main"))
const go = (page, i) => page.evaluate(i => playback.goToFrame(i), i)

test("undoing a paste makes the cut live again, so Ctrl+V can put the frames elsewhere", async ({ page }) => {
    await page.keyboard.press("Shift+ArrowRight") // select 0.jpg, 1.jpg
    await page.keyboard.press("Control+x")
    await expect(badge(page)).toHaveText("2 frames to move")

    await go(page, 4) // the wrong section – after 4.jpg
    await page.keyboard.press("Control+v")
    expect(await filenames(page)).toEqual(["2.jpg", "3.jpg", "4.jpg", "0.jpg", "1.jpg", "5.jpg"])
    expect(await page.evaluate(() => playback.hud.grid.clipboard)).toBeNull()

    await page.keyboard.press("Control+Alt+z")
    expect(await filenames(page)).toEqual(["0.jpg", "1.jpg", "2.jpg", "3.jpg", "4.jpg", "5.jpg"])
    // the badge and the clipboard agree: the frames are on the clipboard again, greyed as cut
    await expect(badge(page)).toHaveText("2 frames to move")
    expect(await page.evaluate(() => playback.hud.grid.clipboard?.cut)).toBe(true)
    expect(await page.locator("#hud-grid frame-preview.cut").count()).toBe(2)
    expect(await cursor(page)).toBe(4) // back where the paste happened

    // the right place: after 2.jpg
    await page.keyboard.press("ArrowLeft")
    await page.keyboard.press("ArrowLeft")
    expect(await cursor(page)).toBe(2)
    await page.keyboard.press("Control+v")
    expect(await filenames(page)).toEqual(["2.jpg", "0.jpg", "1.jpg", "3.jpg", "4.jpg", "5.jpg"])
    expect(await page.locator("#hud-grid frame-preview.cut").count()).toBe(0)

    // undo → live cut again; redo → moved and the clipboard spent again
    await page.keyboard.press("Control+Alt+z")
    expect(await filenames(page)).toEqual(["0.jpg", "1.jpg", "2.jpg", "3.jpg", "4.jpg", "5.jpg"])
    expect(await page.evaluate(() => playback.hud.grid.clipboard?.cut)).toBe(true)
    await page.keyboard.press("Control+Alt+Shift+z")
    expect(await filenames(page)).toEqual(["2.jpg", "0.jpg", "1.jpg", "3.jpg", "4.jpg", "5.jpg"])
    expect(await page.evaluate(() => playback.hud.grid.clipboard)).toBeNull()
    await expect(badge(page)).toHaveText("2 frames selected")
})

test("undoing a paste does not overwrite a newer clipboard", async ({ page }) => {
    await page.evaluate(() => playback.hud.grid.cutSelection()) // 0.jpg
    await go(page, 3)
    await page.keyboard.press("Control+v")
    await page.evaluate(() => { playback.goToFrame(5); playback.hud.grid.clearSelection(); playback.hud.grid.copySelection() })
    await page.keyboard.press("Control+Alt+z")
    expect(await page.evaluate(() => playback.hud.grid.clipboard?.cut)).toBe(false) // the copy of 5.jpg stays
})

test("pasted frames stay selected like any selection – a plain arrow keeps them", async ({ page }) => {
    await page.keyboard.press("Shift+ArrowRight") // 0.jpg, 1.jpg
    await page.keyboard.press("Control+x")
    await go(page, 4)
    await page.keyboard.press("Control+v")
    // 2 3 4 [0 1] 5 – the pasted block is selected, the cursor on its first frame
    expect(await selection(page)).toEqual([3, 4])
    expect(await cursor(page)).toBe(3)
    await expect(badge(page)).toHaveText("2 frames selected")

    await page.keyboard.press("ArrowRight")
    await page.keyboard.press("ArrowRight")
    expect(await cursor(page)).toBe(5)
    expect(await selection(page)).toEqual([3, 4]) // no exception for a paste
    await page.keyboard.press("Escape")
    expect(await selection(page)).toEqual([])
})

test("Shift+arrow right after a paste extends the pasted block from its first frame", async ({ page }) => {
    await page.keyboard.press("Shift+ArrowRight") // 0.jpg, 1.jpg
    await page.keyboard.press("Control+c")
    await go(page, 4)
    await page.keyboard.press("Control+v")
    // 0 1 2 3 4 [0 1] 5
    expect(await selection(page)).toEqual([5, 6])
    expect(await page.evaluate(() => playback.hud.grid.anchor)).toBe(5)
    await page.keyboard.press("Shift+ArrowLeft") // the base is the pasted set: 4 joins, nothing drops
    expect(await selection(page)).toEqual([4, 5, 6])
    await page.keyboard.press("Shift+ArrowRight")
    await page.keyboard.press("Shift+ArrowRight")
    await page.keyboard.press("Shift+ArrowRight") // range 5..7 on top of the base
    expect(await selection(page)).toEqual([5, 6, 7])
    await page.keyboard.press("ArrowLeft")
    expect(await selection(page)).toEqual([5, 6, 7])
})

test("undoing a copy-paste drops the clones from the selection", async ({ page }) => {
    await page.keyboard.press("Control+c") // 0.jpg alone
    await go(page, 2)
    await page.keyboard.press("Control+v")
    expect(await selection(page)).toEqual([3])
    await page.keyboard.press("Control+Alt+z")
    expect(await filenames(page)).toEqual(["0.jpg", "1.jpg", "2.jpg", "3.jpg", "4.jpg", "5.jpg"])
    expect(await selection(page)).toEqual([])
    expect(await cursor(page)).toBe(2)
})

test("an insertion marker shows where Ctrl+V lands and follows the cursor", async ({ page }) => {
    expect(await markers(page)).toEqual([]) // no clipboard, no marker
    await page.keyboard.press("Shift+ArrowRight") // 0.jpg, 1.jpg
    await page.keyboard.press("Control+x")
    expect(await markers(page)).toEqual([]) // cursor on a cut frame – nowhere to paste
    await page.keyboard.press("Control+v")
    expect(await filenames(page)).toEqual(["0.jpg", "1.jpg", "2.jpg", "3.jpg", "4.jpg", "5.jpg"]) // refused

    await page.keyboard.press("ArrowRight")
    expect(await markers(page)).toEqual([2])
    await page.keyboard.press("ArrowRight")
    expect(await markers(page)).toEqual([3])
    expect(await ribbonMarkers(page)).toEqual([])

    // the marker is right where the paste goes: after 3.jpg
    await page.keyboard.press("Control+v")
    expect(await filenames(page)).toEqual(["2.jpg", "3.jpg", "0.jpg", "1.jpg", "4.jpg", "5.jpg"])
    expect(await markers(page)).toEqual([]) // clipboard spent
})

test("a pinned section ribbon gets the marker instead, and the paste lands there as its first frames", async ({ page }) => {
    await page.keyboard.press("Control+c") // 0.jpg
    await page.evaluate(() => playback.hud.grid.togglePasteTarget($("section[sli-name=C]")))
    expect(await ribbonMarkers(page)).toEqual(["C"])
    expect(await markers(page)).toEqual([])
    await page.keyboard.press("Control+v")
    expect(await page.evaluate(() => $("section[sli-name=C] article").length)).toBe(1)
    expect(await ribbonMarkers(page)).toEqual([]) // the cursor moved onto the pasted frame
    expect(await markers(page)).toEqual([6]) // copy stays on the clipboard – next paste goes after it

    await page.evaluate(() => playback.hud.grid.togglePasteTarget($("section[sli-name=B]")))
    expect(await ribbonMarkers(page)).toEqual(["B"])
    await page.keyboard.press("Control+v")
    expect(await filenames(page)).toEqual(["0.jpg", "1.jpg", "2.jpg", "3.jpg", "0.jpg", "4.jpg", "5.jpg", "0.jpg"])

    // undo restores the pin as it was before the paste
    await page.keyboard.press("Control+Alt+z")
    expect(await ribbonMarkers(page)).toEqual(["B"])
})
