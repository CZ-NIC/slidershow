const { test, expect } = require("./base")
const path = require("path")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/props.html")

test("prop() walks element → article → section → main with type coercion", async ({ page }) => {
    await page.goto(FIXTURE)
    await expect(page.locator("#start")).toBeVisible()

    const values = await page.evaluate(() => ({
        own: prop("duration", $("#a1")),
        section: prop("duration", $("#a2")),
        main: prop("duration", $("#a3")),
        walk_to_main: prop("rotate", $("#a3")),
        presence_is_true: prop("step-shown", $("#a2")),
        sibling_not_inherited: prop("step-shown", $("#a1")),
        numeric: prop("playback-rate", $("#a3")),
        string_false: prop("start", $("#a3")),
        prop_default: prop("thumb", $("#a1")),
        custom_default: prop("fit", $("#a1"), { def: "custom" }),
    }))

    expect(values).toEqual({
        own: 1,
        section: 2,
        main: 3,
        walk_to_main: 90,
        presence_is_true: true,
        sibling_not_inherited: false,
        numeric: 7.5,
        string_false: false,
        prop_default: "",
        custom_default: "custom",
    })
})

test("prop() memoizes within a generation; prop_invalidate() makes a later sli-* write visible", async ({ page }) => {
    await page.goto(FIXTURE)
    await expect(page.locator("#start")).toBeVisible()

    const r = await page.evaluate(() => {
        const $a1 = $("#a1")
        const first = prop("duration", $a1)   // 1, now memoized for this generation
        $a1.attr("sli-duration", 5)           // raw attribute write, deliberately without invalidating
        const stale = prop("duration", $a1)   // served from cache -> proves the memo is actually live
        prop_invalidate()
        const fresh = prop("duration", $a1)   // re-read from the DOM -> 5
        return { first, stale, fresh }
    })
    expect(r).toEqual({ first: 1, stale: 1, fresh: 5 })
})

test("navigating (goToFrame) invalidates the prop() cache", async ({ page }) => {
    await page.goto(FIXTURE)
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")

    const r = await page.evaluate(() => {
        const $a1 = $("#a1")
        const before = prop("duration", $a1)  // cached
        $a1.attr("sli-duration", 9)
        playback.goToFrame(playback.index)     // a normal navigation must drop stale lookups
        return { before, afterNav: prop("duration", $a1) }
    })
    expect(r).toEqual({ before: 1, afterNav: 9 })
})

test("rotate written on <main> is visible after refresh_actor (its invalidation point)", async ({ page }) => {
    await page.goto(FIXTURE)
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")

    const r = await page.evaluate(() => {
        const $a3 = $("#a3")
        const before = prop("rotate", $a3)         // walks to <main sli-rotate=90> -> 90, cached
        $main.attr("sli-rotate", 180)
        playback.frame.refresh_actor("rotate")     // the real rotate path bumps the cache here
        return { before, after: prop("rotate", $a3) }
    })
    expect(r).toEqual({ before: 90, after: 180 })
})

test("an array-valued property stays an array, whatever its numbers look like", async ({ page }) => {
    await page.goto(FIXTURE)
    await expect(page.locator("#start")).toBeVisible()

    // The scalar coercions stringify their argument, so a lone number used to come back as a number
    // (String([[2]]) === "2") and an empty point as `true` – both then crashed anything doing .map().
    const values = await page.evaluate(() => {
        $("#a1").attr("sli-video-points", "[[2]]").attr("sli-step-points", "[[]]")
        prop_invalidate()
        return { video: prop("video-points", $("#a1")), step: prop("step-points", $("#a1")) }
    })

    expect(values).toEqual({ video: [[2]], step: [[]] })
})

test("a point list comes back frozen – the cached copy is shared by every caller", async ({ page }) => {
    await page.goto(FIXTURE)
    await expect(page.locator("#start")).toBeVisible()
    const r = await page.evaluate(() => {
        $("#a1").attr("sli-step-points", "[[1,2,3],[4,5,6]]")
        prop_invalidate()
        const points = prop("step-points", $("#a1"))
        try {
            points[0][0] = 99
        } catch (e) { }
        return { frozen: Object.isFrozen(points) && Object.isFrozen(points[0]), again: prop("step-points", $("#a1"))[0][0] }
    })
    expect(r).toEqual({ frozen: true, again: 1 })
})

test("prop_write sets or removes the attribute, invalidates the cache and announces the change", async ({ page }) => {
    await page.goto(FIXTURE)
    await expect(page.locator("#start")).toBeVisible()
    const r = await page.evaluate(() => {
        const seen = []
        document.addEventListener("sli-prop", e => seen.push(e.detail.property))
        const $a1 = $("#a1")
        prop("duration", $a1) // cached
        prop_write($a1, "duration", 7)
        const written = prop("duration", $a1)
        prop_write($a1, "duration", null)
        return { written, removed: $a1.attr("sli-duration"), inherited: prop("duration", $a1), seen }
    })
    expect(r).toEqual({ written: 7, removed: undefined, inherited: 2, seen: ["duration", "duration"] })
})

test("prop() options: a fallback property, and the live CSS of an actor", async ({ page }) => {
    await page.goto(FIXTURE)
    await expect(page.locator("#start")).toBeVisible()
    const r = await page.evaluate(() => {
        const $a1 = $("#a1")
        const fallback = prop("step-duration", $a1, { fallback: "duration" })
        $a1.css("rotate", "33deg")
        return { fallback, css: prop("rotate", $a1, { css: true }), dom: prop("rotate", $a1) }
    })
    expect(r).toEqual({ fallback: 1, css: 33, dom: 90 })
})

test("set_prop is undoable and goes back to the frame it was made in", async ({ page }) => {
    await page.goto(FIXTURE + "#1?start")
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index !== undefined)).toBe(true)
    await page.evaluate(() => playback.goToFrame(0)) // stop the auto-forward of `?start`
    await page.evaluate(() => playback.set_prop($("#a1"), "duration", 9))
    expect(await page.evaluate(() => $("#a1").attr("sli-duration"))).toBe("9")
    await page.evaluate(() => playback.goToFrame(2))
    await page.evaluate(() => playback.changes.undo())
    await expect.poll(() => page.evaluate(() => playback.frame.index)).toBe(0)
    expect(await page.evaluate(() => $("#a1").attr("sli-duration"))).toBe("1")
    await page.evaluate(() => playback.changes.redo())
    expect(await page.evaluate(() => $("#a1").attr("sli-duration"))).toBe("9")
})

test("prop() fallback: only when the fallback is set, otherwise the property's own default", async ({ page }) => {
    await page.goto(FIXTURE)
    await expect(page.locator("#start")).toBeVisible()
    const r = await page.evaluate(() => {
        const $a1 = $("#a1")
        const read = () => prop("step-transition-duration", $a1, { fallback: "transition-duration" })
        const unset = read()
        prop_write($main, "transition-duration", 0)
        const fallback = read()
        prop_write($a1, "step-transition-duration", 2)
        const own = read()
        prop_write($a1, "step-transition-duration", null)
        prop_write($main, "transition-duration", null)
        return { unset, fallback, own }
    })
    expect(r).toEqual({ unset: 1, fallback: 0, own: 2 })
})

test("every property read through prop() is declared, with its default, in PROPERTIES", async ({ page }) => {
    await page.goto(FIXTURE)
    await expect(page.locator("#start")).toBeVisible()
    const values = await page.evaluate(() => ({
        animate: prop("map-animate", $("#a1")),
        via: prop("map-via", $("#a1")),
        camera: prop("map-camera", $("#a1")),
        zoom: prop("map-zoom", $("#a1")),
        tag_names: prop("tag-names", $("#a1")),
        tag_hidden_mode: prop("tag-hidden-mode", $main),
    }))
    expect(values).toEqual({ animate: true, via: "none", camera: "segment", zoom: 15, tag_names: "", tag_hidden_mode: "dim" })
})

test("renaming a section or the presentation is seen by prop() at once", async ({ page }) => {
    await page.goto(FIXTURE + "#1?start")
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index !== undefined)).toBe(true)
    const r = await page.evaluate(() => {
        const $section = $("#a1").closest("section")
        const before = prop("title", $section) // cached
        let fired = 0
        document.addEventListener("sli-prop", () => fired++)
        playback.section_controller.renameSection($section, "Renamed")
        const section = prop("title", $section)
        playback.set_presentation_name("Show")
        return { before, section, main: prop("title", $main), fired: fired >= 2 }
    })
    expect(r).toEqual({ before: undefined, section: "Renamed", main: "Show", fired: true })
})
