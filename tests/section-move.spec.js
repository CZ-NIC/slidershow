const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/tags.html")

test.beforeEach(async ({ page }) => {
    await page.goto(FIXTURE)
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")
})

/** <main> = S1 (s1a, s1b), S2 (s2a), S3 (s3a, with subsection S3-sub (s3sa)), S4 (s4a). */
async function build(page) {
    await page.evaluate(() => {
        const frame = t => $("<article/>").text(t).append($("<img/>", { src: "exif.jpeg" }))
        const sec = (name, ...kids) => $("<section/>", { "sli-name": name }).append(kids)
        $main.empty().append(
            sec("S1", frame("s1a"), frame("s1b")),
            sec("S2", frame("s2a")),
            sec("S3", frame("s3a"), sec("S3-sub", frame("s3sa"))),
            sec("S4", frame("s4a")))
        playback.reset()
    })
}

/** Outline of <main>: section names with nesting, e.g. "S1(S1-sub),S2". */
const outline = page => page.evaluate(() => {
    const walk = $el => $el.children("section").map((_, s) => {
        const sub = walk($(s))
        return s.getAttribute("sli-name") + (sub ? `(${sub})` : "")
    }).get().join(",")
    return walk($main)
})

const pinRibbon = (page, name) => page.evaluate(n => {
    playback.hud.grid.pasteTarget = $(`main section[sli-name='${n}']`)
}, name)

const openGrid = async page => {
    await build(page)
    await page.evaluate(() => playback.hud.toggle_grid())
    await page.locator("#hud-grid section-controller").nth(5).waitFor()
}

const ribbon = (page, name) => page.locator("#hud-grid section-controller")
    .filter({ has: page.locator(`.section-title-name:text-is("${name}")`) })

/** Real-mouse drag of ribbon `from` onto `frac` (0 top .. 1 bottom) of ribbon `to`. */
async function dragRibbon(page, from, to, frac) {
    const a = await ribbon(page, from).locator(".section-title").boundingBox()
    const b = await ribbon(page, to).locator(".section-title").boundingBox() // a hovered ribbon grows, the title row does not
    await page.mouse.move(a.x + 5, a.y + 5)
    await page.mouse.down()
    await page.mouse.move(a.x + 5, a.y + 20, { steps: 3 })
    await page.mouse.move(b.x + 40, b.y + b.height * frac, { steps: 10 })
    return b
}

test("Ctrl+Up on a pinned ribbon moves the section exactly one sibling up, Ctrl+Down back", async ({ page }) => {
    await openGrid(page)
    await pinRibbon(page, "S3")
    await page.keyboard.press("Control+ArrowUp")
    expect(await outline(page)).toBe("S1,S3(S3-sub),S2,S4") // not past S1, and S3-sub stayed inside S3
    await page.keyboard.press("Control+ArrowDown")
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
    // the ribbon stays pinned to the section that moved
    expect(await page.evaluate(() => playback.hud.grid.pasteTarget.attr("sli-name"))).toBe("S3")
})

test("moving down steps past the next section as a whole, including its subsections", async ({ page }) => {
    await openGrid(page)
    await page.evaluate(() => playback.section_controller.moveSectionStep($("main > section[sli-name='S2']"), 1))
    expect(await outline(page)).toBe("S1,S3(S3-sub),S2,S4")
})

test("first/last section of a parent cannot go further: no wrap, no leaving the parent", async ({ page }) => {
    await openGrid(page)
    const moved = await page.evaluate(() => {
        const sc = playback.section_controller
        return [
            sc.moveSectionStep($("section[sli-name='S1']"), -1),
            sc.moveSectionStep($("section[sli-name='S4']"), 1),
            sc.moveSectionStep($("section[sli-name='S3-sub']"), 1), // only child of S3
        ]
    })
    expect(moved).toEqual([false, false, false])
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
    expect(await page.evaluate(() => playback.changes.changes.length)).toBe(0)
})

test("indent nests under the previous sibling, outdent lifts out right after the parent", async ({ page }) => {
    await openGrid(page)
    await page.evaluate(() => playback.section_controller.indentSection($("section[sli-name='S2']")))
    expect(await outline(page)).toBe("S1(S2),S3(S3-sub),S4")
    await page.evaluate(() => playback.section_controller.outdentSection($("section[sli-name='S2']")))
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
    await page.evaluate(() => playback.section_controller.outdentSection($("section[sli-name='S3-sub']")))
    expect(await outline(page)).toBe("S1,S2,S3,S3-sub,S4")
    const refused = await page.evaluate(() => playback.section_controller.indentSection($("section[sli-name='S1']")))
    expect(refused).toBe(false) // nothing above it
})

test("section moves are undoable and redoable", async ({ page }) => {
    await openGrid(page)
    await page.evaluate(() => playback.section_controller.moveSectionStep($("section[sli-name='S4']"), -1))
    expect(await outline(page)).toBe("S1,S2,S4,S3(S3-sub)")
    await page.evaluate(() => playback.changes.undo())
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
    await page.evaluate(() => playback.changes.redo())
    expect(await outline(page)).toBe("S1,S2,S4,S3(S3-sub)")
})

test("dropping a ribbon anywhere on another one puts it in the gap above it, as a sibling – never nested by accident", async ({ page }) => {
    await openGrid(page)
    for (const frac of [0.1, 0.9]) {
        await dragRibbon(page, "S3", "S2", frac)
        await expect(ribbon(page, "S2")).toHaveClass(/section-drop-before/) // the indicator: a bar above S2
        await expect(ribbon(page, "S2")).toHaveAttribute("data-drop-label", "⤒ Move before S2")
        await page.mouse.up()
        expect(await outline(page)).toBe("S1,S3(S3-sub),S2,S4")
        await page.evaluate(() => playback.changes.undo())
    }
})

test("holding a dragged ribbon still over another one nests it there, with an 'into' indicator", async ({ page }) => {
    await openGrid(page)
    await dragRibbon(page, "S1", "S2", 0.5)
    await expect(ribbon(page, "S2")).toHaveClass(/section-drop-before/)
    await expect(ribbon(page, "S2")).toHaveClass(/section-drop-into/, { timeout: 3000 }) // the mouse rests
    await expect(ribbon(page, "S2")).toHaveAttribute("data-drop-label", "⤓ Move into S2")
    await page.mouse.up()
    expect(await outline(page)).toBe("S2(S1),S3(S3-sub),S4")
    await page.evaluate(() => playback.changes.undo())
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
})

test("dropping a section on itself or inside its own subtree changes nothing", async ({ page }) => {
    await openGrid(page)
    await dragRibbon(page, "S3", "S3-sub", 0.75)
    await expect(page.locator("#hud-grid .section-drop")).toHaveCount(0)
    await page.mouse.up()
    expect(await outline(page)).toBe("S1,S2,S3(S3-sub),S4")
})
