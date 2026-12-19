// Step 3 of build-book.sh: what the builder adds to Quartz's output, then the
// check that the output holds nothing it shouldn't.
//
//   node builder/finish.mjs <work dir> <out dir>
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, relative, sep } from "node:path"
import YAML from "yaml"
import {
  COMPARE_ROUTES,
  compareWorker,
  gridShade,
  historyLinksOrGrid,
  pageTimeline,
  unlinkRemoved,
  versionArticleFile,
  versionBase,
  versionFile,
  versionPageHtml,
  versionUrl,
} from "./history-pages.mjs"
import { articleOf, renderedDiff } from "./history-view.mjs"
import {
  CATALOG_PATH,
  HISTORY_DIR,
  HOW_TO_COMMENT,
  HISTORY_PAGE,
  HISTORY_PATH,
  notFoundText,
  slugUrl,
  MARKER_PATH,
  buildCatalog,
  NOINDEX_HEADERS,
  FONT_HEADERS,
  addCanonical,
  addAfterArticle,
  addAfterTitle,
  bylineHtml,
  creatorsOf,
  creditsBlockHtml,
  testBookHtml,
  creditsFootHtml,
  CREDIT_OVERRIDES,
  editorsOf,
  pageAnchor,
  addToHead,
  cslItem,
  headTags,
  scriptJson,
  orderFolderListing,
  htmlUrl,
  marker,
  SERVES,
  outputAllowed,
  redirectsFile,
  strayMessage,
  walkFiles,
  setPlatform,
  linkDois,
  referenceTags,
  tableLayout,
  queryLinks,
} from "./lib.mjs"
import { citeData } from "./citations.mjs"
import {
  applyOverrides,
  isAutomation,
  pageContributors,
} from "../automation/scripts/lib/credits.mjs"
import { noteProblem } from "./problems.mjs"

const [workDir, outDir] = process.argv.slice(2)
const facts = JSON.parse(readFileSync(join(workDir, "facts.json"), "utf8"))
setPlatform(facts.platformPeople)

const rel = (file) => relative(outDir, file).split(sep).join("/")
const write = (path, text) => {
  mkdirSync(dirname(join(outDir, path)), { recursive: true })
  writeFileSync(join(outDir, path), text)
}

// Every page's source and slug, from Quartz's own content index, so the
// redirects use Quartz's slugs rather than a copy of its slug rules.
const index = JSON.parse(readFileSync(join(outDir, "static/contentIndex.json"), "utf8"))
// Folder and tag listings have a filePath too, but no file: Publish never had them.
const pages = Object.entries(index)
  .filter(
    ([, v]) => v.filePath && ![`${HOW_TO_COMMENT}.md`, `${HISTORY_PAGE}.md`].includes(v.filePath),
  )
  .filter(([, v]) => existsSync(join(workDir, "content", v.filePath)))
  .map(([slug, v]) => ({ relPath: v.filePath, slug }))
if (pages.length === 0) throw new Error("Quartz's content index lists no pages.")

write("_redirects", redirectsFile(pages, facts))
write("_headers", (facts.noindex ? NOINDEX_HEADERS : "") + FONT_HEADERS)
// The pages' fonts, from the book's own site (16 Dec 2026, no Google Fonts): the pinned
// edition-integrations' fonts/ (woff2, fonts.css, OFL licences). Missing = a broken pin: fail.
cpSync(
  join(import.meta.dirname, "..", ".quartz", "plugins", "edition-integrations", "fonts"),
  join(outDir, "static", "fonts"),
  { recursive: true },
)
write(MARKER_PATH, JSON.stringify({ ...marker(facts), serves: SERVES }, null, 2) + "\n")

// The catalog the portal reads (lib.mjs, "The book's catalog"). Frontmatter
// is read from the staged source; a page whose frontmatter doesn't parse is
// still listed, with none.
const sourceOf = (relPath) => {
  const src = readFileSync(join(workDir, "content", relPath), "utf8").trimStart()
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(src)
  const markdown = (m ? src.slice(m[0].length) : src).replace(/\r\n/g, "\n")
  if (!m) return { frontmatter: {}, markdown }
  try {
    const fm = YAML.parse(m[1])
    return { frontmatter: fm && typeof fm === "object" && !Array.isArray(fm) ? fm : {}, markdown }
  } catch {
    return { frontmatter: {}, markdown }
  }
}
// Each page's revisions, newest first (lib.mjs, "Page history"): the History
// panel's lists, and the date of each file's first commit for the metadata.
const revisions = JSON.parse(readFileSync(join(workDir, "revisions.json"), "utf8"))
const historyFile = join(workDir, "history.json")
const commits = existsSync(historyFile) ? JSON.parse(readFileSync(historyFile, "utf8")) : []
const catalogPages = pages.map(({ relPath, slug }) => ({
  relPath,
  slug,
  title: index[slug].title,
  ...sourceOf(relPath),
  created: revisions[relPath]?.at(-1)?.date ?? "",
  indexedTags: index[slug].tags ?? [],
  links: index[slug].links ?? [],
}))

// The credit ledger (community/credits.json, written weekly by the book's
// contributors workflow), with community/credit-overrides.yml applied again, so a
// change to the overrides shows at this build. Listed authors and editors (any
// page's frontmatter) aren't contributors. A book with no ledger has no credits.
const readOptional = (rel, parse) => {
  const file = join(workDir, "content", rel)
  if (!existsSync(file)) return null
  try {
    return parse(readFileSync(file, "utf8"))
  } catch (err) {
    noteProblem(
      workDir,
      "credits",
      `${rel} can't be read (${err.message}); left out of this build.`,
    )
    return null
  }
}
// Only people (batch 2b): a ledger written before the automation-accounts list
// grew still never shows a machine, an AI tool or the platform's own account.
const automation = isAutomation(facts.platformPeople ?? {})
const readLedger = readOptional("community/credits.json", JSON.parse)
const rawLedger = readLedger && {
  ...readLedger,
  contributors: (readLedger.contributors ?? []).filter((p) => !automation(p)),
}
const listed = catalogPages.flatMap((p) => [
  ...creatorsOf(p.frontmatter),
  ...editorsOf(p.frontmatter),
])
const ledger = rawLedger
  ? applyOverrides(rawLedger, readOptional(CREDIT_OVERRIDES, YAML.parse) ?? {}, listed)
  : null
const catalog = buildCatalog({ facts, commits, pages: catalogPages, credits: ledger })
write(CATALOG_PATH, JSON.stringify(catalog, null, 2) + "\n")

// Every page: its canonical link, a listing in Contents order, and on the
// book's own pages the citation metadata (Highwire, Dublin Core, JSON-LD) and
// the Cite dialog's data (lib.mjs, "In every page's head"; citations.mjs).
const metaBySlug = new Map(
  catalog.pages
    .filter((p) => p.metadata)
    .map((p) => [pages.find((x) => x.relPath === p.source).slug, p.metadata]),
)
const bookItem = cslItem(catalog.metadata)
const contributorsPage = pages.some((p) => p.relPath === "community/contributors.md")
  ? "/community/contributors"
  : ""
const relPathOf = new Map(pages.map((p) => [p.slug, p.relPath]))
for (const file of walkFiles(outDir)) {
  const path = rel(file)
  const url = htmlUrl(path)
  if (!url) continue
  const slug = path.slice(0, -".html".length)
  let html = readFileSync(file, "utf8")
  html = addCanonical(html, facts.domain, url)
  if (facts.testBook) html = testBookHtml(html)
  html = orderFolderListing(html, slug, facts.contentsOrder ?? [])
  // DOIs as doi.org links (lib.mjs, linkDois), before the link icons are kept with their words.
  html = linkDois(html)
  // Tables and external links that read on a phone (lib.mjs, tableLayout).
  html = tableLayout(html)
  // Links with a query (/history's filters, Changes): Quartz's link crawler would drop the "?".
  html = queryLinks(html)
  const meta = metaBySlug.get(slug)
  if (meta) {
    const relPath = relPathOf.get(slug)
    const front = slug === "index"
    // The front page acknowledges everyone; a page, those who changed it.
    const contributors = !ledger
      ? []
      : front
        ? ledger.contributors.map(({ name, github }) => ({ name, ...(github ? { github } : {}) }))
        : pageContributors(ledger, relPath)
    const cite = citeData(cslItem(meta), bookItem)
    html = addToHead(
      html,
      headTags(meta, { contributors }) +
        referenceTags(html) +
        `<script type="application/json" id="tb-cite">${scriptJson(cite)}</script>`,
      url,
    )
    if (front) {
      html = addAfterTitle(
        html,
        creditsBlockHtml(meta, ledger ? contributors.length : 0, contributorsPage),
      )
    } else if (!relPath.startsWith("community/")) {
      html = addAfterTitle(html, bylineHtml(meta))
      html = addAfterArticle(
        html,
        creditsFootHtml(
          contributors,
          contributorsPage && `${contributorsPage}#${pageAnchor(relPath)}`,
        ),
      )
    }
  }
  writeFileSync(file, html)
}

// The book's version history (prepare.mjs; lib.mjs, "Version history"), with each
// page's address as Quartz made it.
const historyData = JSON.parse(readFileSync(join(workDir, "history-data.json"), "utf8"))
const slugOfRel = new Map(pages.map((p) => [p.relPath, p.slug]))
const guessedPath = new Map(historyData.pages.map((p) => [p.source, p.path]))
for (const p of historyData.pages)
  if (slugOfRel.has(p.source)) p.path = slugUrl(slugOfRel.get(p.source))
write(HISTORY_PATH, JSON.stringify(historyData) + "\n")

// History v3: each version's page, the page's own HTML with its text as it was then
// (history-pages.mjs), its text for /compare, and the Pages Function that draws
// /compare. The /history grid's links were written with prepare.mjs's addresses:
// made Quartz's own where they differ.
const views = JSON.parse(readFileSync(join(workDir, "history-views.json"), "utf8"))
const finalPath = new Map(historyData.pages.map((p) => [p.source, p.path]))
const shade = gridShade(historyData)
const releases = (historyData.releases ?? []).map((r) => ({
  tag: r.tag,
  date: r.date.slice(0, 10),
}))
let versionPages = 0
const renderings = []
// Is a page (an address) in the book today?
const inBook = (url) => {
  const p = decodeURIComponent(url).replace(/^\/+|\/+$/g, "")
  return (
    !p ||
    existsSync(join(outDir, `${p}.html`)) ||
    existsSync(join(outDir, p, "index.html")) ||
    existsSync(join(outDir, p))
  )
}
for (const view of views) {
  const path = finalPath.get(view.source) ?? view.path
  const slug = slugOfRel.get(view.source)
  if (!slug) continue
  const v = { ...view, path }
  // Quartz's rendering of each version (prepare.mjs wrote its markdown beside the page).
  const own = (h) => join(outDir, `${slug}.tbv-${h.id}.html`)
  const rendered = v.heads.map((h) => {
    const file = own(h)
    if (!existsSync(file)) return null
    renderings.push(file)
    // Every mention of the rendering's own address is the page's.
    return readFileSync(file, "utf8").split(`${slug}.tbv-${h.id}`).join(slug)
  })
  const articles = rendered.map((r) => (r ? articleOf(r) : null))
  v.heads.forEach((h, i) => {
    if (!rendered[i] || articles[i] === null) return
    write(versionArticleFile(view.source, h.id), articles[i])
    const older = v.heads[i + 1] ? articles[i + 1] : null
    const marked = renderedDiff(v.heads[i + 1] ? (older ?? "") : null, articles[i])
    const hv = { ...h, html: marked.html, changes: marked.changes }
    const vv = { ...v, heads: v.heads.map((x, k) => (k === i ? hv : x)) }
    const tl = pageTimeline(vv, i, { shade, releases, now: facts.historyToday })
    const html = versionPageHtml(rendered[i], vv, i, undefined, tl)
    if (!html) return
    write(decodeURIComponent(versionFile(path, h.id)), unlinkRemoved(html, inBook))
    // The newest also at <page>/v/latest (⋯ → History), its links its own address.
    if (i === 0)
      write(
        decodeURIComponent(versionFile(path, "latest")),
        unlinkRemoved(versionPageHtml(rendered[i], vv, i, versionUrl(path, "latest"), tl), inBook),
      )
    versionPages++
  })
}
// The renderings were only the versions' material: no address serves them.
for (const file of renderings) rmSync(file)
for (const file of walkFiles(outDir))
  if (/\.tbv-\d{4}-\d{2}-\d{2}(?:-\d+)?(?:\.html|\.(?:png|webp|jpe?g))$/.test(file)) rmSync(file)
// A page with no version pages of its own (one the builder generates): History is the grid.
for (const file of walkFiles(outDir)) {
  const r = rel(file)
  if (!r.endsWith(".html") || /(^|\/)v\/[^/]+\.html$/.test(r)) continue
  const html = readFileSync(file, "utf8")
  if (!html.includes("/v/latest")) continue
  const pageUrl = "/" + r.replace(/\.html$/, "").replace(/(^|\/)index$/, "$1")
  const out = historyLinksOrGrid(html, pageUrl, (u) =>
    existsSync(join(outDir, `${decodeURIComponent(u).slice(1)}.html`)),
  )
  if (out !== html) writeFileSync(file, out)
}
// The 404 page in the book's words: nothing is private, and it says where to look.
const notFoundFile = join(outDir, "404.html")
if (existsSync(notFoundFile))
  writeFileSync(notFoundFile, notFoundText(readFileSync(notFoundFile, "utf8")))
const gridFile = join(outDir, "history.html")
if (existsSync(gridFile)) {
  let grid = readFileSync(gridFile, "utf8")
  for (const [source, guessed] of guessedPath) {
    const final = finalPath.get(source)
    if (final && final !== guessed)
      grid = grid.split(`"${versionBase(guessed)}/v/`).join(`"${versionBase(final)}/v/`)
  }
  writeFileSync(gridFile, grid)
}
if (versionPages) {
  write(
    "_worker.js/index.js",
    compareWorker(`${facts.bookCommit ?? ""}-${facts.builderCommit ?? ""}`.slice(0, 64)),
  )
  write(
    "_worker.js/history-view.mjs",
    readFileSync(new URL("./history-view.mjs", import.meta.url), "utf8"),
  )
  write("_routes.json", COMPARE_ROUTES)
}

// Each page's revision list, for the History panel.
for (const { relPath, slug } of pages)
  if (revisions[relPath])
    write(`${HISTORY_DIR}/${slug}.json`, JSON.stringify(revisions[relPath]) + "\n")

// The allowlist, checked on what was actually produced (§8 step 8): a file from
// outside it fails the build rather than going live.
const files = walkFiles(outDir).map(rel)
const stray = files.filter((p) => !outputAllowed(p))
if (stray.length) {
  console.error(`build-book: refused: ${strayMessage(stray)}`)
  process.exit(2)
}
console.log(
  `finish: ${files.length} files, ${pages.length} pages; marker at /${MARKER_PATH}, catalog at /${CATALOG_PATH} (${catalog.recent.length} recent changes)`,
)
