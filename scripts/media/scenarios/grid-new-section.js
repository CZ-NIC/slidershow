const path = require("path")
const { withPage, openWithFiles, markVideoStart, openGridSilently, waitForGridSettled, captionAt, pressKeys, typeText, moveMouse, narrate } = require("../lib")
const { RANDOM_SUBDIR } = require("../demo-files")

/** docs/organizing.md — new sections without the menus: Alt+X moves the selection into a new section,
 * Alt+Shift+X splits a section at the cursor, and dragging a thumbnail onto the "Drop here…" bar at the
 * bottom of the grid puts it into a new section. Each new section opens its name for typing.
 * Fixed photo slice: the Italian seaside series (see photos.json) – marina, harbour, garden, Fiat,
 * cactus, dog sign, village, fish, island, schooner – so the section names make sense. */
const FILES = [
    "20260718_164503.jpg", // marina
    "20260719_193254.jpg", // harbour
    "20260719_194457.jpg", // garden flowers
    "20260719_194735.jpg", // Fiat 500
    "20260719_195214.jpg", // cactus
    "20260719_195712.jpg", // "Attenti al cane" sign
    "20260720_073619.jpg", // village
    "20260721_125807.jpg", // island
    "20260722_150227.jpg", // schooner
    "20260720_203734.jpg", // fish
].map(f => path.join(RANDOM_SUBDIR, f))

module.exports = () => withPage("grid-new-section", { record: true }, async page => {
    await openWithFiles(page, FILES)
    await openGridSilently(page)
    await page.waitForTimeout(400)
    markVideoStart(page)

    const once = (keys, hold = 400) => p => pressKeys(p, keys, hold, { repeat: false })
    await narrate(page, [
        { caption: "Pick the garden photos: Shift+Arrow", before: 900, after: 200, action: async p => {
            await once(["ArrowRight"], 150)(p)
            await once(["ArrowRight"], 150)(p)
            for (let i = 0; i < 3; i++) {
                await once(["Shift", "ArrowRight"], 150)(p)
                await p.waitForTimeout(120)
            }
        } },
        { caption: "Alt+X puts them into a new section …", after: 500, action: once(["Alt", "x"]) },
        { caption: "… with its name ready to type", before: 300, after: 300, action: p => typeText(p, "Garden") },
        { before: 100, after: 900, action: once(["Enter"], 200) },
        { caption: "Alt+Shift+X splits a section at the cursor", before: 600, after: 200, action: async p => {
            await once(["Escape"], 150)(p) // drop the selection first, so it is clearly just a split
            for (const k of ["Home", "ArrowRight", "ArrowRight", "ArrowRight"]) { // onto the island
                await once([k], 150)(p)
                await p.waitForTimeout(150)
            }
        } },
        { before: 200, after: 500, action: once(["Alt", "Shift", "x"]) },
        { before: 200, after: 300, action: p => typeText(p, "Out at sea") },
        { before: 100, after: 900, action: once(["Enter"], 200) },
    ])
    await waitForGridSettled(page)

    // the fish – the 6th tile now: Section (marina, harbour, village), Out at sea (island, schooner, fish),
    // Garden (4) – drag it onto the bar that appears at the bottom of the grid. The caption moves to the
    // right meanwhile, else it covers the bar.
    const fish = page.locator("#hud-grid frame-preview").nth(5)
    await fish.scrollIntoViewIfNeeded()
    const box = await fish.boundingBox()
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await captionAt(page, "bottom-right", 70)
    await narrate(page, [
        { caption: "Or drop a photo on the bar ↓", before: 900, after: 300, action: async p => {
            const bar = p.locator("#hud-new-section-drop")
            // the bar shows only during a drag: start it, read its box, then glide onto it
            await moveMouse(p, from.x, from.y)
            await p.mouse.down()
            await p.mouse.move(from.x + 2, from.y + 2)
            await p.waitForTimeout(150)
            await moveMouse(p, from.x + 60, from.y + 40, { durationMs: 250 })
            await bar.waitFor({ state: "visible" })
            const b = await bar.boundingBox()
            await p.waitForTimeout(300)
            await moveMouse(p, b.x + b.width / 2, b.y + b.height / 2, { durationMs: 700 })
            await p.waitForTimeout(500)
            await p.mouse.up()
        } },
        { before: 300, after: 300, action: p => typeText(p, "Dinner") },
        { before: 100, after: 1500, action: once(["Enter"], 200) },
    ])
})
