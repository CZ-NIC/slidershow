const { test, expect } = require("@playwright/test")
const path = require("path")
const fs = require("fs")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/basic.html")
// Next to the fixture, so the exported file's relative <script src> still finds the local app. Gitignored.
const out = n => path.resolve(__dirname, `fixtures/exported-ws${n}.tmp.html`)

test.afterAll(() => [1, 2, 3].forEach(n => fs.rmSync(out(n), { force: true })))

async function exportTo(page, url, file) {
    await page.goto(url)
    await page.locator("#start").click()
    await expect.poll(() => page.url()).toContain("#1")
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.evaluate(() => {
            menu.export.file_handler_wanted = false // <a download> instead of showSaveFilePicker
            menu.export.app_code = "asis" // keep the local script path, so the re-export runs this very code
            menu.export.export()
        }),
    ])
    await download.saveAs(file)
    return fs.readFileSync(file, "utf8")
}

test("re-exporting an exported file does not add blank lines", async ({ page }) => {
    // The HUD/menu the app injects into <body> came with whitespace text nodes that outlived their
    // removal from the export copy, and a "\n" of our own after <head> – both piled up per round trip.
    const first = await exportTo(page, FIXTURE, out(1))
    const second = await exportTo(page, "file://" + out(1), out(2))
    const third = await exportTo(page, "file://" + out(2), out(3))

    expect(second).toBe(first)
    expect(third).toBe(first)
    expect(first).not.toMatch(/\n\s*\n\s*<\/body>/) // no blank line before </body>
    expect(first).toMatch(/<head>\n    <meta charset="utf-8">/) // the head's own indentation kept
})

test("a file already bloated by the earlier exports is cleaned up on export", async ({ page }) => {
    const bloated = fs.readFileSync(path.resolve(__dirname, "fixtures/basic.html"), "utf8")
        .replace("<head>", "<head>\n\n\n\n")
        .replace("</body>", "\n\n\n    \n\n    \n</body>")
    fs.writeFileSync(out(3), bloated)
    const cleaned = await exportTo(page, "file://" + out(3), out(1))
    expect(cleaned).toMatch(/<head>\n    <meta/)
    expect(cleaned).toMatch(/<\/main>\n<\/body>/)
})
