const { withPage, openCustomPresentation, markVideoStart, pressKeys, narrate } = require("../lib")

/** docs/text-maps.md (A journey) — the docs' own example: nested <article-map>s are one journey; the map
 * flies from place to place and draws the new part of the way meanwhile – by car, then a dashed flight arc,
 * a close look at the landing, and an empty map showing the whole way at the end.
 * Needs the network (mapy.com tiles and routing). GPS instead of place names: no geocoding round trips. */
module.exports = () => withPage("map-journey", { record: true, crf: 40, width: 960 }, async page => {
    await openCustomPresentation(page, `
        <article-map sli-gps="50.0875, 14.4213" sli-map-via="car" sli-map-markers sli-map-zoom="6">
            <article-map sli-gps="48.1374, 11.5755"></article-map>
            <article-map sli-gps="38.7223, -9.1393" sli-map-via="flight"></article-map>
            <article-map sli-gps="16.7388, -22.95113" sli-map-via="flight" sli-map-camera="target" sli-map-zoom="11"></article-map>
            <article-map sli-gps="16.60076, -22.90349" sli-map-zoom="14"></article-map>
            <article-map></article-map>
        </article-map>`, { title: "Journey" })
    await page.waitForTimeout(4000) // the first map's tiles
    markVideoStart(page)

    const next = p => pressKeys(p, ["ArrowRight"], 300, { repeat: false })
    await narrate(page, [
        { caption: "Prague – the journey starts", before: 1500, after: 0 },
        { caption: `By car to Munich (sli-map-via="car")`, before: 300, after: 4200, action: next },
        { caption: `A flight to Lisbon: a dashed arc`, before: 300, after: 4200, action: next },
        { caption: `Another flight; sli-map-camera="target" looks closely`, before: 300, after: 4800, action: next },
        { caption: "On to the beach", before: 300, after: 3600, action: next },
        { caption: "An empty map shows the whole way", before: 300, after: 4200, action: next },
    ])
})
