const path = require("path")
const { withPage, openWithFiles, markVideoStart, waitForGridSettled, pressKeys, narrate } = require("../lib")
const { RANDOM_SUBDIR } = require("../demo-files")

/** docs/playback.md (Controls) — Enter toggles between the frame and the grid; in the grid Enter enters the
 * frame under the cursor while Escape returns to the frame the grid was opened from; Escape closes the
 * innermost thing first (a zoomed photo), then leads to the grid.
 * Through openWithFiles (not a fixture): Z zooms, which needs the real file-intake sizing.
 * Photos: the Italian seaside series. */
const FILES = ["20260718_164503.jpg", "20260719_193254.jpg", "20260721_125807.jpg", "20260722_150227.jpg",
    "20260719_194457.jpg", "20260719_194735.jpg", "20260719_195214.jpg", "20260720_073619.jpg"]
    .map(f => path.join(RANDOM_SUBDIR, f))

module.exports = () => withPage("grid-enter-escape", { record: true }, async page => {
    await openWithFiles(page, FILES)
    // let the grid tiles get ready unseen, so the clip's Enter does not open onto spinners
    await page.keyboard.press("g")
    await page.locator("#hud-grid frame-preview").first().waitFor()
    await waitForGridSettled(page)
    await page.keyboard.press("g")
    await page.waitForTimeout(1000)
    markVideoStart(page)

    const once = (keys, hold = 400) => p => pressKeys(p, keys, hold, { repeat: false })
    const grid = async p => {
        await p.locator("#hud-grid frame-preview").first().waitFor()
        await waitForGridSettled(p)
    }
    await narrate(page, [
        { caption: "Enter opens the grid on the current frame", before: 1000, after: 300, action: async p => {
            await once(["Enter"])(p)
            await grid(p)
        } },
        { caption: "Look around …", before: 600, after: 300, action: once(["ArrowRight"], 200) },
        { before: 0, after: 600, action: once(["ArrowRight"], 200) },
        { caption: "… Escape returns to the frame you came from", before: 300, after: 1400, action: once(["Escape"]) },
        { caption: "Enter again, pick a frame …", before: 300, after: 300, action: async p => {
            await once(["Enter"])(p)
            await grid(p)
        } },
        { before: 300, after: 300, action: once(["ArrowDown"], 200) },
        { before: 0, after: 600, action: once(["ArrowRight"], 200) },
        { caption: "… and Enter enters it", before: 300, after: 1400, action: once(["Enter"]) },
        { caption: "Z zooms in …", before: 300, after: 1200, action: once(["z"]) },
        { caption: "Escape closes the innermost thing: the zoom …", before: 300, after: 1200, action: once(["Escape"]) },
        { caption: "… then it leads to the grid", before: 300, after: 1800, action: once(["Escape"]) },
    ])
})
