/** Real, copyright-free demo photos/videos to drop into the app for docs media generation.
 * Source folder is outside the repo (personal Downloads); the generated docs/assets/* output is NOT committed here
 * (it is git-excluded) – it lives in the separate public CZ-NIC/slidershow-assets repo, served to the docs via jsdelivr. */
const path = require("path")
const fs = require("fs")

const SOURCE_DIR = process.env.SLIDERSHOW_DEMO_DIR
if (!SOURCE_DIR) {
    throw new Error("Set SLIDERSHOW_DEMO_DIR to the folder with the copyright-free demo photos/videos")
}
const RANDOM_SUBDIR = path.join(SOURCE_DIR, "nahodny_fotecky")

const listFiles = (dir, exts) =>
    fs.readdirSync(dir)
        .filter(f => exts.includes(path.extname(f).toLowerCase()))
        .sort()
        .map(f => path.join(dir, f))

/** The few hand-picked files directly in SOURCE_DIR: 3 photos + 3 short videos. */
const curatedPhotos = listFiles(SOURCE_DIR, [".jpg", ".jpeg"])
const curatedVideos = listFiles(SOURCE_DIR, [".mp4"])

/** The larger pool of random phone photos – pick a handful, ok if some never get used. */
const randomPhotos = listFiles(RANDOM_SUBDIR, [".jpg", ".jpeg"])

/** Files with malformed EXIF that crash exif-js (window.onerror then surfaces it as a visible "Uncaught
 * RangeError" toast in a recording – verified via 20260720_082551.jpg, which throws "Offset is outside
 * the bounds of the DataView" in exif-js's getUint8). Not our bug to fix (vendor lib, CDN-loaded), so
 * just avoid these filenames when picking a slice of randomPhotos for a new scenario. Add to this list if
 * another photo turns out to trip the same thing. */
const KNOWN_BAD_EXIF = ["20260720_082551.jpg"]

/** A small, varied mix for quick demos: a couple of curated photos + a video + a couple of random ones. */
const mixed = (photoCount = 3, videoCount = 1) => [
    ...curatedPhotos.slice(0, photoCount),
    ...curatedVideos.slice(0, videoCount),
    ...randomPhotos.slice(0, photoCount),
]

/** A ready-made trip of named sections (`<section sli-name>` of `<article><img>`), four photos each, for
 * openCustomPresentation() – the grid section clips need sections with names that fit their photos. */
const TRIP = {
    Prague: ["20260701_145123.jpg", "20260618_112440.jpg", "20260618_201110.jpg", "20260617_125303.jpg"], // tram, tower, angel, goulash
    Lipari: ["20260721_125807.jpg", "20260722_150227.jpg", "20260719_193254.jpg", "20260718_164503.jpg"], // island, schooner, harbour, marina
    Garden: ["20260719_194457.jpg", "20260719_195214.jpg", "20260719_194735.jpg", "20260719_195712.jpg"], // flowers, cactus, Fiat, dog sign
    Countryside: ["20260610_083025.jpg", "20260418_084039.jpg", "20260304_164938.jpg", "20260504_132330.jpg"], // horses, village, pond, ruins
}
const tripSections = (names = Object.keys(TRIP)) => names.map(name => `        <section sli-name="${name}">
${TRIP[name].map(f => `            <article><img src="file://${path.join(RANDOM_SUBDIR, f)}"></article>`).join("\n")}
        </section>`).join("\n")

module.exports = { TRIP, tripSections, SOURCE_DIR, RANDOM_SUBDIR, curatedPhotos, curatedVideos, randomPhotos, mixed, KNOWN_BAD_EXIF }
