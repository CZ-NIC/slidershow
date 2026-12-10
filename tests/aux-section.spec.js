const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/sections.html")

test("the aux window names the current section and the next one when it changes", async ({ page }) => {
    await page.goto(FIXTURE)
    await page.locator("#start").click()
    const [aux] = await Promise.all([
        page.context().waitForEvent("page"),
        page.evaluate(() => playback.aux_window.open())
    ])
    await aux.waitForLoadState()
    const current = aux.locator(".aux-slot[data-pane=current] .aux-section")
    const next = aux.locator(".aux-slot[data-pane=next] .aux-section")
    const notes = aux.locator(".aux-slot[data-pane=notes] .aux-section")

    /** Go to the frame and wait for the aux window to show it. */
    const go = async (index, text) => {
        await page.evaluate(i => playback.goToFrame(i), index)
        await expect(aux.locator(".aux-slot[data-pane=current] frame-preview")).toContainText(text)
    }

    await go(0, "Jana one")
    await expect(current).toHaveText("Jana")
    await expect(next).toBeHidden() // still Jana – nothing to announce
    await expect(notes).toBeHidden()

    await go(1, "Jana two")
    await expect(current).toHaveText("Jana")
    await expect(next).toHaveText("→ Petr") // sli-name stands in for a missing sli-title

    await go(2, "Petr one")
    await expect(current).toHaveText("Petr")
    // an unnamed subsection goes by the grid's placeholder, under the named section it lies in
    await expect(next).toHaveText("→ Petr / Section")

    await go(3, "unnamed subsection")
    await expect(current).toHaveText("Petr / Section")
    await expect(next).toHaveText("→ Encore") // a named subsection is the innermost name

    await go(4, "encore")
    await expect(current).toHaveText("Encore")
    await expect(next).toBeHidden() // an unnamed section has nothing to show

    await go(5, "Unnamed")
    await expect(current).toBeHidden()
})
