// FrameZoom.moveTo – the one way the media is moved (the user's zoom, step-points, the panorama).
const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/points.html")

async function start(page) {
    await page.goto(FIXTURE + "#2?start")
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index)).toBe(1)
}

/** Resolve the move's promise within `ms`, or report it as hanging. */
const settles = (page, ms, fn) => page.evaluate(([ms, fn]) => Promise.race([
    new Function("return " + fn)()().then(() => "settled"),
    new Promise(r => setTimeout(() => r("hanging"), ms)),
]), [ms, fn.toString()])

test("a move to where the media already is resolves at once, even with a transition", async ({ page }) => {
    await start(page)
    await page.evaluate(() => playback.frame.zoom.moveTo(playback.frame.$actor, [10, 0, 2], { transition: 0 }))
    expect(await settles(page, 300, () => playback.frame.zoom.moveTo(playback.frame.$actor, [10, 0, 2], { transition: 5 }))).toBe("settled")
})

test("another transition on the media does not end a move early, the move's own end does", async ({ page }) => {
    await start(page)
    const r = await page.evaluate(async () => {
        const $actor = playback.frame.$actor
        $actor.css("transition", "filter 0.05s")
        const t = performance.now()
        const move = playback.frame.zoom.moveTo($actor, [0, 0, 2], { transition: 0.6 })
        $actor.css("filter", "blur(2px)") // its transitionend comes long before the move's
        await move
        return performance.now() - t
    })
    expect(r).toBeGreaterThan(500)
})

test("a step-point without its own rotation keeps the media's base rotation", async ({ page }) => {
    await start(page)
    await page.evaluate(() => { $main.attr("sli-rotate", 90); playback.frame.refresh_actor("rotate") })
    await expect.poll(() => page.evaluate(() => playback.frame.$actor.css("rotate"))).toBe("90deg")
    await page.evaluate(() => playback.frame.zoom.step(playback.frame.$actor, [10, 20, 2], true))
    await expect.poll(() => page.evaluate(() => playback.frame.$actor.css("rotate"))).toBe("90deg")
    // nor does playing a step write anything into the document
    expect(await page.evaluate(() => playback.frame.$actor.attr("sli-rotate"))).toBeUndefined()
})

test("a zoomed photo's preview (grid thumbnail after cut/paste) shows the whole photo", async ({ page }) => {
    await start(page)
    await page.evaluate(() => playback.frame.zoom.moveTo(playback.frame.$actor, [40, 30, 3], { transition: 0 }))
    await expect.poll(() => page.evaluate(() => playback.frame.$actor[0].style.scale)).not.toBe("")
    const styles = await page.evaluate(() => {
        const $c = $("<div>").html(playback.frame.get_preview()).find("img, video")
        return $c.toArray().map(el => [el.style.scale, el.style.translate])
    })
    expect(styles.length).toBeGreaterThan(0)
    for (const s of styles) expect(s).toEqual(["", ""])
})

test("arrows pan a zoomed photo, but not while typing into a form control (properties panel)", async ({ page }) => {
    await start(page)
    await expect.poll(() => page.evaluate(() => playback.operation?.switches?.some(h => h.enabled))).toBe(true)
    await page.evaluate(() => playback.hud._help = [{ page: "structure", text: "#" }])
    await page.evaluate(() => playback.frame.zoom.moveTo(playback.frame.$actor, [0, 0, 3], { transition: 0 })) // zoom in
    await expect.poll(() => page.evaluate(() => playback.frame.zoom.panning)).toBe(true)
    const position = () => page.evaluate(() => {
        const wz = [...playback.frame.zoom._zoomed.values()][0].wzoom.content
        return [wz.currentLeft, wz.currentTop, wz.currentScale]
    })

    let before = await position()
    await page.keyboard.press("ArrowLeft")
    await expect.poll(position).not.toEqual(before) // panned

    await page.keyboard.press("Alt+p")
    await expect(page.locator("#hud-properties")).toBeVisible()
    // Real panel fields (Up/Down in a text field steps to the neighbouring field – only Left/Right there;
    // not `rotate`: turning the photo legitimately moves it), then bare controls of every kind
    // (outside the panel, which re-renders itself).
    await page.evaluate(() => $("body").append(`<div id=extra style="position:fixed;top:0;left:0;z-index:99">
        <select><option>a</option><option>b</option></select><textarea>a\nb</textarea>
        <input type=checkbox><input type=range><div contenteditable>text</div></div>`))
    const ALL = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]
    const cases = [
        ["number", "#hud-properties input[type=number][data-property=duration]", ALL],
        ["text", "#hud-properties input[type=text][data-property]", ["ArrowLeft", "ArrowRight"]],
        ["select", "#extra select", ALL],
        ["textarea", "#extra textarea", ALL],
        ["checkbox", "#extra input[type=checkbox]", ALL],
        ["range", "#extra input[type=range]", ALL],
        ["contenteditable", "#extra [contenteditable]", ALL],
    ]
    for (const [kind, selector, keys] of cases) {
        await page.locator(selector).first().focus()
        before = await position()
        for (const key of keys) { // checked one by one – a Left and a Right pan would cancel out
            await page.keyboard.press(key)
            expect(await position(), `${kind} ${key}`).toEqual(before)
        }
        expect(await page.evaluate(() => playback.frame.index), kind).toBe(1)
    }

    // focus back out of the controls: the arrows pan again
    await page.evaluate(() => document.activeElement.blur())
    before = await position()
    await page.keyboard.press("ArrowUp")
    await expect.poll(position).not.toEqual(before)
})

test("with a sli-thumb, the zoomed photo's grid tile shows the whole photo too", async ({ page }) => {
    await start(page)
    await page.evaluate(() => playback.frame.zoom.moveTo(playback.frame.$actor, [40, 30, 3], { transition: 0 }))
    await expect.poll(() => page.evaluate(() => playback.frame.$actor[0].style.scale)).not.toBe("")
    const styles = await page.evaluate(async () => {
        // (a thumbnail is derived from a `sli-src` – here the very same inline picture)
        const src = playback.frame.$actor.attr("src")
        playback.frame.$actor.attr({ "sli-src": src, "sli-thumb": src })
        prop_invalidate()
        const html = await playback.frame.get_preview_thumb()
        return $("<div>").html(html).find("img, video").toArray().map(el => [el.style.scale, el.style.translate])
    })
    expect(styles.length).toBeGreaterThan(0)
    for (const s of styles) expect(s).toEqual(["", ""])
})

test("a PDF page (current step state kept) keeps the zoom", async ({ page }) => {
    await start(page)
    await page.evaluate(() => playback.frame.zoom.moveTo(playback.frame.$actor, [40, 30, 3], { transition: 0 }))
    await expect.poll(() => page.evaluate(() => playback.frame.$actor[0].style.scale)).not.toBe("")
    const scale = await page.evaluate(() => $("<div>").html(playback.frame.get_preview(true, true)).find("img, video")[0].style.scale)
    expect(scale).toBe("3")
})

test("the zoom key zooms into the centre of media offset in the frame (a screenshot below a title)", async ({ page }) => {
    await page.goto("file://" + path.resolve(__dirname, "fixtures/zoom-offset.html") + "#1?start")
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index)).toBe(0)
    await expect.poll(() => page.evaluate(() => playback.operation?.switches?.some(h => h.enabled))).toBe(true)
    const centre = () => page.evaluate(() => {
        const r = playback.frame.$actor[0].getBoundingClientRect()
        return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2), Math.round(r.width)]
    })
    const [x, y, width] = await centre()
    await page.keyboard.press("z")
    await expect.poll(async () => (await centre())[2]).toBe(width * 2)
    await expect.poll(centre).toEqual([x, y, expect.any(Number)])
})

test("a click zooms a step-revealed screenshot (hidden at frame enter) into the clicked point", async ({ page }) => {
    await page.goto("file://" + path.resolve(__dirname, "fixtures/zoom-offset.html") + "#3?start")
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index)).toBe(2)
    await expect.poll(() => page.evaluate(() => playback.operation?.switches?.some(h => h.enabled))).toBe(true)
    const $img = page.locator("article:nth-of-type(3) img")
    await page.keyboard.press("ArrowRight")
    await expect($img).toBeVisible()
    const box = await $img.boundingBox()
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
    await page.mouse.click(x, y)
    await expect.poll(async () => (await $img.boundingBox()).width).toBeGreaterThan(box.width * 2)
    // the clicked point stays under the cursor (it used to fly the picture off the screen)
    const zoomed = await $img.boundingBox()
    expect(Math.abs(zoomed.y + zoomed.height / 2 - y)).toBeLessThan(5)
    expect(Math.abs(zoomed.x + zoomed.width / 2 - x)).toBeLessThan(5)
})

test("the zoom keys zoom a big photo up to 5× (Z: 5×, 8×, 11×, out), a low-resolution screenshot proportionally less", async ({ page }) => {
    await page.goto("file://" + path.resolve(__dirname, "fixtures/zoom-offset.html") + "#1?start")
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index)).toBe(0)
    await expect.poll(() => page.evaluate(() => playback.operation?.switches?.some(h => h.enabled))).toBe(true)
    const scale = () => page.evaluate(() => Math.round(playback.frame.zoom.init(playback.frame.$actor).content.currentScale * 100) / 100)

    // the screenshot: Z goes to 2×, Shift+Z steps by 1.5^(log 2 / log 5) ≈ 1.19 instead of 1.5
    await page.keyboard.press("z")
    await expect.poll(scale).toBe(2)
    await page.keyboard.press("Shift+Alt+z")
    await expect.poll(scale).toBe(1)
    await page.keyboard.press("Shift+z")
    await expect.poll(scale).toBe(1.19)

    // the photo, 4000 px tall: as before, Z cycles 5×, 8×, 11×, then zooms out; Shift+Z steps by 1.5
    await page.evaluate(() => playback.goToFrame(1))
    await expect.poll(() => page.evaluate(() => playback.frame.$actor.attr("src"))).toBe("tall.png")
    await expect.poll(() => page.evaluate(() => playback.frame.$actor[0].complete)).toBe(true)
    for (const s of [5, 8, 11, 1]) {
        await page.keyboard.press("z")
        await expect.poll(scale).toBe(s)
    }
    await page.keyboard.press("Shift+z")
    await expect.poll(scale).toBe(1.5)
})
