const { test, expect } = require("./base")
const path = require("path")

// Escape/Enter, phase 2 (issue 250): the grid is home. Escape closes the innermost open thing, one per
// press, and with nothing left heads for the grid; Enter toggles between the frame and the grid; the
// menu ☰ moved to F10 / Alt+h.

const fixture = name => "file://" + path.resolve(__dirname, `fixtures/${name}.html`)

async function start(page, name = "basic", hash = "#1?start") {
    await page.goto(fixture(name) + hash)
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index !== undefined),
        { timeout: 20000 }).toBe(true)
}

const gridVisible = page => page.evaluate(() => playback.hud.grid_visible)
const menuVisible = page => page.evaluate(() => playback.hud.menu_visible)
const index = page => page.evaluate(() => playback.index)
const gridReady = page => expect.poll(() => page.evaluate(() => playback.hud.grid_visible && playback.operation.grid.some(h => h.enabled))).toBe(true)

test.describe("the playback", () => {
    test("Escape opens the grid on the current frame, Enter enters the frame under the cursor", async ({ page }) => {
        await start(page, "basic", "#2?start")
        await page.keyboard.press("Escape")
        await gridReady(page)
        expect(await index(page)).toBe(1)
        await expect(page.locator("#hud-grid frame-preview[data-ref='1']")).toHaveClass(/current/)

        await page.keyboard.press("ArrowRight")
        await page.keyboard.press("Enter")
        await expect.poll(() => gridVisible(page)).toBe(false)
        await expect.poll(() => page.url()).toContain("#3")
    })

    test("Enter opens the grid too, Enter again goes back", async ({ page }) => {
        await start(page)
        await page.keyboard.press("Enter")
        await gridReady(page)
        await page.keyboard.press("Enter")
        await expect.poll(() => gridVisible(page)).toBe(false)
        expect(await index(page)).toBe(0)
    })

    test("in the grid with nothing to drop, Escape returns to the frame the grid was opened from", async ({ page }) => {
        await start(page, "basic", "#2?start")
        await page.keyboard.press("Escape")
        await gridReady(page)
        await page.keyboard.press("ArrowRight") // the cursor moves away…
        expect(await index(page)).toBe(2)
        await page.keyboard.press("Escape") // …yet Escape cancels: back where we were
        await expect.poll(() => gridVisible(page)).toBe(false)
        await expect.poll(() => page.url()).toContain("#2")
        expect(await index(page)).toBe(1)
    })

    test("the frame the grid was opened from deleted meanwhile, Escape lands on the cursor's one", async ({ page }) => {
        await start(page, "basic", "#2?start")
        await page.keyboard.press("Alt+e")
        await page.keyboard.press("g")
        await gridReady(page)
        await page.keyboard.press("Delete") // the cursor frame, i.e. the origin
        await expect.poll(() => page.evaluate(() => $("main article").length)).toBe(2)
        await page.keyboard.press("Escape")
        await expect.poll(() => gridVisible(page)).toBe(false)
        expect(await page.evaluate(() => playback.frame.$frame.text().trim())).not.toBe("Frame two")
    })

    test("a zoomed-in photo zooms out first, the next Escape opens the grid", async ({ page }) => {
        await start(page, "points", "#2?start") // an image without step points
        await page.keyboard.press("z")
        const scale = () => page.evaluate(() => playback.frame.zoom.wzoom_of(playback.frame.$actor)?.content.currentScale ?? 1)
        await expect.poll(scale).toBeGreaterThan(1)

        await page.keyboard.press("Escape")
        await expect.poll(scale).toBe(1)
        expect(await gridVisible(page)).toBe(false)

        await page.keyboard.press("Escape")
        await gridReady(page)
    })

    test("kiosk: Escape opens the grid and pauses the auto-forward, Escape again resumes it", async ({ page }) => {
        await page.goto(fixture("basic"))
        await page.locator(".play-mode[data-kiosk]").click()
        await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.moving)).toBe(true)
        await page.keyboard.press("Escape")
        await gridReady(page)
        expect(await page.evaluate(() => playback.moving)).toBe(false)
        await page.keyboard.press("Escape")
        await expect.poll(() => gridVisible(page)).toBe(false)
        expect(await page.evaluate(() => playback.moving)).toBe(true)
    })
})

test.describe("the overlays close one per press before the grid", () => {
    test("the palette shown alone, the menu, the properties panel", async ({ page }) => {
        await start(page)
        await page.keyboard.press("Alt+p")
        await expect(page.locator("#hud-properties")).toBeVisible()
        await page.keyboard.press("F10")
        await expect.poll(() => menuVisible(page)).toBe(true)

        await page.keyboard.press("Escape") // the menu (and the palette with it)
        expect(await menuVisible(page)).toBe(false)
        expect(await page.evaluate(() => playback.hud.palette_visible)).toBe(false)
        await expect(page.locator("#hud-properties")).toBeVisible()

        await expect(page.locator("#hud-properties input.prop-filter")).toBeFocused() // focused on opening
        await page.keyboard.press("Escape") // the filter is left, the panel stays
        await expect(page.locator("#hud-properties input.prop-filter")).not.toBeFocused()
        await expect(page.locator("#hud-properties")).toBeVisible()

        await page.keyboard.press("Escape") // the panel – right away, the menu still fading out
        await expect(page.locator("#hud-properties")).toBeHidden()
        expect(await gridVisible(page)).toBe(false)

        // the palette opened by "/" and left by a click stays shown alone
        await page.keyboard.press("/")
        await expect(page.locator("#command-palette input")).toBeFocused()
        await page.evaluate(() => document.activeElement.blur())
        await expect(page.locator("#command-palette")).toBeVisible()
        await page.keyboard.press("Escape")
        await expect(page.locator("#command-palette")).toBeHidden()
        expect(await gridVisible(page)).toBe(false)

        await page.keyboard.press("Escape")
        await gridReady(page)
    })

    test("over the grid, the menu closes first and the grid stays", async ({ page }) => {
        await start(page)
        await page.keyboard.press("g")
        await gridReady(page)
        await page.keyboard.press("Alt+h")
        await expect.poll(() => menuVisible(page)).toBe(true)
        await page.keyboard.press("Escape")
        expect(await menuVisible(page)).toBe(false)
        expect(await gridVisible(page)).toBe(true)
    })

    test("Enter on a form control in the properties panel stays there, the grid does not open", async ({ page }) => {
        await start(page, "props")
        await page.evaluate(() => playback.hud._help = []) // no docs fetch to re-render the panel later
        await page.keyboard.press("Alt+p")
        const duration = page.locator('#hud-properties [data-property="duration"][data-el-tag="ARTICLE"] input').first()
        await expect(duration).toBeVisible() // rendered
        // the panel has no checkbox/radio row of its own (the point editors do), so lend it one of each
        await page.evaluate(() => $("#hud-properties").append(
            "<input type=checkbox id=t-checkbox><input type=radio id=t-radio name=t-radio>"))
        const controls = [
            duration,
            page.locator("#hud-properties select").first(),
            page.locator("#t-checkbox"),
            page.locator("#t-radio"),
        ]
        for (const control of controls) {
            await control.focus()
            await page.keyboard.press("Enter")
            expect(await gridVisible(page), await control.evaluate(el => el.outerHTML)).toBe(false)
        }
        await page.evaluate(() => document.activeElement.blur())
        await page.keyboard.press("Enter") // outside the panel, Enter opens the grid as ever
        await gridReady(page)
    })

    test("an edited text is left first", async ({ page }) => {
        await start(page, "editing")
        await page.keyboard.press("Alt+e")
        await page.locator("main h1").click()
        await expect(page.locator("main h1")).toBeFocused()
        await page.keyboard.press("Escape")
        await expect(page.locator("main h1")).not.toBeFocused()
        expect(await gridVisible(page)).toBe(false)
        await page.keyboard.press("Escape")
        await gridReady(page)
    })
})

test.describe("the menu key", () => {
    test("F10 and Alt+h toggle the menu, during the playback and in the grid", async ({ page }) => {
        await start(page)
        await page.keyboard.press("F10")
        await expect.poll(() => menuVisible(page)).toBe(true)
        await page.keyboard.press("F10")
        await expect.poll(() => menuVisible(page)).toBe(false)
        await page.keyboard.press("Alt+h")
        await expect.poll(() => menuVisible(page)).toBe(true)
        await page.keyboard.press("Alt+h")
        await expect.poll(() => menuVisible(page)).toBe(false)
        expect(await gridVisible(page)).toBe(false)
    })

    test("F10 takes the key over from the browser", async ({ page }) => {
        await start(page)
        await page.evaluate(() => {
            window._f10 = null
            // capture: WebHotkeys stops the propagation of a key it handled
            window.addEventListener("keydown", e => { if (e.key === "F10") setTimeout(() => window._f10 = e.defaultPrevented) }, true)
        })
        await page.keyboard.press("F10")
        await expect.poll(() => page.evaluate(() => window._f10)).toBe(true)
    })

    test("the splash screen hint names the new keys", async ({ page }) => {
        await page.goto(fixture("basic"))
        await expect(page.locator("#menu-hint")).toContainText("F10")
        await expect(page.locator("#menu-hint")).toContainText("grid")
    })
})

test.describe("the aux window forwards everything to the projector", () => {
    async function openAux(page, context) {
        await start(page)
        const url = await page.evaluate(() => location.href.split("#")[0] + `?controller=${playback.aux_window.instance_id}`)
        const aux = await context.newPage()
        await aux.goto(url)
        await expect(aux.locator("#aux_window")).toBeVisible()
        return aux
    }

    test("Escape and Enter open and leave the grid of the master", async ({ page, context }) => {
        const aux = await openAux(page, context)
        await aux.locator("body").press("Escape")
        await expect.poll(() => gridVisible(page)).toBe(true)
        await aux.locator("body").press("Enter")
        await expect.poll(() => gridVisible(page)).toBe(false)
        await aux.locator("body").press("F10")
        await expect.poll(() => menuVisible(page)).toBe(true)
    })

    test("nothing is forwarded while the aux window's own dialog is open", async ({ page, context }) => {
        const aux = await openAux(page, context)
        await aux.evaluate(() => aux_window.layout_dialog())
        await expect(aux.locator(".ZebraDialog")).toBeVisible()
        await aux.evaluate(() => document.activeElement?.blur())
        await aux.keyboard.press("g")
        await aux.keyboard.press("Enter")
        await page.waitForTimeout(500)
        expect(await gridVisible(page)).toBe(false)
    })
})
