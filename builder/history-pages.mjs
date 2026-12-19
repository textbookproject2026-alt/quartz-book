/**
 * History v3 (18 Dec 2026): what readers see of a book's history, text first, no
 * lists. Two kinds of page, both static, so everything works with no script:
 *
 *   /history          one grid, the book's pages (Contents order) by months; a filled
 *                     square is a month that page changed, in three shades by how much,
 *                     and links to the page as it was at that month's last version.
 *   <page>/v/<id>     the page itself as it was at a version, in the book's own layout,
 *                     with what changed since the version before in the text (track
 *                     changes, ¶ numbers, unchanged stretches folded), under a bar:
 *                     ‹ › older and newer, when and by whom, Next change, Back to
 *                     today, Whole book, Compare with…  <page>/v/latest is the newest.
 *   /compare/<page>?from=<id>&to=<id>
 *                     any two versions, drawn by the book's Pages Function (the
 *                     builder ships it, with history-view.mjs, as _worker.js/).
 *
 * Old addresses keep working: /history#v-<page>-<id>, #pr-<n> and #issue-<n> are each a
 * note on /history (shown by :target) linking where they lead now, and the page script
 * follows it at once.
 */
import { dayLabel, escHtml, inPageLinks, pageKey, timelineSvg } from "./history-view.mjs"

export { dayLabel, timelineSvg }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"]
const R = [0, 3.5, 5, 6.5]
const LONG_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

/** Where a page's versions live: "/chapters/chapter-03" -> "/chapters/chapter-03"; "/" -> "/index"; "/a/" -> "/a/index". */
export const versionBase = (path) =>
  path === "/" ? "/index" : String(path).endsWith("/") ? `${path}index` : String(path)

/** A version's page: "/chapters/chapter-03/v/2026-11-30". */
export const versionUrl = (path, id) => `${versionBase(path)}/v/${id}`

/** The output file a version's page is written to. */
export const versionFile = (path, id) => `${versionBase(path).slice(1)}/v/${id}.html`

/** A version's rendered article (Quartz's, before any marks), which /compare reads. */
export const versionArticleFile = (source, id) =>
  `.well-known/history-html/${pageKey(source)}/${id}.html`

/** A page's versions that stand for a day each (the day's last publish), newest first. */
export const headsOf = (page) => page.versions.filter((v) => !v.folded)

/** The head a version id falls under (a folded version: its day's last). */
export const headOf = (page, id) => {
  const v = page.versions.find((x) => x.id === id)
  if (!v) return null
  return v.folded ? (headsOf(page).find((h) => h.date === v.date) ?? null) : v
}

const andJoin = (xs) =>
  xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? "")

/**
 * The people behind a head's day, each person once (a shared account's "A and B" counts as
 * A and B), real people only (hidden ones have no name).
 */
const peopleOfDay = (page, head) => {
  const seen = new Map()
  for (const v of page.versions.filter((x) => x === head || (x.folded && x.date === head.date)))
    for (const c of v.changes)
      for (const who of String(c.who ?? "").split(/,\s*|\s+and\s+|\s*&\s*/))
        if (who.trim() && !seen.has(who.trim().toLowerCase()))
          seen.set(who.trim().toLowerCase(), who.trim())
  return [...seen.values()]
}

/**
 * Each page's version pages, from history.json's pages and their texts (`textOf(source,
 * sha)`): [{ path, source, key, title, heads: [{ id, date, words, text, who, when }] }],
 * heads newest first. Quartz renders each version's text (versionSource), and finish.mjs
 * marks what changed on that rendering (history-view.mjs renderedDiff).
 */
export function historyViews(history, textOf) {
  return history.pages
    .filter((p) => p.versions.length)
    .map((p) => {
      const heads = headsOf(p)
      return {
        path: p.path,
        source: p.source,
        key: pageKey(p.source),
        title: p.title,
        heads: heads.map((h, i) => {
          const d = h.day ?? h
          return {
            id: h.id,
            date: h.date,
            words: (d.added ?? 0) + (d.removed ?? 0),
            text: textOf(p.source, h.sha) ?? "",
            who: peopleOfDay(p, h),
            when: !heads[i + 1]
              ? `First published, ${dayLabel(h.date)}`
              : i === 0
                ? `Current version · last changed ${dayLabel(h.date)}`
                : `As it was on ${dayLabel(h.date)}`,
          }
        }),
      }
    })
}

/** The markdown file a version is rendered from: beside its page, so its links resolve as the page's ("chapters/c.tbv-2026-03-01.md"). */
export const versionSourceFile = (source, id) => source.replace(/\.md$/i, `.tbv-${id}.md`)

/**
 * A version's text as Quartz renders it: its own front matter, unlisted (so no listing,
 * search, backlink, feed or sitemap ever shows it) and with no social image of its own;
 * no aliases, tags or permalink that would make other pages. `yaml` is the YAML library.
 */
export function versionSource(text, { yaml, id, page, title = "" }) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  let fm = {}
  try {
    fm = (m && yaml.parse(m[1])) || {}
  } catch {
    fm = {}
  }
  for (const k of ["aliases", "alias", "tags", "tag", "permalink", "draft", "publish", "unlisted"])
    delete fm[k]
  // No title of its own: the page's (else Quartz would name the file).
  if (!fm.title && title) fm.title = title
  fm = {
    ...fm,
    unlisted: true,
    socialImage: "static/og-image.png",
    tbVersionOf: page,
    tbVersion: id,
  }
  return `---\n${yaml.stringify(fm)}---\n${m ? text.slice(m[0].length) : text}`
}

/**
 * Three shades of change by the book's own spread (the grid's squares, the timelines'
 * dots): a value's place among `values`, in thirds. -> (value) => 1 | 2 | 3
 */
export const shadeScale = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return (w) => {
    if (sorted.length < 2) return 2
    const below = sorted.filter((x) => x < w).length
    const upTo = sorted.filter((x) => x <= w).length
    const at = (below + upTo) / 2 / sorted.length
    return at < 1 / 3 ? 1 : at < 2 / 3 ? 2 : 3
  }
}

/** The grid's scale: how much each page changed in each month it changed. */
export const gridShade = (history) =>
  shadeScale(
    history.pages.flatMap((p) => {
      const by = new Map()
      for (const v of p.versions)
        by.set(v.date.slice(0, 7), (by.get(v.date.slice(0, 7)) ?? 0) + v.added + v.removed)
      return [...by.values()]
    }),
  )

/** A page's timeline block for its history bar: the static SVG and, for the script, its data. */
export function pageTimeline(view, i, { shade, releases = [], now = "", from = "", to = "" }) {
  const dots = view.heads
    .map((h) => ({
      id: h.id,
      date: h.date,
      shade: shade(h.words),
      href: versionUrl(view.path, h.id),
    }))
    .reverse()
  const start = dots[0].date
  const end = [now, dots.at(-1).date].filter(Boolean).sort().at(-1)
  const data = { start, end, releases, current: view.heads[i].id, dots }
  return `<div class="tb-tl" data-tl="${escHtml(JSON.stringify(data))}">${timelineSvg({ ...data, from, to })}</div>`
}

/** The history bar of a version's page. `self` is the address the page is at. */
export function versionBar(view, i, self = versionUrl(view.path, view.heads[i].id), tl = "") {
  const h = view.heads[i]
  const older = view.heads[i + 1]
  const newer = view.heads[i - 1]
  const step = (v, label, glyph, rel) =>
    v
      ? `<a class="tb-vbar-step" href="${versionUrl(view.path, v.id)}" rel="${rel}" aria-label="${label}, ${escHtml(dayLabel(v.date))}" data-router-ignore>${glyph}</a>`
      : `<span class="tb-vbar-step tb-vbar-off" aria-hidden="true">${glyph}</span>`
  const others = view.heads
    .filter((o) => o !== h)
    .map(
      (o) =>
        `<option value="${o.id}">${escHtml(dayLabel(o.date))}${o === view.heads[0] ? " (current)" : ""}</option>`,
    )
    .join("")
  return [
    `<div class="tb-vbar" id="tb-vbar" role="navigation" aria-label="Page history">`,
    `<div class="tb-vbar-row">${step(older, "Older version", "‹", "prev")}`,
    `<div class="tb-vbar-mid"><p class="tb-vbar-when"><!--tb-vwhen--><strong>${escHtml(h.when)}</strong><!--/tb-vwhen--></p><!--tb-tl-->${tl}<!--/tb-tl--></div>`,
    `${step(newer, "Newer version", "›", "next")}</div>`,
    h.who.length ? `<p class="tb-vbar-who">Changed by ${escHtml(andJoin(h.who))}</p>` : "",
    `<div class="tb-vbar-acts">`,
    h.changes
      ? `<a class="tb-vbar-next" href="${self}#chg-1" data-router-ignore>Next change ↓</a>`
      : "",
    `<a href="${escHtml(view.path)}">Back to today</a>`,
    `<a href="/history" data-router-ignore>Whole book</a>`,
    others
      ? `<details class="tb-vbar-cmp"><summary>Compare with…</summary><form method="get" action="/compare${versionBase(view.path)}"><input type="hidden" name="to" value="${h.id}"><label>Changes since <select name="from" required><option value="" selected disabled>a date…</option>${others}</select></label> <button type="submit">Compare</button></form></details>`
      : "",
    `</div></div>`,
  ].join("")
}

/**
 * A version's page: Quartz's rendering of the version (`rendered`, its markdown beside the
 * page, versionSourceFile) under the history bar, its article's content the version with
 * what changed marked (`h.html`). Every mention of the rendering's own address is the
 * page's; <base> keeps relative links resolving as on the page itself; links stay live, to
 * the page as it is today. noindex; history mode (html.tb-history-mode) hides what would
 * edit or comment on today's text.
 */
export function versionPageHtml(
  rendered,
  view,
  i,
  self = versionUrl(view.path, view.heads[i].id),
  tl = "",
) {
  const h = view.heads[i]
  // Relative addresses made absolute (as from the page itself), so nothing is fetched or
  // followed before <base> applies; <base> stays for addresses scripts build later.
  let html = rendered.replace(/<head>/, `<head><base href="${escHtml(view.path)}">`)
  html = html.replace(/<html([^>]*)>/, (m, attrs) =>
    /class="/.test(attrs)
      ? `<html${attrs.replace(/class="/, 'class="tb-old-version tb-history-mode ')}>`
      : `<html${attrs} class="tb-old-version tb-history-mode">`,
  )
  html = html.replace(
    /<title>([^<]*)<\/title>/,
    (m, t) => `<title>${t} · ${escHtml(h.when)}</title>`,
  )
  html = html.replace(/<meta name="robots"[^>]*>/g, "")
  html = html.replace(/<\/head>/, '<meta name="robots" content="noindex,nofollow"></head>')
  const a = html.search(/<article\b/)
  const open = html.indexOf(">", a) + 1
  const close = html.indexOf("</article>", open)
  if (a < 0 || close < 0) return null
  return inPageLinks(
    absoluteUrls(
      html.slice(0, a) +
        versionBar(view, i, self, tl) +
        html.slice(a, open) +
        `<div class="tb-vtext"><!--tb-vtext-->${h.html}<!--/tb-vtext--></div>` +
        html.slice(close),
      view.path,
    ),
    self,
  )
}

/**
 * Relative addresses made absolute, as from the page itself (`path`), so nothing is fetched
 * or followed before <base> applies; <base> stays for addresses scripts build later.
 */
export function absoluteUrls(html, path) {
  const from = new URL(path, "https://book.invalid")
  return html.replace(/(\s(?:href|src)=")(?![a-z][\w+.-]*:|\/|#)([^"]*)"/gi, (m, at, rel) => {
    const u = new URL(rel.replace(/&amp;/g, "&"), from)
    return `${at}${escHtml(u.pathname + u.search + u.hash)}"`
  })
}

/**
 * In a version's text, a link to a page the book no longer has (`has(path)` false) is its
 * text, unlinked, with "(page since removed)" instead of a link to a 404.
 */
export function unlinkRemoved(html, has) {
  return html.replace(/<!--tb-vtext-->[\s\S]*?<!--\/tb-vtext-->/, (text) =>
    text.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/g, (m, attrs, inner) => {
      const href = /\shref="(\/[^"#?]*)/.exec(attrs)?.[1]
      if (!href || !/\bclass="[^"]*\binternal\b/.test(attrs) || has(href)) return m
      return `<span class="tb-v-gone">${inner}</span> <span class="tb-v-gone-note">(page since removed)</span>`
    }),
  )
}

/** Where a change's follow link leads now: the version it was published in, at its paragraph. */
export const followTargets = (history, repo) => {
  const out = new Map()
  for (const p of history.pages)
    for (const v of p.versions) {
      const head = v.folded ? headOf(p, v.id) : v
      for (const c of v.changes) {
        const id = c.pr ? `pr-${c.pr}` : c.issue ? `issue-${c.issue}` : ""
        if (!id || out.has(id) || !head) continue
        out.set(id, {
          href: `${versionUrl(p.path, head.id)}${c.para ? `#p${c.para}` : ""}`,
          say: `Published on ${dayLabel(head.date)} in ${p.title}.`,
          read: "Read it where it changed",
        })
      }
    }
  // Not published (yet): its own page on GitHub, the item the authors answer.
  const gh = (kind, n) => `https://github.com/${repo}/${kind === "pr" ? "pull" : "issues"}/${n}`
  for (const p of history.pages)
    for (const c of p.waiting) {
      const id = c.pr ? `pr-${c.pr}` : c.issue ? `issue-${c.issue}` : ""
      if (id && !out.has(id))
        out.set(id, {
          href: gh(c.pr ? "pr" : "issue", c.pr ?? c.issue),
          say: "Accepted; it appears in the book at the next publish.",
          read: "See it on GitHub",
        })
    }
  for (const d of history.declined ?? []) {
    const id = `${d.kind === "edit" ? "pr" : "issue"}-${d.number}`
    if (!out.has(id))
      out.set(id, {
        href: gh(d.kind === "edit" ? "pr" : "issue", d.number),
        say: "The authors declined this suggestion.",
        read: "See it on GitHub",
      })
  }
  return out
}

/**
 * The /history page's markdown: one grid, pages by months, and the notes old links land
 * on. `order`: the pages' sources in Contents order (chapters first); `concepts`: the
 * sources of concept pages (one row, "Concept pages", that opens); `now`: "2026-12".
 */
export function historyGridMarkdown(history, { repo, order = [], concepts = new Set(), now = "" }) {
  const pages = history.pages.filter((p) => p.versions.length)
  const rank = (p) => {
    const i = order.indexOf(p.source)
    return i < 0 ? order.length : i
  }
  const sorted = [...pages].sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title))
  const plain = sorted.filter((p) => !concepts.has(p.source))
  const conceptPages = sorted.filter((p) => concepts.has(p.source))

  // Old addresses: a note each, shown when it is the target, linking where it leads now.
  const notes = []
  for (const p of pages)
    for (const v of p.versions) {
      const h = headOf(p, v.id)
      if (h)
        notes.push(
          `<p class="tb-hg-go" id="v-${pageKey(p.source)}-${v.id}" data-href="${versionUrl(p.path, h.id)}">${escHtml(p.title)} as it was on ${escHtml(dayLabel(h.date))}: <a href="${versionUrl(p.path, h.id)}" data-router-ignore>read it</a>.</p>`,
        )
    }
  for (const [id, t] of followTargets(history, repo))
    notes.push(
      `<p class="tb-hg-go" id="${id}" data-href="${escHtml(t.href)}">${escHtml(t.say)} <a href="${escHtml(t.href)}" data-router-ignore>${escHtml(t.read)}</a>.</p>`,
    )

  const mount = (inner) =>
    `<div class="tb-hg" id="tb-hg" data-tb-book-history data-repo="${escHtml(repo)}"><div class="tb-hg-gonotes">${notes.join("")}</div>${inner}</div>`

  // Months from the first publish to now.
  const firstMonth = pages.flatMap((p) => p.versions.map((v) => v.date.slice(0, 7))).sort()[0]
  if (!firstMonth) return gridPage(mount("<p>Nothing published yet.</p>"))
  const lastMonth = [now, ...pages.flatMap((p) => p.versions.map((v) => v.date.slice(0, 7)))]
    .filter(Boolean)
    .sort()
    .at(-1)
  const months = []
  for (let [y, m] = firstMonth.split("-").map(Number); ; m === 12 ? (y++, (m = 1)) : m++) {
    const key = `${y}-${String(m).padStart(2, "0")}`
    months.push(key)
    if (key >= lastMonth) break
  }

  // A cell: how many words that page's versions changed that month, and the month's last head.
  const cell = (p, month) => {
    const vs = p.versions.filter((v) => v.date.slice(0, 7) === month)
    if (!vs.length) return null
    const words = vs.reduce((a, v) => a + v.added + v.removed, 0)
    const head = headsOf(p).find((h) => h.date.slice(0, 7) === month) ?? headOf(p, vs[0].id)
    return { words, head }
  }
  // Three shades by the book's own spread: a cell's place among the book's changed months.
  const shade = gridShade(history)
  const releaseAt = new Map(history.releases.map((r) => [r.date.slice(0, 7), r]))
  const monthName = (m) => `${LONG_MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`

  const head = `<tr><th class="tb-hg-corner" scope="col"><span class="tb-sr">Page</span></th>${months
    .map((m, i) => {
      const r = releaseAt.get(m)
      const yr =
        i === 0 || m.endsWith("-01") ? `<span class="tb-hg-yr">${m.slice(0, 4)}</span>` : ""
      return `<th scope="col" class="tb-hg-m${r ? " tb-hg-rel" : ""}"${r ? ` title="${escHtml(r.tag)}"` : ""}>${r ? `<span class="tb-hg-reltag">${escHtml(r.tag.replace(/^v/, ""))} edition</span>` : ""}${yr}<span class="tb-hg-mon">${MONTHS[Number(m.slice(5)) - 1]}</span></th>`
    })
    .join("")}</tr>`
  // The book's timeline: a dot per day anything was published (days closer than 10 units
  // in one dot), sized by the day's change, over the grid's own month columns. A dot links
  // to ?day=<day>#d-<day>: its note (what was published, each page at that version) and its
  // pages' squares are shown by :target with no script, and by the page script with one.
  // A month column: 2.75rem and 3px either side (the squares' cells); the SVG scales to its cell, so it lines up at any text size.
  const COL = 50
  const byDay = new Map()
  for (const p of pages)
    for (const v of p.versions) {
      const d = byDay.get(v.date) ?? { words: 0, pages: new Map() }
      d.words += v.added + v.removed
      const h = headOf(p, v.id)
      if (h) d.pages.set(p.source, { title: p.title, href: versionUrl(p.path, h.id) })
      byDay.set(v.date, d)
    }
  const dayShade = shadeScale([...byDay.values()].map((d) => d.words))
  const dx = (day) => {
    const col = months.indexOf(day.slice(0, 7))
    const [y, mo, dd] = day.split("-").map(Number)
    const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate()
    return (col + (dd - 0.5) / dim) * COL
  }
  const dayGroups = []
  for (const day of [...byDay.keys()].sort()) {
    const g = dayGroups.at(-1)
    if (g && g[0].slice(0, 7) === day.slice(0, 7) && dx(day) - dx(g[0]) < 10) g.push(day)
    else dayGroups.push([day])
  }
  const W = months.length * COL
  const dayList = (g) => {
    const ds = g.map((d) => Number(d.slice(8, 10)))
    const tail = `${MONTHS[Number(g.at(-1).slice(5, 7)) - 1]} ${g.at(-1).slice(0, 4)}`
    return g.length === 1
      ? dayLabel(g[0])
      : `${ds.slice(0, -1).join(", ")} and ${ds.at(-1)} ${tail}`
  }
  const dayNotes = []
  const dayCss = []
  const tl = [
    `<svg class="tb-btl-svg" viewBox="0 0 ${W} 40" width="${W}" height="40" role="group" aria-label="Days published" xmlns="http://www.w3.org/2000/svg"><line class="tb-tl-line" x1="0" x2="${W}" y1="22" y2="22"/>`,
  ]
  months.forEach((m, i) =>
    tl.push(`<line class="tb-tl-tick" x1="${i * COL}" x2="${i * COL}" y1="19" y2="25"/>`),
  )
  for (const r of history.releases) {
    const rx = dx(r.date)
    if (!(rx >= 0)) continue
    tl.push(
      `<line class="tb-tl-rel" x1="${rx.toFixed(1)}" x2="${rx.toFixed(1)}" y1="10" y2="22"/><text class="tb-tl-reltag" x="${rx.toFixed(1)}" y="9">${escHtml(r.tag.replace(/^v/, ""))}</text>`,
    )
  }
  for (const g of dayGroups) {
    const key = g[0]
    const words = g.reduce((a, d) => a + byDay.get(d).words, 0)
    const cx = (g.reduce((a, d) => a + dx(d), 0) / g.length).toFixed(1)
    const named = new Map()
    for (const d of g) for (const [src, pg] of byDay.get(d).pages) named.set(src, pg)
    const label = `Published ${dayList(g)}: ${[...named.values()].map((x) => x.title).join(", ")}`
    tl.push(
      `<a class="tb-btl-dot" data-tb-href="?day=${key}#d-${key}" data-day="${key}" data-router-ignore aria-label="${escHtml(label)}"><title>${escHtml(label)}</title><circle class="tb-tl-hit" cx="${cx}" cy="22" r="11"/><circle class="tb-tl-s${dayShade(words)}" cx="${cx}" cy="22" r="${g.length > 1 ? 7 : R[dayShade(words)]}"/>${g.length > 1 ? `<text class="tb-tl-count" x="${cx}" y="25.5">${g.length}</text>` : ""}</a>`,
    )
    dayNotes.push(
      `<p class="tb-hg-day" id="d-${key}" data-days="${g.join(" ")}">Published ${escHtml(dayList(g))}: ${[...named.values()].map((x) => `<a href="${escHtml(x.href)}" data-router-ignore>${escHtml(x.title)}</a>`).join(", ")}</p>`,
    )
    dayCss.push(
      `.tb-hg:not(.tb-hg-js):has(#d-${key}:target) :is(${g.map((d) => `td[data-days~="${d}"]`).join(",")})>a{outline:3px solid var(--tb-ink,var(--dark));outline-offset:-1px}`,
    )
  }
  tl.push("</svg>")
  const tlRow = `<tr class="tb-hg-tlrow"><th class="tb-hg-corner" scope="row"><span class="tb-sr">Days published</span></th><td class="tb-btl" colspan="${months.length}">${tl.join("")}</td></tr>`

  const row = (p, cls = "") =>
    `<tr class="tb-hg-row${cls}" data-key="${pageKey(p.source)}"><th scope="row"><a class="tb-hg-name" href="${versionUrl(p.path, "latest")}" data-router-ignore>${escHtml(p.title)}</a></th>${months
      .map((m) => {
        const c = cell(p, m)
        const rel = releaseAt.has(m) ? " tb-hg-rel" : ""
        if (!c) return `<td class="tb-hg-c${rel}"></td>`
        const label = `${p.title}, ${monthName(m)}: read it as it was on ${dayLabel(c.head.date)}`
        const days = [
          ...new Set(p.versions.filter((v) => v.date.slice(0, 7) === m).map((v) => v.date)),
        ].join(" ")
        return `<td class="tb-hg-c tb-hg-s${shade(c.words)}${rel}" data-days="${days}"><a href="${versionUrl(p.path, c.head.id)}" aria-label="${escHtml(label)}" title="${escHtml(label)}" data-router-ignore></a></td>`
      })
      .join("")}</tr>`
  const conceptRow = conceptPages.length
    ? `<tr class="tb-hg-row tb-hg-group"><th scope="row"><label class="tb-hg-name tb-hg-open" for="tb-hg-concepts">Concept pages (${conceptPages.length})</label></th>${months
        .map((m) => {
          const ws = conceptPages.map((p) => cell(p, m)).filter(Boolean)
          const rel = releaseAt.has(m) ? " tb-hg-rel" : ""
          return ws.length
            ? `<td class="tb-hg-c tb-hg-s${Math.max(...ws.map((c) => shade(c.words)))}${rel}"><label for="tb-hg-concepts" aria-label="Concept pages, ${monthName(m)}: show them"></label></td>`
            : `<td class="tb-hg-c${rel}"></td>`
        })
        .join("")}</tr>${conceptPages.map((p) => row(p, " tb-hg-concept")).join("")}`
    : ""

  const body = [
    `<div class="tb-hg" id="tb-hg" data-tb-book-history data-repo="${escHtml(repo)}">`,
    // The book's own article rules aren't in a cascade layer, so they win over the extras'
    // (layered) grid styles: these few are the grid's own, unlayered.
    `<style>.tb-hg .tb-hg-grid{width:max-content;max-width:none;margin:0;table-layout:fixed}.tb-hg .tb-hg-grid :is(th,td){border:0;min-width:0}.tb-hg .tb-hg-grid :is(.tb-hg-c,.tb-hg-m){width:2.75rem;min-width:2.75rem;max-width:2.75rem}.tb-hg .tb-hg-grid .tb-hg-c{height:2.75rem;padding:3px}.tb-hg .tb-hg-grid :is(th[scope=row],.tb-hg-corner){width:8.5rem;min-width:8.5rem;max-width:8.5rem}.tb-hg a.tb-hg-name{text-decoration:none}.tb-hg .tb-hg-go a{text-decoration:underline}.tb-hg :is(.tb-sr,#tb-hg-concepts){position:absolute;width:1px;height:1px;margin:0;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;opacity:0;appearance:none}.tb-hg .tb-hg-inner{direction:ltr;display:inline-block;min-width:100%;vertical-align:top}</style>`,
    `<p class="tb-hg-help">Tap a square to read that page as it was then.</p>`,
    `<p class="tb-hg-key" aria-hidden="true">Small <span class="tb-hg-k tb-hg-s1"></span><span class="tb-hg-k tb-hg-s2"></span><span class="tb-hg-k tb-hg-s3"></span> Large change</p>`,
    `<div class="tb-hg-gonotes">${notes.join("")}</div>`,
    `<div class="tb-hg-days" aria-live="polite">${dayNotes.join("")}</div><style>${dayCss.join("")}</style>`,
    conceptPages.length ? `<input type="checkbox" id="tb-hg-concepts" class="tb-hg-toggle">` : "",
    `<div class="tb-hg-scroll" tabindex="0" role="region" aria-label="Pages by month, newest month on the right"><div class="tb-hg-inner"><table class="tb-hg-grid"><thead>${head}${tlRow}</thead><tbody>${plain.map((p) => row(p)).join("")}${conceptRow}</tbody></table></div></div>`,
    `</div>`,
  ].join("")
  return gridPage(body, "")
}

const gridPage = (body) =>
  [
    "---",
    "title: History",
    "tbBuilderPage: true",
    "tbToolPage: true",
    "paragraphNumbers: false",
    "---",
    "",
    body,
    "",
  ].join("\n")

/**
 * The book's Pages Function: /compare/<page>?from=<id>&to=<id>, everything else the static
 * site. `build` names this deploy: a comparison is cached at the edge under it (versions
 * never change, but a new build may draw them differently).
 */
export const compareWorker = (
  build,
) => `// Written by quartz-book (builder/history-pages.mjs). The book's Pages Function, for
// /compare/<page>?from=<id>&to=<id> only (_routes.json): the page as it was at \`to\`, with
// what changed since \`from\` marked on Quartz's rendering of both (history-view.mjs, the
// code the builder marks each version's page with), both marked on the timeline. Each
// comparison is cached at the edge for this deploy, and in the browser: versions never change.
import { escHtml, inPageLinks, pageKey, renderedDiff, timelineSvg } from "./history-view.mjs"

const BUILD = ${JSON.stringify(build)}
const ID = /^\\d{4}-\\d{2}-\\d{2}(?:-\\d+)?$/
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"]
const R = [0, 3.5, 5, 6.5]
const day = (d) => { const [y, m, n] = d.split("-").map(Number); return \`\${n} \${MONTHS[m - 1]} \${y}\` }
const base = (path) => (path === "/" ? "/index" : path.endsWith("/") ? \`\${path}index\` : path)
const YEAR = "public, max-age=31536000, immutable"

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    const m = /^\\/compare(\\/.+)$/.exec(url.pathname)
    if (!m) return env.ASSETS.fetch(request)
    const want = decodeURIComponent(m[1]).replace(/\\/$/, "")
    const from = url.searchParams.get("from") ?? ""
    const to = url.searchParams.get("to") ?? ""
    const asset = (p) => env.ASSETS.fetch(new URL(p, url))
    const notFound = (why) =>
      new Response(\`<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Not found</title><p>\${escHtml(why)} <a href="/history">The book's history</a>.</p>\`, {
        status: 404,
        headers: { "content-type": "text/html; charset=utf-8" },
      })
    if (!ID.test(from) || !ID.test(to)) return notFound("Pick two dates to compare.")
    // The edge cache, by this deploy and the two ids (the only parts of the address that matter).
    const cache = typeof caches === "undefined" ? null : caches.default
    const key = new Request(\`\${url.origin}/compare\${want}?from=\${from}&to=\${to}&b=\${BUILD}\`)
    const hit = cache && (await cache.match(key))
    if (hit) {
      const r = new Response(hit.body, hit)
      r.headers.set("x-tb-cache", "hit")
      return r
    }
    const history = await (await asset("/.well-known/history.json")).json().catch(() => null)
    const page = history?.pages?.find((p) => base(p.path) === want)
    const ids = new Set((page?.versions ?? []).filter((v) => !v.folded).map((v) => v.id))
    if (!page || !ids.has(from) || !ids.has(to)) return notFound("That page or date isn't in the book's history.")
    const article = async (id) => {
      const r = await asset(\`/.well-known/history-html/\${pageKey(page.source)}/\${id}.html\`)
      return r.ok ? r.text() : null
    }
    const [a, b, template] = await Promise.all([article(from), article(to), asset(\`\${want}/v/\${to}\`).then((r) => (r.ok ? r.text() : null))])
    if (a === null || b === null || !template) return notFound("That version couldn't be read.")
    const [older, newer] = from < to ? [a, b] : [b, a]
    const [d1, d2] = from < to ? [from, to] : [to, from]
    const { html } = renderedDiff(older, newer)
    const self = url.pathname + url.search
    let out = template
      .replace(/<!--tb-vtext-->[\\s\\S]*?<!--\\/tb-vtext-->/, \`<!--tb-vtext-->\${html}<!--/tb-vtext-->\`)
      .replace(/<!--tb-vwhen-->[\\s\\S]*?<!--\\/tb-vwhen-->/, \`<!--tb-vwhen--><strong>Changes from \${day(d1.slice(0, 10))} to \${day(d2.slice(0, 10))}</strong><!--/tb-vwhen-->\`)
      // In-page links named the version's address; here they name this one (or lose a missing target).
      .replaceAll(\`href="\${want}/v/\${to}#\`, 'href="#')
    out = inPageLinks(out, self)
    // On the timeline: both ends marked, the stretch between them shaded (with no script too).
    out = out.replace(/<div class="tb-tl" data-tl="([^"]*)">[\\s\\S]*?<\\/svg><\\/div>/, (all, attr) => {
      try {
        const data = JSON.parse(attr.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"))
        return \`<div class="tb-tl" data-tl="\${attr}" data-from="\${d1}" data-to="\${d2}">\${timelineSvg({ ...data, current: "", from: d1, to: d2 })}</div>\`
      } catch {
        return all
      }
    })
    const res = new Response(out, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "x-robots-tag": "noindex",
        "cache-control": YEAR,
        "x-tb-cache": "miss",
      },
    })
    if (cache && ctx?.waitUntil) ctx.waitUntil(cache.put(key, res.clone()))
    return res
  },
}
`

/** _routes.json: the Function runs for /compare/ only; every other address is the static site as before. */
export const COMPARE_ROUTES =
  JSON.stringify({ version: 1, include: ["/compare/*"], exclude: [] }) + "\n"

/**
 * A page's History links (⋯ → History, its noscript twin, any `…/v/latest`) whose version
 * pages weren't written (a page the builder generates, like /community/contributors) go to
 * the book's /history grid instead of a 404. `pageUrl`: the page's address; `has(url)`: is
 * that page's version page in the output.
 */
export function historyLinksOrGrid(html, pageUrl, has) {
  return html.replace(/<a\b[^>]*\shref="([^"]*\/v\/latest)"[^>]*>/g, (tag, href) => {
    const url = new URL(href.replace(/&amp;/g, "&"), new URL(pageUrl, "https://book.invalid"))
    if (has(url.pathname)) return tag
    return tag
      .replace(/\shref="[^"]*"/, ' href="/history"')
      .replace(/\sdata-(?:book-history|path)="[^"]*"/g, "")
  })
}
