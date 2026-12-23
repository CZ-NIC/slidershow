const path = require("path")
const { withPage, openCustomPresentation, markVideoStart, pressKeys, narrate } = require("../lib")
const { RANDOM_SUBDIR } = require("../demo-files")

/** docs/structure.md (sli-transition) — `fade` crossfades the frames, `move` (the default) flies the
 * camera over the canvas, `none` jumps. Sections set it, frames inherit it.
 * Photos: the Italian seaside series (marina, harbour, island, schooner, village, garden). */
const photo = f => `<article><img src="file://${path.join(RANDOM_SUBDIR, f)}"></article>`
module.exports = () => withPage("transition", { record: true, crf: 40, width: 960 }, async page => {
    await openCustomPresentation(page, `
        <section sli-transition="fade">
            ${["20260718_164503.jpg", "20260719_193254.jpg", "20260721_125807.jpg"].map(photo).join("\n")}
        </section>
        <section sli-transition="move">
            ${["20260722_150227.jpg", "20260720_073619.jpg", "20260719_194457.jpg"].map(photo).join("\n")}
        </section>`, { mainAttrs: `sli-start sli-transition-duration="1.2"` })
    await page.locator("main article img").first().waitFor()
    await page.waitForTimeout(1500)
    markVideoStart(page)

    const next = p => pressKeys(p, ["ArrowRight"], 300, { repeat: false })
    await narrate(page, [
        { caption: `sli-transition="fade" crossfades`, before: 1200, after: 1800, action: next },
        { before: 0, after: 1800, action: next },
        { caption: `"move" (the default) flies over the canvas`, before: 600, after: 2000, action: next },
        { before: 0, after: 2000, action: next },
        { before: 0, after: 2200, action: next },
    ])
})
