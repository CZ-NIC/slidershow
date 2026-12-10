// A frame with presenter's notes shows a 📝 on its grid / ribbon tile (Hud._fillNotesBadge), kept live
// through every notes edit, its undo and redo (Frame.set_notes → Hud.refresh_notes_badge).
const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/notes.html")

/** The notes badge of the frame `index` in `container` (#hud-grid / #hud-thumbnails). */
const badge = (page, index, container = "#hud-grid") =>
    page.locator(`${container} frame-preview[data-ref="${index}"] .notes-badge`)

async function start(page, hash) {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await page.goto(`${FIXTURE}#1?start${hash}`)
    await expect.poll(() => page.evaluate(() =>
        typeof playback !== "undefined" && playback.operation?.switches?.some(h => h.enabled))).toBe(true)
    await page.evaluate(() => playback.hud._help = [{ page: "structure", text: "#" }])
    return errors
}

test("grid tiles mark the frames that carry notes, with the first line in the tooltip", async ({ page }) => {
    const errors = await start(page, "&grid")

    await expect(badge(page, 0)).toBeVisible()
    await expect(badge(page, 0)).toHaveText("📝")
    await expect(badge(page, 0)).toHaveAttribute("title", "Presenter's notes: Note **before** the frame.")
    await expect(badge(page, 1)).toBeVisible() // the comment inside the frame counts the same
    await expect(badge(page, 2)).toBeHidden()  // no notes – nothing shown
    await expect(badge(page, 2)).toHaveText("")
    expect(errors).toEqual([])
})

test("the badge follows a notes edit live, its undo and its redo", async ({ page }) => {
    const errors = await start(page, "&grid&editing")
    await expect(badge(page, 2)).toBeHidden()

    // written through the dialog (Alt+Shift+n), with a multi-line text – the tooltip takes the first line
    await page.evaluate(() => playback.goToFrame(2))
    await page.evaluate(() => playback.operation._notesDialog())
    const dialog = page.locator(".ZebraDialog:visible")
    await dialog.locator(".notes-editor textarea").fill("\nWrap it up.\nThen questions.")
    await dialog.getByRole("link", { name: "Ok" }).click()

    await expect(badge(page, 2)).toBeVisible()
    await expect(badge(page, 2)).toHaveAttribute("title", "Presenter's notes: Wrap it up.")

    await page.evaluate(() => playback.changes.undo())
    await expect(badge(page, 2)).toBeHidden()
    await page.evaluate(() => playback.changes.redo())
    await expect(badge(page, 2)).toBeVisible()

    // emptying notes (here the one before the frame) takes the badge away as well
    await page.evaluate(() => playback.goToFrame(0))
    await page.evaluate(() => playback.hud.toggle_properties())
    const field = page.locator("#hud-properties textarea[data-property=notes]")
    await field.fill("")
    await field.blur()
    await expect(badge(page, 0)).toBeHidden()
    await page.evaluate(() => playback.changes.undo())
    await expect(badge(page, 0)).toBeVisible()
    expect(errors).toEqual([])
})

test("the thumbnail ribbon shows the badge too", async ({ page }) => {
    const errors = await start(page, "&thumbnails")

    await expect(badge(page, 0, "#hud-thumbnails")).toBeVisible()
    await expect(badge(page, 2, "#hud-thumbnails")).toBeHidden()

    await page.evaluate(() => $(playback.$articles.get(2)).data("frame").set_notes("Fresh."))
    await expect(badge(page, 2, "#hud-thumbnails")).toBeVisible()
    expect(errors).toEqual([])
})
