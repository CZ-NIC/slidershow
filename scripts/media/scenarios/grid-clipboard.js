const { withPage, openCustomPresentation, markVideoStart, openGridSilently, pressKeys, narrate } = require("../lib")
const { tripSections } = require("../demo-files")

/** docs/organizing.md (Multi-selection: copy / cut / paste) — Shift+Arrow picks two frames, Ctrl+X cuts
 * them, a glowing marker then shows where Ctrl+V would put them as the cursor moves; the pasted frames
 * stay selected, and Ctrl+Alt+Z (undo) puts them back – and onto the clipboard again.
 * The two cut are Lipari's harbour and marina; they land in Prague.
 * The ready-made trip from demo-files.js, without Countryside (Prague, Lipari, Garden). */
module.exports = () => withPage("grid-clipboard", { record: true }, async page => {
    await openCustomPresentation(page, tripSections(["Prague", "Lipari", "Garden"]))
    await page.locator("main article img").first().waitFor()
    await openGridSilently(page)
    // Up/Down stop on each section ribbon: ↓ ribbon, ↓ Lipari's first row, → → onto the harbour
    for (const k of ["ArrowDown", "ArrowDown", "ArrowRight", "ArrowRight"]) {
        await page.keyboard.press(k)
    }
    await page.waitForTimeout(600)
    markVideoStart(page)

    const once = (keys, hold = 400) => p => pressKeys(p, keys, hold, { repeat: false })
    const step = (k, after = 450) => ({ before: 0, after, action: once([k], 200) })
    await narrate(page, [
        { caption: "Shift+Arrow selects the harbour and the marina", before: 1000, after: 500, action: once(["Shift", "ArrowRight"]) },
        { caption: "Ctrl+X cuts them", before: 300, after: 1000, action: once(["Control", "x"]) },
        { caption: "Move on: a marker glows where Ctrl+V would put them", before: 300, after: 450, action: once(["ArrowUp"], 200) },
        step("ArrowUp"),
        step("ArrowLeft", 1200),
        { caption: "Ctrl+V – the pasted frames stay selected", before: 300, after: 1600, action: once(["Control", "v"]) },
        { caption: "Ctrl+Alt+Z (undo) puts them back – onto the clipboard too", before: 300, after: 1800, action: once(["Control", "Alt", "z"]) },
    ])
})
