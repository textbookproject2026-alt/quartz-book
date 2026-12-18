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

// --- A version as the page reads: inline formatting, ¶ numbers, track changes ---

/** A block's inline Markdown as runs (a word or a space, with its formatting), as the extras' rich-diff reads it. */
const inlineRuns = (text, base = {}) => {
  const out = []
  const s = { ...base }
  let buf = ""
  // Words, spaces and punctuation each a run, so "Five." to "Five more." adds one word.
  const words = (t, st) =>
    (t.match(/\s+|[\p{L}\p{N}'’]+|[^\s\p{L}\p{N}'’]+/gu) ?? []).map((v) => ({ v, s: { ...st } }))
  const flush = () => {
    if (buf) out.push(...words(buf, s))
    buf = ""
  }
  const wordChar = (c) => !!c && /[\p{L}\p{N}]/u.test(c)
  for (let i = 0; i < text.length; ) {
    const rest = text.slice(i)
    let m
    if (rest[0] === "\\" && rest.length > 1) {
      buf += rest[1]
      i += 2
    } else if ((m = /^`([^`]+)`/.exec(rest))) {
      flush()
      out.push(...words(m[1], { ...s, code: true }))
      i += m[0].length
    } else if ((m = /^!\[\[([^\]|#]*)[^\]]*\]\]/.exec(rest))) {
      flush()
      out.push(...words(`(${m[1].split("/").pop()})`, { ...s, i: true }))
      i += m[0].length
    } else if ((m = /^\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/.exec(rest))) {
      flush()
      out.push(...words(m[2] ?? m[1].split("/").pop() ?? m[1], { ...s, link: true }))
      i += m[0].length
    } else if ((m = /^!\[([^\]]*)\]\([^)]*\)/.exec(rest))) {
      flush()
      out.push(...words(`(image${m[1] ? `: ${m[1]}` : ""})`, { ...s, i: true }))
      i += m[0].length
    } else if ((m = /^\[\^([^\]]+)\]/.exec(rest))) {
      flush()
      out.push({ v: m[1], s: { ...s, sup: true } })
      i += m[0].length
    } else if ((m = /^\[([^\]]+)\]\([^)]*\)/.exec(rest))) {
      flush()
      out.push(...inlineRuns(m[1], { ...s, link: true }))
      i += m[0].length
    } else if ((m = /^<\/?[a-zA-Z][^>]*>/.exec(rest))) {
      flush()
      i += m[0].length
    } else if (rest.startsWith("**") || rest.startsWith("__")) {
      const mark = rest.slice(0, 2)
      if (s.b || text.indexOf(mark, i + 2) > i + 2) {
        flush()
        s.b = !s.b
      } else buf += mark
      i += 2
    } else if (
      (rest[0] === "*" || rest[0] === "_") &&
      !(rest[0] === "_" && wordChar(text[i - 1]) && wordChar(text[i + 1]))
    ) {
      if (s.i || text.indexOf(rest[0], i + 1) > i + 1) {
        flush()
        s.i = !s.i
      } else buf += rest[0]
      i += 1
    } else {
      buf += rest[0]
      i += 1
    }
  }
  flush()
  return out
}

/** A run as HTML: its text inside its formatting. */
const runHtml = ({ v, s }) => {
  let h = escHtml(v)
  if (s.code) h = `<code>${h}</code>`
  if (s.i) h = `<em>${h}</em>`
  if (s.b) h = `<strong>${h}</strong>`
  if (s.link) h = `<span class="tb-v-link">${h}</span>`
  if (s.sup) h = `<sup>${h}</sup>`
  return h
}

/** Runs as HTML, each marked as it was ("="), removed ("-") or added ("+"); a run of one mark is one <del>/<ins>. */
const partsHtml = (parts) => {
  let out = ""
  let open = ""
  for (const { run, t } of parts) {
    const tag = t === "-" ? "del" : t === "+" ? "ins" : ""
    if (tag !== open) {
      if (open) out += `</${open}>`
      if (tag) out += `<${tag}>`
      open = tag
    }
    out += runHtml(run)
  }
  return open ? `${out}</${open}>` : out
}

const linesOf = (text) => text.split("\n")
const stripQuote = (l) => l.replace(/^\s{0,3}>\s?/, "")
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/

/** A block's text (one or more lines) as its inline content: joined lines, its leading mark gone. */
const inlineOf = (b) => {
  if (b.kind === "heading") return b.text.replace(/^\s{0,3}#{1,6}\s+/, "").replace(/\s*#+\s*$/, "")
  if (b.kind === "quote") return linesOf(b.text).map(stripQuote).join(" ")
  if (b.kind === "note") return b.text.replace(/^\[\^[^\]]+\]:\s*/, "")
  return b.text.replace(/\s*\n\s*/g, " ")
}

/** The element a block is drawn as, around its inner HTML: <p data-pnum> for a numbered paragraph. */
const wrap = (b, inner, cls = "") => {
  const c = cls ? ` class="${cls}"` : ""
  switch (b.kind) {
    case "heading": {
      const level = Math.min(6, /^\s{0,3}(#{1,6})/.exec(b.text)?.[1].length ?? 2)
      return `<h${level}${c}>${inner}</h${level}>`
    }
    case "quote":
      return `<blockquote${c}><p>${inner}</p></blockquote>`
    case "note":
      return `<p${cls ? ` class="tb-v-note ${cls}"` : ' class="tb-v-note"'}><sup>${escHtml(/^\[\^([^\]]+)\]/.exec(b.text)?.[1] ?? "")}</sup> ${inner}</p>`
    case "p":
      return b.n ? `<p data-pnum="${b.n}" id="p${b.n}"${c}>${inner}</p>` : `<p${c}>${inner}</p>`
    default:
      return `<p${c}>${inner}</p>`
  }
}

/** A list, a table or another block drawn line by line, every run marked `t`. */
const linesHtml = (b, t) => {
  const lines = linesOf(b.text)
  if (b.kind === "list") {
    const ordered = /^\s*\d+[.)]/.test(lines[0])
    const items = lines.map((l) => {
      const m = LIST_ITEM.exec(l)
      return `<li>${partsHtml(inlineRuns(m ? m[2] : l.trim()).map((run) => ({ run, t })))}</li>`
    })
    return `<${ordered ? "ol" : "ul"}>${items.join("")}</${ordered ? "ol" : "ul"}>`
  }
  if (b.kind === "table" || b.kind === "other")
    return `<pre class="tb-v-pre">${t === "=" ? escHtml(b.text) : `<${t === "-" ? "del" : "ins"}>${escHtml(b.text)}</${t === "-" ? "del" : "ins"}>`}</pre>`
  return null
}

/** One block, as it is (t "="), only removed ("-") or only added ("+"). */
const blockHtml = (b, t) => {
  const drawn = linesHtml(b, t)
  if (drawn !== null)
    return t === "=" ? drawn : `<div class="tb-v-${t === "-" ? "del" : "add"}">${drawn}</div>`
  const inner = partsHtml(inlineRuns(inlineOf(b)).map((run) => ({ run, t })))
  if (t === "-") return wrap({ ...b, n: 0 }, inner, "tb-v-del")
  return wrap(b, inner, t === "+" ? "tb-v-add" : "")
}

/** An edited block: its new text, the words removed struck and the words added marked, in reading order. */
const editedHtml = (was, now) => {
  if (linesHtml(now, "=") !== null || was.kind !== now.kind)
    return blockHtml(was, "-") + blockHtml(now, "+")
  const a = inlineRuns(inlineOf(was))
  const b = inlineRuns(inlineOf(now))
  const parts = []
  let i = 0
  let j = 0
  for (const op of editOps(
    a.map((r) => r.v),
    b.map((r) => r.v),
  ))
    parts.push(
      op.t === "-"
        ? { run: a[i++], t: "-" }
        : op.t === "+"
          ? { run: b[j++], t: "+" }
          : (i++, { run: b[j++], t: "=" }),
    )
  return wrap(now, partsHtml(parts), "tb-v-mod")
}

/** "¶ 4–8 unchanged", or for a stretch with no numbered paragraph its first words. */
const sameLabel = (blocks) => {
  const ns = blocks.map((b) => b.n).filter(Boolean)
  if (ns.length) return ns.length > 1 ? `¶ ${ns[0]}–${ns.at(-1)} unchanged` : `¶ ${ns[0]} unchanged`
  const first = blockText(blocks[0].text)
  return `Unchanged: ${first.length > 40 ? `${first.slice(0, 39).trimEnd()}…` : first}`
}

/**
 * A version of a page as its history shows it: the text of `after`, with what changed
 * since `before` in place (removed words struck, added ones marked, removed paragraphs
 * struck where they were), each change anchored #chg-1, #chg-2…; stretches of two or
 * more unchanged blocks with no change beside them folded into a <details> ("¶ 4–8
 * unchanged") that opens on tap, with no script. `before` null: the first version,
 * drawn whole. -> { html, changes }
 */
export function renderVersion(before, after) {
  // The page's own "# Title" line: the page shows its title already, so only a change to it is drawn.
  const isTitle = (b) => b && /^\s{0,3}#\s/.test(b.text)
  if (before === null || before === undefined) {
    const blocks = pageBlocks(after)
    const html = blocks
      .filter((b, i) => !(i === 0 && isTitle(b)))
      .map((b) => blockHtml(b, "="))
      .join("\n")
    return { html, changes: 0 }
  }
  const items = paraDiff(before, after)
    .map((it) =>
      it.t === "~" &&
      blockText(it.was.text) === blockText(it.now.text) &&
      it.was.text === it.now.text
        ? { t: "=", now: it.now }
        : it,
    )
    .filter((it, i) => !(i === 0 && it.t === "=" && isTitle(it.now)))
  const changed = items.map((it) => it.t !== "=")
  const near = (k) => changed[k] || changed[k - 1] || changed[k + 1]
  const out = []
  let n = 0
  for (let k = 0; k < items.length; ) {
    if (!near(k)) {
      let e = k
      while (e < items.length && !near(e)) e++
      const blocks = items.slice(k, e).map((it) => it.now)
      if (blocks.length >= 2)
        out.push(
          `<details class="tb-v-same"><summary>${escHtml(sameLabel(blocks))}</summary>${blocks.map((b) => blockHtml(b, "=")).join("\n")}</details>`,
        )
      else out.push(blockHtml(blocks[0], "="))
      k = e
      continue
    }
    const it = items[k]
    if (it.t === "=") out.push(blockHtml(it.now, "="))
    else {
      n++
      const anchor = `<a class="tb-v-chg" id="chg-${n}" aria-hidden="true"></a>`
      out.push(
        anchor +
          (it.t === "+"
            ? blockHtml(it.now, "+")
            : it.t === "-"
              ? blockHtml(it.was, "-")
              : editedHtml(it.was, it.now)),
      )
    }
    k++
  }
  return { html: out.join("\n"), changes: n }
}

/** The first numbered paragraph a change touched (its ¶ in the newer text), or 0. */
export const firstChangedPara = (before, after) => {
  for (const it of paraDiff(before ?? "", after))
    if (it.t !== "=" && (it.now ?? it.was).n) return (it.now ?? it.was).n
  return 0
}
