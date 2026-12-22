// The section of the grid cursor (the pinned ribbon's, else the cursor frame's) from the keyboard: jump to it
// (Alt+PageUp/Down), rename (F2), move, cut / copy & paste as a whole on its pinned ribbon, select its frames
// (to tag them all) – see GridController.currentSectionAction, jumpToSection, renameCurrent.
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

/** Put the grid cursor on the frame with text `t` (unpinning a pinned ribbon, as a cursor move does). */
const cursorTo = (page, t) => page.evaluate(t => {
    playback.goToFrame($(`article[data-t='${t}']`).data("frame").index)
    playback.hud.grid.pasteTarget = null
    playback.hud.grid._syncSelectionClass()
}, t)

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

/** Name of the pinned ribbon's section ("main" for the presentation), null when none is pinned. */
const pinned = page => page.evaluate(() => {
    const t = playback.hud.grid.pasteTarget
    return t ? (t.is("main") ? "main" : t.attr("sli-name")) : null
})

test("Alt+PageDown / Alt+PageUp jump over the section ribbons in document order, main and subsections included", async ({ page }) => {
    await cursorTo(page, "s1a")
    const seen = []
    for (let i = 0; i < 4; i++) {
        await page.keyboard.press("Alt+PageDown")
        seen.push(await pinned(page))
    }
    expect(seen).toEqual(["S2", "S3", "S3-sub", "S4"])
    await expect(ribbon(page, "S4")).toHaveClass(/paste-target/)
    await page.keyboard.press("Alt+PageDown") // the last one – stays
    expect(await pinned(page)).toBe("S4")

    const back = []
    for (let i = 0; i < 5; i++) {
        await page.keyboard.press("Alt+PageUp")
        back.push(await pinned(page))
    }
    expect(back).toEqual(["S3-sub", "S3", "S2", "S1", "main"])
    await page.keyboard.press("Alt+PageUp") // <main> is the first stop – stays
    expect(await pinned(page)).toBe("main")
    expect(await page.evaluate(() => playback.hud.grid_visible)).toBe(true) // not the playthrough's Prev section
})

test("from a frame, Alt+PageUp pins the ribbon heading it; a ribbon inside a collapsed section is skipped", async ({ page }) => {
    await cursorTo(page, "s2a")
    await page.keyboard.press("Alt+PageUp")
    expect(await pinned(page)).toBe("S2")
    await page.evaluate(() => playback.hud.grid.setSectionCollapsed($("section[sli-name='S3']")[0], true))
    await page.keyboard.press("Alt+PageDown")
    expect(await pinned(page)).toBe("S3")
    await page.keyboard.press("Alt+PageDown")
    expect(await pinned(page)).toBe("S4") // not S3-sub, hidden in the collapsed S3
})

test("Down / Right on a pinned ribbon enter its section, Left / Right never collapse it", async ({ page }) => {
    const current = () => page.evaluate(() => $(playback.frame.$frame).attr("data-t"))
    await cursorTo(page, "s2a")
    await page.keyboard.press("Alt+PageDown") // S3
    await page.keyboard.press("ArrowDown")
    expect(await pinned(page)).toBe(null)
    expect(await current()).toBe("s3a")

    await page.keyboard.press("Alt+PageDown") // S3-sub
    expect(await pinned(page)).toBe("S3-sub")
    await page.keyboard.press("ArrowRight")
    expect(await current()).toBe("s3sa")
    expect(await page.evaluate(() => playback.hud.grid.collapsedSections.size)).toBe(0)

    await page.keyboard.press("Alt+PageUp") // S3-sub again
    await page.keyboard.press("ArrowLeft") // back to the frame before it – no collapse
    expect(await current()).toBe("s3a")
    expect(await page.evaluate(() => playback.hud.grid.collapsedSections.size)).toBe(0)
})

test("F2 in the grid renames the cursor's section inline, undoably", async ({ page }) => {
    await cursorTo(page, "s2a")
    await page.keyboard.press("F2")
    const $input = page.locator("#hud-grid section-controller.current-section input.section-title-input") // the name became the input
    await expect($input).toBeFocused()
    await page.keyboard.type("Renamed")
    await page.keyboard.press("Enter")
    expect(await page.evaluate(() => $("section[sli-name='S2']").attr("sli-title"))).toBe("Renamed")
    await page.evaluate(() => playback.changes.undo())
    expect(await page.evaluate(() => $("section[sli-name='S2']").attr("sli-title"))).toBe(undefined)
})

test("F2 on the pinned presentation ribbon or a loose frame renames the presentation", async ({ page }) => {
    await page.evaluate(() => {
        $main.append($("<article/>", { "data-t": "loose" }).text("loose").append($("<img/>", { src: "exif.jpeg" })))
        playback.reset()
        playback.hud.reset_grid()
    })
    const mainInput = page.locator("#hud-grid section-controller[data-role='main'] input.section-title-input")
    await cursorTo(page, "loose")
    await page.keyboard.press("F2")
    await expect(mainInput).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(mainInput).toHaveCount(0)

    await cursorTo(page, "s1a")
    await page.keyboard.press("Alt+PageUp")
    await page.keyboard.press("Alt+PageUp")
    expect(await pinned(page)).toBe("main")
    await page.keyboard.press("F2")
    await expect(mainInput).toBeFocused()
    await page.keyboard.type("Trip")
    await page.keyboard.press("Enter")
    expect(await page.evaluate(() => $main.attr("sli-title"))).toBe("Trip")
})

test("F2 outside the grid still renames the presentation in a dialog", async ({ page }) => {
    await page.evaluate(() => playback.hud.toggle_grid())
    await page.keyboard.press("F2")
    await expect(page.locator(".ZebraDialog")).toContainText("Name this presentation")
})

test("Ctrl+Down / Ctrl+Up on the pinned ribbon move its section, Alt+Arrow does not", async ({ page }) => {
    await cursorTo(page, "s2a")
    await page.keyboard.press("Alt+ArrowDown")
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
    await page.keyboard.press("Alt+PageUp") // S2
    await page.keyboard.press("Control+ArrowDown")
    expect(await outline(page)).toBe("S1,S3(S3-sub),S2,S4")
    await page.keyboard.press("Control+ArrowDown") // still pinned: the same section moves again
    expect(await outline(page)).toBe("S1,S3(S3-sub),S4,S2")
    await page.keyboard.press("Control+ArrowUp")
    expect(await outline(page)).toBe("S1,S3(S3-sub),S2,S4")
    await page.evaluate(() => playback.changes.undo())
    await page.evaluate(() => playback.changes.undo())
    await page.evaluate(() => playback.changes.undo())
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
})

test("Ctrl+X on a pinned ribbon cuts the whole section, Ctrl+V puts it after the cursor's section, undoably", async ({ page }) => {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await cursorTo(page, "s1a")
    await page.keyboard.press("Alt+PageUp") // S1
    await page.keyboard.press("Control+x")
    await expect(ribbon(page, "S1")).toHaveClass(/\bcut\b/)
    await expect(page.locator("#hud-grid frame-preview.cut")).toHaveCount(2)

    // before itself (the default on its own ribbon): nothing happens, the clipboard stays
    await page.keyboard.press("Control+v")
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")

    await cursorTo(page, "s3a")
    await page.keyboard.press("Control+v")
    expect(await outline(page)).toBe("S2,S3(S3-sub),S1,S4")
    // the moved section is where the cursor is now; the cut marks are gone
    expect(await pinned(page)).toBe("S1")
    await expect(page.locator("#hud-grid .cut")).toHaveCount(0)

    await page.evaluate(() => playback.changes.undo())
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
    await page.evaluate(() => playback.changes.redo())
    expect(await outline(page)).toBe("S2,S3(S3-sub),S1,S4")
    expect(errors).toEqual([])
})

test("Ctrl+V on another pinned ribbon puts the cut section before it; on the presentation ribbon at the end; Escape drops it", async ({ page }) => {
    await page.evaluate(() => playback.hud.grid.togglePasteTarget($("section[sli-name='S4']")))
    await page.keyboard.press("Control+x")
    expect(await page.evaluate(() => playback.hud.grid.clipboard?.section?.attr("sli-name"))).toBe("S4")
    await page.keyboard.press("Escape")
    expect(await page.evaluate(() => playback.hud.grid.clipboard)).toBe(null)

    await page.keyboard.press("Control+x")
    await page.keyboard.press("Alt+PageUp")
    await page.keyboard.press("Alt+PageUp")
    await page.keyboard.press("Alt+PageUp") // S2
    expect(await pinned(page)).toBe("S2")
    await page.keyboard.press("Control+v")
    expect(await outline(page)).toBe("S1,S4,S2,S3(S3-sub)")

    await page.keyboard.press("Control+x") // S4 is pinned now
    await page.evaluate(() => { playback.hud.grid.pasteTarget = null; playback.hud.grid.togglePasteTarget($main) })
    await page.keyboard.press("Control+v")
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
})

test("Ctrl+C on a pinned ribbon copies the whole section, each Ctrl+V inserts a fresh copy, undoably", async ({ page }) => {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await cursorTo(page, "s3a")
    await page.keyboard.press("Alt+PageUp") // S3
    await page.keyboard.press("Control+c")
    await expect(ribbon(page, "S3").first()).toHaveClass(/\bcopied\b/)
    await page.keyboard.press("Control+v") // before S3 itself
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S3(S3-sub),S4")
    const count = () => page.evaluate(() => playback.$articles.length)
    expect(await count()).toBe(8)
    // the copy is pinned and its frames are live frames of the presentation
    expect(await page.evaluate(() => playback.hud.grid.pasteTarget?.is($("section[sli-name='S3']").eq(0)))).toBe(true)
    expect(await page.evaluate(() => $("section[sli-name='S3']").eq(0).find("article").toArray().every(el => $(el).data("frame")))).toBe(true)

    await cursorTo(page, "s1a")
    await page.keyboard.press("Control+v") // the clipboard stays: a second copy, after S1
    expect(await outline(page)).toBe("S1,S3(S3-sub),S2,S3(S3-sub),S3(S3-sub),S4")

    await page.evaluate(() => playback.changes.undo())
    await page.evaluate(() => playback.changes.undo())
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
    expect(await count()).toBe(6)
    await page.evaluate(() => playback.changes.redo())
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S3(S3-sub),S4")
    expect(errors).toEqual([])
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
    expect(find("Go to the previous section")).toEqual([["Go to the previous section", "Alt+PageUp"]])
    expect(find("Go to the next section")).toEqual([["Go to the next section", "Alt+PageDown"]])
    expect(find("Rename presentation… (in the grid: the cursor's section)")).toEqual([["Rename presentation… (in the grid: the cursor's section)", "F2"]])
    expect(find("Select all frames of this section")).toEqual([["Select all frames of this section", "Shift+Alt+a"]])
    expect(find("Cut section").length).toBe(1)
    expect(find("Copy section").length).toBe(1)
    expect(find("Collapse/expand section").length).toBe(1)
    // no Alt+Arrow section move, no Shift+F2 / Ctrl+Shift+X aliases
    expect(commands.filter(([, key]) => ["Alt+ArrowUp", "Alt+ArrowDown", "Shift+F2", "Ctrl+Shift+x"].includes(key))).toEqual([])
})

test("the ribbon's menu items and title show their keys", async ({ page }) => {
    const r = ribbon(page, "S2")
    await expect(r.locator("button[data-role='move-up']")).toHaveAttribute("data-key", "Ctrl+↑")
    await expect(r.locator("button[data-role='cut']")).toHaveAttribute("data-key", "Ctrl+X")
    await expect(r.locator("button[data-role='copy']")).toHaveAttribute("data-key", "Ctrl+C")
    await expect(r.locator("button[data-role='select-frames']")).toHaveAttribute("title", /Alt\+Shift\+A/)
    await expect(r.locator(".section-title-name")).toHaveAttribute("title", /F2/)
    await expect(r.locator(".section-title-name")).toHaveAttribute("title", /Alt\+PageUp/)
})

/** Texts of the frames currently selected, in document order. */
const selectedTexts = page => page.evaluate(() =>
    [...playback.hud.grid.selection].sort((a, b) => a - b).map(i => $(playback.$articles[i]).attr("data-t")))

test("Space on a pinned ribbon selects all frames of its section, subsections included; again deselects them", async ({ page }) => {
    await cursorTo(page, "s4a")
    await page.evaluate(() => playback.hud.grid.togglePasteTarget($("section[sli-name='S3']")))
    await page.keyboard.press("Space")
    expect(await selectedTexts(page)).toEqual(["s3a", "s3sa"]) // not s4a, the frame the cursor came from
    expect(await pinned(page)).toBe("S3") // the ribbon stays pinned
    await page.keyboard.press("Space")
    expect(await selectedTexts(page)).toEqual([])

    // it adds to a selection made elsewhere
    await cursorTo(page, "s1a")
    await page.keyboard.press("Space")
    await page.evaluate(() => playback.hud.grid.togglePasteTarget($("section[sli-name='S3']")))
    await page.keyboard.press("Space")
    expect(await selectedTexts(page)).toEqual(["s1a", "s3a", "s3sa"])
})

test("a digit on a pinned ribbon tags all frames of its section, not the frame the cursor came from", async ({ page }) => {
    const tags = () => page.evaluate(() => Object.fromEntries(playback.$articles.toArray()
        .map(el => [$(el).attr("data-t"), $(el).data("frame").get_tags().join(",")])))
    await cursorTo(page, "s1a")
    await page.keyboard.press("Space") // a selection elsewhere – the ribbon wins over it
    await page.evaluate(() => playback.hud.grid.togglePasteTarget($("section[sli-name='S3']")))
    await page.keyboard.press("3")
    expect(await tags(page)).toMatchObject({ s1a: "", s3a: "3", s3sa: "3", s4a: "" })
    await page.keyboard.press("3") // all have it: the same digit takes it off again
    expect(await tags(page)).toMatchObject({ s3a: "", s3sa: "" })
    await page.evaluate(() => playback.changes.undo())
    expect(await tags(page)).toMatchObject({ s3a: "3", s3sa: "3" })
})

test("Tab picks where a cut section goes – before / into / after the pinned one – and the ribbon and the badge say it", async ({ page }) => {
    await page.evaluate(() => playback.hud.grid.togglePasteTarget($("section[sli-name='S1']")))
    await page.keyboard.press("Control+x")
    await page.evaluate(() => { playback.hud.grid.pasteTarget = null; playback.hud.grid.togglePasteTarget($("section[sli-name='S3']")) })
    await expect(ribbon(page, "S3")).toHaveClass(/section-paste-before/)
    await expect(ribbon(page, "S3")).toHaveAttribute("data-paste-label", "Ctrl+V: before »S3«")
    await expect(page.locator("#hud-selection .sel-count")).toContainText("Ctrl+V: before »S3«")

    await page.keyboard.press("Tab")
    await expect(ribbon(page, "S3")).toHaveClass(/section-paste-into/)
    await expect(page.locator("#hud-selection .sel-count")).toContainText("into »S3« as its last subsection")
    await page.keyboard.press("Tab")
    await expect(ribbon(page, "S3")).toHaveClass(/section-paste-after/)
    await expect(ribbon(page, "S4")).toHaveClass(/section-paste-after-mark/) // below S3's subsection, not under its ribbon
    await expect(ribbon(page, "S3-sub")).not.toHaveClass(/section-paste-after-mark/)
    await page.keyboard.press("Shift+Tab") // back to "into"
    await page.keyboard.press("Control+v")
    expect(await outline(page)).toBe("S2,S3(S3-sub,S1),S4")
    expect(await pinned(page)).toBe("S1")

    // undo puts the cut back on the clipboard, so it can go elsewhere
    await page.evaluate(() => playback.changes.undo())
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
    expect(await page.evaluate(() => playback.hud.grid.clipboard?.section?.attr("sli-name"))).toBe("S1")
})

test("on a frame, a cut section goes after its section by default; Tab into it; on the presentation ribbon to the end, Tab to the start", async ({ page }) => {
    await page.evaluate(() => playback.hud.grid.togglePasteTarget($("section[sli-name='S2']")))
    await page.keyboard.press("Control+x")
    await cursorTo(page, "s3sa")
    await page.keyboard.press("Tab") // into S3-sub
    await page.keyboard.press("Control+v")
    expect(await outline(page)).toBe("S1,S3(S3-sub(S2)),S4")

    await page.keyboard.press("Control+x") // S2 is pinned after the paste
    await page.evaluate(() => { playback.hud.grid.pasteTarget = null; playback.hud.grid.togglePasteTarget($main) })
    await page.keyboard.press("Tab")
    await expect(page.locator("#hud-selection .sel-count")).toContainText("at the start of the presentation")
    await page.keyboard.press("Control+v")
    expect(await outline(page)).toBe("S2,S1,S3(S3-sub),S4")
})

test("a cut section cannot go into itself: the destination says so and Ctrl+V changes nothing", async ({ page }) => {
    await page.evaluate(() => playback.hud.grid.togglePasteTarget($("section[sli-name='S3']")))
    await page.keyboard.press("Control+x")
    await page.evaluate(() => { playback.hud.grid.pasteTarget = null; playback.hud.grid.togglePasteTarget($("section[sli-name='S3-sub']")) })
    await expect(ribbon(page, "S3-sub")).toHaveClass(/section-paste-invalid/)
    await page.keyboard.press("Control+v")
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
    expect(await page.evaluate(() => playback.hud.grid.clipboard?.section?.attr("sli-name"))).toBe("S3")
})

test("a section move keeps the selection on the same frames, not on the same positions", async ({ page }) => {
    await cursorTo(page, "s4a")
    await page.keyboard.press("Space")
    await page.evaluate(() => playback.hud.grid.togglePasteTarget($("section[sli-name='S1']")))
    await page.keyboard.press("Control+x")
    await cursorTo(page, "s3a")
    await page.keyboard.press("Control+v") // after S3
    expect(await outline(page)).toBe("S2,S3(S3-sub),S1,S4")
    expect(await selectedTexts(page)).toEqual(["s4a"])
})

test("Tab without a section on the clipboard is left alone", async ({ page }) => {
    await cursorTo(page, "s1a")
    await page.keyboard.press("Tab")
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
    expect(await page.evaluate(() => playback.hud.grid._sectionPasteChoice ?? null)).toBe(null)
})
