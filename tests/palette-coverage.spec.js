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

test("the grid ribbon buttons are named searchably in the palette", async ({ page }) => {
    await page.goto(FIXTURE + "#1?start&grid")
    const commands = await descriptions(page)
    expect(commands).toContain("Add subsection to the beginning")
    expect(commands).toContain("Add frame media")
    expect(commands).toContain("Delete section")
    expect(commands).toContain("Untag all frames in presentation")
})
