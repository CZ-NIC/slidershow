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
