const { test, expect } = require("./base")
const fs = require("fs")
const path = require("path")

// Served over a mocked http origin, not file://: the page may run under a CSP sandbox (origin `null`),
// which is how upload.edvard.cz serves a saved presentation.
const ORIGIN = "http://sandbox.test"
const ROOT = path.resolve(__dirname, "..")
const PAGE = `${ORIGIN}/tests/fixtures/web-save.html`
const SAVE_URL = `${ORIGIN}/tests/fixtures/save/presentation`
const SANDBOX = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-downloads allow-modals"
const CORS = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, PUT",
    "access-control-allow-headers": "Authorization, Content-Type, If-Match, If-None-Match",
    "access-control-expose-headers": "ETag",
}

/**
 * Serve the repository under ORIGIN; HTML pages get the CSP sandbox header when `sandbox` is set.
 * @param {import("@playwright/test").Page} page
 */
async function serve(page, { sandbox = true } = {}) {
    await page.route(`${ORIGIN}/**`, route => {
        const url = new URL(route.request().url())
        const file = path.join(ROOT, decodeURIComponent(url.pathname))
        if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
            return route.fallback()
        }
        const headers = {}
        if (file.endsWith(".html") && sandbox) {
            headers["content-security-policy"] = SANDBOX
        }
        return route.fulfill({ path: file, headers })
    })
}

async function ready(page) {
    await expect.poll(() => page.evaluate(() =>
        typeof playback !== "undefined" && playback.operation?.switches?.some(h => h.enabled))).toBe(true)
}

test("boots in a CSP sandbox, where reading localStorage throws", async ({ page }) => {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await serve(page)
    await page.goto(PAGE + "#1?start")
    await ready(page)
    expect(await page.evaluate(() => origin)).toBe("null")
    await page.keyboard.press("PageDown")
    await expect.poll(() => page.evaluate(() => playback.frame.index)).toBe(1)
    await expect.poll(() => page.url()).toContain("#2") // the session hash still updates
    // a tag survives within the tab (in-memory storage stand-in)
    expect(await page.evaluate(() => { localStorage.setItem("x", "1"); return localStorage.getItem("x") })).toBe("1")
    expect(errors).toEqual([])
})

const TOKEN = "t0ken"

/**
 * A stand-in for the server behind sli-save-url. `responses` are answered in order (the last one repeats);
 * every request is recorded.
 * @param {import("@playwright/test").Page} page
 * @param {{get?: object, put?: object[]}} opts
 */
async function mock_server(page, { get = { status: 200, etag: 'W/"v1"' }, put = [{ status: 200, etag: '"v2"' }] } = {}) {
    const requests = []
    const puts = [...put]
    let gets = Array.isArray(get) ? [...get] : [get]
    await page.route(SAVE_URL, async route => {
        const req = route.request()
        const entry = { method: req.method(), headers: await req.allHeaders(), body: req.postData() }
        requests.push(entry)
        if (req.method() === "OPTIONS") {
            return route.fulfill({ status: 204, headers: CORS })
        }
        const answer = req.method() === "PUT" ? (puts.length > 1 ? puts.shift() : puts[0]) : (gets.length > 1 ? gets.shift() : gets[0])
        const headers = { ...CORS, "cache-control": "no-store" }
        if (answer.etag) {
            headers.etag = answer.etag
        }
        return route.fulfill({
            status: answer.status, headers,
            contentType: answer.json ? "application/json" : "text/html",
            body: answer.json ? JSON.stringify(answer.json) : (req.method() === "GET" && answer.status === 200 ? "<main></main>" : ""),
        })
    })
    return requests
}

const puts = requests => requests.filter(r => r.method === "PUT")
const dialog = page => page.locator(".ZebraDialog:visible").last()

/** Opens with the admin token and waits for the start-up GET. */
async function open_admin(page, hash = `#1?start&server-save-token=${TOKEN}`) {
    await page.goto(PAGE + hash)
    await ready(page)
    await page.evaluate(() => menu.export.web.ready)
}

test("the token is read from the URL and kept for saving", async ({ page }) => {
    await serve(page)
    const requests = await mock_server(page)
    await open_admin(page)
    expect(await page.evaluate(() => menu.export.web.available)).toBe(true)
    // the session keys around it survive
    expect(await page.evaluate(() => playback.frame.index)).toBe(0)
    expect(requests.filter(r => r.method === "GET")).toHaveLength(1)
    expect(await page.evaluate(() => menu.export.web.etag)).toBe('W/"v1"')
})

test("Ctrl+S saves to the web: PUT with the token and the ETag verbatim", async ({ page }) => {
    const errors = []
    page.on("pageerror", e => errors.push(e.message))
    await serve(page)
    const requests = await mock_server(page)
    await open_admin(page)
    // an edit arms the unsaved-changes guard
    await page.evaluate(() => playback.changes.change("x", v => $main.attr("sli-test", v), "1", ""))
    expect(await page.evaluate(() => Boolean($._data(window, "events")?.beforeunload))).toBe(true)

    await page.keyboard.press("Control+s")
    await expect.poll(() => puts(requests).length).toBe(1)
    const put = puts(requests)[0]
    expect(put.headers["authorization"]).toBe(`Bearer ${TOKEN}`)
    expect(put.headers["if-match"]).toBe('W/"v1"')
    expect(put.headers["if-none-match"]).toBeUndefined()
    expect(put.headers["content-type"]).toBe("text/html; charset=utf-8")
    expect(put.body).toMatch(/^<!DOCTYPE html>/)
    expect(put.body).toContain('sli-save-url="save/presentation"')
    expect(put.body).toContain("Frame two")
    expect(put.body).toContain('src="../../slidershow/slidershow.js"') // app code left as-is
    expect(put.body).not.toContain(TOKEN)

    await expect(page.locator(".hud-info-toast", { hasText: "Saved to the web" })).toBeVisible()
    expect(await page.evaluate(() => Boolean($._data(window, "events")?.beforeunload))).toBe(false)

    // the next save builds on the version just stored
    await page.keyboard.press("Control+s")
    await expect.poll(() => puts(requests).length).toBe(2)
    expect(puts(requests)[1].headers["if-match"]).toBe('"v2"')
    expect(errors).toEqual([])
})

test("the first save, with nothing stored yet, asks for If-None-Match: *", async ({ page }) => {
    await serve(page)
    const requests = await mock_server(page, { get: { status: 404 }, put: [{ status: 201, etag: '"v1"' }] })
    await open_admin(page)
    await page.keyboard.press("Control+s")
    await expect.poll(() => puts(requests).length).toBe(1)
    expect(puts(requests)[0].headers["if-none-match"]).toBe("*")
    expect(puts(requests)[0].headers["if-match"]).toBeUndefined()
    await expect.poll(() => page.evaluate(() => menu.export.web.etag)).toBe('"v1"')
})

test("without the token nothing changes: no request, the usual export dialog", async ({ page }) => {
    await serve(page)
    const requests = await mock_server(page)
    await page.goto(PAGE + "#1?start")
    await ready(page)
    await page.keyboard.press("Control+s")
    await expect(dialog(page)).toBeVisible()
    await expect(dialog(page).locator("input[name=save-destination]")).toHaveCount(0)
    await expect(dialog(page).locator(".ZebraDialog_Buttons a").last()).toHaveText("Export")
    expect(requests).toEqual([])
})

test("the export dialog offers the web first and greys out the file settings", async ({ page }) => {
    await serve(page)
    const requests = await mock_server(page)
    await open_admin(page)
    await page.keyboard.press("Alt+Shift+s")
    const $d = dialog(page)
    await expect($d.locator("input[name=save-destination][value=web]")).toBeChecked()
    await expect($d.locator(".web-save-status")).toContainText("loaded at")
    await expect($d.locator("input[name=media-target]").first()).toBeDisabled()
    const button = $d.locator(".ZebraDialog_Buttons a").last()
    await expect(button).toHaveText("Save to web")

    await $d.locator("input[name=save-destination][value=file]").check()
    await expect($d.locator("input[name=media-target]").first()).toBeEnabled()
    await expect(button).toHaveText("Export")
    await $d.locator("input[name=save-destination][value=web]").check()
    await expect(button).toHaveText("Save to web")
    await button.click()
    await expect.poll(() => puts(requests).length).toBe(1)
})

test("412: overwrite theirs re-reads the version and saves over it", async ({ page }) => {
    await serve(page)
    const requests = await mock_server(page, {
        get: [{ status: 200, etag: '"v1"' }, { status: 200, etag: '"v5"' }],
        put: [{ status: 412 }, { status: 200, etag: '"v6"' }],
    })
    await open_admin(page)
    await page.keyboard.press("Control+s")
    await expect(dialog(page)).toContainText("changed on the server")
    const buttons = dialog(page).locator(".ZebraDialog_Buttons a")
    await expect(buttons).toHaveText(["Cancel", "Save a local copy…", "Overwrite theirs", "Reload"])
    await buttons.filter({ hasText: "Overwrite theirs" }).click()
    await expect.poll(() => puts(requests).length).toBe(2)
    expect(puts(requests)[1].headers["if-match"]).toBe('"v5"')
    await expect.poll(() => page.evaluate(() => menu.export.web.etag)).toBe('"v6"')
})

test("412: reload keeps the admin signed in, save a local copy opens the file export", async ({ page }) => {
    await serve(page)
    const requests = await mock_server(page, { put: [{ status: 412 }] })
    await open_admin(page, `#2?start&server-save-token=${TOKEN}`)
    await page.evaluate(() => playback.changes.change("x", v => $main.attr("sli-test", v), "1", ""))

    await page.keyboard.press("Control+s")
    await dialog(page).locator(".ZebraDialog_Buttons a", { hasText: "Save a local copy…" }).click()
    await expect(dialog(page).locator("input[name=save-destination][value=file]")).toBeChecked()
    await expect(dialog(page).locator(".ZebraDialog_Buttons a").last()).toHaveText("Export")
    await dialog(page).locator(".ZebraDialog_Buttons a", { hasText: "Cancel" }).click()
    await expect(page.locator(".ZebraDialog")).toHaveCount(0)

    await page.keyboard.press("Control+s") // the destination is "file" now → the export dialog
    await expect(dialog(page).locator("input[name=save-destination][value=file]")).toBeChecked()
    await dialog(page).locator("input[name=save-destination][value=web]").check()
    await dialog(page).locator(".ZebraDialog_Buttons a", { hasText: "Save to web" }).click()
    await expect(page.locator(".ZebraDialog")).toHaveCount(1) // the conflict dialog alone
    await dialog(page).locator(".ZebraDialog_Buttons a", { hasText: "Reload" }).click()

    await page.waitForEvent("load")
    // a plain reload of the same address (the session hash `#2`, so the splash screen like any reload)
    await expect.poll(() => page.evaluate(() => typeof menu !== "undefined" && menu.export.web.available)).toBe(true)
    expect(page.url()).toMatch(new RegExp(`#2\\?server-save-token=${TOKEN}$`)) // not doubled
    expect(requests.filter(r => r.method === "GET").length).toBe(2)
})

for (const [status, json, expected] of [
    [401, null, "token refused"],
    [413, null, "too big"],
    [422, { error: "Media not allowed", details: ["blob:http://x/1", "data:image/png;base64,AAA"] }, "blob:http://x/1"],
]) {
    test(`a ${status} is explained`, async ({ page }) => {
        await serve(page)
        await mock_server(page, { put: [{ status, json }] })
        await open_admin(page)
        await page.evaluate(() => playback.changes.change("x", v => $main.attr("sli-test", v), "1", ""))
        await page.keyboard.press("Control+s")
        await expect(dialog(page)).toContainText(expected)
        if (json) {
            await expect(dialog(page)).toContainText(json.error)
        }
        // not saved → the guard stays
        expect(await page.evaluate(() => Boolean($._data(window, "events")?.beforeunload))).toBe(true)
    })
}

test("media only on this computer are refused before anything is sent, listed by frame", async ({ page }) => {
    await serve(page)
    const requests = await mock_server(page)
    await open_admin(page)
    await page.evaluate(() => {
        // what a photo dropped from disk looks like
        $("<img/>", { "sli-src": "IMG_2041.jpg" }).data(READ_SRC, () => "").appendTo(playback.$articles.eq(2))
    })
    await page.keyboard.press("Control+s")
    await expect(dialog(page)).toContainText("IMG_2041.jpg (frame 3)")
    await dialog(page).locator(".ZebraDialog_Buttons a", { hasText: "Go to frame 3" }).click()
    await expect.poll(() => page.evaluate(() => playback.frame.index)).toBe(2)
    expect(puts(requests)).toEqual([])
})

test("an embedded data: URL is refused too", async ({ page }) => {
    await serve(page)
    const requests = await mock_server(page)
    await open_admin(page)
    await page.evaluate(() => playback.$articles.eq(1).append('<a href="data:text/plain,hi">x</a>'))
    await page.keyboard.press("Control+s")
    await expect(dialog(page)).toContainText("data:text/plain,hi (frame 2)")
    expect(puts(requests)).toEqual([])
})

test("a file dropped from disk is flagged at once, not only at Ctrl+S", async ({ page }) => {
    await serve(page)
    await mock_server(page)
    await open_admin(page)
    const warning = page.locator("#hud-web-save-warning")
    await expect(warning).toBeHidden()

    await page.evaluate(() => playback.hud.toggle_grid())
    // the grid's "Import…" path: the files are read into this browser only
    await page.evaluate(async () => {
        const frames = await menu.loadFiles([new File([new Uint8Array([1, 2, 3])], "IMG_2041.jpg", { type: "image/jpeg" })])
        playback.section_controller.importFrames(frames, playback.$articles.last(), false)
    })
    await expect(warning).toBeVisible() // over the grid too
    const box = await warning.boundingBox()
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, [box.x + box.width / 2, box.y + box.height / 2])).toBe("hud-web-save-warning")
    await expect(warning).toContainText("1")
    await expect(warning).toHaveAttribute("title", /IMG_2041\.jpg/)

    await warning.click() // leads to the frame
    await expect.poll(() => page.evaluate(() => playback.frame.get_filename())).toBe("IMG_2041.jpg")

    await page.evaluate(() => playback.changes.undo())
    await expect(warning).toBeHidden()
})

test("without the token, a dropped file is nothing to warn about", async ({ page }) => {
    await serve(page)
    await page.goto(PAGE + "#1?start")
    await ready(page)
    await page.evaluate(async () => {
        const frames = await menu.loadFiles([new File([new Uint8Array([1, 2, 3])], "IMG_2041.jpg", { type: "image/jpeg" })])
        playback.section_controller.importFrames(frames, playback.$articles.last(), false)
    })
    await page.waitForTimeout(300)
    await expect(page.locator("#hud-web-save-warning")).toBeHidden()
})

test("the token survives the session's hash updates and a reload (F5)", async ({ page }) => {
    await serve(page)
    const requests = await mock_server(page)
    await page.goto(PAGE + `#server-save-token=${TOKEN}`) // alone, as /stats links it – the splash screen
    await expect.poll(() => page.evaluate(() => typeof menu !== "undefined")).toBe(true)
    await page.evaluate(() => menu.start_playback())
    await ready(page)
    expect(await page.evaluate(() => playback.frame.index)).toBe(0) // not taken for an element id
    await page.evaluate(() => playback.goToFrame(1))
    await page.evaluate(() => playback.hud.toggle_grid())
    await expect.poll(() => page.url()).toContain("grid")
    expect(page.url()).toContain(`server-save-token=${TOKEN}`)

    await page.reload()
    await expect.poll(() => page.evaluate(() => typeof menu !== "undefined" && menu.export.web.available)).toBe(true)
    await page.evaluate(() => menu.start_playback())
    await ready(page)
    await page.evaluate(() => playback.changes.change("x", v => $main.attr("sli-test", v), "1", ""))
    await page.keyboard.press("Control+s")
    await expect.poll(() => puts(requests).length).toBe(1)
    expect(puts(requests)[0].headers["authorization"]).toBe(`Bearer ${TOKEN}`)
})
