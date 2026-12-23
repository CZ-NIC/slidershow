const path = require("path")
const { withPage, openWithFiles, markVideoStart, pressKeys, typeText, click, narrate } = require("../lib")
const { RANDOM_SUBDIR } = require("../demo-files")

/** docs/structure.md (The properties panel) — Alt+P (editing mode) lists every property of the frame; type
 * to filter, Enter goes to the first field, a drop-down changes the value live (the blurred backdrop
 * switched off), the × removes it again; Escape gives the keys back, the next one closes the panel.
 * Photo: the cream Fiat 500 (20260719_194735.jpg) – a 4:3 photo on the 16:10 screen, so a strip of the
 * backdrop shows at the sides. */
module.exports = () => withPage("properties", { record: true }, async page => {
    await openWithFiles(page, [path.join(RANDOM_SUBDIR, "20260719_194735.jpg"), path.join(RANDOM_SUBDIR, "20260719_195214.jpg")])
    await page.keyboard.press("Alt+e") // editing mode, unseen: its toast would cover the start
    await page.waitForTimeout(3500)
    markVideoStart(page)

    const once = (keys, hold = 400) => p => pressKeys(p, keys, hold, { repeat: false })
    await narrate(page, [
        { caption: "Alt+P lists every property of the frame", before: 800, after: 1800, action: once(["Alt", "p"]) },
        { caption: "Type to filter …", before: 300, after: 600, action: p => typeText(p, "backdrop") },
        { caption: "… Enter, and the arrows pick a value – live", before: 300, after: 500, action: once(["Enter"], 200) },
        { before: 0, after: 500, action: once(["ArrowDown"], 200) },
        { before: 0, after: 1600, action: once(["ArrowDown"], 200) },
        { caption: "The × removes it again", before: 300, after: 1500, action: async p => {
            const x = p.locator("button.prop-reset:visible").first()
            await x.waitFor()
            const b = await x.boundingBox()
            await click(p, b.x + b.width / 2, b.y + b.height / 2)
        } },
        { caption: "Escape gives the keys back, the next one closes it", before: 300, after: 700, action: once(["Escape"], 200) },
        { before: 0, after: 1200, action: once(["Escape"], 200) },
    ])
})
