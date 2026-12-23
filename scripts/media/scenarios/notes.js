const path = require("path")
const { withPage, openWithFiles, markVideoStart, openGridSilently, waitForGridSettled, pressKeys, typeText, moveMouse, narrate } = require("../lib")
const { RANDOM_SUBDIR } = require("../demo-files")

/** docs/structure.md (presenter's notes) — write a frame's notes from the app (editing mode, Alt+Shift+N,
 * Ctrl+Enter saves) and spot the frames with notes by the 📝 on their grid tiles.
 * Photos: horses, village, tram, schooner. */
const FILES = ["20260610_083025.jpg", "20260418_100749.jpg", "20260701_145123.jpg", "20260722_150227.jpg"]
    .map(f => path.join(RANDOM_SUBDIR, f))

module.exports = () => withPage("notes", { record: true }, async page => {
    await openWithFiles(page, FILES)
    // big tiles (3 on a row) so the 13px 📝 can be seen at all – set silently, the grid closed again
    await openGridSilently(page)
    for (let i = 0; i < 3; i++) {
        await page.keyboard.press("NumpadSubtract")
    }
    await page.keyboard.press("g")
    await page.waitForTimeout(800)
    markVideoStart(page)

    const once = (keys, hold = 400) => p => pressKeys(p, keys, hold, { repeat: false })
    await narrate(page, [
        { caption: "Editing mode (Alt+E), then Alt+Shift+N …", before: 1200, after: 300, action: once(["Alt", "e"]) },
        { before: 200, after: 600, action: once(["Alt", "Shift", "n"]) },
        { caption: "… write what to say here", before: 200, after: 300, action: p => typeText(p, "The mare is Bára, the foal was born in May.", 45) },
        { caption: "Ctrl+Enter saves the notes", before: 300, after: 800, action: once(["Control", "Enter"]) },
        { caption: "Another frame, another note", before: 300, after: 200, action: once(["ArrowRight", ], 200) },
        { before: 200, after: 300, action: once(["ArrowRight"], 200) },
        { before: 300, after: 500, action: once(["Alt", "Shift", "n"]) },
        { before: 200, after: 300, action: p => typeText(p, "Tram no. 2 – ask who rode it.", 45) },
        { before: 200, after: 600, action: once(["Control", "Enter"]) },
        { caption: "In the grid, a 📝 marks the frames with notes", before: 300, after: 300, action: async p => {
            await once(["g"], 200)(p)
            await waitForGridSettled(p)
        } },
        { before: 600, after: 2200, action: async p => { // point at the badge of the first tile
            const b = await p.locator("#hud-grid frame-preview .notes-badge").first().boundingBox()
            // the cursor dot rests up and right of the badge, not over it
            await moveMouse(p, b.x + b.width + 14, b.y - 12, { durationMs: 700 })
            await p.evaluate(([x, y]) => window.__media?.pulse(x, y), [b.x + b.width / 2, b.y + b.height / 2])
        } },
    ])
})
