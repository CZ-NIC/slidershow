// Export with "Also carry previews and browser-compatible copies": the sli-thumb / sli-fallback files of a
// presentation hosted like upload.edvard.cz (both templates on <main>, absolute /cache/… paths) travel
// with the media – copied next to them ("folder") or, for the fallback, embedded ("single").
const { test, expect } = require("./base")
const path = require("path")
const fs = require("fs")

const ORIGIN = "https://album.test" // https: the folder export writes to OPFS, which needs a secure context
const ROOT = path.resolve(__dirname, "..")
const GIF = fs.readFileSync(path.resolve(__dirname, "fixtures/full.gif"))
const THUMB = fs.readFileSync(path.resolve(__dirname, "fixtures/thumb.gif"))

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><script src="slidershow/slidershow.js"></script></head>
<body><main sli-thumb="/cache/preview/album/{name}.{ext}.webp"
        sli-fallback="/cache/fallback/album/{name}.{ext}.jpg /cache/fallback/album/{name}.{ext}.mp4">
<section><article><img sli-src="photos/a.heic"></article><article><img sli-src="photos/b.jpg"></article></section>
</main></body></html>`

/** What the server holds: a.heic is undecodable (like HEIC in Chrome) but has a JPEG fallback; b.jpg has none. */
const FILES = {
    "/index.html": [PAGE, "text/html"],
    "/photos/a.heic": ["not an image", "image/heic"],
    "/photos/b.jpg": [GIF, "image/gif"],
    "/cache/preview/album/a.heic.webp": [THUMB, "image/webp"],
    "/cache/preview/album/b.jpg.webp": [THUMB, "image/webp"],
    "/cache/fallback/album/a.heic.jpg": [GIF, "image/jpeg"],
}

async function serve(page) {
    await page.route(`${ORIGIN}/**`, route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname.startsWith("/slidershow/")) {
            return route.fulfill({ path: path.join(ROOT, pathname) })
        }
        const file = FILES[pathname]
        return file
            ? route.fulfill({ body: file[0], contentType: file[1] })
            : route.fulfill({ status: 404, body: "<h1>Not found</h1>", contentType: "text/html" })
    })
    await page.goto(`${ORIGIN}/index.html#1?start`)
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index === 0)).toBe(true)
}

test("folder export copies previews and existing fallbacks next to the media and rewrites the templates", async ({ page }, testInfo) => {
    await serve(page)
    await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory()
        await root.remove({ recursive: true }).catch(() => { })
        window.showDirectoryPicker = async () => navigator.storage.getDirectory()
        menu.export.app_code = "cdn"
    })
    await page.evaluate(() => menu.export.export_media_folder())

    const tree = await page.evaluate(async () => {
        const out = {}
        const walk = async (dir, prefix) => {
            for await (const [name, handle] of dir.entries()) {
                if (handle.kind === "file") {
                    out[prefix + name] = Array.from(new Uint8Array(await (await handle.getFile()).arrayBuffer()))
                } else {
                    await walk(handle, prefix + name + "/")
                }
            }
        }
        await walk(await navigator.storage.getDirectory(), "")
        return out
    })
    const htmlName = Object.keys(tree).find(n => !n.includes("/") && n.endsWith(".html"))
    expect(Object.keys(tree).filter(n => n !== htmlName).sort()).toEqual([
        "media/a.heic", "media/b.jpg",
        "media/fallback/a.heic.jpg", // the .mp4 candidate and b.jpg's fallbacks don't exist – skipped
        "media/thumb/a.heic.webp", "media/thumb/b.jpg.webp",
    ])
    const html = Buffer.from(tree[htmlName]).toString("utf8")
    expect(html).toContain('sli-thumb="{dir}thumb/{file}.webp"')
    expect(html).toContain('sli-fallback="{dir}fallback/{file}.jpg {dir}fallback/{file}.mp4"')
    expect(html).not.toContain("/cache/")

    // Opened offline from disk, the undecodable original gives way to its copied fallback.
    const outDir = testInfo.outputPath("export")
    for (const [rel, bytes] of Object.entries(tree)) {
        fs.mkdirSync(path.dirname(path.join(outDir, rel)), { recursive: true })
        fs.writeFileSync(path.join(outDir, rel), Buffer.from(bytes))
    }
    await page.goto("file://" + path.join(outDir, htmlName) + "#1?start")
    await expect.poll(() => page.evaluate(() => typeof playback !== "undefined" && playback.frame?.index === 0)).toBe(true)
    await expect.poll(() => page.locator("main img").first().getAttribute("src")).toBe("media/fallback/a.heic.jpg")
    expect(await page.evaluate(() => Frame.get_thumb_src($("main img").eq(1)))).toBe("media/thumb/b.jpg.webp")
})

test("folder export without the option copies the originals only", async ({ page }) => {
    await serve(page)
    await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory()
        await root.remove({ recursive: true }).catch(() => { })
        window.showDirectoryPicker = async () => navigator.storage.getDirectory()
        menu.export.app_code = "cdn"
        menu.export.derivatives_wanted = false
    })
    await page.evaluate(() => menu.export.export_media_folder())
    const media = await page.evaluate(async () => {
        const names = []
        for await (const name of (await (await navigator.storage.getDirectory()).getDirectoryHandle("media")).keys()) names.push(name)
        return names.sort()
    })
    expect(media).toEqual(["a.heic", "b.jpg"])
})

test("single-file export embeds the existing fallback, not the previews", async ({ page }) => {
    await serve(page)
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.evaluate(() => {
            menu.export.file_handler_wanted = false
            menu.export.app_code = "cdn"
            return menu.export.export(true)
        }),
    ])
    const html = fs.readFileSync(await download.path(), "utf8")
    const $ = s => html.match(new RegExp(`<img[^>]*sli-src="photos/${s}"[^>]*>`))?.[0] ?? ""
    expect($("a.heic")).toMatch(/sli-fallback="data:image\/jpeg;base64,/)
    expect($("b.jpg")).not.toContain("sli-fallback") // none exists – the inherited template stays as it was
    expect(html).toContain('sli-thumb="/cache/preview/album/{name}.{ext}.webp"')
})

test("the export dialog offers the option for single and folder only", async ({ page }) => {
    await serve(page)
    await page.evaluate(() => menu.export.export_dialog())
    const $box = page.locator(".export-derivatives input")
    await expect($box).toBeChecked()
    await expect($box).toBeDisabled() // default target: referenced where they are
    await page.locator("input[name=media-target][value=single]").check()
    await expect($box).toBeEnabled()
    await page.locator("input[name=media-target][value=folder]").check()
    await expect($box).toBeEnabled()
    await page.locator("input[name=media-target][value=tags]").check()
    await expect($box).toBeDisabled()
})

test("the export dialog leaves the option out when no sli-thumb/sli-fallback is set", async ({ page }) => {
    await page.goto("file://" + path.resolve(__dirname, "fixtures/basic.html"))
    await page.locator("#start").click()
    await page.evaluate(() => menu.export.export_dialog())
    await expect(page.locator(".ZebraDialog input[name=media-target]").first()).toBeVisible()
    await expect(page.locator(".export-derivatives")).toHaveCount(0)
})
