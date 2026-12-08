const { test, expect } = require("@playwright/test")
const path = require("path")
const fs = require("fs")

const FIXTURE = "file://" + path.resolve(__dirname, "fixtures/basic.html")
// Next to the fixture, so the exported file's relative <script src> still finds the local app. Gitignored.
// Per worker process: with --repeat-each, copies of these tests run side by side and must not share files.
const out = n => path.resolve(__dirname, `fixtures/exported-ws${process.pid}-${n}.tmp.html`)

test.afterAll(() => [1, 2, 3, 4, 5].forEach(n => fs.rmSync(out(n), { force: true })))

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

test("a viewport meta of the page's own is not doubled however fast the app boots", async ({ page }) => {
    // The app adds a viewport meta unless the page has one. A slow script between the app's tag and the
    // page's meta keeps the parser short of that meta while the app starts – the check must wait for the
    // whole head, otherwise every export of an exported file gained another viewport meta.
    const VIEWPORT = '<meta name="viewport" content="width=device-width">'
    await page.route("http://slow.test/**", async route => {
        await new Promise(resolve => setTimeout(resolve, 1500))
        await route.fulfill({ body: "", contentType: "application/javascript" })
    })
    const html = fs.readFileSync(path.resolve(__dirname, "fixtures/basic.html"), "utf8")
        .replace("</script>", `</script>\n    <script src="http://slow.test/x.js"></script>\n    ${VIEWPORT}\n    ${VIEWPORT}`)
    fs.writeFileSync(out(4), html)
    const exported = await exportTo(page, "file://" + out(4), out(5))
    expect(exported.match(/<meta name="viewport"/g)).toHaveLength(1) // a copy already doubled in the file is cleaned up too
    expect(exported).toContain(VIEWPORT) // the page's own one kept
})
