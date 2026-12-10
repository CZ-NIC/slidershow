const { test, expect } = require("./base")
const path = require("path")

// Two 20 s video frames (the first carries video-points) – see the fixture's comment.
const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/video-points.html")

/** Open the presentation (and the grid unless `grid` is false), waiting for every tile to finish loading. */
async function open(page, grid = true) {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await page.goto(FIXTURE + (grid ? "#1?start&grid" : "#1?start"))
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index !== undefined)).toBe(true)
    if (grid) {
        await expect.poll(() => page.locator("#hud-grid frame-preview").count()).toBeGreaterThan(0)
        await expect.poll(() => page.locator("#hud-grid frame-preview.loading").count()).toBe(0)
    }
    return errors
}

test("a video tile pictures a shot 10 % in, with a small badge saying its length", async ({ page }) => {
    const errors = await open(page)
    const $article = page.locator("#hud-grid frame-preview[data-ref=\"1\"] > article")
    await expect($article).toHaveClass(/video-thumbnail/)
    await expect($article).not.toHaveClass(/video-thumbnail-empty/)
    await expect($article).toHaveAttribute("data-video-duration", "0:20")
    // a still captured 2 s into the 20 s clip (VideoStill), painted into a canvas – no live <video> in the tile
    const still = $article.locator("canvas.sli-video-still")
    await expect(still).toHaveCount(1)
    expect(await still.evaluate(c => c.width)).toBeGreaterThan(0)
    expect(await page.locator("#hud-grid video").count()).toBe(0)

    // The badge is a corner pill now, not a glyph over the whole tile.
    const badge = await $article.evaluate(el => {
        const style = getComputedStyle(el, "::before")
        return { content: style.content, height: parseFloat(style.height), tile: el.clientHeight }
    })
    expect(badge.content).toContain("0:20")
    expect(badge.height).toBeLessThan(badge.tile / 4)
    expect(errors).toEqual([])
})

test("a video tile neither loads the frame's video nor keeps a <video> of its own", async ({ page }) => {
    const errors = await open(page)
    const state = await page.evaluate(() => ({
        stats: playback.hud.videoStill.stats,
        limit: VIDEO_STILL_CONCURRENCY,
    }))
    expect(state.stats.captured).toBeGreaterThanOrEqual(2)
    expect(state.stats.live).toBe(0) // every probe released its element
    expect(state.stats.maxLive).toBeLessThanOrEqual(state.limit)

    // Re-entering the grid paints the cached still – the video is not opened again.
    const opened = state.stats.opened
    await page.evaluate(() => { playback.hud.toggle_grid(); playback.hud.toggle_grid() })
    await expect.poll(() => page.locator("#hud-grid canvas.sli-video-still").count()).toBe(2)
    expect(await page.evaluate(() => playback.hud.videoStill.stats.opened)).toBe(opened)
    expect(errors).toEqual([])
})

test("a video whose sli-thumb image is missing gets the real still, not the camera glyph", async ({ page }) => {
    const errors = await open(page, false)
    await page.evaluate(() => {
        const data = playback.$articles.eq(1).find("video").attr("src")
        $("<article><video sli-thumb='missing-thumbnail.webp'></video></article>").find("video").attr("sli-src", data).end().appendTo("main section")
        playback.reset()
        playback.hud.toggle_grid()
    })
    await expect.poll(() => page.locator("#hud-grid frame-preview.loading").count()).toBe(0)
    const $article = page.locator("#hud-grid frame-preview[data-ref=\"2\"] > article")
    await expect($article).not.toHaveClass(/video-thumbnail-empty/)
    await expect($article).toHaveAttribute("data-video-duration", "0:20")
    await expect($article.locator("canvas.sli-video-still")).toHaveCount(1)
    expect(errors).toEqual([])
})

test("a video's sli-thumb image is kept, and the badge still says its length", async ({ page }) => {
    const errors = await open(page, false)
    const thumb = "file://" + path.resolve(__dirname, "fixtures/thumb.gif")
    await page.evaluate(thumb => {
        const data = playback.$articles.eq(1).find("video").attr("src")
        $("<article><video></video></article>").find("video").attr({ "sli-src": data, "sli-thumb": thumb }).end().appendTo("main section")
        playback.reset()
        playback.hud.toggle_grid()
    }, thumb)
    await expect.poll(() => page.locator("#hud-grid frame-preview.loading").count()).toBe(0)
    const $article = page.locator("#hud-grid frame-preview[data-ref=\"2\"] > article")
    await expect($article.locator("img")).toHaveAttribute("src", thumb)
    await expect($article).toHaveAttribute("data-video-duration", "0:20")
    // only the length was read – no still captured for it
    expect(await page.evaluate(() => playback.hud.videoStill.cached(playback.$articles.last().data("frame")))).toBe(null)
    expect(errors).toEqual([])
})

test("a trimmed video is previewed inside its cut, with the cut's length", async ({ page }) => {
    await open(page, false)
    await expect.poll(() => page.evaluate(() => playback.frame?.$actor?.[0]?.readyState >= 1)).toBe(true)
    const html = await page.evaluate(() => {
        const $video = playback.frame.$actor
        $video.attr("src", $video.attr("src") + "#t=6,12")
        return new Promise(r => $video.one("loadedmetadata", () => r(playback.frame.get_preview())))
    })
    expect(html).toContain('data-video-duration="0:06"')
    expect(html).toMatch(/#t=6\.6"/)
})

test("only a video with nothing to picture falls back to the camera glyph", async ({ page }) => {
    const errors = await open(page, false)
    await page.evaluate(async () => {
        $("<article><video sli-src='nowhere.mp4'></video></article>").appendTo("main section")
        playback.reset()
        playback.hud.toggle_grid()
    })
    await expect.poll(() => page.locator("#hud-grid frame-preview.loading").count()).toBe(0)
    const $article = page.locator("#hud-grid frame-preview[data-ref=\"2\"] > article")
    await expect($article).toHaveClass(/video-thumbnail-empty/)
    expect(await $article.evaluate(el => getComputedStyle(el, "::before").content)).toContain("🎥")
    expect(errors).toEqual([])
})

test("a video's sli-thumb stands in for it, badge included", async ({ page }) => {
    const errors = await open(page, false)
    const thumb = "file://" + path.resolve(__dirname, "fixtures/thumb.gif")
    // A path-referenced video (sli-src) – sli-thumb's placeholders resolve against it. Not loaded, so
    // its length is unknown yet: the badge is a bare ▶.
    const html = await page.evaluate(thumb => {
        $("<article><video sli-src='clip.mp4'></video></article>").attr("sli-thumb", thumb).appendTo("main section")
        playback.reset()
        return playback.$articles.last().data("frame").get_preview_thumb()
    }, thumb)
    const $article = await page.evaluate(html => {
        const $el = $(html)
        return { cls: $el.attr("class"), img: $el.find("img").attr("src"), video: $el.find("video").length, duration: $el.attr("data-video-duration") }
    }, html)
    expect($article).toEqual({ cls: expect.stringContaining("video-thumbnail"), img: thumb, video: 0, duration: undefined })
    expect($article.cls).not.toContain("video-thumbnail-empty")
    expect(errors).toEqual([])
})

test("the aux window's preview carries the same shot and badge", async ({ page }) => {
    await open(page, false)
    await expect.poll(() => page.evaluate(() => playback.$articles.eq(1).find("video")[0].readyState >= 1)).toBe(true)
    // the next frame's preview, as AuxWindow.info() sends it over the BroadcastChannel
    const html = await page.evaluate(() => playback.$articles.eq(1).data("frame").get_preview())
    expect(html).toContain('data-video-duration="0:20"')
    expect(html).toMatch(/#t=2"/)
})
