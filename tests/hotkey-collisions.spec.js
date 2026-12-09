// No two hotkeys may share a key while both are live. The groups are switched on and off by modes (editing,
// tagging, the grid, a video frame…), so a collision only shows in the state that enables both – walk the
// states and fail on any key two live hotkeys of the same scope claim. A collision once silently dropped a
// Global shortcut from the registry, the other one simply won.
const { test, expect } = require("./base")
const path = require("path")

const fixture = name => "file://" + path.resolve(__dirname, `fixtures/${name}.html`)

/**
 * Deliberate overlaps: groups that knowingly share keys, the later registered one taking them over while on.
 * (Digits are no such case – tagging displaces the video seeking behind Shift instead, see displaceSeeking.)
 */
const ALLOWED = [
    // the grid's cursor keys (arrows, PageUp/Down, Space) take over the playthrough's while it is open
    ["Playthrough", "Grid"],
    // …and its Delete / Shift+Delete (the selection) over editing's (the frame, the element)
    ["Editing", "Grid"],
]

/** The live hotkeys grouped by their combination; a combination claimed twice within one scope is reported. */
async function collisions(page) {
    return page.evaluate(allowed => {
        const live = wh.getGroups().flatMap(({ name, hotkeys }) => hotkeys
            .filter(h => h.enabled && !(h.element && h.element.disabled))
            .map(h => ({ name, combination: h.combination, scope: h.scope ? String(h.scope) : "", hint: h.hint })))
        const by = {}
        for (const h of live) {
            (by[`${h.combination} @ ${h.scope}`] ??= []).push(h)
        }
        return Object.entries(by)
            .filter(([, hs]) => new Set(hs.map(h => h.hint)).size > 1) // the same command bound twice is no collision
            .filter(([, hs]) => !allowed.some(groups => hs.every(h => groups.includes(h.name))))
            .map(([key, hs]) => `${key}: ${hs.map(h => `${h.name} › ${h.hint}`).join(" | ")}`)
    }, ALLOWED)
}

async function boot(page, name, hash = "") {
    await page.goto(`${fixture(name)}#1?start${hash}`)
    await expect.poll(() => page.evaluate(() =>
        typeof playback !== "undefined" && playback.operation?.switches?.some(h => h.enabled))).toBe(true)
    await page.evaluate(() => playback.play_pause(false))
}

for (const [label, name, hash] of [
    ["a text frame", "basic", ""],
    ["a photo", "tags", ""],
    ["a video", "video-points", ""],
    ["editing mode", "basic", "&editing"],
    ["tagging mode", "tags", "&tagging"],
    ["tagging mode on a video", "video-points", "&tagging"],
    ["editing and tagging", "tags", "&editing&tagging"],
    ["the grid", "tags", "&grid"],
    ["the grid in tagging mode", "tags", "&grid&tagging"],
    ["the grid in editing mode", "tags", "&grid&editing"],
    ["a video in editing and tagging mode", "video-points", "&editing&tagging"],
    ["the properties panel", "tags", "&properties"],
]) {
    test(`no two live hotkeys share a key: ${label}`, async ({ page }) => {
        await boot(page, name, hash)
        expect(await collisions(page)).toEqual([])
    })
}
