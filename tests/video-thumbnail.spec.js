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
    // the media fragment seeks the clone 2 s into the 20 s clip instead of its opening frame
    expect(await $article.locator("video").getAttribute("src")).toMatch(/#t=2$/)

    // The badge is a corner pill now, not a glyph over the whole tile.
    const badge = await $article.evaluate(el => {
        const style = getComputedStyle(el, "::before")
        return { content: style.content, height: parseFloat(style.height), tile: el.clientHeight }
    })
    expect(badge.content).toContain("0:20")
    expect(badge.height).toBeLessThan(badge.tile / 4)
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
