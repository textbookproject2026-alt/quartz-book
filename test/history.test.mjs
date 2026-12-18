// Page history (builder/lib.mjs, "Page history"): each page's revisions from
// `git log --follow`, credited as the History panel shows them. Real git, no Quartz.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import {
  creatorsOf,
  editorsOf,
  ldPeople,
  catFileTexts,
  diffHtml,
  diffSummary,
  hiddenNames,
  aliasesOf,
  listedLogin,
  nameHash,
  paraDiff,
  timelineSvg,
  historyData,
  historyPageMarkdown,
  historySummary,
  markerCurrent,
  otherBranch,
  pageHistory,
  parsePublishes,
  PUBLISH_FORMAT,
  pageKey,
  queryLinks,
  renderedWords,
  roleOf,
  wordChange,
} from "../builder/lib.mjs"
import {
  COMMIT_INFO_FORMAT,
  outputAllowed,
  parseCommitInfo,
  parseFollowLog,
  revisionAuthor,
  revisionsOf,
} from "../builder/lib.mjs"

const repo = mkdtempSync(join(tmpdir(), "history-"))
after(() => rmSync(repo, { recursive: true, force: true }))
const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" })
const commit = (who, message, files, date) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true })
    if (text === null) rmSync(join(repo, path))
    else writeFileSync(join(repo, path), text)
  }
  git("add", "-A")
  const [name, email] = who
  execFileSync("git", ["-C", repo, "commit", "-q", "-m", message], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: email,
      GIT_COMMITTER_NAME: name,
      GIT_COMMITTER_EMAIL: email,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    },
  })
}

const MAINTAINER = ["Ann Author", "ann@example.org"]
const SIGNED_IN = ["Jo Bloggs", "4242+jo-reads@users.noreply.github.com"]
const APP = [
  "textbook-suggest-edit[bot]",
  "329478423+textbook-suggest-edit[bot]@users.noreply.github.com",
]
const ACTIONS = ["github-actions[bot]", "41898282+github-actions[bot]@users.noreply.github.com"]
const OLD_BOT = ["aldogobot", "aldogobot@example.org"]
const automation = new Set(["aldogobot"])

const body = "Line one of a chapter.\n".repeat(20)

test("each page's revisions: newest first, across a rename, credited as the panel shows them", () => {
  git("init", "-q", "-b", "main")
  commit(
    MAINTAINER,
    "First draft",
    { "chapters/one.md": `# One\n\n${body}`, "index.md": "# Home\n" },
    "2026-09-01T10:00:00Z",
  )
  commit(
    SIGNED_IN,
    "Fix a typo",
    { "chapters/one.md": `# One\n\n${body}Typo fixed.\n` },
    "2026-09-02T10:00:00Z",
  )
  commit(
    APP,
    "Clearer opening\n\nProposed by a reader with the in-site editor.",
    { "chapters/one.md": `# One!\n\n${body}Typo fixed.\n` },
    "2026-09-03T10:00:00Z",
  )
  commit(
    APP,
    "Better words (#12)\n\nProposed in #12.\n\nAccepted by @ann via the author site.\n\nCo-authored-by: Jo Bloggs <4242+jo-reads@users.noreply.github.com>",
    { "chapters/one.md": `# One!\n\n${body}Typo fixed. Better.\n` },
    "2026-09-04T10:00:00Z",
  )
  commit(
    MAINTAINER,
    "Rename the chapter",
    {
      "chapters/one.md": null,
      "chapters/chapter-one.md": `# One!\n\n${body}Typo fixed. Better.\n`,
    },
    "2026-09-05T10:00:00Z",
  )
  commit(
    ACTIONS,
    "Rebuild the stats",
    { "community/stats.md": "# Stats\n" },
    "2026-09-06T10:00:00Z",
  )
  commit(
    OLD_BOT,
    "Old bot edit\n\nProposed in #3.",
    { "chapters/chapter-one.md": `# One!\n\n${body}Typo fixed. Better. Bot.\n` },
    "2026-09-07T10:00:00Z",
  )

  const info = parseCommitInfo(git("log", "--no-merges", "-z", `--format=${COMMIT_INFO_FORMAT}`))
  const follow = parseFollowLog(
    git(
      "log",
      "--follow",
      "--no-merges",
      "-M",
      "--name-status",
      "-z",
      "--format=%x1e%H",
      "--",
      "chapters/chapter-one.md",
    ),
  )
  const list = revisionsOf(follow, info, automation)
  assert.deepEqual(
    list.map((r) => [r.message, r.who, r.path, r.date.slice(0, 10)]),
    [
      ["Old bot edit", "a reader", "chapters/chapter-one.md", "2026-09-07"],
      ["Rename the chapter", "Ann Author", "chapters/chapter-one.md", "2026-09-05"],
      ["Better words (#12)", "jo-reads", "chapters/one.md", "2026-09-04"],
      ["Clearer opening", "a reader", "chapters/one.md", "2026-09-03"],
      ["Fix a typo", "jo-reads", "chapters/one.md", "2026-09-02"],
      ["First draft", "Ann Author", "chapters/one.md", "2026-09-01"],
    ],
  )
  assert.equal(list[3].reader, true)
  assert.match(list[0].sha, /^[0-9a-f]{40}$/)

  const stats = revisionsOf(
    parseFollowLog(
      git(
        "log",
        "--follow",
        "--no-merges",
        "-M",
        "--name-status",
        "-z",
        "--format=%x1e%H",
        "--",
        "community/stats.md",
      ),
    ),
    info,
    automation,
  )
  assert.deepEqual(
    stats.map((r) => [r.who, r.automation]),
    [["", true]],
  )
})

test("revisionAuthor: never the App; a bot's human co-authors; plain names as git has them", () => {
  assert.deepEqual(revisionAuthor({ name: "Ann", email: "ann@example.org" }), { who: "Ann" })
  assert.deepEqual(revisionAuthor({ name: "Ann", email: "ann-gh@users.noreply.github.com" }), {
    who: "ann-gh",
  })
  assert.deepEqual(
    revisionAuthor({
      name: APP[0],
      email: APP[1],
      body: "x\n\nCo-authored-by: github-actions[bot] <1+github-actions[bot]@users.noreply.github.com>\nCo-authored-by: Bo <bo@example.org>\nCo-authored-by: Bo <bo@example.org>",
    }),
    { who: "Bo" },
  )
  assert.deepEqual(
    revisionAuthor({
      name: APP[0],
      email: APP[1],
      body: "Fix\n\nProposed by a reader with the in-site editor.\n\nProposed-by: Jo Reader",
    }),
    { who: "Jo Reader" },
    "an anonymous proposal's own name, from its trailer",
  )
  assert.deepEqual(
    revisionAuthor({
      name: "Ann",
      email: "ann@example.org",
      body: "x\n\nProposed-by: Someone Else",
    }),
    { who: "Ann" },
    "a person's commit is theirs, whatever its trailers say",
  )
  assert.deepEqual(revisionAuthor({ name: APP[0], email: APP[1], body: "Something else" }), {
    who: "",
    automation: true,
  })
})

test("history files are builder output, and only JSON there", () => {
  assert.equal(outputAllowed(".well-known/history/chapters/one.json"), true)
  assert.equal(outputAllowed(".well-known/history/chapters/one.html"), false)
})

// --- The version history (batch 2a, Part B) ---------------------------------------

test("history summaries: the edit summary in full, PR titles' heads and tails off, stock messages left to the diff", () => {
  assert.deepEqual(historySummary("Update chapter-03.md: Fixed the spelling of receive (#7)"), {
    summary: "Fixed the spelling of receive",
    pr: 7,
  })
  assert.deepEqual(historySummary("Edit ¶4 of chapter-03.md: Moved a sentence"), {
    summary: "Moved a sentence",
    pr: null,
  })
  const cut = "Fixed the spelling of receive in the second paragraph, because the old…"
  assert.equal(
    historySummary(
      cut,
      `${cut}\n\nFixed the spelling of receive in the second paragraph, because the old spelling was wrong.\n\nMore.`,
    ).summary,
    "Fixed the spelling of receive in the second paragraph, because the old spelling was wrong.",
  )
  assert.equal(
    historySummary("chore(community): refresh contributors page (#22)").summary,
    "refresh contributors page",
  )
  // Stock messages, file names and nothing at all: null, so the diff says what changed.
  for (const stock of [
    "Edit ¶12 of introduction.md",
    "Update introduction.md",
    "Create chapter-01.md",
    "Fixed chapters/chapter-01.md",
    "Edit “Chapter 1”",
    "",
  ])
    assert.equal(historySummary(stock).summary, null, stock)
  assert.equal(historySummary("Edit “Chapter 1” (plainer wording)").summary, "Plainer wording")
})

test("roles in the history: the page's (or book's) authors and editors by name or login, else a contributor, automation none", () => {
  const people = {
    creators: [{ name: "Ann Author", github: "ann-a" }],
    editors: [{ name: "Ed Itor" }],
  }
  assert.equal(roleOf({ who: "ann-a" }, people), "author")
  assert.equal(roleOf({ who: "Ed Itor" }, people), "editor")
  assert.equal(roleOf({ who: "gobi10k" }, people), "contributor")
  assert.equal(roleOf({ who: "automation", automation: true }, people), null)
})

test("words: what a reader sees, so formatting, front matter and link targets aren't changes", () => {
  assert.deepEqual(
    renderedWords("---\ntitle: X\n---\nA **bold** [link](https://x.org) it's [[a/b|shown]]."),
    ["A", "bold", "link", "it's", "shown"],
  )
  assert.deepEqual(wordChange("One two three.", "One *two* three."), { added: 0, removed: 0 })
  assert.deepEqual(wordChange("---\ntitle: A\n---\nSame.", "---\ntitle: B\n---\nSame."), {
    added: 0,
    removed: 0,
  })
  assert.deepEqual(wordChange("One two three four.", "One 2 three four five."), {
    added: 2,
    removed: 1,
  })
  assert.deepEqual(wordChange("", "New page here."), { added: 3, removed: 0 })
})

// A book as the platform makes one: a first commit by the platform, drafts edited by
// people, Publish chapter (one commit naming its drafts commits), Publish all (a
// merge), direct commits on the live branch, and what still waits on drafts.
const pub = mkdtempSync(join(tmpdir(), "publishes-"))
after(() => rmSync(pub, { recursive: true, force: true }))
const pgit = (...args) =>
  execFileSync("git", ["-C", pub, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim()
const at = (who, date) => ({
  ...process.env,
  GIT_AUTHOR_NAME: who[0],
  GIT_AUTHOR_EMAIL: who[1],
  GIT_COMMITTER_NAME: who[0],
  GIT_COMMITTER_EMAIL: who[1],
  GIT_AUTHOR_DATE: date,
  GIT_COMMITTER_DATE: date,
})
const pcommit = (who, message, text, date) => {
  mkdirSync(join(pub, "chapters"), { recursive: true })
  writeFileSync(join(pub, "chapters/c.md"), text)
  pgit("add", "-A")
  execFileSync("git", ["-C", pub, "commit", "-q", "-m", message], { env: at(who, date) })
  return pgit("rev-parse", "HEAD")
}
const REQUESTS = ["book-requests", "book-requests@example.org"]
const page = (words) => `---\ntitle: C\n---\n\n${words}\n`
pgit("init", "-q", "-b", "main")
pcommit(
  REQUESTS,
  "A new book from request #1",
  page("The first words of the page."),
  "2026-03-01T09:00:00Z",
)
pgit("checkout", "-q", "-b", "drafts")
const d1 = pcommit(
  SIGNED_IN,
  "Edit ¶1 of c.md: A clearer start",
  page("The clearer words of the page."),
  "2026-03-02T09:00:00Z",
)
const d2 = pcommit(
  MAINTAINER,
  "Set the page's details",
  page("The clearer words of the page.").replace("title: C", "title: C!"),
  "2026-03-02T10:00:00Z",
)
pgit("checkout", "-q", "main")
pcommit(
  APP,
  `Published “C”\n\nPublished by Ann Author (member m-1) via the author site: this chapter only.\n\nPublishes-commit: ${d1}\nPublishes-commit: ${d2}`,
  page("The clearer words of the page.").replace("title: C", "title: C!"),
  "2026-03-03T09:00:00Z",
)
pgit("checkout", "-q", "drafts")
// quartz-book's drafts sync: the live branch merged into drafts, by the platform.
execFileSync(
  "git",
  ["-C", pub, "merge", "-q", "--no-ff", "-m", "Bring the live book's changes into drafts", "main"],
  {
    env: at(APP, "2026-03-03T10:00:00Z"),
  },
)
pcommit(
  MAINTAINER,
  "Update c.md: Tidy (#3)",
  page("The clearer words of the tidy page."),
  "2026-03-04T09:00:00Z",
)
pgit("checkout", "-q", "main")
execFileSync("git", ["-C", pub, "merge", "-q", "--no-ff", "-m", "Publish", "drafts"], {
  env: at(APP, "2026-03-05T09:00:00Z"),
})
pcommit(
  MAINTAINER,
  "Trailing spaces",
  page("The clearer words of the tidy page.   "),
  "2026-03-05T10:00:00Z",
)
pcommit(MAINTAINER, "Bold", page("The **clearer** words of the tidy page."), "2026-03-05T11:00:00Z")
pgit("checkout", "-q", "drafts")
pcommit(
  SIGNED_IN,
  "Edit ¶1 of c.md: One more word",
  page("The clearer words of the tidy page, again."),
  "2026-03-06T09:00:00Z",
)
pcommit(
  OLD_BOT,
  "Housekeeping",
  page("The clearer words of the tidy page, again!"),
  "2026-03-07T09:00:00Z",
)

const pageOf = (readTexts, extra = {}) =>
  pageHistory({
    git: pgit,
    file: "chapters/c.md",
    liveRef: "main",
    draftsRef: "drafts",
    publishes: parsePublishes(
      pgit("log", "--first-parent", "-z", `--format=${PUBLISH_FORMAT}`, "main"),
    ),
    info: parseCommitInfo(
      pgit("log", "--no-merges", "-z", `--format=${COMMIT_INFO_FORMAT}`, "main", "drafts"),
    ),
    automation: (x) => /\[bot\]|book-requests|aldogobot/i.test(`${x.name} ${x.email}`),
    members: new Map(),
    people: { creators: [{ name: "Ann Author" }], editors: [] },
    readTexts,
    ...extra,
  })

test("a page's versions are its publishes: changes folded in, bots and no-word changes out, minor marked, the rest waiting", () => {
  const { versions, waiting } = pageOf(catFileTexts(pub))
  assert.deepEqual(
    versions.map(({ sha, base, ...v }) => ({ ...v, base: !!base })),
    [
      {
        date: "2026-03-01",
        added: 6,
        removed: 0,
        summary: "First published",
        diff: "",
        changes: [],
        base: false,
      },
      {
        date: "2026-03-03",
        added: 1,
        removed: 1,
        summary: "A clearer start",
        diff: '<div class="tb-pd"><p class="tb-pd-p tb-pd-mod"><span class="tb-pd-n">¶1</span>The <del>first</del><ins>clearer</ins> words of the page.</p></div>',
        // Ann's change to the page's details left the words as they were: not listed.
        changes: [
          { date: "2026-03-02", who: "jo-reads", role: "contributor", summary: "A clearer start" },
        ],
        base: true,
      },
      {
        date: "2026-03-05",
        added: 1,
        removed: 0,
        summary: "Tidy",
        diff: '<div class="tb-pd"><p class="tb-pd-p tb-pd-mod"><span class="tb-pd-n">¶1</span>The clearer words of the <ins>tidy </ins>page.</p></div>',
        // Two publishes on 5 March: one row on /history, the day's last carrying the day.
        folded: true,
        changes: [
          { date: "2026-03-04", who: "Ann Author", role: "author", summary: "Tidy", pr: 3 },
        ],
        base: true,
      },
      // Trailing spaces only: no version. Bold only: a minor one.
      {
        date: "2026-03-05",
        added: 0,
        removed: 0,
        minor: true,
        summary: "Bold",
        diff: '<p class="tb-pd-none">Only the formatting changed; the words are the same.</p>',
        day: {
          count: 2,
          added: 1,
          removed: 0,
          summary: "Tidy and 1 more",
          diff: '<div class="tb-pd"><p class="tb-pd-p tb-pd-mod"><span class="tb-pd-n">¶1</span>The clearer words of the <ins>tidy </ins>page.</p></div>',
        },
        changes: [{ date: "2026-03-05", who: "Ann Author", role: "author", summary: "Bold" }],
        base: true,
      },
    ],
  )
  assert.deepEqual(waiting, [
    { date: "2026-03-06", who: "jo-reads", role: "contributor", summary: "One more word" },
  ])
  // The same answer reading one text at a time, without the batch.
  assert.deepEqual(pageOf(null), { versions, waiting })

  const h = historyData({
    pages: [{ url: "/chapters/c", source: "chapters/c.md", title: "C <one>", versions, waiting }],
    releases: [{ tag: "v2026", date: "2026-03-04T12:00:00Z" }],
  })
  assert.equal(h.version, 2)
  assert.deepEqual(
    h.pages[0].versions.map((v) => v.id),
    ["2026-03-05-2", "2026-03-05", "2026-03-03", "2026-03-01"],
  )
  assert.deepEqual(h.releases, [{ tag: "v2026", date: "2026-03-04" }])
  assert.equal(
    JSON.stringify(
      historyData(
        h.pages.length
          ? {
              pages: [
                {
                  url: "/chapters/c",
                  source: "chapters/c.md",
                  title: "C <one>",
                  versions,
                  waiting,
                },
              ],
              releases: [{ tag: "v2026", date: "2026-03-04T12:00:00Z" }],
            }
          : {},
      ),
    ),
    JSON.stringify(h),
  )

  const md = historyPageMarkdown(h, { repo: "o/b" })
  assert.match(md, /^---\ntitle: History\ntbBuilderPage: true\n/)
  assert.ok(!md.includes("<script"))
  // The timelines: the book's and the page's, dots linking to rows, the release a labelled tick.
  assert.ok(md.includes('<div class="tb-tl-box" data-scope="*"><svg class="tb-tl"'))
  assert.ok(md.includes('<div class="tb-tl-box" data-scope="chapters-c"><svg class="tb-tl"'))
  assert.ok(md.includes('href="#v-chapters-c-2026-03-05-2"'))
  assert.ok(md.includes(">2026 edition</text>"))
  // The page chip (its ✕ the whole book), the Filter button, Coming next.
  assert.ok(
    md.includes(
      '<p class="tb-rc-on tb-chip" id="f-page-chapters-c" data-page-key="chapters-c"><span class="tb-chip-t">C &lt;one&gt;</span> <a class="tb-rc-off" data-tb-href="?#tb-rc" aria-label="Show the whole book">✕</a></p>',
    ),
  )
  assert.ok(md.includes('<details class="tb-rc-filter"><summary>Filter</summary>'))
  assert.ok(md.includes('<summary>Coming next: <span class="tb-next-say">1 accepted change</span>'))
  // A row: one line (date, page, summary, people with only Author or Editor badged, words), a <details>.
  assert.ok(md.includes('<section class="tb-rc-month" id="m-2026-03">'))
  assert.ok(
    md.includes(
      '<li class="tb-vrow" id="v-chapters-c-2026-03-05-2" data-state="published" data-page="chapters-c" data-person="ann-author"><details class="tb-vrow-d"><summary class="tb-vrow-line"><span class="tb-vrow-date"><time datetime="2026-03-05">5 Mar</time></span><span class="tb-vrow-main"><span class="tb-vrow-page">C &lt;one&gt;</span><span class="tb-vrow-sum">Tidy and 1 more</span><span class="tb-vrow-people"><span class="tb-person">Ann Author <span class="tb-role" data-role="author">Author</span></span></span></span><span class="tb-words" aria-label="1 words added, 0 removed"><span class="tb-words-add">+1</span> <span class="tb-words-del">−0</span></span></summary>',
    ),
  )
  assert.ok(!md.includes('data-role="contributor"'), "a contributor has no badge")
  // Opened: the changed paragraphs, Read this version, Compare with (a form: works with no script).
  assert.ok(md.includes('<span class="tb-pd-n">¶1</span>The <del>first</del><ins>clearer</ins>'))
  assert.ok(md.includes('data-tb-href="/chapters/c?version=2026-03-05-2">Read this version</a>'))
  assert.ok(
    md.includes(
      '<form class="tb-cmp" method="get" action=""><input type="hidden" name="page" value="chapters-c"><label>Compare with <select name="compare" required><option value="" selected disabled>a version…</option><option value="2026-03-03..2026-03-05-2">the current text (5 March 2026)</option>',
    ),
  )
  // A day's publishes are one row (the day's net change); the day's other version still lands on it.
  assert.equal((md.match(/<li class="tb-vrow" id="v-chapters-c-2026-03-05/g) ?? []).length, 1)
  assert.ok(md.includes('<span id="v-chapters-c-2026-03-05" class="tb-vrow-alias"></span>'))
  assert.ok(md.includes("2 publishes that day, shown together."))
  // A PR stays reachable as a small discussion link; nothing names a hash or a branch.
  assert.ok(md.includes('<li class="tb-vchange" id="pr-3">'))
  assert.ok(
    md.includes('<a class="tb-discussion" href="https://github.com/o/b/pull/3">discussion</a>'),
  )
  assert.doesNotMatch(md, /[0-9a-f]{40}|\bdrafts\b|>main\b|Text changed|\.md\b/)
  assert.ok(md.includes('data-state="waiting"'))
  assert.ok(md.includes(">2026 edition</span>"))
  assert.ok(md.includes(">As it was on GitHub</a>"))
  // Filters: links with query parameters, and CSS on the fragment for no script.
  assert.ok(md.includes('<a data-tb-href="?person=jo-reads#f-person-jo-reads">jo-reads</a>'))
  assert.ok(md.includes('<a data-tb-href="?state=declined#f-state-declined">Declined</a>'))
  assert.ok(md.includes('<a data-tb-href="?minor=1#f-minor">Show minor changes</a>'))
  assert.ok(
    md.includes(
      '.tb-rc:not(.tb-rc-js):has(#f-page-chapters-c:target) .tb-vrow:not(.tb-rc-release):not([data-page~="chapters-c"])',
    ),
  )
  // Query links survive Quartz's link crawler as data-tb-href, and are links again once built.
  assert.equal(
    queryLinks(
      '<a class="x" data-tb-href="?page=a#f">A</a><a data-tb-href="/c?changes=1">C</a><a href="/c">D</a>',
    ),
    '<a class="x" href="?page=a#f">A</a><a href="/c?changes=1">C</a><a href="/c">D</a>',
  )
  assert.equal(pageKey("index.md"), "index")
  assert.equal(
    pageKey("chapters/Definitions/Example concept.md"),
    "chapters-definitions-example-concept",
  )
})

test("declined on /history: who, why and the comments, without a script; reader text stays text", () => {
  const declined = [
    {
      kind: "edit",
      number: 14,
      url: "https://github.com/o/b/pull/14",
      date: "2026-10-09",
      proposed: "2026-10-08",
      summary: "A <b>bold</b> idea",
      who: { name: "Ann *Reader*" },
      files: ["chapters/c.md"],
      reason: "We keep the\noriginal wording.",
      decliner: "Alec Gordon",
      comments: [
        { id: 1, member: "m-1", name: "Ed <i>", date: "2026-10-10", text: "Agreed <script>" },
      ],
    },
    {
      kind: "note",
      number: 9,
      url: "javascript:x",
      date: "2026-10-01",
      summary: "s",
      who: null,
      files: [],
      reason: null,
      decliner: null,
      comments: [],
    },
  ]
  const h = historyData({
    pages: [{ url: "/chapters/c", source: "chapters/c.md", title: "C", versions: [], waiting: [] }],
    declined,
  })
  assert.deepEqual(
    h.declined.map((d) => d.number),
    [14, 9],
  )
  const md = historyPageMarkdown(h, { repo: "o/b" })
  assert.ok(
    md.includes(
      '<li class="tb-vrow tb-nrow" id="pr-14" data-state="declined" data-page="chapters-c" data-person="ann-reader" data-number="14" data-kind="edit">',
    ),
  )
  assert.ok(md.includes("A &lt;b&gt;bold&lt;/b&gt; idea"))
  assert.ok(md.includes("Declined by Alec Gordon on 9 October 2026."))
  assert.ok(md.includes("We keep the\noriginal wording."))
  assert.ok(md.includes("Ed &lt;i&gt; · 10 October 2026"))
  assert.ok(md.includes("Agreed &lt;script&gt;"))
  assert.ok(md.includes('<li class="tb-vrow tb-nrow" id="issue-9" data-state="declined"'))
  assert.ok(md.includes('<span class="tb-next-say">2 declined</span>'))
  assert.ok(md.includes("No reason was recorded."))
  assert.ok(!md.includes('href="javascript'), "a link that isn't GitHub's is not a link")
})

test("the marker names the other branch's head: a build is stale when either branch moves", () => {
  const book = { content: { live_branch: "main", drafts_branch: "drafts" } }
  assert.equal(otherBranch(book, "main"), "drafts")
  assert.equal(otherBranch(book, "drafts"), "main")
  assert.equal(otherBranch(book, "x"), null)
  const want = {
    slug: "b",
    branch: "main",
    bookCommit: "1",
    otherCommit: "2",
    registryDigest: "d",
    builderCommit: "z",
  }
  const served = {
    slug: "b",
    branch: "main",
    book_commit: "1",
    other_commit: "2",
    registry_digest: "d",
    builder_commit: "z",
  }
  assert.ok(markerCurrent(served, want))
  assert.ok(!markerCurrent({ ...served, other_commit: "3" }, want))
  assert.ok(
    !markerCurrent({ ...served, other_commit: undefined }, want),
    "a marker from before batch 2a rebuilds once",
  )
})

test("history names (13 Oct fixes): the member who acted, never the platform's account or a test identity; titles, not file names", async () => {
  const { isAutomation } = await import("../automation/scripts/lib/credits.mjs")
  const auto = isAutomation({
    logins: ["aldogobot"],
    identities: ["textbookproject2026-alt", "Part 3 Test Member"],
  })
  const members = new Map([["m-ab738d332e", "Alec Gordon"]])
  const PLATFORM = [
    "textbookproject2026-alt",
    "293933548+textbookproject2026-alt@users.noreply.github.com",
  ]
  const by = (name, email, body) => revisionAuthor({ name, email, body }, auto, members)
  // A member's edit: their name as the registry has it now.
  assert.deepEqual(
    by(
      "A. Gordon",
      "m-ab738d332e@users.noreply.confused4now.org",
      "Edit “Chapter 1”\n\nSent by A. Gordon (member m-ab738d332e) via the author site.",
    ),
    { who: "Alec Gordon" },
  )
  // Sent through the platform's own account, or by a test identity: nobody is named.
  assert.deepEqual(
    by(...PLATFORM, "Edit “Chapter 1”\n\nSent by @textbookproject2026-alt via the author site."),
    { who: "", automation: true },
  )
  assert.deepEqual(
    by(
      "Part 3 Test Member",
      "m-223ddbe62e@users.noreply.confused4now.org",
      "x\n\nSent by Part 3 Test Member (member m-223ddbe62e) via the author site.",
    ),
    { who: "", automation: true },
  )
  // The platform's account committing directly is housekeeping, not a person.
  assert.deepEqual(by("textbookproject2026-alt", "someone@gmail.com", "Discard the test edits"), {
    who: "",
    automation: true,
  })
  // An accepted reader proposal is the reader's, not the author who accepted it nor the account it was sent from.
  assert.deepEqual(
    by(
      APP[0],
      APP[1],
      "Proposed in #75.\n\nAccepted by Alec Gordon (member m-ab738d332e) via the author site.\n\nCo-authored-by: textbookproject2026-alt <a@gmail.com>",
    ),
    { who: "a reader", reader: true },
  )
  // Summaries and titles: no file names; an accepted suggestion keeps its issue number.
  assert.deepEqual(historySummary("Accept suggestion #7 on chapter-2"), {
    summary: null,
    pr: null,
    issue: 7,
  })
  assert.equal(
    historySummary("Edit ¶ of chapter-01.md: missing word one (#75)").summary,
    "missing word one",
  )
  const h = historyData({
    pages: [
      {
        url: "/chapters/chapter-01",
        source: "chapters/chapter-01.md",
        title: "Chapter 1",
        versions: [
          {
            sha: "a".repeat(40),
            date: "2026-10-14",
            added: 1,
            removed: 0,
            summary: "First published",
            changes: [],
          },
        ],
        waiting: [],
      },
    ],
  })
  const md = historyPageMarkdown(h, { repo: "o/r" })
  assert.doesNotMatch(md, /the platform|\(\)/)
})

// --- History v2 (18 Dec 2026): summaries that mean something, only real people ---

test("summaries from the diff: one stretch in one paragraph, several paragraphs, a new page; ¶ as the reader numbers", () => {
  const page = (...paras) => `---\ntitle: T\n---\n\n# Heading\n\n${paras.join("\n\n")}\n`
  const was = page("One thing breaks here.", "Two.", "- a list", "Three stays.")
  const say = (a, b, first) => diffSummary(paraDiff(a, b), { first })
  assert.equal(
    say(was, page("One thing updates here.", "Two.", "- a list", "Three stays.")),
    "¶ 1: “breaks” → “updates”",
  )
  assert.equal(
    say(was, page("One thing breaks here.", "Two words.", "- a list", "Three stays.")),
    "¶ 2: added “words”",
  )
  assert.equal(
    say(was, page("One thing mends here.", "Two.", "- a list", "Three moved.")),
    "Edits to ¶ 1 and 3",
  )
  assert.equal(say(was, page("One thing breaks here.", "Three stays.")), "Edits to ¶ 2")
  assert.equal(say(was, was.replace("- a list", "- a longer list")), "List: added “longer”")
  assert.equal(say("", was, true), "First published")
  assert.equal(say(was, was.replace("breaks", "**breaks**")), "Formatting changes")
  assert.equal(say(was, was.replace("# Heading", "# Heading two")), "Heading: added “two”")
  // Long stretches are cut, so a summary stays about 60 characters.
  const long = say(
    was,
    page(`One thing ${"very ".repeat(30)}breaks here.`, "Two.", "- a list", "Three stays."),
  )
  assert.ok(long.length <= 62 && long.startsWith("¶ 1: added “very very"), long)
  // The diff: the changed paragraph numbered, one kept paragraph either side, text escaped.
  const html = diffHtml(
    paraDiff(was, page("One thing & <b>more</b> breaks here.", "Two.", "- a list", "Three stays.")),
  )
  assert.ok(html.includes("<ins>&amp; more </ins>"), html)
  assert.ok(html.includes('<p class="tb-pd-p tb-pd-ctx tb-pd-h">Heading</p>'), html)
  assert.ok(html.includes('<span class="tb-pd-n">¶2</span>Two.'))
  assert.ok(!html.includes("Three stays"), "only one paragraph of context")
  assert.ok(!html.includes("<b>"))
})

test("only real people: the book's hidden names and anything like Claude are never named; their changes still count", () => {
  const hide = hiddenNames(["Speed test (platform)", "@history-reader"])
  assert.ok(hide("speed test  (Platform)"))
  assert.ok(hide("History-Reader"))
  assert.ok(hide("Claude (test)") && hide("claude") && hide("renovate[bot]"))
  assert.ok(!hide("Ann Author") && !hide(""))
  const { versions } = pageOf(null, { hidden: hiddenNames(["jo-reads", "Ann Author"]) })
  const changes = versions.flatMap((v) => v.changes)
  assert.ok(changes.length && changes.every((c) => c.who === "" && c.role === null))
  assert.deepEqual(
    versions.map((v) => [v.added, v.removed]),
    pageOf(null).versions.map((v) => [v.added, v.removed]),
    "the same versions and word counts",
  )
  // history.json lists hidden names only as hashes; declined items by them carry no name.
  const h = historyData({
    hidden: ["Speed test (platform)"],
    declined: [
      { kind: "note", number: 1, date: "2026-12-01", who: { name: "Claude (test)" } },
      { kind: "note", number: 2, date: "2026-12-02", who: { name: "speed test (platform)" } },
      { kind: "note", number: 3, date: "2026-12-03", who: { name: "Jo" } },
    ],
  })
  assert.deepEqual(h.hidden, [nameHash("speed test (platform)")])
  assert.ok(!JSON.stringify(h).toLowerCase().includes("speed test"))
  assert.ok(!JSON.stringify(h).includes("Claude"))
  assert.deepEqual(
    h.declined.map((d) => d.who?.name ?? null),
    ["Jo", null, null],
  )
})

test("credits: anything named like Claude is never a contributor, on any book", async () => {
  const { isAutomation } = await import("../automation/scripts/lib/credits.mjs")
  const auto = isAutomation({})
  assert.ok(auto({ name: "Claude (test)" }))
  assert.ok(auto({ name: "x", email: "claude@anthropic.com" }))
  assert.ok(!auto({ name: "Ann Author" }))
})

test("the timeline: a dot per publish linking to its row, months labelled, the newest marked; crowded ones counted", () => {
  const one = timelineSvg([{ date: "2026-12-18", href: "#v-a-1", label: "18 December 2026: X" }])
  assert.equal((one.match(/class="tb-tl-dot /g) ?? []).length, 1)
  assert.ok(
    one.includes('href="#v-a-1"') && one.includes(">Dec</text>") && one.includes(">2026</text>"),
  )
  // A hundred publishes over three years: counted dots, never a hundred overlapping ones.
  const many = []
  for (let i = 0; i < 100; i++) {
    const d = new Date(Date.UTC(2024, 0, 1) + i * 11 * 864e5).toISOString().slice(0, 10)
    many.push({ date: d, href: `#v-a-${d}`, label: d })
  }
  const svg = timelineSvg(many, [{ tag: "v2025", date: "2025-06-01" }])
  const counts = [...svg.matchAll(/class="tb-tl-count"[^>]*>(\d+)</g)].map((m) => Number(m[1]))
  const dots = (svg.match(/class="tb-tl-dot[ "]/g) ?? []).length
  assert.ok(counts.length > 0)
  assert.equal(counts.reduce((a, b) => a + b, 0) + dots, 100)
  assert.ok(svg.includes(">2025 edition</text>"))
  assert.equal((svg.match(/tb-tl-new/g) ?? []).length, 1)
  assert.equal(timelineSvg([]), "")
})

test("a listed author's GitHub login is shown as their name and role, in versions, waiting and declined", () => {
  const people = {
    creators: [{ name: "Ann Author", github: "ann-a" }],
    editors: [{ name: "Ed Itor", github: "Ed-I" }],
  }
  assert.equal(listedLogin("ANN-A", people).name, "Ann Author")
  assert.equal(listedLogin("ed-i", people).name, "Ed Itor")
  assert.equal(listedLogin("someone", people), undefined)
  assert.equal(listedLogin("", people), undefined)
  // jo-reads signs in with GitHub; once listed as an author with that login, the history names her.
  const { versions, waiting } = pageOf(null, {
    people: {
      creators: [{ name: "Jo Reads", github: "jo-reads" }, { name: "Ann Author" }],
      editors: [],
    },
  })
  const jo = [...versions.flatMap((v) => v.changes), ...waiting].filter((c) =>
    /clearer|One more/.test(c.summary),
  )
  assert.ok(
    jo.length === 2 && jo.every((c) => c.who === "Jo Reads" && c.role === "author"),
    JSON.stringify(jo),
  )
  // history.json: the logins the page's script maps readers' items by; declined items mapped here.
  const h = historyData({
    people,
    declined: [
      { kind: "note", number: 4, date: "2026-12-01", who: { name: "ann-a", github: "ann-a" } },
    ],
  })
  assert.deepEqual(h.logins, { "ann-a": "Ann Author", "ed-i": "Ed Itor" })
  assert.equal(h.declined[0].who.name, "Ann Author")
  assert.equal(historyData({}).logins, undefined)
})

test("a Publish chapter from before its Publishes-commit lines names the drafts edits it took live, else who published it", () => {
  const dir = mkdtempSync(join(tmpdir(), "oldpublish-"))
  try {
    const g = (...a) =>
      execFileSync("git", ["-C", dir, ...a], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim()
    const put = (who, msg, words, date) => {
      mkdirSync(join(dir, "chapters"), { recursive: true })
      writeFileSync(join(dir, "chapters/c.md"), `---\ntitle: C\n---\n\n${words}\n`)
      g("add", "-A")
      execFileSync("git", ["-C", dir, "commit", "-q", "-m", msg], { env: at(who, date) })
    }
    const APP = [
      "textbook-suggest-edit[bot]",
      "1+textbook-suggest-edit[bot]@users.noreply.github.com",
    ]
    const BY = "\n\nPublished by Ann Author (member m-ann) via the author site: this chapter only."
    g("init", "-q", "-b", "main")
    put(
      ["book-requests", "book-requests@example.org"],
      "New book",
      "One two three.",
      "2026-03-01T09:00:00Z",
    )
    g("checkout", "-q", "-b", "drafts")
    put(
      ["Ann", "m-ann@users.noreply.confused4now.org"],
      "Edit “C” (plainer)\n\nSent by Ann (member m-ann) via the author site.",
      "One two four.",
      "2026-03-02T09:00:00Z",
    )
    g("checkout", "-q", "main")
    put(APP, `Published “C”${BY}`, "One two four.", "2026-03-03T09:00:00Z")
    // A second one whose drafts edit can't be found (made on main): its publisher.
    put(APP, `Published “C”${BY}`, "One two five.", "2026-03-04T09:00:00Z")
    const live = g("rev-parse", "main")
    const { versions } = pageHistory({
      git: g,
      file: "chapters/c.md",
      liveRef: live,
      draftsRef: "drafts",
      publishes: parsePublishes(
        g("log", "--first-parent", "-z", `--format=${PUBLISH_FORMAT}`, live),
      ),
      info: parseCommitInfo(
        g("log", "--no-merges", "-z", `--format=${COMMIT_INFO_FORMAT}`, live, "drafts"),
      ),
      automation: (x) => /\[bot\]|book-requests/i.test(`${x.name} ${x.email}`),
      members: new Map([["m-ann", "Ann Author"]]),
      people: { creators: [{ name: "Ann Author" }], editors: [] },
    })
    assert.deepEqual(
      versions.slice(1).map((v) => v.changes.map((c) => [c.who, c.role, c.summary])),
      [[["Ann Author", "author", "Plainer"]], [["Ann Author", "author", "¶ 1: “four” → “five”"]]],
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("roles: a shared account named for listed people only is theirs", () => {
  const people = {
    creators: [{ name: "Ann Author" }, { name: "Bo Writer" }],
    editors: [{ name: "Ed Itor" }],
  }
  assert.equal(roleOf({ who: "Ann Author and Bo Writer" }, people), "author")
  assert.equal(roleOf({ who: "Ann Author & Ed Itor" }, people), "editor")
  assert.equal(roleOf({ who: "Ann Author and Someone" }, people), "contributor")
})

test("a login on several listed entries: all of them, joined with “and”, Author if any is an author", () => {
  const fm = {
    authors: [
      { name: "Brandon Sommer", github: ["confused4now", "BrandonAndCaroline"] },
      { name: "Caroline Laschkolnig", github: "BrandonAndCaroline" },
    ],
    editors: [{ name: "Ed Itor", github: "shared-desk" }],
  }
  const people = { creators: creatorsOf(fm), editors: editorsOf(fm) }
  assert.deepEqual(people.creators[0], {
    name: "Brandon Sommer",
    github: "confused4now",
    logins: ["confused4now", "BrandonAndCaroline"],
  })
  assert.deepEqual(listedLogin("brandonandcaroline", people), {
    name: "Brandon Sommer and Caroline Laschkolnig",
    role: "author",
  })
  assert.deepEqual(listedLogin("confused4now", people), { name: "Brandon Sommer", role: "author" })
  assert.equal(roleOf({ who: "BrandonAndCaroline" }, people), "author")
  // An author and an editor sharing a login: both named, Author.
  const mixed = {
    creators: [{ name: "Ann", github: "desk" }],
    editors: [{ name: "Ed", github: "desk" }],
  }
  assert.deepEqual(listedLogin("desk", mixed), { name: "Ann and Ed", role: "author" })
  // In the history: a change by the shared login, and history.json's logins.
  const { versions } = pageOf(null, {
    people: {
      creators: [
        { name: "Jo", github: "jo-reads" },
        { name: "Ann Author", github: "jo-reads" },
      ],
      editors: [],
    },
  })
  const jo = versions.flatMap((v) => v.changes).find((c) => c.summary === "A clearer start")
  assert.deepEqual([jo.who, jo.role], ["Jo and Ann Author", "author"])
  assert.deepEqual(historyData({ people }).logins, {
    confused4now: "Brandon Sommer",
    brandonandcaroline: "Brandon Sommer and Caroline Laschkolnig",
    "shared-desk": "Ed Itor",
  })
  // JSON-LD names each person's own account, never the shared one.
  const ld = ldPeople(people.creators)
  assert.equal(ld[0].sameAs, "https://github.com/confused4now")
  assert.equal(ld[1].sameAs, undefined)
})

test("credits: a shared login on listed authors is theirs, never a contributor", async () => {
  const { buildLedger, peopleOf: credPeople } =
    await import("../automation/scripts/lib/credits.mjs")
  const listed = credPeople([
    { name: "Brandon Sommer", github: ["confused4now", "BrandonAndCaroline"] },
    { name: "Caroline Laschkolnig", github: "BrandonAndCaroline" },
  ])
  const item = (who, ref) => ({
    who,
    kind: "edit",
    ref,
    url: "u",
    date: "2026-10-01",
    pages: ["c.md"],
  })
  const ledger = buildLedger({
    contributions: [
      item({ name: "BrandonAndCaroline", github: "BrandonAndCaroline" }, "#1"),
      item({ name: "confused4now", github: "confused4now" }, "#2"),
      item({ name: "Jo", github: "jo" }, "#3"),
    ],
    listed,
  })
  assert.deepEqual(
    ledger.contributors.map((p) => p.name),
    ["Jo"],
  )
})

test("credit-overrides merge: a merged name shows as its lead in the history, with the lead's role", () => {
  assert.deepEqual(
    aliasesOf([
      ["Caroline Laschkolnig", "Caroline"],
      ["@jo-reads", "Jo R"],
    ]),
    {
      caroline: "Caroline Laschkolnig",
      "jo-reads": "Jo R",
    },
  )
  const { versions } = pageOf(null, {
    aliases: aliasesOf([["Jo Reads", "@jo-reads"]]),
    people: { creators: [{ name: "Jo Reads" }], editors: [] },
  })
  const jo = versions.flatMap((v) => v.changes).find((c) => c.summary === "A clearer start")
  assert.deepEqual([jo.who, jo.role], ["Jo Reads", "author"])
  const h = historyData({
    merge: [["Caroline Laschkolnig", "Caroline"]],
    declined: [{ kind: "note", number: 4, date: "2026-12-01", who: { name: "caroline" } }],
  })
  assert.deepEqual(h.aliases, { caroline: "Caroline Laschkolnig" })
  assert.equal(h.declined[0].who.name, "Caroline Laschkolnig")
})
