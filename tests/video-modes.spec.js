// How a video tile pictures its video – the grid's (and the ribbon's) pick, and the aux window's own one:
// auto (thumbnail, scrub under the mouse, play once it rests), scrub, play, film (four shots) and thumb.
const { test, expect } = require("./base")
const path = require("path")
const fs = require("fs")

// Two 20 s video frames (data URIs, no sli-thumb) – see the fixture's comment.
const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/video-points.html")
const THUMB = "file://" + path.resolve(__dirname, "fixtures/thumb.gif")

/**
 * Open the presentation, add a third video frame that has a `sli-thumb` image (data-ref 2) and `extra` more
 * plain video frames, and open the grid unless `grid` is false.
 */
async function open(page, hash = "", { grid = true, extra = 0 } = {}) {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await page.goto(`${FIXTURE}#1?start${hash}`)
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index !== undefined)).toBe(true)
    await page.evaluate(({ thumb, extra }) => {
        const data = playback.$articles.eq(1).find("video").attr("src")
        $("<article><video></video></article>").find("video").attr({ "sli-src": data, "sli-thumb": thumb }).end().appendTo("main section")
        for (let i = 0; i < extra; i++) {
            $("<article><video></video></article>").find("video").attr("sli-src", data).end().appendTo("main section")
        }
        playback.reset()
    }, { thumb: THUMB, extra })
    if (grid) {
        await page.evaluate(() => playback.hud.grid_visible || playback.hud.toggle_grid())
        await settled(page)
    }
    return errors
}

/** Every grid tile has finished loading. */
async function settled(page) {
    await expect.poll(() => page.locator("#hud-grid frame-preview").count()).toBeGreaterThan(0)
    await expect.poll(() => page.locator("#hud-grid frame-preview.loading").count()).toBe(0)
}

const tile = (page, ref) => page.locator(`#hud-grid frame-preview[data-ref="${ref}"]`)
const live = (page, ref) => tile(page, ref).locator("video.sli-video-live")

/** The live video's state, or null when there is none. */
const liveState = (page, ref) => live(page, ref).evaluate(v => ({ paused: v.paused, time: v.currentTime }))
    .catch(() => null)

/** Put the mouse at `fraction` of the tile's width, halfway down. */
async function point(page, ref, fraction) {
    const box = await tile(page, ref).boundingBox()
    await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2)
}

/** Freeze the page's timers (the auto mode's dwell among them) – they move only by clock.runFor() from now on. */
async function freezeClock(page) {
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 50)
}

test("auto: the thumbnail at rest, scrubbing under the mouse, playing once the mouse rests", async ({ page }) => {
    await page.clock.install()
    const errors = await open(page)
    // at rest: the sli-thumb image where there is one, the still elsewhere
    await expect(tile(page, 2).locator("article > img")).toHaveAttribute("src", THUMB)
    await expect(tile(page, 1).locator("canvas.sli-video-still")).toHaveCount(1)
    await expect(page.locator("#hud-grid video")).toHaveCount(0)

    await freezeClock(page)
    await point(page, 1, .5)
    await expect(tile(page, 1)).toHaveAttribute("data-video-hover", "scrub")
    await expect(live(page, 1)).toHaveCount(1) // swapped in for the still once seeked
    await expect(tile(page, 1).locator("canvas.sli-video-still")).toHaveCount(0)
    await expect.poll(async () => (await liveState(page, 1))?.time).toBeCloseTo(10, 0) // half of 20 s
    await point(page, 1, .25)
    await expect.poll(async () => (await liveState(page, 1))?.time).toBeCloseTo(5, 0)
    expect((await liveState(page, 1)).paused).toBe(true)
    await expect(tile(page, 1).locator(".video-scrub")).toBeVisible()

    // the mouse rests: nothing until the dwell is over, then it plays, muted
    await page.clock.runFor(VIDEO_HOVER_DWELL_MS - 100)
    await expect(tile(page, 1)).toHaveAttribute("data-video-hover", "scrub")
    await page.clock.runFor(100)
    await expect(tile(page, 1)).toHaveAttribute("data-video-hover", "play")
    await expect.poll(async () => (await liveState(page, 1))?.paused).toBe(false)
    expect(await live(page, 1).evaluate(v => v.muted)).toBe(true)

    // it moves again: back to scrubbing, and the dwell starts over
    await point(page, 1, .75)
    await expect(tile(page, 1)).toHaveAttribute("data-video-hover", "scrub")
    await expect.poll(async () => (await liveState(page, 1))?.paused).toBe(true)
    await expect.poll(async () => (await liveState(page, 1))?.time).toBeCloseTo(15, 0)
    await page.clock.runFor(VIDEO_HOVER_DWELL_MS)
    await expect(tile(page, 1)).toHaveAttribute("data-video-hover", "play")

    // the mouse leaves: the still is back, the live video let go
    await page.mouse.move(1, 1)
    await expect(tile(page, 1)).not.toHaveAttribute("data-video-hover", /./)
    await expect(page.locator("#hud-grid video")).toHaveCount(0)
    await expect(tile(page, 1).locator("canvas.sli-video-still")).toHaveCount(1)

    // a video tile with a sli-thumb comes to life the same way
    await point(page, 2, .1)
    await expect(live(page, 2)).toHaveCount(1)
    await expect(tile(page, 2).locator("article > img")).toHaveCount(0)
    await page.mouse.move(1, 1)
    await expect(tile(page, 2).locator("article > img")).toHaveAttribute("src", THUMB)
    expect(errors).toEqual([])
})

// The dwell, as the app has it (VIDEO_HOVER_DWELL) – the auto mode's "~0.8 s of a still mouse".
const VIDEO_HOVER_DWELL_MS = 800

test("Alt+I cycles auto → scrub → play → film → thumb, kept in the URL hash and restored from it", async ({ page }) => {
    const errors = await open(page)
    expect(await page.evaluate(() => VIDEO_HOVER_DWELL)).toBe(VIDEO_HOVER_DWELL_MS)
    const effective = () => page.evaluate(() => playback.hud.videoModes.effective)
    expect(await effective()).toBe("auto")
    expect(page.url()).not.toContain("grid-video")
    for (const mode of ["scrub", "play", "film", "thumb", "auto"]) {
        await page.keyboard.press("Alt+i")
        expect(await effective()).toBe(mode)
        await expect.poll(() => page.url()).toContain(`grid-video=${mode}`)
    }
    // the menu lists it under the grid's view options
    expect(await page.evaluate(() => wh.getGroups().find(g => g.name === "Grid").hotkeys
        .some(h => h.combination.toLowerCase() === "alt+i"))).toBe(true)

    await page.keyboard.press("Alt+i") // scrub
    const hash = new URL(page.url()).hash // the hash as the app keeps it – opened anew, autostarted
    expect(hash).toContain("grid-video=scrub")
    await page.goto("about:blank")
    await page.goto(FIXTURE + hash + "&start")
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.hud?.videoModes?.effective)).toBe("scrub")
    expect(errors).toEqual([])
})

test("scrub: the still even where a sli-thumb image is, scrubbing under the mouse and never playing", async ({ page }) => {
    await page.clock.install()
    const errors = await open(page, "&grid-video=scrub")
    // the real shot, not the image – the sli-thumb is not even probed
    await expect(tile(page, 2).locator("canvas.sli-video-still")).toHaveCount(1)
    await expect(tile(page, 2).locator("article > img")).toHaveCount(0)

    await freezeClock(page)
    await point(page, 2, .5)
    await expect(tile(page, 2)).toHaveAttribute("data-video-hover", "scrub")
    await expect.poll(async () => (await liveState(page, 2))?.time).toBeCloseTo(10, 0)
    await page.clock.runFor(VIDEO_HOVER_DWELL_MS * 3)
    await expect(tile(page, 2)).toHaveAttribute("data-video-hover", "scrub")
    expect((await liveState(page, 2)).paused).toBe(true)
    expect(errors).toEqual([])
})

test("play: under the mouse the video plays at once, muted, from its still", async ({ page }) => {
    const errors = await open(page, "&grid-video=play")
    await expect(tile(page, 2).locator("canvas.sli-video-still")).toHaveCount(1)
    await point(page, 1, .9)
    await expect(tile(page, 1)).toHaveAttribute("data-video-hover", "play")
    await expect.poll(async () => (await liveState(page, 1))?.paused).toBe(false)
    const state = await liveState(page, 1)
    expect(state.time).toBeGreaterThanOrEqual(2) // from the still at 10 % on, wherever the mouse is
    expect(state.time).toBeLessThan(10)
    await expect(tile(page, 1).locator(".video-scrub")).toBeHidden()
    await page.mouse.move(1, 1)
    await expect(page.locator("#hud-grid video")).toHaveCount(0)
    expect(errors).toEqual([])
})

test("film: a dragged-in video is read from its file, not from its bare name", async ({ page }) => {
    const errors = await open(page, "", { grid: false })
    // a dropped file keeps only its name in sli-src (nothing of that name lies beside the page) and its content in data("file")
    await page.evaluate(async () => {
        const $video = playback.$articles.eq(0).find("video")
        const blob = await (await fetch($video.attr("src"))).blob()
        $video.attr("sli-src", "dropped-video.mp4").data("file", new File([blob], "dropped-video.mp4", { type: blob.type }))
    })
    await page.evaluate(() => playback.hud.toggle_grid())
    await settled(page)
    for (let i = 0; i < 3; i++) {
        await page.keyboard.press("Alt+i") // auto → scrub → play → film
    }
    await expect(tile(page, 0).locator("canvas.sli-video-film")).toHaveCount(1)
    expect(errors).toEqual([])
})

test("hover: a dragged-in video plays from its file, not from its bare name", async ({ page }) => {
    const errors = await open(page, "", { grid: false })
    await page.evaluate(async () => {
        const $video = playback.$articles.eq(1).find("video")
        const blob = await (await fetch($video.attr("src"))).blob()
        $video.attr("sli-src", "dropped-video.mp4").data("file", new File([blob], "dropped-video.mp4", { type: blob.type }))
    })
    await page.evaluate(() => playback.hud.toggle_grid())
    await settled(page)
    await page.keyboard.press("Alt+i")
    await page.keyboard.press("Alt+i") // auto → scrub → play
    await point(page, 1, .5)
    await expect(tile(page, 1)).toHaveAttribute("data-video-hover", "play")
    await expect.poll(async () => (await liveState(page, 1))?.paused).toBe(false)
    expect(errors).toEqual([])
})

test("film: four shots in a mosaic, worked out only for the tiles on screen", async ({ page }) => {
    const errors = await open(page, "", { extra: 10 })
    await page.evaluate(() => playback.hud.grid.changeColumnsCount(2 - GRID_COLUMNS)) // two big columns: few tiles on screen
    await settled(page)
    expect(await page.evaluate(() => playback.hud.videoStill.stats.films)).toBe(0) // not in the other modes

    await page.keyboard.press("Alt+i")
    await page.keyboard.press("Alt+i")
    await page.keyboard.press("Alt+i") // auto → scrub → play → film
    expect(await page.evaluate(() => playback.hud.videoModes.effective)).toBe("film")
    await settled(page)
    const film = tile(page, 0).locator(`canvas.sli-video-film`)
    await expect(film).toHaveCount(1)
    // two shots across, two down – the mosaic is twice the shot and a gap
    const size = await film.evaluate(c => ({ w: c.width, h: c.height }))
    expect(size.w).toBeGreaterThan(size.h * .9)
    // a sli-thumb video shows the shots too, not its image
    await expect(tile(page, 2).locator("canvas.sli-video-film")).toHaveCount(1)

    const onScreen = () => page.evaluate(() => [...document.querySelectorAll("#hud-grid frame-preview")].filter(el => {
        const r = el.getBoundingClientRect()
        return r.bottom > 0 && r.top < innerHeight
    }).length)
    await page.waitForTimeout(500) // nothing more is worked out meanwhile
    const films = await page.evaluate(() => playback.hud.videoStill.stats.films)
    expect(films).toBeGreaterThan(0)
    expect(films).toBeLessThanOrEqual(await onScreen())
    const last = page.locator("#hud-grid frame-preview").last()
    await expect(last.locator("canvas.sli-video-film")).toHaveCount(0)

    // scrolled to, the last tile gets its shots
    await last.scrollIntoViewIfNeeded()
    await expect(last.locator("canvas.sli-video-film")).toHaveCount(1)
    expect(await page.evaluate(() => playback.hud.videoStill.stats.films)).toBeLessThan(13)

    // no hover in this mode; leaving it, the still is back
    await point(page, 12, .5)
    await page.waitForTimeout(200)
    await expect(page.locator("#hud-grid video")).toHaveCount(0)
    await page.keyboard.press("Alt+i") // thumb
    await settled(page)
    await expect(page.locator("#hud-grid canvas.sli-video-film")).toHaveCount(0)
    await expect(tile(page, 2).locator("article > img")).toHaveAttribute("src", THUMB)
    expect(errors).toEqual([])
})

test("thumb: the sli-thumb image, and the mouse wakes nothing", async ({ page }) => {
    const errors = await open(page, "&grid-video=thumb")
    await expect(tile(page, 2).locator("article > img")).toHaveAttribute("src", THUMB)
    await expect(tile(page, 1).locator("canvas.sli-video-still")).toHaveCount(1) // no sli-thumb: the still
    await point(page, 2, .5)
    await point(page, 2, .6)
    await page.waitForTimeout(300)
    await expect(page.locator("#hud-grid video")).toHaveCount(0)
    await expect(tile(page, 2)).not.toHaveAttribute("data-video-hover", /./)
    expect(errors).toEqual([])
})

test("the data saver makes the thumbnail the default; a pick of the presenter stays", async ({ page }) => {
    const errors = await open(page, "&save-data")
    const effective = () => page.evaluate(() => playback.hud.videoModes.effective)
    expect(await effective()).toBe("thumb")
    await expect(tile(page, 2).locator("article > img")).toHaveAttribute("src", THUMB)
    await point(page, 2, .5)
    await page.waitForTimeout(300)
    await expect(page.locator("#hud-grid video.sli-video-live")).toHaveCount(0) // thumb: no hover
    expect(await page.evaluate(() => playback.aux_window.video_effective)).toBe("thumb")

    // off again – back to auto (the look stays the thumbnail, the mouse wakes the tile)
    await page.evaluate(() => playback.dataSaver.toggle())
    expect(await effective()).toBe("auto")
    expect(await page.evaluate(() => playback.aux_window.video_effective)).toBe("auto")
    await page.mouse.move(1, 1)
    await point(page, 2, .5)
    await expect(live(page, 2)).toHaveCount(1)
    await page.mouse.move(1, 1)

    // a pick outlives the saver
    await page.keyboard.press("Alt+i") // scrub
    await page.evaluate(() => playback.dataSaver.toggle())
    expect(await effective()).toBe("scrub")
    expect(errors).toEqual([])
})

test.describe("on a touch screen", () => {
    test.use({ hasTouch: true, isMobile: true })

    test("auto is the thumbnail alone – there is no hover", async ({ page }) => {
        const errors = await open(page)
        expect(await page.evaluate(() => VideoModes.touch)).toBe(true)
        expect(await page.evaluate(() => playback.hud.videoModes.hover)).toBe(null)
        await expect(tile(page, 2).locator("article > img")).toHaveAttribute("src", THUMB)
        await tile(page, 2).tap()
        await page.waitForTimeout(300)
        await expect(page.locator("#hud-grid video.sli-video-live")).toHaveCount(0)
        expect(errors).toEqual([])
    })
})

test("the ribbon follows the grid's mode", async ({ page }) => {
    const errors = await open(page, "&grid-video=play", { grid: false })
    await page.evaluate(() => playback.hud.toggle_thumbnails())
    const ribbon = page.locator("#hud-thumbnails frame-preview[data-ref=\"2\"]")
    await expect(ribbon.locator("canvas.sli-video-still")).toHaveCount(1)
    await page.evaluate(() => playback.hud.set_video_mode("thumb"))
    await expect(ribbon.locator("article > img")).toHaveAttribute("src", THUMB)
    expect(errors).toEqual([])
})

/** Open the aux window of `page` and wait for it to show the current frame. */
async function openAux(page) {
    const [aux] = await Promise.all([
        page.context().waitForEvent("page"),
        page.evaluate(() => playback.aux_window.open()),
    ])
    await aux.waitForLoadState()
    await expect(aux.locator(".aux-slot[data-pane=current] article.video-thumbnail")).toHaveCount(1)
    return aux
}

test("the aux window has its own mode: Alt+Shift+I or its button, kept in the hash apart from the grid's", async ({ page }) => {
    const errors = await open(page, "", { grid: false })
    await page.evaluate(() => playback.goToFrame(1)) // the next one is the sli-thumb video
    const aux = await openAux(page)
    const next = aux.locator(".aux-slot[data-pane=next] frame-preview")
    const button = aux.locator(".aux-video-mode")
    await expect(button).toHaveText("▶ auto")
    // auto: the sli-thumb image at rest
    await expect(next.locator("article > img")).toHaveAttribute("src", THUMB)

    // the grid's pick leaves the aux window alone
    await page.evaluate(() => playback.hud.set_video_mode("film"))
    await expect(button).toHaveText("▶ auto")

    await page.keyboard.press("Alt+Shift+i")
    await expect(button).toHaveText("▶ scrub")
    await expect.poll(() => page.url()).toContain("aux-video=scrub")
    expect(page.url()).toContain("grid-video=film")
    expect(await page.evaluate(() => playback.hud.videoModes.effective)).toBe("film")
    // scrub: the still (the video at its 10 % shot) instead of the image
    await expect(next.locator("article > video")).toHaveCount(1)
    await expect(next.locator("article > img")).toHaveCount(0)

    // under the mouse it scrubs, in the aux window itself
    const box = await next.locator("article").boundingBox()
    await aux.mouse.move(box.x + box.width * .5, box.y + box.height / 2)
    await expect(next).toHaveAttribute("data-video-hover", "scrub")
    await expect.poll(() => next.locator("video.sli-video-live").evaluate(v => v.currentTime).catch(() => null)).toBeCloseTo(10, 0)
    await aux.mouse.move(1, 1)
    await expect(next.locator("video.sli-video-live")).toHaveCount(0)

    // the button cycles it too, through the master (the hash is his)
    await button.click()
    await expect(button).toHaveText("▶ play")
    await expect.poll(() => page.url()).toContain("aux-video=play")
    expect(errors).toEqual([])
})

test("the aux window opened from file:// shows the film too", async ({ page }) => {
    const errors = await open(page, "&aux-video=film", { grid: false })
    const aux = await openAux(page)
    await expect(aux.locator(".aux-video-mode")).toHaveText("▶ film")
    const current = aux.locator(".aux-slot[data-pane=current] article.video-thumbnail")
    await expect(current.locator("canvas.sli-video-film")).toHaveCount(1)
    expect(errors).toEqual([])
})

test("the aux window of a hosted presentation shows the film", async ({ page }) => {
    // the same files, served over http – the film's shots are taken in the aux window itself
    const root = path.resolve(__dirname, "..")
    await page.context().route("http://slidershow.test/**", route => {
        const file = path.join(root, new URL(route.request().url()).pathname)
        return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 })
    })
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await page.goto("http://slidershow.test/tests/fixtures/video-points.html#1?start&aux-video=film")
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index !== undefined)).toBe(true)
    const aux = await openAux(page)
    await expect(aux.locator(".aux-slot[data-pane=current] canvas.sli-video-film")).toHaveCount(1)
    await expect(aux.locator(".aux-slot[data-pane=next] canvas.sli-video-film")).toHaveCount(1)
    expect(errors).toEqual([])
})

test("a PDF shows the frames' videos as they are, whatever the modes", async ({ page }) => {
    const errors = await open(page, "&grid-video=film&aux-video=film")
    await expect(page.locator("#hud-grid canvas.sli-video-film").first()).toBeVisible()
    await page.evaluate(() => playback.hud.toggle_grid())
    await page.evaluate(() => menu.pdf.build({ include_steps: false }))
    await expect.poll(() => page.locator("print-page").count()).toBe(3)
    expect(await page.locator("print-page canvas.sli-video-film, print-page video.sli-video-live, print-page .video-scrub").count()).toBe(0)
    expect(await page.locator("print-page article.video-thumbnail").count()).toBe(3)
    expect(errors).toEqual([])
})

test("works in an offline export: the modes and their hash come along", async ({ page }) => {
    const EXPORTED = path.resolve(__dirname, "fixtures/exported-video-modes.tmp.html")
    try {
        await page.goto(FIXTURE + "#1?start")
        await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index !== undefined)).toBe(true)
        const [download] = await Promise.all([
            page.waitForEvent("download"),
            page.evaluate(() => {
                menu.export.file_handler_wanted = false
                menu.export.app_code = "inline"
                menu.export.export()
            }),
        ])
        await download.saveAs(EXPORTED)

        await page.goto(`file://${EXPORTED}#1?start&grid&grid-video=film`)
        await settled(page)
        await expect(tile(page, 0).locator("canvas.sli-video-film")).toHaveCount(1)
        await page.keyboard.press("Alt+i") // thumb
        await page.keyboard.press("Alt+i") // auto
        await settled(page)
        await point(page, 1, .5)
        await expect(tile(page, 1)).toHaveAttribute("data-video-hover", "scrub")
        await expect(live(page, 1)).toHaveCount(1)
    } finally {
        fs.rmSync(EXPORTED, { force: true })
    }
})
