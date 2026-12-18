// The builder's proof on a real book, after CI has built it:
//
//   node test/check-live-book.mjs --pick                  prints "<slug> <repo> <branch>"
//   ./build-book.sh <checkout> --branch <branch> --out <out>
//   node test/check-live-book.mjs <out> <checkout> <slug>
//
// The book is the first `live` book on the builder in the live registry, so CI
// always builds something readers are reading. This replaced check-book-one.mjs
// when book one (social-research-methods) was retired on 27 Sep 2026: that file
// checked book one's own pages and redirects; these checks hold for any book.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { inflateSync } from "node:zlib"
import YAML from "yaml"
import { REGISTRY_URL, bookContents, contentsOrder } from "../builder/lib.mjs"

const registry = await (await fetch(REGISTRY_URL)).json()
const liveOnBuilder = registry.books.filter(
  (b) => b.status === "live" && b.site?.host?.builder === "quartz-book",
)

if (process.argv[2] === "--pick") {
  const b = liveOnBuilder[0]
  if (!b) {
    console.error("no live book on the builder in the registry")
    process.exit(1)
  }
  console.log(`${b.slug} ${b.content.repo} ${b.content.live_branch}`)
  process.exit(0)
}

const [out, checkout, slug] = process.argv.slice(2)
if (!out || !checkout || !slug) {
  console.error("usage: check-live-book.mjs <out dir> <checkout> <slug> | --pick")
  process.exit(1)
}
const book = registry.books.find((b) => b.slug === slug)
assert.ok(book, `${slug} is not in the registry`)
const read = (p) => readFileSync(join(out, p), "utf8")
const catalog = JSON.parse(read(".well-known/textbook-catalog.json"))
// A page of the book's own, from its catalog: a chapter if there is one.
const page =
  catalog.pages.find((p) => p.path.startsWith("/chapters/") && !p.concept) ??
  catalog.pages.find((p) => p.path !== "/")
const pageHtml = () => read(`${page.path.slice(1)}.html`)

const checks = []
const check = (name, fn) => checks.push([name, fn])

check("the marker names the book, the branch and the commit that was built", () => {
  const m = JSON.parse(read(".well-known/textbook.json"))
  const head = execFileSync("git", ["-C", checkout, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim()
  assert.equal(m.slug, slug)
  assert.equal(m.branch, book.content.live_branch)
  assert.equal(m.book_commit, head)
})

check("the catalog is the book's, and lists its pages", () => {
  assert.equal(catalog.slug, slug)
  assert.ok(page, "the catalog has no page besides the front page")
  assert.ok(existsSync(join(out, "index.html")), "no front page")
  assert.ok(existsSync(join(out, `${page.path.slice(1)}.html`)), `${page.path} wasn't built`)
})

check("main is indexable, and pages are canonical on the book's domain", () => {
  assert.doesNotMatch(readFileSync(join(out, "_headers"), "utf8"), /X-Robots-Tag/)
  const canonical = `<link rel="canonical" href="https://${book.site.domain}${page.path}" data-builder="quartz-book">`
  assert.ok(pageHtml().includes(canonical), `missing: ${canonical}`)
})

check('Edit and History use the repo root (contentDir ""), not content/', () => {
  const html = pageHtml()
  const source = catalog.pages.find((p) => p.path === page.path).source
  const repo = `https://github.com/${book.content.repo}`
  const branch = book.content.live_branch
  assert.ok(html.includes(`href="${repo}/edit/${branch}/${source}"`), "no Edit link")
  // History (v2): the book's /history on this page, its key from the repo-root path.
  const key = source
    .replace(/\.md$/i, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
  assert.ok(html.includes(`history?page=${key}#f-page-${key}"`), "no History link")
  assert.ok(html.includes(`data-path="${source}"`), "History's path isn't the repo-root one")
  assert.doesNotMatch(html, /\/edit\/[^/"]+\/content\//)
})

check("Suggest follows the registry, with the platform endpoint", () => {
  const button = `class="tb-mi tb-suggest-btn" hidden data-endpoint="${registry.platform.suggest_edit_endpoint}"`
  assert.equal(pageHtml().includes(button), book.suggest_edit?.enabled === true)
})

check("Plausible counts on the book's domain only", () => {
  const html = pageHtml()
  assert.ok(html.includes(registry.platform.analytics.plausible.script_src))
  assert.ok(html.includes(book.site.domain))
})

check("the graph is on, and the builder's /how-to-comment is there", () => {
  assert.match(pageHtml(), /class="graph"/)
  assert.match(read("how-to-comment.html"), /<title>How to Contribute and Comment<\/title>/)
})

check("the page's head carries index.md's Contents order, for the explorer", () => {
  // With the pages index.md's own list misses added at its end, as the build does.
  const files = execFileSync("git", ["-C", checkout, "ls-files", "-z"], { encoding: "utf8" }).split(
    "\0",
  )
  const read = (path) => readFileSync(join(checkout, path), "utf8")
  const order = contentsOrder(bookContents(read("index.md"), files, read).text)
  assert.ok(order.length, "index.md has no Contents list")
  assert.ok(pageHtml().includes(`var ORDER = ${JSON.stringify(order)}`), "no explorer order")
})

check(
  "a page's head has its citation metadata and the Cite dialog's data (Zotero: a book section)",
  () => {
    const html = pageHtml()
    const meta = (name) =>
      [...html.matchAll(new RegExp(`<meta name="${name}" content="([^"]*)">`, "g"))].map(
        (m) => m[1],
      )
    assert.equal(meta("citation_title").length, 1, "one citation_title")
    assert.ok(meta("citation_author").length >= 1, "no citation_author")
    assert.match(meta("citation_publication_date")[0] ?? "", /^\d{4}\/\d{2}\/\d{2}$/)
    assert.ok(
      meta("citation_book_title").length === 1,
      "no citation_book_title: Zotero would not see a book section",
    )
    for (const dc of ["DC.title", "DC.creator", "DC.date.issued", "DC.rights", "DC.identifier"])
      assert.ok(meta(dc).length, `no ${dc}`)
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)[1])
    assert.equal(ld["@type"], page.concept ? "DefinedTerm" : "Chapter")
    const cite = JSON.parse(
      /<script type="application\/json" id="tb-cite">(.*?)<\/script>/.exec(html)[1],
    )
    assert.deepEqual(Object.keys(cite.styles.chapter).sort(), ["apa", "chicago", "harvard", "mla"])
    assert.equal(cite.chapter.URL, `https://${book.site.domain}${page.path}`)
    const front = read("index.html")
    assert.match(front, /<meta name="DC.type" content="(book|paper|report|article)">/)
    assert.doesNotMatch(front, /citation_book_title/)
  },
)

// A download the book's own text stops (problems.mjs: Typst at a broken link, say)
// is the book's problem, not the builder's: it's left out and reported, and the
// builder's own export is proved on the fixture (test/build.test.mjs). Here it
// must be named in the marker's problems, and nothing that wasn't made is linked.
const problems = JSON.parse(read(".well-known/textbook.json")).problems ?? []
for (const p of problems) console.log(`::warning title=${slug}: ${p.step}::${p.message}`)
const explained = (ext) =>
  problems.some((p) => p.step === "export" && p.message.includes(`.${ext} was not made`))

check(
  "the downloads: the chapter's PDF and EPUB and the book's PDF, EPUB and ODT, linked from the page (or named in the marker's problems)",
  () => {
    const html = pageHtml()
    const data = JSON.parse(
      /<script type="application\/json" id="tb-downloads">(.*?)<\/script>/.exec(html)?.[1] ??
        "null",
    )
    assert.ok(data, "no tb-downloads in the page")
    for (const [files, want] of [
      [data.chapter ?? {}, ["epub", "pdf"]],
      [data.book ?? {}, ["epub", "odt", "pdf"]],
    ])
      for (const ext of want)
        assert.ok(
          files[ext] || explained(ext),
          `no ${ext}, and the marker's problems don't say why`,
        )
    for (const url of [...Object.values(data.chapter ?? {}), ...Object.values(data.book ?? {})]) {
      assert.match(url, /^\/downloads\/[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.(pdf|epub|odt)$/)
      const file = join(out, url.slice(1))
      assert.ok(existsSync(file), `${url} is linked but wasn't made`)
      assert.ok(statSync(file).size > 1000, `${url} is nearly empty`)
    }
    if (data.chapter?.pdf)
      assert.ok(
        html.includes(
          `<meta name="citation_pdf_url" content="https://${book.site.domain}${data.chapter.pdf}">`,
        ),
      )
    else assert.doesNotMatch(html, /citation_pdf_url/)
    if (data.book?.pdf) {
      const alias = data.book.pdf.replace(/-\d{4}-\d{2}-\d{2}(?=\.pdf$)/, "")
      assert.ok(
        read("_redirects").includes(`${alias} ${data.book.pdf} 302`),
        "no dateless alias for the book's PDF",
      )
    }
  },
)

check(
  "the chapter's PDF embeds design.yaml's text and ui fonts (export-tools), not a fallback",
  () => {
    const data = JSON.parse(
      /<script type="application\/json" id="tb-downloads">(.*?)<\/script>/.exec(pageHtml())[1],
    )
    // No PDF for this chapter (named in the problems, above): the fixture's checks the fonts.
    if (!data.chapter?.pdf) return console.log("      (this chapter has no PDF; see the problems)")
    const pdf = readFileSync(join(out, data.chapter.pdf.slice(1)))
    // Font names, in the file and in its compressed streams.
    const names = new Set()
    const scan = (buf) => {
      for (const m of buf.toString("latin1").matchAll(/\/BaseFont\s*\/[A-Z]{6}\+([A-Za-z0-9-]+)/g))
        names.add(m[1])
    }
    scan(pdf)
    const text = pdf.toString("latin1")
    for (const m of text.matchAll(/stream\r?\n/g)) {
      const end = text.indexOf("endstream", m.index)
      try {
        scan(inflateSync(pdf.subarray(m.index + m[0].length, end)))
      } catch {
        /* not a deflated stream */
      }
    }
    const design = YAML.parse(
      readFileSync(
        new URL("../.quartz/plugins/edition-integrations/design.yaml", import.meta.url),
        "utf8",
      ),
    ).fonts
    for (const family of [design.text, design.ui]) {
      const ps = family.replace(/\s+/g, "")
      assert.ok(
        [...names].some((n) => n.startsWith(ps)),
        `${family} isn't embedded; the PDF has ${[...names].join(", ")}`,
      )
    }
  },
)

check("markdown under assets/ isn't published (the authoring app's assets/README.md)", () => {
  const notes = catalog.pages.filter((p) => p.path.startsWith("/assets/"))
  assert.deepEqual(notes, [])
})

console.log(`book: ${slug} (${book.content.repo}), page checked: ${page?.path}`)
let failed = 0
for (const [name, fn] of checks) {
  try {
    fn()
    console.log(`pass  ${name}`)
  } catch (err) {
    failed++
    console.log(`FAIL  ${name}\n      ${err.message.split("\n").join("\n      ")}`)
  }
}
console.log(`\n${checks.length - failed}/${checks.length} passed`)
process.exit(failed ? 1 : 0)
