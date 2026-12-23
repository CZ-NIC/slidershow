const path = require("path")
const os = require("os")
const fs = require("fs")
const { execFileSync } = require("child_process")
const { withPage, openCustomPresentation, markVideoStart, narrate } = require("../lib")
const { SOURCE_DIR, RANDOM_SUBDIR } = require("../demo-files")

/** docs/images.md (sli-panorama) — a photo much wider than the screen is panned along, then zoomed out
 * to the whole of it; `tall` pans a portrait photo top to bottom.
 * The demo pool has no real panorama, so a 4:1 strip (the houses and boats along the shore) is cut out of the coastal harbour photo
 * (20260719_193254.jpg) on the fly; the tall one is the portrait dog by the canal (nyeOaywY.jpeg). */
module.exports = () => withPage("panorama", { record: true, crf: 42, width: 960 }, async page => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slidershow-pano-"))
    const wide = path.join(dir, "harbour-panorama.jpg")
    execFileSync("convert", [path.join(RANDOM_SUBDIR, "20260719_193254.jpg"), "-auto-orient",
        "-crop", "4080x1020+0+1500", "+repage", // the lower hillside, the houses and the boats
        "-resize", "4000x", "-quality", "85", wide])
    await openCustomPresentation(page, `
        <section sli-transition="fade" sli-transition-duration="0.8">
            <article><img src="file://${wide}" sli-panorama="6s"></article>
            <article><img src="file://${path.join(SOURCE_DIR, "nyeOaywY.jpeg")}" sli-panorama="tall 5s"></article>
        </section>`)
    await page.locator("main article img").first().waitFor()
    markVideoStart(page)

    await narrate(page, [
        { caption: "A wide photo is panned along …", before: 6600, after: 0 },
        { caption: "… then shown whole", before: 2200, after: 0 },
        { caption: `sli-panorama="tall" pans a portrait photo`, before: 200, after: 6800, action: p => p.keyboard.press("ArrowRight") },
    ])
    fs.rmSync(dir, { recursive: true, force: true })
})
