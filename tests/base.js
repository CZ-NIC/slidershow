// Shared `test`/`expect` for every spec – import from here instead of "@playwright/test".
//
// slidershow.js loads WebHotkeys from the CDN. When a local webhotkeys build is around (to test against
// unreleased changes), the CDN request is answered from it, for every page of the context (the aux window
// and the offline export's own fetch() included). Without one (CI), the published CDN file is used.
const fs = require("fs")
const path = require("path")
const base = require("@playwright/test")

const WEBHOTKEYS_CDN = "https://cdn.jsdelivr.net/npm/webhotkeys@2.0.0/dist/WebHotkeys.min.js"
/** The local build: $WEBHOTKEYS_DIST, or a `webhotkeys` checkout next to this repo or to any directory
 * above it (the repo may sit in a git worktree, deeper than its usual place). */
const WEBHOTKEYS_LOCAL = process.env.WEBHOTKEYS_DIST || (() => {
    for (let dir = path.resolve(__dirname, ".."); dir !== path.dirname(dir); dir = path.dirname(dir)) {
        const candidate = path.join(path.dirname(dir), "webhotkeys/dist/WebHotkeys.min.js")
        if (fs.existsSync(candidate)) {
            return candidate
        }
    }
    return null
})()

const test = base.test.extend({
    context: async ({ context }, use) => {
        if (WEBHOTKEYS_LOCAL) await context.route(WEBHOTKEYS_CDN, route => route.fulfill({
            path: WEBHOTKEYS_LOCAL,
            contentType: "application/javascript",
            headers: { "access-control-allow-origin": "*" },
        }))
        await use(context)
    },
})

module.exports = { test, expect: base.expect }
