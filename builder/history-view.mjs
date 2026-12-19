/**
 * A page's history as readers see it (History v3, 18 Dec 2026): the page as it was at
 * a version, with what changed from another version shown in the text itself, track
 * changes style. Pure ES module, no Node: the builder imports it to write each
 * version's page, and the book's Pages Function (/compare/…) imports a copy the
 * builder ships beside it, so a comparison of any two versions renders the same way
 * with no script in the reader's browser.
 */

/** Text for HTML, attribute-safe. */
export const escHtml = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")

/** Markdown inline syntax to plain text: links to their text, no emphasis, footnote marks or tags. */
export const plainText = (md) =>
  md
    .replace(/<[^>]+>/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[\^[^\]]+\]/g, "")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]#|]+)(?:#[^\]|]*)?\]\]/g, (_, t) => t.split("/").pop())
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|_|`|==|~~)(?=\S)([^]*?\S)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim()

/** A filter key: letters, digits and hyphens, so it is an id, a query value and a CSS value. */
export const filterKey = (s) =>
  String(s ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "x"

/** A page's key: its source file without .md ("chapters/chapter-01.md" -> "chapters-chapter-01"). */
export const pageKey = (source) => filterKey(String(source).replace(/\.md$/i, ""))

const REFERENCE_HEADING =
  /^(?:[\d.]+\s+)?(?:references|reference list|bibliography|works cited|literature cited)\s*:?$/i

// --- What changed, paragraph by paragraph (the /history rows, generated summaries) ---

const FENCE = /^\s{0,3}(```|~~~)/
// Blocks whose first line marks them as something other than a running-text
// paragraph (as quartz-edition-extras' source.ts has it).
const NOT_PARAGRAPH =
  /^\s{0,3}(#{1,6}\s|>|[-*+]\s|\d+[.)]\s|\||<|!\[|\$\$|---|\*\*\*|___|\[\^[^\]]+\]:)/

const blockKind = (line) =>
  /^\s{0,3}#{1,6}\s/.test(line)
    ? "heading"
    : /^\s{0,3}>/.test(line)
      ? "quote"
      : /^\s*([-*+]|\d+[.)])\s/.test(line)
        ? "list"
        : /^\s{0,3}\|/.test(line)
          ? "table"
          : /^\[\^[^\]]+\]:/.test(line)
            ? "note"
            : NOT_PARAGRAPH.test(line)
              ? "other"
              : "p"

/**
 * A page's blank-line-separated blocks, numbered as the reader numbers the page
 * (the extras' splitBlocks + paraNumbers): [{ text, kind, n }], n the block's ¶ or
 * 0 (headings, lists, quotes, tables, a reference list's entries). Front matter,
 * fenced code and $$ math are skipped.
 */
export function pageBlocks(md) {
  const lines = String(md ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
  const out = []
  let i = 0
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((l, k) => k > 0 && (l.trim() === "---" || l.trim() === "..."))
    if (end > 0) i = end + 1
  }
  let n = 0
  let refsRank = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    const fence = FENCE.exec(line)
    if (fence || line.trim() === "$$") {
      const close = fence ? fence[1] : "$$"
      let j = i + 1
      while (j < lines.length && !lines[j].trim().startsWith(close)) j++
      i = j + 1
      continue
    }
    let j = i
    while (j < lines.length && lines[j].trim() && !FENCE.test(lines[j])) j++
    const text = lines.slice(i, j).join("\n")
    i = j
    const kind = blockKind(line)
    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (h) {
      const rank = h[1].length
      if (refsRank && rank <= refsRank) refsRank = 0
      if (REFERENCE_HEADING.test(h[2].replace(/[*_`]/g, "").trim())) refsRank = rank
    }
    out.push({ text, kind, n: kind === "p" && !refsRank ? ++n : 0 })
  }
  return out
}

/** A block as a reader reads it: one line of text, its Markdown (heading and quote marks too) gone. */
export const blockText = (md) =>
  plainText(
    String(md ?? "")
      .replace(/^\s{0,3}#{1,6}\s+/, "")
      .replace(/^\s{0,3}>\s?/gm, "")
      .replace(/\s\^[A-Za-z0-9-]+[ \t]*$/gm, "")
      .replace(/<!--[\s\S]*?-->|%%[\s\S]*?%%|!\[\[[^\]]*\]\]/g, " "),
  )

/** Edit operations between two lists ({ t: "=" | "-" | "+", i, j }): common ends trimmed, LCS on the middle. */
const editOps = (a, b) => {
  let s = 0
  while (s < a.length && s < b.length && a[s] === b[s]) s++
  let ea = a.length
  let eb = b.length
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) {
    ea--
    eb--
  }
  const out = []
  for (let k = 0; k < s; k++) out.push({ t: "=", i: k, j: k })
  const n = ea - s
  const m = eb - s
  if ((n + 1) * (m + 1) > 4e6) {
    // ponytail: too big to align, so the middle is all replaced.
    for (let k = s; k < ea; k++) out.push({ t: "-", i: k })
    for (let k = s; k < eb; k++) out.push({ t: "+", j: k })
  } else {
    const w = m + 1
    const L = new Uint32Array((n + 1) * w)
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        L[i * w + j] =
          a[s + i] === b[s + j]
            ? L[(i + 1) * w + j + 1] + 1
            : Math.max(L[(i + 1) * w + j], L[i * w + j + 1])
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (a[s + i] === b[s + j]) out.push({ t: "=", i: s + i++, j: s + j++ })
      else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) out.push({ t: "-", i: s + i++ })
      else out.push({ t: "+", j: s + j++ })
    }
    while (i < n) out.push({ t: "-", i: s + i++ })
    while (j < m) out.push({ t: "+", j: s + j++ })
  }
  for (let k = 0; k < a.length - ea; k++) out.push({ t: "=", i: ea + k, j: eb + k })
  return out
}

/** Words two texts share, as a share of the longer: how alike they are. */
const alike = (x, y) => {
  const a = x.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const b = new Set(y.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
  return a.length || b.size ? a.filter((w) => b.has(w)).length / Math.max(a.length, b.size) : 1
}

/**
 * Two versions of a page, block by block, in reading order: [{ t, was?, now? }] with t
 * "=" kept, "~" edited (a removed block paired with the added one it became, when they
 * share half their words), "+" added, "-" removed. Blocks are pageBlocks'.
 */
export function paraDiff(before, after) {
  const A = pageBlocks(before)
  const B = pageBlocks(after)
  const ops = editOps(
    A.map((b) => b.text),
    B.map((b) => b.text),
  )
  const items = []
  for (let k = 0; k < ops.length; ) {
    if (ops[k].t === "=") {
      items.push({ t: "=", now: B[ops[k].j] })
      k++
      continue
    }
    const dels = []
    const adds = []
    while (ops[k]?.t === "-") dels.push(A[ops[k++].i])
    while (ops[k]?.t === "+") adds.push(B[ops[k++].j])
    const from = new Map()
    let start = 0
    dels.forEach((d, x) => {
      for (let y = start; y < adds.length; y++)
        if (alike(blockText(d.text), blockText(adds[y].text)) >= 0.5) {
          from.set(y, x)
          start = y + 1
          break
        }
    })
    let x = 0
    adds.forEach((now, y) => {
      const was = from.get(y)
      if (was === undefined) return void items.push({ t: "+", now })
      for (; x < was; x++) items.push({ t: "-", was: dels[x] })
      items.push({ t: "~", was: dels[was], now })
      x = was + 1
    })
    for (; x < dels.length; x++) items.push({ t: "-", was: dels[x] })
  }
  return items
}

/** Words, spaces and punctuation, each its own token, so "Two." to "Two words." adds one word. */
const wordTokens = (text) => text.match(/[\p{L}\p{N}'’]+|\s+|[^\s\p{L}\p{N}'’]+/gu) ?? []

/** An edited block's word runs: [{ t: "=" | "-" | "+", v }], neighbours with the same mark joined. */
const wordRuns = (was, now) => {
  const a = wordTokens(blockText(was))
  const b = wordTokens(blockText(now))
  const runs = []
  for (const op of editOps(a, b)) {
    const v = op.t === "-" ? a[op.i] : b[op.j]
    const last = runs.at(-1)
    if (last?.t === op.t) last.v += v
    else runs.push({ t: op.t, v })
  }
  return runs
}

/** The changed stretches of an edited block: [{ del, ins }], ones with only spaces between them as one. */
const changedSpans = (was, now) => {
  const spans = []
  let cur = null
  const runs = wordRuns(was, now)
  runs.forEach((r, k) => {
    if (r.t === "=") {
      // Only spaces between two changes: the same stretch.
      if (cur && !r.v.trim() && runs[k + 1] && runs[k + 1].t !== "=") {
        cur.del += r.v
        cur.ins += r.v
      } else cur = null
      return
    }
    if (!cur) spans.push((cur = { del: "", ins: "" }))
    cur[r.t === "-" ? "del" : "ins"] += r.v
  })
  return spans.map((s) => ({ del: s.del.trim(), ins: s.ins.trim() }))
}

const KIND_LABEL = {
  heading: "Heading",
  quote: "Quote",
  list: "List",
  table: "Table",
  note: "Footnote",
  other: "Text",
  p: "Text",
}
const blockLabel = (b) => (b.n ? `¶ ${b.n}` : KIND_LABEL[b.kind])
const quote = (s, max) => `“${s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s}”`
const andList = (xs) =>
  xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : String(xs[0])

/** paraDiff's items that change what a reader reads (not only the Markdown around the words). */
const realChanges = (items) =>
  items.filter(
    (it) => it.t !== "=" && !(it.t === "~" && blockText(it.was.text) === blockText(it.now.text)),
  )

/**
 * What a change did, said from its diff, for a change with no summary of its own:
 * `¶ 3: “breaks” → “updates”` for one stretch in one paragraph (about 60
 * characters), "Edits to ¶ 2, 5 and 9" for several, "First published" for a new page.
 */
export function diffSummary(items, { first = false } = {}) {
  if (first) return "First published"
  const ch = realChanges(items)
  if (!ch.length) return "Formatting changes"
  if (ch.length === 1) {
    const it = ch[0]
    const b = it.now ?? it.was
    if (it.t === "+") return `New ${b.n ? blockLabel(b) : blockLabel(b).toLowerCase()}`
    if (it.t === "-") return `Removed ${b.n ? blockLabel(b) : blockLabel(b).toLowerCase()}`
    const spans = changedSpans(it.was.text, it.now.text)
    const at = blockLabel(b)
    if (spans.length === 1) {
      const { del, ins } = spans[0]
      const room = 56 - at.length
      if (del && ins) return `${at}: ${quote(del, room >> 1)} → ${quote(ins, room >> 1)}`
      if (ins) return `${at}: added ${quote(ins, room - 6)}`
      if (del) return `${at}: removed ${quote(del, room - 8)}`
    }
    return b.n ? `Edits to ${at}` : `Edits to a ${at.toLowerCase()}`
  }
  const ns = [...new Set(ch.map((it) => (it.now ?? it.was).n).filter(Boolean))]
  if (!ns.length) return `Edits in ${ch.length} places`
  return ns.length <= 4
    ? `Edits to ¶ ${andList(ns)}`
    : `Edits to ¶ ${ns.slice(0, 3).join(", ")} and ${ns.length - 3} more`
}

// --- The page timeline (history-pages.mjs draws it; the /compare Function redraws it) ---

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"]
/** "30 Nov 2026". */
export const dayLabel = (day) => {
  const [y, m, d] = String(day).split("-").map(Number)
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : String(day)
}

const dayNo = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5
const R = [0, 3.5, 5, 6.5]

/**
 * A page's timeline, Wayback-style: a line from its first publish to today, a dot per
 * version placed by date (sized by how much it changed: `shade`), months labelled under
 * the line and the year under its first month, releases as labelled ticks, the version
 * shown a larger filled dot. Dots closer than 12 units are one dot with a count. Every dot
 * is a link, so it works with no script; history-mode.ts redraws it at the bar's width.
 * `dots`: [{ id, date, shade, href }] oldest first.
 */
export function timelineSvg({
  dots,
  start,
  end,
  releases = [],
  current = "",
  from = "",
  to = "",
  width = 320,
}) {
  const H = 50
  const L = 10
  const y = 20
  const t0 = dayNo(start)
  const t1 = Math.max(dayNo(end), t0 + 1)
  const x = (d) => L + ((dayNo(d) - t0) / (t1 - t0)) * (width - 2 * L)
  const out = [
    `<svg class="tb-tl-svg" viewBox="0 0 ${width} ${H}" width="${width}" height="${H}" role="group" aria-label="Versions, ${escHtml(dayLabel(start))} to today" xmlns="http://www.w3.org/2000/svg">`,
  ]
  if (from && to) {
    const [a, b] = [dots.find((d) => d.id === from), dots.find((d) => d.id === to)]
    if (a && b) {
      const [x1, x2] = [x(a.date), x(b.date)].sort((p, q) => p - q)
      out.push(
        `<rect class="tb-tl-span" x="${x1.toFixed(1)}" y="${y - 6}" width="${Math.max(2, x2 - x1).toFixed(1)}" height="12" rx="6"/>`,
      )
    }
  }
  out.push(`<line class="tb-tl-line" x1="${L}" x2="${width - L}" y1="${y}" y2="${y}"/>`)
  // Months: a tick at each start, the label under its middle as room allows; the year under the first labelled.
  let lastLabel = -Infinity
  let yearShown = false
  for (
    let [yy, mm] = [+start.slice(0, 4), +start.slice(5, 7)];
    ;
    mm === 12 ? (yy++, (mm = 1)) : mm++
  ) {
    const first = `${yy}-${String(mm).padStart(2, "0")}-01`
    if (dayNo(first) > t1) break
    const next = mm === 12 ? `${yy + 1}-01-01` : `${yy}-${String(mm + 1).padStart(2, "0")}-01`
    const a = Math.max(L, x(first))
    const b = Math.min(width - L, x(next))
    if (dayNo(first) >= t0)
      out.push(
        `<line class="tb-tl-tick" x1="${a.toFixed(1)}" x2="${a.toFixed(1)}" y1="${y - 3}" y2="${y + 3}"/>`,
      )
    const mid = (a + b) / 2
    if (b - a > 4 && mid - lastLabel >= 28) {
      out.push(
        `<text class="tb-tl-month" x="${mid.toFixed(1)}" y="${y + 15}">${MONTHS[mm - 1]}</text>`,
      )
      if (!yearShown || mm === 1)
        out.push(`<text class="tb-tl-year" x="${mid.toFixed(1)}" y="${y + 27}">${yy}</text>`)
      yearShown = true
      lastLabel = mid
    }
  }
  for (const r of releases) {
    if (dayNo(r.date) < t0 || dayNo(r.date) > t1) continue
    const rx = x(r.date).toFixed(1)
    out.push(
      `<line class="tb-tl-rel" x1="${rx}" x2="${rx}" y1="${y - 10}" y2="${y}"/><text class="tb-tl-reltag" x="${rx}" y="${y - 11}">${escHtml(r.tag.replace(/^v/, ""))}</text>`,
    )
  }
  out.push(
    `<line class="tb-tl-today" x1="${width - L}" x2="${width - L}" y1="${y - 5}" y2="${y + 5}"/>`,
  )
  // Dots, oldest first; ones closer than 12 units are one dot with a count.
  const groups = []
  for (const d of dots) {
    const g = groups.at(-1)
    if (g && x(d.date) - x(g.at(-1).date) < 12) g.push(d)
    else groups.push([d])
  }
  for (const g of groups) {
    const cx = (g.reduce((a, d) => a + x(d.date), 0) / g.length).toFixed(1)
    const cur = g.some((d) => d.id === current)
    const ends = g.some((d) => d.id === from || d.id === to)
    if (g.length === 1) {
      const d = g[0]
      out.push(
        `<a class="tb-tl-dot" href="${escHtml(d.href)}" data-id="${d.id}" data-router-ignore aria-label="${escHtml(dayLabel(d.date))}"${cur ? ' aria-current="page"' : ""}><title>${escHtml(dayLabel(d.date))}</title><circle class="tb-tl-hit" cx="${cx}" cy="${y}" r="11"/><circle class="tb-tl-s${d.shade}${cur ? " tb-tl-cur" : ""}${ends ? " tb-tl-end" : ""}" cx="${cx}" cy="${y}" r="${R[d.shade] + (cur ? 2 : 0)}"/></a>`,
      )
    } else {
      const last = g.at(-1)
      const label = `${g.length} versions, ${dayLabel(g[0].date)} to ${dayLabel(last.date)}`
      out.push(
        `<a class="tb-tl-dot tb-tl-group" href="${escHtml((g.find((d) => d.id === current) ?? last).href)}" data-ids="${g.map((d) => d.id).join(" ")}" data-router-ignore aria-label="${escHtml(label)}"${cur ? ' aria-current="page"' : ""}><title>${escHtml(label)}</title><circle class="tb-tl-hit" cx="${cx}" cy="${y}" r="11"/><circle class="tb-tl-s3${cur ? " tb-tl-cur" : ""}${ends ? " tb-tl-end" : ""}" cx="${cx}" cy="${y}" r="8"/><text class="tb-tl-count" x="${cx}" y="${y + 3.5}">${g.length}</text></a>`,
      )
    }
  }
  out.push("</svg>")
  return out.join("")
}

// --- A version as the page reads: Quartz's own rendering, the changes marked on it ---

const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
])

/**
 * The top-level blocks of rendered HTML (a page's article): [{ html, tag }], in order.
 * Text between blocks that isn't blank is a block of its own ("#text"). Quartz's output
 * is well formed, so tags are counted, not parsed.
 */
export function htmlBlocks(html) {
  const out = []
  const re = /<!--[\s\S]*?-->|<\/?([a-zA-Z][\w:-]*)\b[^>]*?(\/?)>/g
  let depth = 0
  let start = 0
  let tag = ""
  let last = 0
  let m
  while ((m = re.exec(html))) {
    if (m[0].startsWith("<!--")) continue
    const name = m[1].toLowerCase()
    const closing = m[0][1] === "/"
    const lone = !closing && (m[2] === "/" || VOID.has(name))
    if (depth === 0 && !closing) {
      const text = html.slice(last, m.index)
      if (text.trim()) out.push({ html: text.trim(), tag: "#text" })
      if (lone) {
        out.push({ html: m[0], tag: name })
        last = re.lastIndex
        continue
      }
      start = m.index
      tag = name
    }
    if (closing) depth = Math.max(0, depth - 1)
    else if (!lone) depth++
    if (depth === 0 && closing) {
      out.push({ html: html.slice(start, re.lastIndex), tag })
      last = re.lastIndex
    }
  }
  const rest = html.slice(last)
  if (rest.trim()) out.push({ html: rest.trim(), tag: "#text" })
  return out
}

/** A block as compared: its paragraph number and ids aside, so a paragraph inserted above doesn't change the ones below. */
const sameKey = (html) =>
  html
    .replace(/\s(?:data-pnum|id)="[^"]*"/g, "")
    .replace(/\s+/g, " ")
    .trim()
const textOf = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&[#\w]+;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
/** Blocks whose words are compared word by word: running text. Anything else changed is shown whole, removed then added. */
const WORDY = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "#text"])
/** Every id in some HTML. */
const idsOf = (html) => new Set([...html.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]))
/**
 * A removed block keeps no paragraph number of its own (they are the newer text's), and
 * keeps an id only while the newer text has none like it, so links to a removed heading
 * or footnote still land on it.
 */
const dropIds = (html, taken) =>
  html
    .replace(/\sdata-pnum="[^"]*"/g, "")
    .replace(/\sid="([^"]*)"/g, (m, id) => (taken.has(id) ? "" : m))

/** An edited paragraph: the newer HTML, words removed since the older struck in <del>, added ones in <ins>. */
const wordDiff = (was, now) => {
  const TOKEN = /<[^>]+>|&[#\w]+;|[\p{L}\p{N}'’]+|\s+|[^<\s\p{L}\p{N}'’&]+|&/gu
  const a = was.match(TOKEN) ?? []
  const b = now.match(TOKEN) ?? []
  const key = (t) => (t.startsWith("<") ? sameKey(t) : t)
  let out = ""
  let open = ""
  const mark = (tag, text) => {
    if (open !== tag) {
      if (open) out += `</${open}>`
      if (tag) out += `<${tag}>`
      open = tag
    }
    out += text
  }
  for (const op of editOps(a.map(key), b.map(key))) {
    if (op.t === "=") mark("", b[op.j])
    else if (op.t === "+") b[op.j].startsWith("<") ? mark("", b[op.j]) : mark("ins", b[op.j])
    else if (!a[op.i].startsWith("<")) mark("del", a[op.i])
  }
  mark("", "")
  return out
}

/** "¶ 4–8 unchanged", or for a stretch with no numbered paragraph its first words. */
const sameLabel = (blocks) => {
  const ns = blocks.map((b) => /\sdata-pnum="(\d+)"/.exec(b.html)?.[1]).filter(Boolean)
  if (ns.length) return ns.length > 1 ? `¶ ${ns[0]}–${ns.at(-1)} unchanged` : `¶ ${ns[0]} unchanged`
  const first = textOf(blocks[0].html)
  return `Unchanged: ${first.length > 40 ? `${first.slice(0, 39).trimEnd()}…` : first}`
}

/**
 * A version of a page as its history shows it, on Quartz's own rendering of it: the
 * newer page's article (`after`, HTML), with what changed since `before` marked in
 * place. Running text is compared word by word, keeping its formatting and links;
 * anything else that changed (a table, maths, code, a list, a callout) is shown whole,
 * the old struck in red and then the new in green. Each change is anchored #chg-1,
 * #chg-2…; stretches of two or more unchanged blocks with no change beside them fold
 * into a <details> ("¶ 4–8 unchanged") that opens on tap, with no script. `before`
 * null: the first version, as it was. -> { html, changes }
 */
export function renderedDiff(before, after) {
  if (before === null || before === undefined) return { html: after, changes: 0 }
  // An article that is one wrapper (Quartz's markdown-rendered div): its contents are the blocks.
  const lone = (html) => {
    const bs = htmlBlocks(html)
    return bs.length === 1 && bs[0].tag === "div" ? bs[0].html : null
  }
  const [wa, wb] = [lone(before), lone(after)]
  if (wb && wa) {
    const open = wb.slice(0, wb.indexOf(">") + 1)
    const inner = (w) => w.slice(w.indexOf(">") + 1, w.lastIndexOf("</div>"))
    const r = renderedDiff(inner(wa), inner(wb))
    return { html: `${open}${r.html}</div>`, changes: r.changes }
  }
  const A = htmlBlocks(before)
  const B = htmlBlocks(after)
  const taken = idsOf(after)
  const ops = editOps(
    A.map((b) => sameKey(b.html)),
    B.map((b) => sameKey(b.html)),
  )
  const items = []
  for (let k = 0; k < ops.length; ) {
    if (ops[k].t === "=") {
      items.push({ t: "=", now: B[ops[k].j] })
      k++
      continue
    }
    const dels = []
    const adds = []
    while (ops[k]?.t === "-") dels.push(A[ops[k++].i])
    while (ops[k]?.t === "+") adds.push(B[ops[k++].j])
    // An edited paragraph: a removed and an added one of the same kind sharing half their words.
    const from = new Map()
    let at = 0
    // A table, maths or code block replaced by one of its kind: the old, then the new beside it.
    const kind = (b) => `${b.tag} ${/^<[^>]*\bclass="([^"\s]*)/.exec(b.html)?.[1] ?? ""}`
    dels.forEach((d, x) => {
      for (let y = at; y < adds.length; y++)
        if (
          WORDY.has(d.tag)
            ? adds[y].tag === d.tag && alike(textOf(d.html), textOf(adds[y].html)) >= 0.5
            : kind(adds[y]) === kind(d)
        ) {
          from.set(y, x)
          at = y + 1
          break
        }
    })
    // Removed before added: the old block struck, then the new one in its place.
    let x = 0
    adds.forEach((now, y) => {
      const was = from.get(y)
      const upTo =
        was ??
        [...from]
          .filter(([yy]) => yy > y)
          .map(([, xx]) => xx)
          .sort((p, q) => p - q)[0] ??
        dels.length
      for (; x < upTo; x++) items.push({ t: "-", was: dels[x] })
      if (was === undefined) return void items.push({ t: "+", now })
      if (WORDY.has(now.tag)) items.push({ t: "~", was: dels[was], now })
      else items.push({ t: "-", was: dels[was] }, { t: "+", now })
      x = was + 1
    })
    for (; x < dels.length; x++) items.push({ t: "-", was: dels[x] })
  }
  const changed = items.map((it) => it.t !== "=")
  const near = (k) => changed[k] || changed[k - 1] || changed[k + 1]
  const out = []
  let n = 0
  for (let k = 0; k < items.length; ) {
    if (!near(k)) {
      let e = k
      while (e < items.length && !near(e)) e++
      const blocks = items.slice(k, e).map((it) => it.now)
      out.push(
        blocks.length >= 2
          ? `<details class="tb-v-same"><summary>${escHtml(sameLabel(blocks))}</summary>${blocks.map((b) => b.html).join("\n")}</details>`
          : blocks[0].html,
      )
      k = e
      continue
    }
    const it = items[k++]
    if (it.t === "=") {
      out.push(it.now.html)
      continue
    }
    // One anchor per run of changes (a block replaced is one change, not two).
    if (!changed[k - 2]) n++
    out.push(
      (changed[k - 2] ? "" : `<a class="tb-v-chg" id="chg-${n}" aria-hidden="true"></a>`) +
        (it.t === "+"
          ? `<div class="tb-v-add">${it.now.html}</div>`
          : it.t === "-"
            ? `<div class="tb-v-del">${dropIds(it.was.html, taken)}</div>`
            : `<div class="tb-v-mod">${wordDiff(it.was.html, it.now.html)}</div>`),
    )
  }
  return { html: out.join("\n"), changes: n }
}

/** The article's content in a built page (what Quartz rendered of the markdown), or null. */
export const articleOf = (page) => {
  const a = page.search(/<article\b/)
  if (a < 0) return null
  const open = page.indexOf(">", a) + 1
  const close = page.indexOf("</article>", open)
  return close < 0 ? null : page.slice(open, close)
}

/** The first numbered paragraph a change touched (its ¶ in the newer text), or 0. */
export const firstChangedPara = (before, after) => {
  for (const it of paraDiff(before ?? "", after))
    if (it.t !== "=" && (it.now ?? it.was).n) return (it.now ?? it.was).n
  return 0
}

/**
 * In-page links (`#…`) on a version or compare page: under <base> they would name the page
 * as it is today, so each names this address in full; one whose target isn't on the page
 * (a heading or footnote since renamed) loses its link and keeps its text. `href="#"` (a
 * script's template) is left alone.
 */
export function inPageLinks(html, self) {
  const ids = new Set([...html.matchAll(/\s(?:id|name)="([^"]*)"/g)].map((m) => m[1]))
  const at = escHtml(self.replace(/#.*/, ""))
  return html.replace(/<a\b([^>]*?)\shref="#([^"]+)"([^>]*)>/g, (m, pre, id, post) => {
    let want = id
    try {
      want = decodeURIComponent(id)
    } catch {}
    if (!ids.has(want) && !ids.has(id)) return `<a${pre}${post}>`
    const ignore = /data-router-ignore/.test(pre + post) ? "" : " data-router-ignore"
    return `<a${pre} href="${at}#${id}"${post}${ignore} data-tb-inpage>`
  })
}
