// The properties panel (Alt+P): its rows write `sli-*` attributes on the actor or any of its ancestors,
// undoably, and survive the per-frame rebuild. Written against the behaviour, not the implementation –
// rows are addressed by `[data-property][data-el-tag]`, which is the panel's public contract.
const { test, expect } = require("@playwright/test")
const path = require("path")

const PROPS = "file://" + path.resolve(__dirname, "fixtures/props.html")
const POINTS = "file://" + path.resolve(__dirname, "fixtures/points.html")

/** Start straight into a frame with the panel open, the docs fetch stubbed out. */
async function start(page, fixture = PROPS, frame = 1) {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await page.goto(`${fixture}#${frame}?start`)
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index !== undefined)).toBe(true)
    await page.evaluate(() => playback.hud._help = [{ page: "structure", text: "### `sli-duration`\n\nHow long a frame lasts.\n" }])
    await page.keyboard.press("Alt+p")
    await expect(page.locator("#hud-properties")).toBeVisible()
    return errors
}

/** The field of a property row on the given level (ARTICLE / SECTION / MAIN / IMG / VIDEO). */
const field = (page, p, tag) => page.locator(`#hud-properties [data-property="${p}"][data-el-tag="${tag}"]`).locator("input, textarea, select").first()
/** The point pills in the panel, without the trailing "+" button that shares their look. */
const pills = page => page.locator("#hud-properties .hud-point").filter({ hasNotText: "+" })
/** The panel's own "add point" button. */
const addButton = page => page.locator("#hud-properties .hud-point").filter({ hasText: /^\+$/ })
/** Click a level tab (Frame / Section / Main). */
const tab = (page, name) => page.locator("#hud-properties .prop-tabs button", { hasText: name }).click()

test("a row shows the element's own value and the inherited one as its placeholder", async ({ page }) => {
    const errors = await start(page)
    await expect(field(page, "duration", "ARTICLE")).toHaveValue("1")
    await expect(field(page, "duration", "ARTICLE")).toHaveAttribute("placeholder", "2") // from the section

    await tab(page, "Section")
    await expect(field(page, "duration", "SECTION")).toHaveValue("2")
    await expect(field(page, "duration", "SECTION")).toHaveAttribute("placeholder", "3") // from main
    await tab(page, "Main")
    await expect(field(page, "duration", "MAIN")).toHaveValue("3")
    expect(errors).toEqual([])
})

test("editing a row on the section writes the attribute there; undo and redo restore it", async ({ page }) => {
    const errors = await start(page)
    await tab(page, "Section")
    await field(page, "duration", "SECTION").fill("8")
    await field(page, "duration", "SECTION").press("Tab") // `change`

    await expect.poll(() => page.evaluate(() => $("#a1").closest("section").attr("sli-duration"))).toBe("8")
    expect(await page.evaluate(() => prop("duration", $("#a2")))).toBe(8) // inherited, not stale

    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => $("#a1").closest("section").attr("sli-duration"))).toBe("2")
    await expect(field(page, "duration", "SECTION")).toHaveValue("2")

    await page.evaluate(() => playback.changes.redo())
    await expect.poll(() => page.evaluate(() => $("#a1").closest("section").attr("sli-duration"))).toBe("8")
    await expect(field(page, "duration", "SECTION")).toHaveValue("8")
    expect(errors).toEqual([])
})

test("emptying a row removes the attribute, undo puts it back", async ({ page }) => {
    const errors = await start(page)
    await field(page, "duration", "ARTICLE").fill("")
    await field(page, "duration", "ARTICLE").press("Tab")
    await expect.poll(() => page.evaluate(() => $("#a1").attr("sli-duration"))).toBeUndefined()
    expect(await page.evaluate(() => prop("duration", $("#a1")))).toBe(2)

    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => $("#a1").attr("sli-duration"))).toBe("1")
    expect(errors).toEqual([])
})

test("undoing a frame's change from another frame goes back to that frame", async ({ page }) => {
    const errors = await start(page)
    await field(page, "duration", "ARTICLE").fill("4")
    await field(page, "duration", "ARTICLE").press("Tab")
    await expect.poll(() => page.evaluate(() => $("#a1").attr("sli-duration"))).toBe("4")

    await page.evaluate(() => playback.goToFrame(2))
    await expect.poll(() => page.evaluate(() => playback.frame.index)).toBe(2)

    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => playback.frame.index)).toBe(0)
    await expect.poll(() => page.evaluate(() => $("#a1").attr("sli-duration"))).toBe("1")
    await expect(field(page, "duration", "ARTICLE")).toHaveValue("1")
    expect(errors).toEqual([])
})

test("the panel follows the frame: its rows show the new frame's values", async ({ page }) => {
    const errors = await start(page)
    await expect(field(page, "duration", "ARTICLE")).toHaveValue("1")
    await page.evaluate(() => playback.goToFrame(1))
    await expect(field(page, "duration", "ARTICLE")).toHaveValue("")
    await expect(field(page, "step-shown", "ARTICLE")).toHaveValue("true") // a bare attribute means true
    await expect(page.locator("#hud-properties [data-property=step-shown][data-el-tag=ARTICLE] :is(input,select)").first())
        .toBeVisible()
    expect(errors).toEqual([])
})

test("a frame with no section between it and main gets no Section tab", async ({ page }) => {
    const errors = await start(page, POINTS)
    await expect(page.locator("#hud-properties .prop-tabs button")).toHaveText(["Frame", "Section", "Main"])

    await page.evaluate(() => {
        $("main").append('<article id="loose"><p>loose</p></article>')
        playback.reset()
        playback.goToArticle($("#loose"))
    })
    await expect.poll(() => page.evaluate(() => playback.frame.$frame.attr("id"))).toBe("loose")
    await expect(page.locator("#hud-properties .prop-tabs button")).toHaveText(["Frame", "Main"])
    expect(errors).toEqual([])
})

test("the active tab and collapsed groups survive moving to another frame", async ({ page }) => {
    const errors = await start(page)
    await tab(page, "Section")
    await expect(page.locator("#hud-properties .prop-tabs button.active")).toHaveText("Section")
    await page.locator("#hud-properties .prop-tab-content.active summary", { hasText: "Timing" }).click()
    await expect(page.locator("#hud-properties .prop-tab-content.active details", { hasText: "Timing" })).not.toHaveAttribute("open")

    await page.evaluate(() => playback.goToFrame(1))
    await expect.poll(() => page.evaluate(() => playback.frame.index)).toBe(1)
    await expect(page.locator("#hud-properties .prop-tabs button.active")).toHaveText("Section")
    await expect(page.locator("#hud-properties .prop-tab-content.active details", { hasText: "Timing" })).not.toHaveAttribute("open")
    expect(errors).toEqual([])
})

test("the filter shows only matching rows, across collapsed groups", async ({ page }) => {
    const errors = await start(page)
    await page.locator("#hud-properties .prop-tab-content.active summary", { hasText: "Timing" }).click()
    await page.locator("#hud-properties input.prop-filter").fill("step-sh")
    await expect(page.locator("#hud-properties [data-property=step-shown][data-el-tag=ARTICLE]")).toBeVisible()
    await expect(page.locator("#hud-properties [data-property=duration][data-el-tag=ARTICLE]")).toBeHidden()

    await page.locator("#hud-properties input.prop-filter").fill("")
    await expect(page.locator("#hud-properties [data-property=duration][data-el-tag=ARTICLE]")).toBeHidden() // group still collapsed
    expect(errors).toEqual([])
})

test("rotate on the image rotates it, the frame-level duplicate row stays hidden until asked for", async ({ page }) => {
    const errors = await start(page, POINTS, 2)
    await expect(page.locator("#hud-properties [data-property=rotate][data-el-tag=ARTICLE]")).toBeHidden()
    await field(page, "rotate", "IMG").fill("90")
    await field(page, "rotate", "IMG").press("Tab")
    await expect.poll(() => page.evaluate(() => playback.frame.$actor.css("rotate"))).toBe("90deg")

    await page.locator("#hud-properties .reveal-frame-override").first().click()
    await expect(page.locator("#hud-properties [data-property=rotate][data-el-tag=ARTICLE]")).toBeVisible()

    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => playback.frame.$actor.attr("sli-rotate"))).toBeUndefined()
    expect(errors).toEqual([])
})

test("the step-points row lists the points as pills; typing new JSON rebuilds them", async ({ page }) => {
    const errors = await start(page, POINTS, 1)
        await expect(pills(page)).toHaveText(["[10,20,2]", "[30,40,3]"])

    await field(page, "step-points", "IMG").fill("[[1,2,3]]")
    await field(page, "step-points", "IMG").press("Tab")
    await expect(pills(page)).toHaveText(["[1,2,3]"])
    expect(await page.evaluate(() => playback.frame.$actor.attr("sli-step-points"))).toBe("[[1,2,3]]")

    await page.evaluate(() => playback.changes.undo())
    await expect(pills(page)).toHaveText(["[10,20,2]", "[30,40,3]"])
    expect(errors).toEqual([])
})

test("dragging a pill onto another reorders the points, undoably", async ({ page }) => {
    const errors = await start(page, POINTS, 1)
        await pills(page).nth(1).dragTo(pills(page).nth(0))
    await expect(pills(page)).toHaveText(["[30,40,3]", "[10,20,2]"])
    expect(await page.evaluate(() => playback.frame.$actor.attr("sli-step-points"))).toBe("[[30,40,3],[10,20,2]]")

    await page.evaluate(() => playback.changes.undo())
    await expect(pills(page)).toHaveText(["[10,20,2]", "[30,40,3]"])
    expect(errors).toEqual([])
})

test("the panel's + adds a step point; Alt+s with the panel open adds to the same list", async ({ page }) => {
    const errors = await start(page, POINTS, 2)
    await addButton(page).click()
    await expect(pills(page)).toHaveCount(1)
    await page.keyboard.press("Alt+s")
    await expect(pills(page)).toHaveCount(2)
    expect(JSON.parse(await page.evaluate(() => playback.frame.$actor.attr("sli-step-points")))).toHaveLength(2)

    await page.evaluate(() => playback.changes.undo())
    await expect(pills(page)).toHaveCount(1)
    expect(errors).toEqual([])
})

test("the notes field writes the presenter's notes", async ({ page }) => {
    const errors = await start(page)
    await page.locator("#hud-properties textarea[data-property=notes]").fill("Hello notes")
    await page.locator("#hud-properties textarea[data-property=notes]").press("Tab")
    await expect.poll(() => page.evaluate(() => playback.frame.get_notes())).toContain("Hello notes")
    expect(errors).toEqual([])
})
