// Budget, not behaviour: the open properties panel follows every frame change. Browsing frames with it open
// must stay cheap – the time spent refreshing it per frame change is measured over a run through
// a section of photos (the Section and Main tabs stay the same all the way).
const { test, expect } = require("./base")
const path = require("path")

const TAGS = "file://" + path.resolve(__dirname, "fixtures/tags.html")

test("browsing frames with the properties panel open refreshes it in milliseconds", async ({ page }) => {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await page.goto(`${TAGS}#1?start&properties`)
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index !== undefined)).toBe(true)
    await expect(page.locator("#hud-properties")).toBeVisible()
    const { ms, renders, rows, frameRows } = await page.evaluate(async () => {
        playback.play_pause(false)
        playback.hud._help = [{ page: "structure", text: "### `sli-duration`\n\nHow long a frame lasts.\n" }]
        // a longer run through one section: clone the frames
        const $section = $main.find("section").first()
        const $frames = $section.children("article")
        for (let i = 0; i < 6; i++) {
            $frames.clone().appendTo($section)
        }
        playback.reset()
        const panel = playback.hud.propertyPanel
        let renders = 0, rows = 0
        const render = panel.render.bind(panel)
        panel.render = (...args) => { renders++; return render(...args) }
        const row = panel._row.bind(panel)
        panel._row = (...args) => { rows++; return row(...args) }
        const n = playback.$articles.length
        const rounds = 60
        /** Browse `rounds` frames, each change settled (the panel renders after a task at most). */
        const browse = async () => {
            const t = performance.now()
            for (let i = 0; i < rounds; i++) {
                playback.goToFrame(i % n)
                await new Promise(r => setTimeout(r, 0))
            }
            return performance.now() - t
        }
        await browse() // warm up
        // the panel's cost = browsing with it open minus browsing with it closed; the best of a few runs
        const closed = [], open = []
        for (let run = 0; run < 3; run++) {
            await panel.toggle()
            closed.push(await browse())
            await panel.toggle()
            renders = rows = 0
            open.push(await browse())
        }
        const frameRows = panel._rows()[0].rows.length
        return { ms: Math.max(0, Math.min(...open) - Math.min(...closed)) / rounds, renders: renders / rounds, rows: rows / rounds, frameRows }
    })
    console.log(`properties panel refresh per frame change: ${ms.toFixed(2)} ms, ${renders} renders, ${rows} rows built`)
    expect(renders).toBeLessThanOrEqual(1)
    // only the Frame tab is built anew – the Section and Main tabs of the same section are kept
    expect(rows).toBeLessThanOrEqual(frameRows)
    expect(ms).toBeLessThan(40) // a loose budget: the measure is noisy on a loaded machine
    expect(errors).toEqual([])
})
