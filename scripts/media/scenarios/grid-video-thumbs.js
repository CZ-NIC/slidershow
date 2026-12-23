const path = require("path")
const { withPage, openWithFiles, markVideoStart, openGridSilently, waitForGridSettled, pressKeys, moveMouse, narrate } = require("../lib")
const { SOURCE_DIR, RANDOM_SUBDIR } = require("../demo-files")

/** docs/organizing.md (Video previews) — a video tile shows a real shot from 10 % into the video and a
 * ▶ badge with its length; Alt+I cycles what it does under the mouse: auto (follows the pointer, plays
 * once the mouse rests), scrub, play, four shots.
 * All four demo videos (dog in the snow, dog at the wardrobe, dog on the grass, puppy in the leaves) among
 * a few photos; fewer columns (NumpadSubtract) so the tiles are big enough to see what plays. */
const FILES = [
    path.join(SOURCE_DIR, "gvHFMS4v.mp4"), // dog running down a snowy forest path, 21.8 s
    path.join(RANDOM_SUBDIR, "20260610_083025.jpg"), // two horses grazing
    path.join(SOURCE_DIR, "wardrobe_mystery.mp4"), // dog investigating a room, portrait, 37.5 s
    path.join(RANDOM_SUBDIR, "20260504_134033.jpg"), // tree canopy from below
    path.join(SOURCE_DIR, "UjF_UcwD.mp4"), // dog running across grass, 2.6 s
    path.join(SOURCE_DIR, "FrQ-v952.mp4"), // puppy in autumn leaves, 3.4 s
    path.join(RANDOM_SUBDIR, "20260418_084039.jpg"), // hillside village
    path.join(RANDOM_SUBDIR, "20260304_164938.jpg"), // pond at dusk
]

module.exports = () => withPage("grid-video-thumbs", { record: true }, async page => {
    await openWithFiles(page, FILES)
    await openGridSilently(page)
    for (let i = 0; i < 2; i++) { // 6 → 4 tiles on a row
        await page.keyboard.press("NumpadSubtract")
        await page.waitForTimeout(150)
    }
    await waitForGridSettled(page)
    await page.mouse.move(1180, 760) // off the tiles: a tile left under the mouse would start playing on its own
    await page.waitForTimeout(800) // the video stills are drawn after the tiles settle
    markVideoStart(page)

    const tiles = page.locator("#hud-grid frame-preview")
    const centre = async i => {
        const b = await tiles.nth(i).boundingBox()
        return { b, x: b.x + b.width / 2, y: b.y + b.height / 2 }
    }
    const snow = await centre(0)
    const grass = await centre(4)
    const once = keys => p => pressKeys(p, keys, 400, { repeat: false })
    const sweep = async (p, t, ms = 1400) => { // pointer across the tile, left to right
        await moveMouse(p, t.b.x + t.b.width * 0.1, t.y, { durationMs: 300 })
        await moveMouse(p, t.b.x + t.b.width * 0.9, t.y, { durationMs: ms, steps: 40 })
    }

    await narrate(page, [
        { caption: "Videos show a real shot and their length ▶", before: 2200, after: 200 },
        { caption: "auto: the video follows the pointer …", before: 500, after: 200, action: p => sweep(p, snow) },
        { caption: "… and plays when the mouse rests", before: 0, after: 2600, action: p => moveMouse(p, snow.x, snow.y, { durationMs: 300 }) },
        { caption: "Alt+I cycles the modes: scrub …", before: 300, after: 300, action: async p => {
            await moveMouse(p, 1180, 760, { durationMs: 300 }) // off the tiles, so nothing is hovered while switching
            await once(["Alt", "i"])(p)
        } },
        { before: 300, after: 600, action: p => sweep(p, grass, 1800) },
        { caption: "… play under the mouse …", before: 300, after: 200, action: async p => {
            await moveMouse(p, 1180, 760, { durationMs: 300 })
            await once(["Alt", "i"])(p)
        } },
        { before: 300, after: 2400, action: p => moveMouse(p, snow.x, snow.y, { durationMs: 500 }) },
        { caption: "… or four shots of every video", before: 300, after: 2600, action: async p => {
            await moveMouse(p, 1180, 760, { durationMs: 300 })
            await once(["Alt", "i"])(p)
        } },
    ])
})
