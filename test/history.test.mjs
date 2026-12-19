// Page history (builder/lib.mjs, "Page history"): each page's revisions from
// `git log --follow`, credited as the History panel shows them. Real git, no Quartz.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import {
  historyGridMarkdown,
  historyLinksOrGrid,
  unlinkRemoved,
  historyViews,
  pageTimeline,
  shadeScale,
  timelineSvg,
  versionPageHtml,
  versionSource,
} from "../builder/history-pages.mjs"
import { articleOf, htmlBlocks, renderedDiff } from "../builder/history-view.mjs"
import YAML from "yaml"
import {
  creatorsOf,
  editorsOf,
  ldPeople,
  catFileTexts,
  diffSummary,
  hiddenNames,
  aliasesOf,
  listedLogin,
  nameHash,
  paraDiff,
  historyData,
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
        changes: [],
        base: false,
      },
      {
        date: "2026-03-03",
        added: 1,
        removed: 1,
        summary: "A clearer start",
        // Ann's change to the page's details left the words as they were: not listed.
        changes: [
          {
            date: "2026-03-02",
            who: "jo-reads",
            role: "contributor",
            summary: "A clearer start",
            para: 1,
          },
        ],
        base: true,
      },
      {
        date: "2026-03-05",
        added: 1,
        removed: 0,
        summary: "Tidy",
        // Two publishes on 5 March: one row on /history, the day's last carrying the day.
        folded: true,
        changes: [
          {
            date: "2026-03-04",
            who: "Ann Author",
            role: "author",
            summary: "Tidy",
            pr: 3,
            para: 1,
          },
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
        day: {
          count: 2,
          added: 1,
          removed: 0,
          summary: "Tidy and 1 more",
        },
        changes: [
          { date: "2026-03-05", who: "Ann Author", role: "author", summary: "Bold", para: 1 },
        ],
        base: true,
      },
    ],
  )
  assert.deepEqual(waiting, [
    { date: "2026-03-06", who: "jo-reads", role: "contributor", summary: "One more word", para: 1 },
  ])
  // The same answer reading one text at a time, without the batch.
  const again = pageOf(null)
  assert.deepEqual({ versions: again.versions, waiting: again.waiting }, { versions, waiting })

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

  // History v3: the grid, one row per page, a square a month that links to the month's last version.
  const md = historyGridMarkdown(h, { repo: "o/b", order: ["chapters/c.md"], now: "2026-04" })
  assert.match(md, /^---\ntitle: History\ntbBuilderPage: true\ntbToolPage: true\n/)
  assert.ok(!md.includes("<script"))
  assert.ok(md.includes("Tap a square to read that page as it was then."))
  assert.ok(md.includes('Small <span class="tb-hg-k tb-hg-s1"></span>'))
  // March and April (now) are columns; the release is a marker on March.
  assert.ok(
    md.includes(
      '<th scope="col" class="tb-hg-m tb-hg-rel" title="v2026"><span class="tb-hg-reltag">2026 edition</span>',
    ),
  )
  assert.ok(md.includes('<span class="tb-hg-mon">Apr</span>'))
  assert.ok(
    md.includes(
      '<tr class="tb-hg-row" data-key="chapters-c"><th scope="row"><a class="tb-hg-name" href="/chapters/c/v/latest" data-router-ignore>C &lt;one&gt;</a></th>',
    ),
  )
  // The March square opens the page as it was at March's last version (the 5 March day).
  assert.match(
    md,
    /<td class="tb-hg-c tb-hg-s\d tb-hg-rel" data-days="[\d -]+"><a href="\/chapters\/c\/v\/2026-03-05-2" aria-label="C &lt;one&gt;, March 2026: read it as it was on 5 Mar 2026"/,
  )
  assert.ok(
    md.includes('<td class="tb-hg-c"></td></tr>'),
    "April: nothing published, an empty square",
  )
  // No list of change rows, no counts, no badges.
  assert.doesNotMatch(md, /tb-vrow|tb-words|tb-role|and \d+ more|\+\d+ −/)
  // Old addresses land: a v2 row id and a follow link are notes linking where they lead now.
  assert.ok(
    md.includes(
      '<p class="tb-hg-go" id="v-chapters-c-2026-03-05" data-href="/chapters/c/v/2026-03-05-2">',
    ),
    "a version folded into its day goes to the day's page",
  )
  assert.ok(md.includes('<p class="tb-hg-go" id="pr-3" data-href="/chapters/c/v/2026-03-05-2#p1">'))
  assert.ok(md.includes('id="pr-3"') && md.includes("Published on 5 Mar 2026 in C &lt;one&gt;."))
  assert.doesNotMatch(md, /[0-9a-f]{40}|\bdrafts\b|>main\b|Text changed|\.md\b/)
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

test("declined suggestions: not in readers' history; an old follow link goes to the item on GitHub", () => {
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
  // Readers' history shows no suggestions (the authors' business): an old follow link to a
  // declined one lands on its own page on GitHub, where the authors answered it.
  const md = historyGridMarkdown(h, { repo: "o/b" })
  assert.ok(
    md.includes(
      '<p class="tb-hg-go" id="pr-14" data-href="https://github.com/o/b/pull/14">The authors declined this suggestion. <a href="https://github.com/o/b/pull/14" data-router-ignore>See it on GitHub</a>.</p>',
    ),
  )
  assert.ok(md.includes('id="issue-9" data-href="https://github.com/o/b/issues/9"'))
  assert.doesNotMatch(
    md,
    /bold|Agreed|Alec Gordon|javascript/,
    "no suggestion text, names or links of theirs",
  )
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
  const md = historyGridMarkdown(h, { repo: "o/r" })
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

// --- History v3 (18 Dec 2026): the page itself through time ---

const V3 = (() => {
  const t1 =
    "---\ntitle: C\n---\n\n# C\n\nOne thing breaks here.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.\n"
  const t2 = t1.replace("breaks", "mends")
  const t3 = t2.replace("Five.", "Five more.")
  const history = {
    version: 2,
    releases: [],
    declined: [],
    pages: [
      {
        path: "/chapters/c",
        source: "chapters/c.md",
        title: "C",
        waiting: [],
        versions: [
          {
            id: "2026-03-05-2",
            sha: "c",
            date: "2026-03-05",
            added: 2,
            removed: 1,
            changes: [{ date: "2026-03-05", who: "Ann and Bo", summary: "x", pr: 9, para: 5 }],
          },
          {
            id: "2026-03-05",
            sha: "b",
            date: "2026-03-05",
            added: 1,
            removed: 1,
            folded: true,
            changes: [{ date: "2026-03-05", who: "Ann", summary: "y" }],
          },
          { id: "2026-03-01", sha: "a", date: "2026-03-01", added: 9, removed: 0, changes: [] },
        ],
      },
    ],
  }
  const texts = { a: t1, b: t2, c: t3 }
  return { history, views: historyViews(history, (_s, sha) => texts[sha]), texts }
})()

test("a page's history is the page itself at each version: Quartz's rendering, the bar, the timeline", () => {
  const [view] = V3.views
  assert.deepEqual(
    view.heads.map((h) => [h.id, h.when, h.who]),
    [
      ["2026-03-05-2", "Current version · last changed 5 Mar 2026", ["Ann", "Bo"]],
      ["2026-03-01", "First published, 1 Mar 2026", []],
    ],
  )
  assert.ok(view.heads.every((h) => h.words > 0 && h.text.includes("Two.")))
  // What Quartz renders a version from: its own text, unlisted, no social image or other pages.
  const src = versionSource("---\ntitle: C\ntags: [x]\naliases: [old]\n---\n\nBody.\n", {
    yaml: YAML,
    id: "2026-03-01",
    page: "chapters/c.md",
  })
  const fm = YAML.parse(src.split("---\n")[1])
  assert.equal(fm.title, "C")
  assert.equal(
    YAML.parse(
      versionSource("No front matter.\n", {
        yaml: YAML,
        id: "x",
        page: "p.md",
        title: "Page",
      }).split("---\n")[1],
    ).title,
    "Page",
    "no title of its own: the page's",
  )
  assert.equal(fm.unlisted, true)
  assert.ok(fm.socialImage && !fm.tags && !fm.aliases)
  assert.ok(src.endsWith("\nBody.\n"))
  // The page: the rendering's own layout and text, marked, under the bar with its timeline.
  const rendered =
    '<!doctype html><html lang="en"><head><title>C</title><meta name="robots" content="index"></head><body><article class="popover-hint"><p>Old</p></article></body></html>'
  const h = { ...view.heads[1], html: "<p>Old</p>", changes: 0 }
  const v = { ...view, heads: [view.heads[0], h] }
  const tl = pageTimeline(v, 1, { shade: () => 2, now: "2026-04-10" })
  const page = versionPageHtml(rendered, v, 1, undefined, tl)
  assert.ok(page.includes('<head><base href="/chapters/c">'))
  assert.ok(page.includes('<html lang="en" class="tb-old-version tb-history-mode">'))
  assert.ok(page.includes("<title>C · First published, 1 Mar 2026</title>"))
  assert.ok(
    page.includes('<meta name="robots" content="noindex,nofollow">') &&
      !page.includes('content="index"'),
  )
  assert.ok(page.includes('<div class="tb-vtext"><!--tb-vtext--><p>Old</p><!--/tb-vtext--></div>'))
  assert.ok(page.includes('<span class="tb-vbar-step tb-vbar-off" aria-hidden="true">‹</span>'))
  assert.ok(page.includes('<a class="tb-vbar-step" href="/chapters/c/v/2026-03-05-2" rel="next"'))
  assert.ok(
    page.includes(
      '<a href="/chapters/c">Back to today</a><a href="/history" data-router-ignore>Whole book</a>',
    ),
  )
  assert.ok(
    page.includes(
      '<form method="get" action="/compare/chapters/c"><input type="hidden" name="to" value="2026-03-01">',
    ),
  )
  assert.ok(!page.includes("Next change"), "nothing changed in the first version")
  // The timeline under the date: every dot a link, the version shown the larger one.
  assert.ok(page.includes('<!--tb-tl--><div class="tb-tl" data-tl="'))
  assert.ok(
    page.includes(
      'href="/chapters/c/v/2026-03-01" data-id="2026-03-01" data-router-ignore aria-label="1 Mar 2026" aria-current="page"',
    ),
  )
  assert.ok(page.includes('href="/chapters/c/v/2026-03-05-2" data-id="2026-03-05-2"'))
  assert.ok(/class="tb-tl-s2 tb-tl-cur" cx="[\d.]+" cy="20" r="7"/.test(page))
  // In-page links stay on the version; a missing target loses its link; assets are absolute.
  const linked = versionPageHtml(
    '<html><head><link rel="preload" href="../prescript.js"><script src="./x.js?a=1&amp;b=2"></script></head><body><nav><a href="#h1" class="toc">H</a><a href="#gone">G</a><a href="#">t</a></nav><article><p>x</p></article></body></html>',
    { ...v, heads: [view.heads[0], { ...h, html: '<h2 id="h1">H</h2>' }] },
    1,
  )
  assert.ok(
    linked.includes(
      '<a href="/chapters/c/v/2026-03-01#h1" class="toc" data-router-ignore data-tb-inpage>H</a>',
    ),
  )
  assert.ok(linked.includes("<a>G</a>") && linked.includes('<a href="#">t</a>'))
  assert.ok(
    linked.includes('href="/prescript.js"') && linked.includes('src="/chapters/x.js?a=1&amp;b=2"'),
  )
  // A page without version pages of its own: History goes to the grid.
  const hl = (html) =>
    historyLinksOrGrid(html, "/community/contributors", (u) => u === "/chapters/c/v/latest")
  assert.equal(
    hl(
      '<a class="tb-history-link" href="../community/contributors/v/latest" data-router-ignore data-book-history="/x" data-path="p">History</a>',
    ),
    '<a class="tb-history-link" href="/history" data-router-ignore>History</a>',
  )
  assert.equal(
    hl('<a href="../chapters/c/v/latest">x</a>'),
    '<a href="../chapters/c/v/latest">x</a>',
  )
  // A link in an old version to a page since removed: its text, unlinked, and a note.
  assert.equal(
    unlinkRemoved(
      '<a class="internal" href="/x">nav</a><!--tb-vtext--><a class="internal alias" href="/gone#a">Old <em>page</em></a> <a class="internal" href="/here">ok</a><!--/tb-vtext-->',
      (p) => p === "/here",
    ),
    '<a class="internal" href="/x">nav</a><!--tb-vtext--><span class="tb-v-gone">Old <em>page</em></span> <span class="tb-v-gone-note">(page since removed)</span> <a class="internal" href="/here">ok</a><!--/tb-vtext-->',
  )
  // A removed heading keeps its id while the newer text has none like it.
  const gone = renderedDiff(
    '<h2 id="a">A</h2><h2 id="b">B old words here</h2>',
    '<h2 id="a">A</h2>',
  ).html
  assert.ok(gone.includes('<div class="tb-v-del"><h2 id="b">'))
  const latest = versionPageHtml(
    rendered,
    { ...view, heads: [{ ...view.heads[0], html: "x", changes: 1 }, h] },
    0,
    "/chapters/c/v/latest",
  )
  assert.ok(
    latest.includes('href="/chapters/c/v/latest#chg-1"'),
    "Next change names the page's own address",
  )
  assert.ok(latest.includes("Changed by Ann and Bo"))
})

test("the page timeline: months and year, releases, close dots merged with a count, a compare's ends shaded", () => {
  const dots = [
    { id: "2026-01-10", date: "2026-01-10", shade: 1, href: "/a" },
    { id: "2026-03-01", date: "2026-03-01", shade: 3, href: "/b" },
    { id: "2026-03-02", date: "2026-03-02", shade: 2, href: "/c" },
    { id: "2026-03-03", date: "2026-03-03", shade: 2, href: "/d" },
  ]
  const svg = timelineSvg({
    dots,
    start: "2026-01-10",
    end: "2026-04-30",
    releases: [{ tag: "v1.0", date: "2026-02-15" }],
    current: "2026-01-10",
    from: "2026-01-10",
    to: "2026-03-03",
  })
  assert.ok(svg.includes(">Feb</text>") && svg.includes(">Mar</text>"))
  assert.equal(
    (svg.match(/class="tb-tl-year"/g) ?? []).length,
    1,
    "the year once, under its first month",
  )
  assert.ok(svg.includes('class="tb-tl-reltag"') && svg.includes(">1.0</text>"))
  assert.ok(
    svg.includes('data-ids="2026-03-01 2026-03-02 2026-03-03"') &&
      svg.includes('class="tb-tl-count"') &&
      svg.includes(">3</text>"),
  )
  assert.ok(svg.includes('class="tb-tl-span"'), "the stretch compared is shaded")
  assert.equal((svg.match(/tb-tl-end/g) ?? []).length, 2, "both ends marked")
  assert.ok(/<circle class="tb-tl-s1 tb-tl-cur tb-tl-end" [^>]*r="5.5"/.test(svg))
  // Three sizes by the book's own spread.
  const s = shadeScale([1, 2, 3, 10, 20, 30, 100, 200, 300])
  assert.deepEqual([s(1), s(20), s(300)], [1, 2, 3])
})

test("an old version as Quartz rendered it: running text word by word with its links; tables, maths and code whole", () => {
  const was =
    '<div class="markdown-rendered"><h2 id="a">Intro</h2><p data-pnum="1" id="p1">One <em>thing</em> breaks, see <a href="./x" class="internal">X</a>.</p>' +
    Array.from(
      { length: 5 },
      (_, i) => `<p data-pnum="${i + 2}" id="p${i + 2}">Para ${i + 2}.</p>`,
    ).join("") +
    '<div class="table-container"><table><tr><td>40</td></tr></table></div><span class="katex-display">n-1</span><pre><code>x = 1</code></pre></div>'
  const now = was
    .replace("breaks", "mends")
    .replace("<td>40</td>", "<td>52</td>")
    .replace(">n-1<", ">n<")
    .replace("x = 1", "x = 2")
    .replace(/data-pnum="(\d)" id="p\1"/g, (m, n) => `data-pnum="${+n + 1}" id="p${+n + 1}"`)
  assert.equal(
    htmlBlocks("<p>a</p>text<br><div><div>b</div></div>")
      .map((b) => b.tag)
      .join(" "),
    "p #text br div",
  )
  const { html, changes } = renderedDiff(was, now)
  assert.ok(
    html.startsWith('<div class="markdown-rendered">') && html.endsWith("</div>"),
    "the wrapper kept",
  )
  assert.ok(
    html.includes(
      'One <em>thing</em> <del>breaks</del><ins>mends</ins>, see <a href="./x" class="internal">X</a>.',
    ),
    html,
  )
  assert.ok(
    html.includes(
      '<div class="tb-v-del"><div class="table-container"><table><tr><td>40</td></tr></table></div></div>\n<div class="tb-v-add"><div class="table-container"><table><tr><td>52</td></tr></table></div></div>',
    ),
    "a table: the old struck, then the new",
  )
  assert.ok(
    html.includes('<div class="tb-v-del"><span class="katex-display">n-1</span></div>') &&
      html.includes('<div class="tb-v-add"><pre><code>x = 2</code></pre></div>'),
  )
  assert.equal(changes, 2, "one anchor per run of changes")
  assert.ok(
    html.includes('<details class="tb-v-same"><summary>¶ 4–6 unchanged</summary>'),
    "renumbered but unchanged paragraphs fold",
  )
  assert.equal(renderedDiff(null, "<p>a</p>").html, "<p>a</p>")
  assert.equal(articleOf('<body><article class="x"><p>a</p></article></body>'), "<p>a</p>")
})

test("/compare: the book's Pages Function marks any two versions' renderings, and caches them at the edge", async () => {
  const dir = mkdtempSync(join(tmpdir(), "compare-"))
  const store = new Map()
  globalThis.caches = {
    default: {
      match: async (r) => store.get(r.url)?.clone(),
      put: async (r, res) => void store.set(r.url, res),
    },
  }
  try {
    const { compareWorker } = await import("../builder/history-pages.mjs")
    const { readFileSync } = await import("node:fs")
    mkdirSync(join(dir, "w"))
    writeFileSync(join(dir, "w/index.mjs"), compareWorker("build1"))
    writeFileSync(
      join(dir, "w/history-view.mjs"),
      readFileSync(new URL("../builder/history-view.mjs", import.meta.url), "utf8"),
    )
    const worker = (await import(join(dir, "w/index.mjs"))).default
    const [view] = V3.views
    const v = { ...view, heads: view.heads.map((h) => ({ ...h, html: "<p>x</p>", changes: 1 })) }
    const tl = pageTimeline(v, 0, { shade: () => 2, now: "2026-03-09" })
    const template = versionPageHtml(
      '<html><head><title>C</title></head><body><article class="x"><p>Today</p></article></body></html>',
      v,
      0,
      undefined,
      tl,
    )
    const files = {
      "/.well-known/history.json": JSON.stringify(V3.history),
      "/.well-known/history-html/chapters-c/2026-03-01.html":
        "<p>One thing breaks here.</p><p>Five.</p>",
      "/.well-known/history-html/chapters-c/2026-03-05-2.html":
        "<p>One thing mends here.</p><p>Five more.</p>",
      "/chapters/c/v/2026-03-05-2": template,
    }
    let reads = 0
    const env = {
      ASSETS: {
        fetch: async (u) => {
          reads++
          const p = new URL(u instanceof Request ? u.url : u).pathname
          return p in files ? new Response(files[p]) : new Response("no", { status: 404 })
        },
      },
    }
    const waits = []
    const ctx = { waitUntil: (p) => waits.push(p) }
    const url = "https://b.example/compare/chapters/c?from=2026-03-01&to=2026-03-05-2"
    const res = await worker.fetch(new Request(url), env, ctx)
    await Promise.all(waits)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get("x-robots-tag"), "noindex")
    assert.equal(res.headers.get("x-tb-cache"), "miss")
    assert.match(res.headers.get("cache-control"), /max-age=31536000/)
    const html = await res.text()
    assert.ok(html.includes("<strong>Changes from 1 Mar 2026 to 5 Mar 2026</strong>"))
    assert.ok(
      html.includes("<del>breaks</del><ins>mends</ins>") && html.includes("Five<ins> more</ins>."),
      html,
    )
    assert.ok(html.includes('href="/compare/chapters/c?from=2026-03-01&amp;to=2026-03-05-2#chg-1"'))
    assert.ok(
      html.includes('data-from="2026-03-01" data-to="2026-03-05-2"') &&
        html.includes('class="tb-tl-span"'),
    )
    assert.equal((html.match(/tb-tl-end/g) ?? []).length, 2)
    // The same comparison again: from the edge cache, no file read.
    const before = reads
    const again = await worker.fetch(new Request(url + "&utm=x"), env, ctx)
    assert.equal(again.headers.get("x-tb-cache"), "hit")
    assert.equal(reads, before)
    assert.equal(await again.text(), html)
    for (const q of ["?from=x&to=2026-03-05-2", "?from=2026-03-05&to=2026-03-05-2", ""])
      assert.equal(
        (await worker.fetch(new Request(`https://b.example/compare/chapters/c${q}`), env, ctx))
          .status,
        404,
        q,
      )
    assert.equal(
      (
        await worker.fetch(
          new Request("https://b.example/compare/../etc?from=2026-03-01&to=2026-03-05-2"),
          env,
          ctx,
        )
      ).status,
      404,
    )
    assert.equal(
      await (
        await worker.fetch(new Request("https://b.example/chapters/c/v/2026-03-05-2"), env, ctx)
      ).text(),
      template,
    )
  } finally {
    delete globalThis.caches
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the book timeline above the grid: a dot per publish day on the grid's months, its note and squares by ?day= with no script", () => {
  const md = historyGridMarkdown(V3.history, {
    repo: "o/b",
    order: ["chapters/c.md"],
    now: "2026-04",
  })
  assert.ok(
    md.includes('<tr class="tb-hg-tlrow">') && md.includes('colspan="2"'),
    "one cell over the two months",
  )
  assert.ok(
    md.includes('data-tb-href="?day=2026-03-01#d-2026-03-01"'),
    "1 and 5 March are closer than a dot: one dot",
  )
  assert.ok(
    md.includes(
      '<p class="tb-hg-day" id="d-2026-03-01" data-days="2026-03-01 2026-03-05">Published 1 and 5 Mar 2026: <a href="/chapters/c/v/2026-03-05-2" data-router-ignore>C</a></p>',
    ),
    md,
  )
  assert.ok(md.includes('data-days="2026-03-01 2026-03-05"'), "a square names its days")
  assert.ok(
    md.includes(
      '.tb-hg:not(.tb-hg-js):has(#d-2026-03-01:target) :is(td[data-days~="2026-03-01"],td[data-days~="2026-03-05"])>a{',
    ),
  )
})

test("version pages and /compare's files are the builder's own output", () => {
  for (const ok of [
    "chapters/c/v/2026-03-05-2.html",
    "index/v/latest.html",
    ".well-known/history-html/chapters-c/2026-03-05.html",
    "_worker.js/index.js",
    "_worker.js/history-view.mjs",
    "_routes.json",
  ])
    assert.ok(outputAllowed(ok), ok)
  for (const no of ["v/notes.html", ".well-known/history-html/x/y.html", "_worker.js/other.js"])
    assert.ok(!outputAllowed(no), no)
})
