const path = require("path")
const { withPage, openCustomPresentation, markVideoStart, pressKeys, narrate } = require("../lib")
const { SOURCE_DIR, RANDOM_SUBDIR } = require("../demo-files")

/** docs/images.md (Blurred backdrop) — a portrait photo on a landscape screen: the empty sides are
 * filled with a blurred copy of the photo instead of black bars; Shift+B cycles auto → none → blur.
 * Then a <figcaption> shown over the bottom of the next frame (docs/images.md, Caption).
 * Portrait photos: battle_dog.jpeg, nyeOaywY.jpeg (the dog on the lap / by the canal). */
module.exports = () => withPage("backdrop", { record: true }, async page => {
    const dog = path.join(SOURCE_DIR, "battle_dog.jpeg")
    const canal = path.join(SOURCE_DIR, "nyeOaywY.jpeg")
    await openCustomPresentation(page, `
        <section sli-transition="fade" sli-transition-duration="0.8">
            <article><img src="file://${dog}"></article>
            <article><img src="file://${canal}">
                <figcaption><i>A frosty walk along the canal</i><br><b>— January</b></figcaption>
            </article>
            <article><img src="file://${path.join(RANDOM_SUBDIR, "20260610_083025.jpg")}"></article>
        </section>`)
    await page.locator("main article img").first().waitFor()
    await page.waitForTimeout(1500)
    markVideoStart(page)

    const once = keys => p => pressKeys(p, keys, 400, { repeat: false })
    await narrate(page, [
        { caption: "A portrait photo: a blurred copy fills the sides", before: 2600, after: 300 },
        { caption: "Shift+B: plain black instead …", before: 300, after: 1600, action: once(["Shift", "b"]) },
        { caption: "… and back (blur behind slides too, or auto)", before: 300, after: 300, action: once(["Shift", "b"]) },
        { before: 200, after: 1400, action: once(["Shift", "b"]) },
        { caption: "A <figcaption> shows over the bottom of the frame", before: 400, after: 3000, action: once(["ArrowRight"]) },
    ])
})
