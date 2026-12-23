// The properties panel (Alt+P): its rows write `sli-*` attributes on the actor or any of its ancestors,
// undoably, and survive the per-frame rebuild. Written against the behaviour, not the implementation –
// rows are addressed by `[data-property][data-el-tag]`, which is the panel's public contract.
const { test, expect } = require("./base")
const path = require("path")

const PROPS = "file://" + path.resolve(__dirname, "fixtures/props.html")
const POINTS = "file://" + path.resolve(__dirname, "fixtures/points.html")

/** Start straight into a frame with the panel open, the docs fetch stubbed out. */
async function start(page, fixture = PROPS, frame = 1) {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await page.goto(`${fixture}#${frame}?start`)
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index !== undefined)).toBe(true)
    // `?start` auto-forwards (a frame here lasts 1 s) – on a loaded machine it would move on under the test
    await page.evaluate(i => playback.goToFrame(i), frame - 1)
    await expect.poll(() => page.evaluate(() => playback.frame.index)).toBe(frame - 1)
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

test("editing a row on main writes it there, every frame inherits it; undo goes back across frames", async ({ page }) => {
    const errors = await start(page)
    await tab(page, "Main")
    await field(page, "duration", "MAIN").fill("9")
    await field(page, "duration", "MAIN").press("Tab")
    await expect.poll(() => page.evaluate(() => $main.attr("sli-duration"))).toBe("9")
    expect(await page.evaluate(() => prop("duration", $("#a3")))).toBe(9) // a frame of another section

    await page.evaluate(() => playback.goToFrame(2))
    await expect(field(page, "duration", "MAIN")).toHaveValue("9")
    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => $main.attr("sli-duration"))).toBe("3")
    await expect(field(page, "duration", "MAIN")).toHaveValue("3")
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
    await page.locator("#hud-properties .prop-tab-content.active details[data-group=Timing] > summary").click()
    await expect(page.locator("#hud-properties .prop-tab-content.active details[data-group=Timing]")).not.toHaveAttribute("open")

    await page.evaluate(() => playback.goToFrame(1))
    await expect.poll(() => page.evaluate(() => playback.frame.index)).toBe(1)
    await expect(page.locator("#hud-properties .prop-tabs button.active")).toHaveText("Section")
    await expect(page.locator("#hud-properties .prop-tab-content.active details[data-group=Timing]")).not.toHaveAttribute("open")
    expect(errors).toEqual([])
})

test("the filter shows only matching rows, across collapsed groups", async ({ page }) => {
    const errors = await start(page)
    await page.locator("#hud-properties .prop-tab-content.active details[data-group=Timing] > summary").click()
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

// ---- the declarative property list: every property, its type, its hotkey ----

test("every frame-level property of the list is offered, typed: a select for an enum, inheriting by default", async ({ page }) => {
    const errors = await start(page)
    const transition = field(page, "transition", "ARTICLE")
    await expect(transition).toHaveJSProperty("tagName", "SELECT")
    await expect(transition).toHaveValue("") // inherit
    await transition.selectOption("fade")
    await expect.poll(() => page.evaluate(() => $("#a1").attr("sli-transition"))).toBe("fade")
    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => $("#a1").attr("sli-transition"))).toBeUndefined()

    // a text frame offers fit, a photo frame would not
    await expect(page.locator("#hud-properties [data-property=fit][data-el-tag=ARTICLE]")).toHaveCount(1)
    await expect(page.locator("#hud-properties [data-property=panorama]")).toHaveCount(0)
    // main-only properties sit in the Main tab
    for (const p of ["spread-frames", "start", "loop-presentation", "tag-names", "tag-hidden-mode", "title"]) {
        await expect(page.locator(`#hud-properties [data-property="${p}"][data-el-tag=MAIN]`)).toHaveCount(1)
    }
    // x/y only for a diagonal layout
    await expect(page.locator("#hud-properties [data-property=x]")).toHaveCount(0)
    expect(errors).toEqual([])
})

test("a photo frame offers the media properties on the image, thumb and fallback on every level", async ({ page }) => {
    const errors = await start(page, POINTS, 2)
    for (const p of ["panorama", "thumb", "fallback", "rotate", "step-points"]) {
        await expect(page.locator(`#hud-properties [data-property="${p}"][data-el-tag=IMG]`)).toHaveCount(1)
    }
    await expect(page.locator("#hud-properties [data-property=thumb][data-el-tag=SECTION]")).toHaveCount(1)
    await expect(page.locator("#hud-properties [data-property=thumb][data-el-tag=MAIN]")).toHaveCount(1)
    await expect(page.locator("#hud-properties [data-property=fit]")).toHaveCount(0)
    expect(errors).toEqual([])
})

test("a value set on the element itself is marked, and × removes it (back to inheriting)", async ({ page }) => {
    const errors = await start(page)
    const row = page.locator("#hud-properties [data-property=duration][data-el-tag=ARTICLE]")
    await expect(row).toHaveClass(/prop-own/)
    await row.locator(".prop-reset").click()
    await expect.poll(() => page.evaluate(() => $("#a1").attr("sli-duration"))).toBeUndefined()
    await expect(row).not.toHaveClass(/prop-own/)
    await expect(field(page, "duration", "ARTICLE")).toHaveAttribute("placeholder", "2")
    expect(errors).toEqual([])
})

test("a property changed by its hotkey shows in the open panel at once; its badge runs the hotkey", async ({ page }) => {
    const errors = await start(page)
    await tab(page, "Main")
    await page.evaluate(() => document.activeElement.blur()) // out of the filter, where Shift+b would type a "B"
    await page.keyboard.press("Shift+b") // cycles <main sli-backdrop>
    await expect(field(page, "backdrop", "MAIN")).toHaveValue("none")

    await page.locator("#hud-properties [data-property=backdrop][data-el-tag=MAIN] .prop-hotkey").click()
    await expect(field(page, "backdrop", "MAIN")).toHaveValue("blur")
    expect(errors).toEqual([])
})

test("a viewing preference (loop-presentation) is not undoable, a rotation by key is", async ({ page }) => {
    const errors = await start(page, POINTS, 2)
    await page.evaluate(() => document.activeElement.blur()) // out of the filter, where the keys would type
    await page.keyboard.press("Shift+l")
    await expect.poll(() => page.evaluate(() => $main.attr("sli-loop-presentation"))).toBe("true")
    await page.keyboard.press("r")
    await expect.poll(() => page.evaluate(() => playback.frame.$actor.attr("sli-rotate"))).toBe("90")
    await expect(field(page, "rotate", "IMG")).toHaveValue("90")

    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => playback.frame.$actor.attr("sli-rotate"))).toBeUndefined()
    await page.evaluate(() => playback.changes.undo()) // nothing more to undo – the loop stays
    expect(await page.evaluate(() => $main.attr("sli-loop-presentation"))).toBe("true")
    expect(errors).toEqual([])
})

test("the backdrop: Shift+B on main is a viewing preference, the same property set on a frame is undoable", async ({ page }) => {
    const errors = await start(page)
    await page.evaluate(() => document.activeElement.blur())
    await page.keyboard.press("Shift+b")
    await expect.poll(() => page.evaluate(() => $main.attr("sli-backdrop"))).toBe("none")
    await expect.poll(() => page.url()).toContain("backdrop=none") // kept in the URL hash

    await field(page, "backdrop", "ARTICLE").selectOption("blur")
    await expect.poll(() => page.evaluate(() => $("#a1").attr("sli-backdrop"))).toBe("blur")
    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => $("#a1").attr("sli-backdrop"))).toBeUndefined()
    await page.evaluate(() => playback.changes.undo()) // nothing more to undo – the preference stays
    expect(await page.evaluate(() => $main.attr("sli-backdrop"))).toBe("none")
    expect(errors).toEqual([])
})

test("Alt+r rotates the whole view, undoably", async ({ page }) => {
    const errors = await start(page, POINTS, 2)
    await page.evaluate(() => document.activeElement.blur())
    await page.keyboard.press("Alt+r")
    await expect.poll(() => page.evaluate(() => $main.attr("sli-rotate"))).toBe("90")
    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => $main.attr("sli-rotate"))).toBeUndefined()
    expect(errors).toEqual([])
})

test("read-only tag rows show the value; tag-names offers its dialog", async ({ page }) => {
    const errors = await start(page)
    await page.evaluate(() => playback.set_prop($main, "tag-names", "family | friends"))
    await tab(page, "Main")
    await expect(page.locator("#hud-properties [data-property=tag-names][data-el-tag=MAIN] .prop-readonly")).toHaveText("family | friends")
    expect(errors).toEqual([])
})

test("clearing the filter brings back the groups' own open/closed state", async ({ page }) => {
    const errors = await start(page)
    const timing = page.locator("#hud-properties .prop-tab-content.active details[data-group=Timing]")
    await timing.locator("summary").click()
    await expect(timing).not.toHaveAttribute("open")
    await page.locator("#hud-properties input.prop-filter").fill("dur")
    await expect(timing).toHaveAttribute("open")
    await page.locator("#hud-properties input.prop-filter").fill("")
    await expect(timing).not.toHaveAttribute("open")
    expect(errors).toEqual([])
})

// ---- keyboard ----

test("Alt+P puts the cursor into the filter; ↓ goes to the first row, Ctrl+↓ further", async ({ page }) => {
    const errors = await start(page)
    await expect(page.locator("#hud-properties input.prop-filter")).toBeFocused()
    await page.keyboard.press("ArrowDown")
    await expect(page.locator("#hud-properties textarea[data-property=notes]")).toBeFocused()
    await page.keyboard.press("Control+ArrowDown")
    const focused = await page.evaluate(() => $(document.activeElement).closest(".prop-row").attr("data-property"))
    expect(focused).not.toBe("notes")
    expect(await page.evaluate(() => playback.frame.index)).toBe(0) // no arrow reached the presentation
    expect(errors).toEqual([])
})

test("Alt+PageDown / Alt+PageUp switch the tabs while the cursor is in the panel", async ({ page }) => {
    const errors = await start(page)
    await page.keyboard.press("Alt+PageDown")
    await expect(page.locator("#hud-properties .prop-tabs button.active")).toHaveText("Section")
    await page.keyboard.press("Alt+PageDown")
    await expect(page.locator("#hud-properties .prop-tabs button.active")).toHaveText("Main")
    await page.keyboard.press("Alt+PageUp")
    await expect(page.locator("#hud-properties .prop-tabs button.active")).toHaveText("Section")
    expect(await page.evaluate(() => playback.frame.index)).toBe(0) // not "previous section"
    expect(errors).toEqual([])
})

test("Space on a group's summary folds it instead of going to the next frame", async ({ page }) => {
    const errors = await start(page)
    const summary = page.locator("#hud-properties .prop-tab-content.active details[data-group=Timing] summary")
    await summary.focus()
    await page.keyboard.press("Space")
    await expect(page.locator("#hud-properties .prop-tab-content.active details[data-group=Timing]")).not.toHaveAttribute("open")
    expect(await page.evaluate(() => playback.frame.index)).toBe(0)
    expect(errors).toEqual([])
})

test("typing into a number field previews it, the whole edit is one undo step", async ({ page }) => {
    const errors = await start(page)
    const duration = field(page, "duration", "ARTICLE")
    await duration.fill("")
    await duration.pressSequentially("42")
    await expect.poll(() => page.evaluate(() => $("#a1").attr("sli-duration"))).toBe("42") // previewed, before any change event
    await expect(duration).toBeFocused() // the re-render did not steal the cursor
    await duration.press("Tab")
    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => $("#a1").attr("sli-duration"))).toBe("1")
    expect(errors).toEqual([])
})

test("the panel stays quick: re-rendering it for a frame takes milliseconds", async ({ page }) => {
    const errors = await start(page, POINTS, 1)
    const ms = await page.evaluate(async () => {
        const panel = playback.hud.propertyPanel
        await panel.render() // warm (docs memo)
        const t = performance.now()
        for (let i = 0; i < 20; i++) {
            await panel.render()
        }
        return (performance.now() - t) / 20
    })
    expect(ms).toBeLessThan(40)
    console.log(`properties panel render: ${ms.toFixed(1)} ms`)
    expect(errors).toEqual([])
})

test("a map frame offers the map properties, a text frame does not", async ({ page }) => {
    const MAP = "file://" + path.resolve(__dirname, "fixtures/map-export.html")
    const errors = await start(page, MAP, 2)
    await expect(field(page, "map-zoom", "ARTICLE-MAP")).toHaveValue("6")
    await expect(field(page, "map-animate", "ARTICLE-MAP")).toHaveValue("") // inherits the default
    await expect(field(page, "fit", "ARTICLE-MAP")).toHaveCount(0)
    await page.evaluate(() => playback.goToFrame(0))
    await expect(field(page, "fit", "ARTICLE")).toHaveCount(1)
    await expect(field(page, "map-zoom", "ARTICLE")).toHaveCount(0)
    expect(errors).toEqual([])
})

test("moving within a section keeps the Section and Main tabs, yet they show every change and fold", async ({ page }) => {
    const errors = await start(page)
    await page.evaluate(() => $("#hud-properties .prop-tab-content[data-level=Section]").attr("data-probe", "kept"))
    await page.evaluate(() => playback.goToFrame(1)) // #a2, the same section
    await expect(field(page, "step-shown", "ARTICLE")).toHaveValue("true") // the Frame tab follows
    await expect(page.locator("#hud-properties .prop-tab-content[data-level=Section]")).toHaveAttribute("data-probe", "kept")

    // a write anywhere renders them anew, with the new value
    await page.evaluate(() => playback.set_prop($("#a2").closest("section"), "duration", 5))
    await tab(page, "Section")
    await expect(field(page, "duration", "SECTION")).toHaveValue("5")

    // a group folded on one tab is folded on the kept ones too
    await tab(page, "Frame")
    await page.locator("#hud-properties .prop-tab-content.active details[data-group=Timing] summary").click()
    await page.evaluate(() => playback.goToFrame(0))
    await tab(page, "Section")
    await expect(page.locator("#hud-properties .prop-tab-content.active details[data-group=Timing]")).not.toHaveAttribute("open")

    // another section: its own tab
    await page.evaluate(() => playback.goToFrame(2))
    await expect(field(page, "duration", "SECTION")).toHaveValue("")
    expect(errors).toEqual([])
})

test("an inherited value says where it comes from, an own value does not", async ({ page }) => {
    const errors = await start(page)
    const source = (p, tag) => page.locator(`#hud-properties [data-property="${p}"][data-el-tag="${tag}"] .prop-source`)
    await expect(source("duration", "ARTICLE")).toHaveCount(0) // #a1 sets its own
    await page.evaluate(() => playback.set_prop($("#a1"), "duration", null))
    await expect(source("duration", "ARTICLE")).toHaveText("from section")
    await tab(page, "Section")
    await page.evaluate(() => playback.set_prop($("#a1").parent(), "duration", null))
    await expect(source("duration", "SECTION")).toHaveText("from main")
    await expect(source("transition", "SECTION")).toHaveCount(0) // a mere default comes from nowhere
    expect(errors).toEqual([])
})

test("Escape on a button of the panel gives the keys back to the presentation first, then closes the panel", async ({ page }) => {
    const errors = await start(page)
    await page.locator("#hud-properties .prop-tabs button", { hasText: "Main" }).focus()
    await page.keyboard.press("Escape")
    await expect(page.locator("#hud-properties")).toBeVisible()
    expect(await page.evaluate(() => $("#hud-properties")[0].contains(document.activeElement))).toBe(false)
    await page.keyboard.press("Escape")
    await expect(page.locator("#hud-properties")).toBeHidden()
    expect(await page.evaluate(() => playback.hud.grid_visible)).toBe(false)
    expect(errors).toEqual([])
})

test("the panorama row writes its tokens; x and y appear with a diagonal layout only", async ({ page }) => {
    const errors = await start(page, POINTS, 2)
    const panorama = field(page, "panorama", "IMG")
    await panorama.fill("none 8s")
    await panorama.press("Tab")
    await expect.poll(() => page.evaluate(() => playback.frame.$actor.attr("sli-panorama"))).toBe("none 8s")
    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => playback.frame.$actor.attr("sli-panorama"))).toBeUndefined()

    await expect(page.locator("#hud-properties [data-property=x]")).toHaveCount(0)
    await tab(page, "Main")
    await field(page, "spread-frames", "MAIN").selectOption("diagonal")
    await expect(page.locator("#hud-properties [data-property=x][data-el-tag=ARTICLE]")).toHaveCount(1)
    await expect(page.locator("#hud-properties [data-property=y][data-el-tag=ARTICLE]")).toHaveCount(1)
    expect(errors).toEqual([])
})

test("the tag-names badge opens the tag naming dialog", async ({ page }) => {
    const errors = await start(page)
    await tab(page, "Main")
    await page.locator("#hud-properties [data-property=tag-names][data-el-tag=MAIN] .prop-hotkey").click()
    await expect(page.locator(".ZebraDialog")).toBeVisible()
    expect(errors).toEqual([])
})

test("Ctrl+Z in a field undoes the typing only; Ctrl+Alt+Z undoes the change, Ctrl+Z does outside the field", async ({ page }) => {
    const errors = await start(page)
    const duration = () => page.evaluate(() => $("#a1").attr("sli-duration"))
    const input = field(page, "duration", "ARTICLE")
    await input.fill("4")
    await input.press("Tab") // `change`
    await expect.poll(duration).toBe("4")

    await input.focus()
    await page.keyboard.press("End")
    await page.keyboard.type("5")
    await expect(input).toHaveValue("45")
    await page.keyboard.press("Control+z")
    await expect(input).toHaveValue("4")
    expect(await duration()).toBe("4") // the presentation is untouched

    await page.keyboard.press("Control+Alt+z")
    await expect.poll(duration).toBe("1")

    await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement).blur())
    for (const redo of ["Control+y", "Control+Shift+z", "Control+Alt+Shift+z"]) {
        await page.keyboard.press(redo)
        await expect.poll(duration).toBe("4")
        await page.keyboard.press("Control+z")
        await expect.poll(duration).toBe("1")
    }
    expect(errors).toEqual([])
})
