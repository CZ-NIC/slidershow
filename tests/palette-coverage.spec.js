const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/basic.html")

/** Palette descriptions that exist, read straight from the registered commands. */
const descriptions = async page => {
    await expect(page.locator("#hud-menu button[data-hotkey]").first()).toBeAttached()
    return descriptions_(page)
}
const descriptions_ = page => page.evaluate(() => playback.hud.palette._commands.map(c => c.description))

test("every ribbon button has a command in the palette", async ({ page }) => {
    await page.goto(FIXTURE + "#1?start&editing&tagging")
    await expect(page.locator("#hud-menu button[data-hotkey]").first()).toBeAttached()

    const titles = await page.$$eval("#hud-menu button[data-hotkey]", buttons => buttons.map(b => b.getAttribute("title")))
    const commands = await descriptions(page)
    expect(titles.length).toBeGreaterThan(30)
    // a button may append its hotkeys to the title ("Next step (ArrowRight | …)")
    const missing = titles.filter(title => !commands.some(description => title === description || title.startsWith(description + " (")))
    expect(missing).toEqual([])
})

test("sections can be added from the palette", async ({ page }) => {
    await page.goto(FIXTURE + "#1?start")
    const commands = await descriptions(page)
    for (const name of ["Add section here", "Add section at the beginning", "Add section at the end"]) {
        expect(commands).toContain(name)
    }

    const before = await page.evaluate(() => $main.children("section").length)
    await page.keyboard.press("/")
    await page.locator("#command-palette input").fill("add section beg")
    await page.keyboard.press("Enter")
    expect(await page.evaluate(() => $main.children("section").length)).toBe(before + 1)
    // new section sits first in <main>
    expect(await page.evaluate(() => $main.children().first().is("section"))).toBe(true)
})

test("in the grid, adding a section to the beginning / end is offered once, by the presentation ribbon", async ({ page }) => {
    await page.goto(FIXTURE + "#1?start&grid")
    await expect(page.locator("#hud-grid frame-preview").first()).toBeAttached()
    const shown = await page.evaluate(() => playback.hud.palette._commands.filter(c => typeof c.isEnabled === "function" ? c.isEnabled() : c.isEnabled).map(c => c.description))
    expect(shown).toContain("Add subsection to the beginning of the presentation")
    expect(shown).toContain("Add subsection to the end of the presentation")
    expect(shown).not.toContain("Add section at the beginning")
    expect(shown).not.toContain("Add section at the end")
    expect(shown).toContain("Add section here")
})

test("the grid ribbon buttons are named searchably in the palette", async ({ page }) => {
    await page.goto(FIXTURE + "#1?start&grid")
    const commands = await descriptions(page)
    expect(commands).toContain("Add subsection to the beginning of this section")
    expect(commands).toContain("Add media frame to this section")
    expect(commands).toContain("Delete this section")
    expect(commands).toContain("Untag all frames in the presentation")
    expect(commands).toContain("Move section up, before the previous one")
})

test("'Add section here' puts an empty section right after the current frame, pinned in the grid", async ({ page }) => {
    await page.goto(FIXTURE + "#1?start&grid")
    await expect(page.locator("#hud-grid frame-preview").first()).toBeAttached()
    const current = await page.evaluate(() => playback.frame.$frame[0].outerHTML)
    await page.evaluate(() => playback.hud.palette._commands.find(c => c.description === "Add section here").callback())
    const placed = await page.evaluate(current => {
        const $s = playback.hud.grid.pasteTarget
        return [$s?.is("section"), $s?.children().length, $s?.prev()[0]?.outerHTML === current]
    }, current)
    expect(placed).toEqual([true, 0, true])
    await page.evaluate(() => playback.changes.undo())
    expect(await page.evaluate(() => $("main section:empty").length)).toBe(0)
})

test("a ribbon command from the palette acts on the pinned ribbon's section", async ({ page }) => {
    await page.goto(FIXTURE + "#1?start&grid")
    await expect(page.locator("#hud-grid frame-preview").first()).toBeAttached()
    const names = await page.evaluate(() => {
        $main.append($("<section sli-name='Other'><article>o</article></section><section sli-name='Pinned'><article>x</article></section>"))
        playback.reset()
        playback.hud.grid.togglePasteTarget($("section[sli-name='Pinned']"))
        playback.hud.palette._commands.find(c => c.description === "Move section up, before the previous one").callback()
        return $main.children("section[sli-name]").map((_, s) => s.getAttribute("sli-name")).get()
    })
    expect(names).toEqual(["Pinned", "Other"]) // not the cursor frame's section
})
