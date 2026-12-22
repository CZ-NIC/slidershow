const { test, expect } = require("./base")
const path = require("path")

// Escape/Enter: keys landing where they do not belong – the splash screen, the
// Zebra dialogs, the HUD buttons, the edited text, the command palette and the fields, the grid.

const fixture = name => "file://" + path.resolve(__dirname, `fixtures/${name}.html`)

async function start(page, name = "basic") {
    await page.goto(fixture(name))
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")
}

const menuVisible = page => page.evaluate(() => $("#hud-menu").is(":visible"))
const frameCount = page => page.evaluate(() => $("main article").length)
const gridVisible = page => page.evaluate(() => playback.hud.grid_visible)
/** The grid's hotkeys get enabled a bit after the grid shows. */
async function openGrid(page) {
    await page.keyboard.press("g")
    await expect.poll(() => page.evaluate(() => playback.hud.grid_visible && playback.operation.grid.some(h => h.enabled))).toBe(true)
    await expect(page.locator("#hud-grid frame-preview.current")).toBeVisible() // the cursor a key acts on
}
/** Let the 500 ms menu fades settle before reading whether it changed. */
const settle = page => page.waitForTimeout(700)

test.describe("splash screen", () => {
    test("Escape does not open the playback menu, neither at the start nor after the presentation", async ({ page }) => {
        await page.goto(fixture("basic"))
        await page.keyboard.press("Escape")
        await settle(page)
        expect(await menuVisible(page)).toBe(false)
        await expect(page.locator("#command-palette")).toBeHidden()

        await page.locator("#start").click()
        await page.keyboard.press("Alt+Shift+m")
        await expect(page.locator("menu")).toBeVisible()
        await page.keyboard.press("Escape")
        await settle(page)
        expect(await menuVisible(page)).toBe(false)
        await expect(page.locator("#command-palette")).toBeHidden()
    })

    test("Delete does not remove a frame unseen (editing mode, grid)", async ({ page }) => {
        await start(page)
        await page.keyboard.press("Alt+e")
        await openGrid(page)
        await page.keyboard.press("Alt+Shift+m")
        await expect(page.locator("menu")).toBeVisible()
        await page.locator("body").press("Delete")
        await page.keyboard.press("Shift+Delete")
        expect(await frameCount(page)).toBe(3)
    })

    test("Enter starts the presentation after leaving it from the grid", async ({ page }) => {
        await start(page)
        await openGrid(page)
        await page.keyboard.press("Alt+Shift+m")
        await expect(page.locator("menu")).toBeVisible()
        expect(await gridVisible(page)).toBe(false)
        await page.keyboard.press("Enter")
        await expect(page.locator("menu")).toBeHidden()
        expect(await page.evaluate(() => $hud.is(":visible"))).toBe(true)
    })

    test("the groups come back with the presentation", async ({ page }) => {
        await start(page)
        await page.keyboard.press("Alt+e")
        await page.keyboard.press("Alt+Shift+m")
        await page.locator("#start").click()
        await expect(page.locator("menu")).toBeHidden()
        expect(await page.evaluate(() => [playback.operation.editing, playback.operation.properties, playback.operation.general]
            .map(g => g.some(h => h.enabled)))).toEqual([true, true, true])
        await openGrid(page)
    })
})

test.describe("dialogs keep Escape and Enter", () => {
    test("Escape closes F1 help without toggling the menu", async ({ page }) => {
        await start(page)
        const before = await menuVisible(page)
        await page.keyboard.press("F1")
        await expect(page.locator(".ZebraDialog")).toBeVisible()
        await expect(page.locator(".ZebraDialogBackdrop")).toBeVisible()
        await page.keyboard.press("Escape")
        await expect(page.locator(".ZebraDialog")).toHaveCount(0)
        await settle(page)
        expect(await menuVisible(page)).toBe(before)
    })

    test("Enter in the grid navigation help (Alt+?) closes the dialog, not the grid", async ({ page }) => {
        await start(page)
        await openGrid(page)
        await page.keyboard.press("Alt+?")
        await expect(page.locator(".ZebraDialog")).toBeVisible()
        await page.keyboard.press("Enter")
        await page.keyboard.press("Escape")
        await expect(page.locator(".ZebraDialog")).toHaveCount(0)
        expect(await gridVisible(page)).toBe(true)
    })

    test("Enter on the focused Ok of a dialog over the grid confirms the dialog, not the grid", async ({ page }) => {
        await start(page)
        await openGrid(page)
        await page.evaluate(() => playback.hud.ok("Title", "Text"))
        await page.locator(".ZebraDialog a", { hasText: "Ok" }).focus()
        await page.keyboard.press("Enter")
        await expect(page.locator(".ZebraDialog")).toHaveCount(0)
        expect(await gridVisible(page)).toBe(true)
    })

    test("rename (F2): Escape cancels, Enter renames, the page gets neither", async ({ page }) => {
        await start(page)
        const before = await menuVisible(page)
        await page.keyboard.press("F2")
        await expect(page.locator(".ZebraDialog input")).toBeFocused()
        await page.keyboard.press("Escape")
        await expect(page.locator(".ZebraDialog")).toHaveCount(0)
        await settle(page)
        expect(await menuVisible(page)).toBe(before)

        await page.keyboard.press("F2")
        await page.locator(".ZebraDialog input").fill("Renamed")
        await page.keyboard.press("Enter")
        await expect(page.locator(".ZebraDialog")).toHaveCount(0)
        await expect.poll(() => page.evaluate(() => presentation_name())).toBe("Renamed")
    })

    test("go to frame (Alt+g): typing digits and Enter stay in the dialog", async ({ page }) => {
        await start(page)
        await page.keyboard.press("Alt+g")
        await expect(page.locator(".ZebraDialog input")).toBeFocused()
        await page.keyboard.type("3")
        await page.keyboard.press("Enter")
        await expect(page.locator(".ZebraDialog")).toHaveCount(0)
        await expect.poll(() => page.url()).toContain("#3")
        expect(await gridVisible(page)).toBe(false)
    })

    test("presenter's notes: Escape and Enter belong to the textarea", async ({ page }) => {
        await start(page)
        await page.keyboard.press("Alt+e")
        await page.keyboard.press("Alt+Shift+n")
        await expect(page.locator(".notes-editor textarea")).toBeFocused()
        await page.keyboard.type("line")
        await page.keyboard.press("Enter")
        await page.keyboard.type("g") // no grid
        expect(await page.locator(".notes-editor textarea").inputValue()).toBe("line\ng")
        expect(await gridVisible(page)).toBe(false)
        const before = await menuVisible(page)
        await page.keyboard.press("Escape")
        await expect(page.locator(".ZebraDialog")).toHaveCount(0)
        await settle(page)
        expect(await menuVisible(page)).toBe(before)
    })

    test("a toast does not silence the hotkeys and does not swallow Escape", async ({ page }) => {
        await start(page)
        await page.keyboard.press("Shift+l") // toasts "Loop presentation enabled"
        await expect(page.locator(".hud-info-toast")).toBeVisible()
        await page.keyboard.press("Escape") // the grid
        await expect.poll(() => gridVisible(page)).toBe(true)
    })
})

test("suspendHotkeys() nests: an outer release does not bring the hotkeys back early", async ({ page }) => {
    await start(page)
    await page.evaluate(() => {
        window.releaseOuter = playback.operation.suspendHotkeys()
        window.releaseInner = playback.operation.suspendHotkeys()
        releaseOuter()
        releaseOuter() // idempotent
    })
    await page.keyboard.press("g")
    await settle(page)
    expect(await gridVisible(page)).toBe(false)

    await page.evaluate(() => releaseInner())
    await page.keyboard.press("g")
    await expect.poll(() => gridVisible(page)).toBe(true)
    // the grid group was enabled meanwhile – still in charge of its Escape/arrows
    expect(await page.evaluate(() => playback.operation.grid.some(h => h.enabled))).toBe(true)
})

test.describe("HUD buttons keep no focus after a mouse click", () => {
    test("Enter does not press the clicked button again and Space goes on", async ({ page }) => {
        await start(page)
        await page.keyboard.press("F10") // menu
        await expect(page.locator("#hud-menu")).toBeVisible()
        await page.locator("#hud-menu button[data-hotkey=j]").click()
        await expect(page.locator("#hud-thumbnails")).toBeVisible()
        expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BUTTON")

        await page.keyboard.press("Enter") // the page's: opens the grid
        await expect.poll(() => gridVisible(page)).toBe(true)
        await expect(page.locator("#hud-thumbnails")).toBeVisible()
        await page.keyboard.press("Enter") // and back
        await expect.poll(() => gridVisible(page)).toBe(false)
        await page.keyboard.press("Space")
        await expect.poll(() => page.url()).toContain("#2")
    })

    test("in the grid, Enter enters the frame instead of pressing the clicked button", async ({ page }) => {
        await start(page)
        await openGrid(page)
        await page.keyboard.press("F10")
        await expect(page.locator("#hud-menu")).toBeVisible()
        await page.evaluate(() => { window.clicks = 0; $("#hud-menu button[data-hotkey=Alt\\+a]").on("click", () => window.clicks++) })
        await page.locator("#hud-menu button[data-hotkey='Alt+a']").click()
        expect(await page.evaluate(() => window.clicks)).toBe(1)
        await page.keyboard.press("Enter")
        await expect.poll(() => gridVisible(page)).toBe(false)
        expect(await page.evaluate(() => window.clicks)).toBe(1)
    })

    test("the edited text keeps the focus when a button is clicked", async ({ page }) => {
        await start(page, "editing")
        await page.keyboard.press("Alt+e")
        await page.keyboard.press("F10")
        await page.locator("main li").first().click()
        await expect(page.locator("main li").first()).toBeFocused()
        await page.locator("#hud-menu button[data-hotkey=j]").click()
        await expect(page.locator("main li").first()).toBeFocused()
    })

    test("a button reached by Tab is pressed by Enter (Chromium)", async ({ page, browserName }) => {
        test.skip(browserName !== "chromium", "Firefox starts Tab from the previous focus after a mousedown preventDefault")
        await start(page)
        await page.keyboard.press("F10")
        await expect(page.locator("#hud-menu")).toBeVisible()
        await page.evaluate(() => { window.clicked = []; $("#hud-menu button").on("click", e => window.clicked.push(e.currentTarget.dataset.hotkey)) })
        await page.locator("#hud-menu button[data-hotkey=j]").click()
        await page.keyboard.press("Tab")
        const focused = await page.evaluate(() => document.activeElement.dataset.hotkey)
        expect(focused).toBeTruthy()
        await page.keyboard.press("Enter")
        expect(await page.evaluate(() => window.clicked)).toEqual(["j", focused])
    })
})

test.describe("editing: Enter, Delete, Shift+Delete in the edited element", () => {
    test.beforeEach(async ({ page }) => {
        await start(page, "editing")
        await page.keyboard.press("Alt+e")
        await expect.poll(() => page.evaluate(() => playback.editing_mode)).toBe(true)
    })
    const items = page => page.evaluate(() => $("main article").first().find("li").map((_, el) => el.textContent).get())
    const noDivs = async page => expect(await page.evaluate(() => $("main article").first().find("div").length)).toBe(0)

    test("Enter in a list item inserts the next one (undoable)", async ({ page }) => {
        await page.locator("main li").first().click()
        await expect(page.locator("[data-role~='stop-editing']")).toBeEnabled() // hud.js finds it by data-role
        await page.keyboard.press("End")
        await page.keyboard.press("Enter")
        expect(await items(page)).toEqual(["first", "", "second"])
        await expect(page.locator("main li").nth(1)).toBeFocused()
        await page.keyboard.type("new")
        expect(await items(page)).toEqual(["first", "new", "second"])
        await noDivs(page)

        await page.keyboard.press("Escape") // stop editing
        await expect(page.locator("main li").nth(1)).not.toBeFocused()
        await page.keyboard.press("Control+Alt+z")
        expect(await items(page)).toEqual(["first", "second"])
    })

    test("Enter in a heading or a paragraph ends the editing; Shift+Enter breaks the line", async ({ page }) => {
        const $h1 = page.locator("main h1")
        await $h1.click()
        await page.keyboard.press("End")
        await page.keyboard.press("Enter")
        await expect($h1).not.toBeFocused()
        expect(await $h1.textContent()).toBe("Heading")
        expect(await items(page)).toEqual(["first", "second"]) // no <li> after a heading

        const $p = page.locator("main p").first()
        await $p.click()
        await page.keyboard.press("End")
        await page.keyboard.press("Shift+Enter")
        await expect($p).toBeFocused()
        expect(await $p.evaluate(el => el.querySelector("br") !== null)).toBe(true)
        await page.keyboard.press("Enter")
        await expect($p).not.toBeFocused()
        await noDivs(page)
    })

    test("Delete deletes a character, removes an empty element only; Shift+Delete removes any", async ({ page }) => {
        await page.locator("main li").first().click()
        await page.keyboard.press("Home")
        await page.keyboard.press("Delete")
        expect(await items(page)).toEqual(["irst", "second"])

        for (let i = 0; i < 4; i++) {
            await page.keyboard.press("Delete")
        }
        expect(await items(page)).toEqual(["", "second"])
        await page.keyboard.press("Delete") // the empty item goes away
        await expect.poll(() => items(page)).toEqual(["second"])
        expect(await frameCount(page)).toBe(4)

        await page.locator("main li").first().click()
        await page.keyboard.press("Shift+Delete")
        await expect.poll(() => items(page)).toEqual([])
        expect(await frameCount(page)).toBe(4)
    })
})

test.describe("Escape in the command palette and in the fields", () => {
    test("Escape closes the palette at once – a following key is a hotkey again", async ({ page }) => {
        await start(page)
        await page.keyboard.press("/")
        await expect(page.locator("#command-palette input")).toBeFocused()
        await page.keyboard.press("Escape")
        await expect(page.locator("#command-palette input")).not.toBeFocused()
        await page.keyboard.press("g") // during the fade
        expect(await page.locator("#command-palette input").inputValue()).toBe("")
        await expect.poll(() => gridVisible(page)).toBe(true)
        await expect(page.locator("#command-palette")).toBeHidden()
    })

    test("in the grid with a selection, the first Escape closes the palette, the second clears the selection", async ({ page }) => {
        await start(page)
        await openGrid(page)
        await page.keyboard.press("Space")
        const selection = () => page.evaluate(() => playback.hud.grid.selection.size)
        await expect.poll(selection).toBe(1)
        await page.keyboard.press("/")
        await expect(page.locator("#command-palette input")).toBeFocused()

        await page.keyboard.press("Escape")
        await expect(page.locator("#command-palette input")).not.toBeFocused()
        await expect(page.locator("#command-palette")).toBeHidden()
        expect(await selection()).toBe(1)

        await page.keyboard.press("Escape")
        await expect.poll(selection).toBe(0)
        expect(await gridVisible(page)).toBe(true)
    })

    test("the properties filter: Escape clears the text, leaves the field, then closes the panel", async ({ page }) => {
        await start(page)
        await page.keyboard.press("Alt+p")
        const $filter = page.locator("input.prop-filter")
        await $filter.click()
        await page.keyboard.type("dur")

        await page.keyboard.press("Escape")
        await expect($filter).toHaveValue("")
        await expect($filter).toBeFocused()

        await page.keyboard.press("Escape") // the empty field is left
        await expect($filter).not.toBeFocused()
        await expect(page.locator("#hud-properties")).toBeVisible()

        await page.keyboard.press("Escape")
        await expect(page.locator("#hud-properties")).toBeHidden()
        expect(await gridVisible(page)).toBe(false)
        expect(await menuVisible(page)).toBe(false)
    })

    test("the inline section rename discards on Escape, the grid gets nothing", async ({ page }) => {
        await start(page)
        await openGrid(page)
        const before = await menuVisible(page)
        const $name = page.locator("#hud-grid section-controller .section-title-name", { hasText: "Section" })
        await $name.click()
        const $input = page.locator(".section-title-input")
        await expect($input).toBeFocused()
        await page.evaluate(() => playback.hud.grid.toggleSelect(1)) // (the click itself drops a selection)
        await page.keyboard.type("Renamed")
        await page.keyboard.press("Control+a") // the input's, not the grid's "Select all"
        await page.keyboard.press("Escape")
        await expect($input).toHaveCount(0)
        await expect($name).toHaveText("Section")
        expect(await page.evaluate(() => playback.hud.grid.selection.size)).toBe(1)
        await settle(page)
        expect(await menuVisible(page)).toBe(before)
        expect(await page.evaluate(() => wh.suspended)).toBe(false)
    })
})

test("Alt+m on a frame without a video does not end the presentation", async ({ page }) => {
    await start(page)
    await page.keyboard.press("Alt+m")
    await settle(page)
    await expect(page.locator("menu")).toBeHidden()
    expect(await page.evaluate(() => $hud.is(":visible"))).toBe(true)
})

test("Alt+n inserts a frame in editing mode, F2 renames the presentation", async ({ page }) => {
    await start(page)
    await page.keyboard.press("Alt+e")
    await page.keyboard.press("Alt+n")
    await expect.poll(() => frameCount(page)).toBe(4)
    await expect(page.locator(".ZebraDialog")).toHaveCount(0)
    await page.keyboard.press("F2")
    await expect(page.locator(".ZebraDialog input")).toBeVisible()
})

test.describe("grid", () => {
    test.beforeEach(async ({ page }) => {
        await start(page, "editing")
        await openGrid(page)
    })

    test("Alt+o on the cursor's own section pins its ribbon; arrows and Enter go on from there", async ({ page }) => {
        await page.keyboard.press("Alt+o")
        expect(await page.evaluate(() => playback.hud.grid.pasteTarget?.is($("main > section").first()))).toBe(true)
        await page.keyboard.press("ArrowRight")
        expect(await page.evaluate(() => playback.index)).toBe(2) // the first frame of the next section
        await page.keyboard.press("Enter")
        await expect.poll(() => gridVisible(page)).toBe(false)
        await expect.poll(() => page.url()).toContain("#3")
    })

    test("Escape drops the clipboard, the selection, the pin, one per press, then closes the grid", async ({ page }) => {
        await page.evaluate(() => {
            const g = playback.hud.grid
            g.toggleSelect(0)
            g.copySelection()
            g.pasteTarget = $("main > section").last()
        })
        const state = () => page.evaluate(() => {
            const g = playback.hud.grid
            return [!!g.clipboard, g.selection.size, !!g.pasteTarget]
        })
        expect(await state()).toEqual([true, 1, true])
        const before = await menuVisible(page)
        await page.keyboard.press("Escape")
        expect(await state()).toEqual([false, 1, true])
        await page.keyboard.press("Escape")
        expect(await state()).toEqual([false, 0, true])
        await page.keyboard.press("Escape")
        expect(await state()).toEqual([false, 0, false])
        expect(await gridVisible(page)).toBe(true)
        await page.keyboard.press("Escape")
        await expect.poll(() => gridVisible(page)).toBe(false)
        await settle(page)
        expect(await menuVisible(page)).toBe(before)
    })
})
