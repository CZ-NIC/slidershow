const { withPage, openCustomPresentation, markVideoStart, openGridSilently, pressKeys, typeText, narrate } = require("../lib")
const { tripSections } = require("../demo-files")

/** docs/organizing.md (Multi-selection: the section keys) — Alt+PageDown jumps from section to section
 * and pins it, F2 renames it, Ctrl+Up moves the whole section past its neighbour.
 * The ready-made trip from demo-files.js (Prague, Lipari, Garden, Countryside). */
module.exports = () => withPage("grid-section-keys", { record: true }, async page => {
    await openCustomPresentation(page, tripSections())
    await page.locator("main article img").first().waitFor()
    await openGridSilently(page)
    await page.waitForTimeout(500)
    markVideoStart(page)

    const once = (keys, hold = 400) => p => pressKeys(p, keys, hold, { repeat: false })
    await narrate(page, [
        { caption: "Alt+PageDown jumps to the next section", before: 1000, after: 700, action: once(["Alt", "PageDown"]) },
        { before: 0, after: 900, action: once(["Alt", "PageDown"]) },
        { caption: "F2 renames it", before: 300, after: 300, action: async p => {
            await once(["F2"])(p)
            await p.keyboard.press("Control+a")
        } },
        { before: 200, after: 200, action: p => typeText(p, "Villa garden") },
        { before: 100, after: 900, action: once(["Enter"], 200) },
        { caption: "Ctrl+Up moves the whole section up", before: 300, after: 1300, action: once(["Control", "ArrowUp"]) },
        { caption: "… and Ctrl+Down back", before: 300, after: 1500, action: once(["Control", "ArrowDown"]) },
    ])
})
