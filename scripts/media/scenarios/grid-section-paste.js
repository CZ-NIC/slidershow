const { withPage, openCustomPresentation, markVideoStart, openGridSilently, pressKeys, narrate } = require("../lib")
const { tripSections } = require("../demo-files")

/** docs/organizing.md (Putting a cut section elsewhere) — Ctrl+X on a pinned section ribbon cuts the whole
 * section; on another ribbon the bar and the badge show where Ctrl+V would put it, Tab switches to "into it
 * as its last subsection", Ctrl+V does it.
 * The ready-made trip from demo-files.js (Prague, Lipari, Garden, Countryside). */
module.exports = () => withPage("grid-section-paste", { record: true }, async page => {
    await openCustomPresentation(page, tripSections())
    await page.locator("main article img").first().waitFor()
    await openGridSilently(page)
    for (let i = 0; i < 3; i++) { // pin Countryside, silently
        await page.keyboard.press("Alt+PageDown")
    }
    await page.waitForTimeout(600)
    markVideoStart(page)

    const once = (keys, hold = 400) => p => pressKeys(p, keys, hold, { repeat: false })
    await narrate(page, [
        { caption: "Ctrl+X on a section's ribbon cuts the whole section", before: 1200, after: 1300, action: once(["Control", "x"]) },
        { caption: "Go where it belongs: the bar shows the spot", before: 300, after: 1500, action: once(["Alt", "PageUp"]) },
        { caption: "Tab: into that section instead", before: 300, after: 1700, action: once(["Tab"]) },
        { caption: "Ctrl+V puts it there", before: 300, after: 2200, action: once(["Control", "v"]) },
    ])
})
