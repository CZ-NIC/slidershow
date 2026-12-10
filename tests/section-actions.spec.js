// The section of the grid cursor (the pinned ribbon's, else the cursor frame's) from the keyboard: rename,
// move, cut & paste as a whole, select its frames (to tag them all) – see GridController.currentSectionAction.
const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/tags.html")

/** <main> = S1 (s1a, s1b), S2 (s2a), S3 (s3a, with subsection S3-sub (s3sa)), S4 (s4a); the grid open. */
test.beforeEach(async ({ page }) => {
    await page.goto(FIXTURE + "#1?start&tagging")
    await expect.poll(() => page.evaluate(() =>
        typeof playback !== "undefined" && playback.operation?.switches?.some(h => h.enabled))).toBe(true)
    await page.evaluate(() => {
        playback.play_pause(false)
        const frame = t => $("<article/>", { "data-t": t }).text(t).append($("<img/>", { src: "exif.jpeg" }))
        const sec = (name, ...kids) => $("<section/>", { "sli-name": name }).append(kids)
        $main.empty().append(
            sec("S1", frame("s1a"), frame("s1b")),
            sec("S2", frame("s2a")),
            sec("S3", frame("s3a"), sec("S3-sub", frame("s3sa"))),
            sec("S4", frame("s4a")))
        playback.reset()
        playback.hud.toggle_grid()
    })
    await page.locator("#hud-grid section-controller").nth(5).waitFor()
})

/** Outline of <main>: section names with nesting, e.g. "S1(S1-sub),S2". */
const outline = page => page.evaluate(() => {
    const walk = $el => $el.children("section").map((_, s) => {
        const sub = walk($(s))
        return s.getAttribute("sli-name") + (sub ? `(${sub})` : "")
    }).get().join(",")
    return walk($main)
})

/** Put the grid cursor on the frame with text `t`. */
const cursorTo = (page, t) => page.evaluate(t => playback.goToFrame($(`article[data-t='${t}']`).data("frame").index), t)

const ribbon = (page, name) => page.locator("#hud-grid section-controller")
    .filter({ has: page.locator(`.section-title-name:text-is("${name}")`) })

test("the ribbon of the cursor's section is marked, and follows the cursor", async ({ page }) => {
    await cursorTo(page, "s2a")
    await expect(ribbon(page, "S2")).toHaveClass(/current-section/)
    await expect(ribbon(page, "S1")).not.toHaveClass(/current-section/)
    await cursorTo(page, "s1a")
    await expect(ribbon(page, "S1")).toHaveClass(/current-section/)
    await expect(ribbon(page, "S2")).not.toHaveClass(/current-section/)
})

test("Shift+F2 renames the cursor's section inline, undoably", async ({ page }) => {
    await cursorTo(page, "s2a")
    await page.keyboard.press("Shift+F2")
    const $input = page.locator("#hud-grid section-controller.current-section input.section-title-input") // the name became the input
    await expect($input).toBeFocused()
    await page.keyboard.type("Renamed")
    await page.keyboard.press("Enter")
    expect(await page.evaluate(() => $("section[sli-name='S2']").attr("sli-title"))).toBe("Renamed")
    await page.evaluate(() => playback.changes.undo())
    expect(await page.evaluate(() => $("section[sli-name='S2']").attr("sli-title"))).toBe(undefined)
})

test("Alt+Down / Alt+Up move the cursor's section one sibling step, undoably", async ({ page }) => {
    await cursorTo(page, "s2a")
    await page.keyboard.press("Alt+ArrowDown")
    expect(await outline(page)).toBe("S1,S3(S3-sub),S2,S4")
    await page.keyboard.press("Alt+ArrowDown") // the cursor frame went along: the same section moves again
    expect(await outline(page)).toBe("S1,S3(S3-sub),S4,S2")
    await page.keyboard.press("Alt+ArrowUp")
    expect(await outline(page)).toBe("S1,S3(S3-sub),S2,S4")
    await page.evaluate(() => playback.changes.undo())
    await page.evaluate(() => playback.changes.undo())
    await page.evaluate(() => playback.changes.undo())
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
})

test("Ctrl+Shift+X cuts the whole section, Ctrl+V puts it after the cursor's section, undoably", async ({ page }) => {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await cursorTo(page, "s1a")
    await page.keyboard.press("Control+Shift+X")
    await expect(ribbon(page, "S1")).toHaveClass(/\bcut\b/)
    await expect(page.locator("#hud-grid frame-preview.cut")).toHaveCount(2)

    // into itself: nothing happens, the clipboard stays
    await page.keyboard.press("Control+v")
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")

    await cursorTo(page, "s3a")
    await page.keyboard.press("Control+v")
    expect(await outline(page)).toBe("S2,S3(S3-sub),S1,S4")
    // the moved section is where the cursor is now; the cut marks are gone
    expect(await page.evaluate(() => playback.hud.grid.pasteTarget?.attr("sli-name"))).toBe("S1")
    await expect(page.locator("#hud-grid .cut")).toHaveCount(0)

    await page.evaluate(() => playback.changes.undo())
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
    await page.evaluate(() => playback.changes.redo())
    expect(await outline(page)).toBe("S2,S3(S3-sub),S1,S4")
    expect(errors).toEqual([])
})

test("Ctrl+X on a pinned ribbon cuts its section; Ctrl+V on another pinned ribbon nests it there; Escape drops it", async ({ page }) => {
    await page.evaluate(() => playback.hud.grid.togglePasteTarget($("section[sli-name='S4']")))
    await page.keyboard.press("Control+x")
    expect(await page.evaluate(() => playback.hud.grid.clipboard?.section?.attr("sli-name"))).toBe("S4")
    await page.keyboard.press("Escape")
    expect(await page.evaluate(() => playback.hud.grid.clipboard)).toBe(null)

    await page.keyboard.press("Control+x")
    await page.evaluate(() => {
        playback.hud.grid.pasteTarget = null
        playback.hud.grid.togglePasteTarget($("section[sli-name='S2']"))
    })
    await page.keyboard.press("Control+v")
    expect(await outline(page)).toBe("S1,S2(S4),S3(S3-sub)")
})

test("Alt+Shift+A selects every frame of the cursor's section, a digit then tags them all, undoably", async ({ page }) => {
    await cursorTo(page, "s3a")
    await page.keyboard.press("Alt+Shift+a")
    const selected = () => page.evaluate(() => [...playback.hud.grid.selection].sort()
        .map(i => $(playback.$articles[i]).attr("data-t")))
    expect(await selected()).toEqual(["s3a", "s3sa"]) // the subsection's frames included
    await page.keyboard.press("2")
    const tagged = () => page.evaluate(() => playback.$articles.filter((_, el) => $(el).data("frame").get_tags().includes(2))
        .map((_, el) => $(el).attr("data-t")).get())
    expect(await tagged()).toEqual(["s3a", "s3sa"])
    await page.evaluate(() => playback.changes.undo())
    expect(await tagged()).toEqual([])
})

test("the section actions are listed in the palette with their keys, each once", async ({ page }) => {
    const commands = await page.evaluate(() => playback.hud.palette._commands.map(c => [c.description, c.hotkey?.() ?? ""]))
    const find = name => commands.filter(([d]) => d === name)
    expect(find("Rename section…")).toEqual([["Rename section…", "Shift+F2"]])
    expect(find("Move section up, before the previous one")).toEqual([["Move section up, before the previous one", "Alt+ArrowUp"]])
    expect(find("Move section down, after the next one")).toEqual([["Move section down, after the next one", "Alt+ArrowDown"]])
    expect(find("Cut section")).toEqual([["Cut section", "Ctrl+Shift+x"]])
    expect(find("Select all frames of this section")).toEqual([["Select all frames of this section", "Shift+Alt+a"]])
    expect(find("Collapse/expand section").length).toBe(1)
})

test("the ribbon's menu items show their keys", async ({ page }) => {
    const r = ribbon(page, "S2")
    await expect(r.locator("button[data-role='move-up']")).toHaveAttribute("data-key", "Alt+↑")
    await expect(r.locator("button[data-role='cut']")).toHaveAttribute("data-key", "Ctrl+Shift+X")
    await expect(r.locator("button[data-role='select-frames']")).toHaveAttribute("title", /Alt\+Shift\+A/)
    await expect(r.locator(".section-title-name")).toHaveAttribute("title", /Shift\+F2/)
})
