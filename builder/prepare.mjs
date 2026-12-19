// Step 1 of build-book.sh: read the book and the registry, refuse what the
// builder won't build, stage the book's files for Quartz, and render the
// book's Quartz config.
//
//   node builder/prepare.mjs <book checkout> <branch> <work dir> [registry.json]
//
// PREVIEW=1 makes the build a noindex preview even on the live branch
// (build-book.sh --preview, §4b).
//
// Without a registry file it fetches the registry's main (§0), so a registry
// change reaches the book at its next build.
import { execFileSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, posix, resolve } from "node:path"
import YAML from "yaml"
import {
  ALLOWLIST,
  BuildRefused,
  COMMIT_INFO_FORMAT,
  GIT_LOG_FORMAT,
  HISTORY_COMMITS,
  HOW_TO_COMMENT,
  REGISTRY_URL,
  bookOptions,
  bookContents,
  bookType,
  bookPages,
  keepBlockIds,
  withDerivedTitle,
  contentsOrder,
  findBook,
  howToCommentClash,
  ignorePatternsFor,
  parseCommitInfo,
  parseFollowLog,
  parseGitLog,
  parseLsTree,
  registryDigest,
  renderConfig,
  revisionsOf,
  HISTORY_PAGE,
  creatorsOf,
  editorsOf,
  historyData,
  pageHistory,
  catFileTexts,
  CREDIT_OVERRIDES,
  hiddenNames,
  aliasesOf,
  parsePublishes,
  PUBLISH_FORMAT,
  isConceptPage,
  pageTitle,
  platformPeopleOf,
  setPlatform,
} from "./lib.mjs"
import { isAutomation, normaliseOverrides } from "../automation/scripts/lib/credits.mjs"
import { quartzUrl } from "../automation/scripts/backup-annotations.mjs"
import { noteProblem } from "./problems.mjs"
import {
  historyGridMarkdown,
  historyViews,
  versionSource,
  versionSourceFile,
} from "./history-pages.mjs"

/** The book's declined items from the function (batch 2c); [] when it can't be asked. */
async function fetchDeclined(revisionEndpoint) {
  try {
    const url = new URL("history", revisionEndpoint)
    url.searchParams.set("book", new URL(revisionEndpoint).searchParams.get("book") ?? "")
    url.searchParams.set("declined", "1")
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const d = await res.json()
    return Array.isArray(d?.declined) ? d.declined : []
  } catch (err) {
    console.warn(`prepare: declined items not read (${err.message}); the page's script asks again`)
    return []
  }
}

const BUILDER = resolve(import.meta.dirname, "..")
const [bookDir, branch, workDir, registryFile] = process.argv.slice(2)

// A page's frontmatter, parsed; {} when it has none or it doesn't parse.
const frontOf = (text) => {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text ?? "")
  try {
    const fm = m ? YAML.parse(m[1]) : {}
    return fm && typeof fm === "object" && !Array.isArray(fm) ? fm : {}
  } catch {
    return {}
  }
}
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim()

async function readRegistry() {
  if (registryFile) return JSON.parse(readFileSync(registryFile, "utf8"))
  const res = await fetch(REGISTRY_URL)
  if (!res.ok) throw new Error(`fetching the registry from ${REGISTRY_URL} answered ${res.status}.`)
  return res.json()
}

try {
  if (!bookDir || !branch || !workDir)
    throw new BuildRefused("usage: prepare.mjs <book checkout> <branch> <work dir> [registry.json]")
  const book = resolve(bookDir)
  if (!existsSync(join(book, ".git"))) throw new BuildRefused(`${book} is not a git checkout.`)

  const config = JSON.parse(readFileSync(join(book, "textbook.config.json"), "utf8"))
  const registry = await readRegistry()
  setPlatform(platformPeopleOf(registry))
  const entry = findBook(registry, config.slug)
  const opts = bookOptions(registry, entry, branch, { preview: process.env.PREVIEW === "1" })

  // The marker names the book commit, so what is built must be that commit.
  const dirty = git(book, "status", "--porcelain", "--", ...ALLOWLIST)
  if (dirty)
    throw new BuildRefused(
      `the book checkout has uncommitted changes in published files, so the build marker would name the wrong commit:\n${dirty}`,
    )

  const entries = readdirSync(book)
  const clash = howToCommentClash(entries)
  if (clash)
    throw new BuildRefused(
      `the book has its own "${clash}", but /${clash.replace(/\.md$/i, "").toLowerCase()} is a page the builder adds to every book. Rename or remove the book's file.`,
    )

  // Quartz reads a copy, so the checkout is never written to. The copy keeps the
  // whole tree (ignorePatterns do the excluding, §0) and gains the builder's page.
  const content = join(workDir, "content")
  mkdirSync(workDir, { recursive: true })
  cpSync(book, content, {
    recursive: true,
    filter: (src) => !src.startsWith(join(book, ".git") + "/") && src !== join(book, ".git"),
  })
  let page = readFileSync(join(BUILDER, "builder/pages/how-to-comment.md"), "utf8")
  if (opts.editionTemplateRepo)
    page += `\n---\n\n*Course coordinators: briefing notes for students are in [the department edition template's guide](https://github.com/${opts.editionTemplateRepo}/blob/main/docs/for-course-coordinators.md).*\n`
  writeFileSync(join(content, `${HOW_TO_COMMENT}.md`), page)
  // Never a file name as a page's title (explorer, heading): see withDerivedTitle.
  for (const path of bookPages(git(book, "ls-files", "-z", "--", ...ALLOWLIST).split("\0"))) {
    const text = readFileSync(join(book, path), "utf8")
    const titled = withDerivedTitle(text, path)
    const kept = keepBlockIds(titled ?? text)
    if (kept !== text) writeFileSync(join(content, path), kept)
  }

  const shared = YAML.parse(readFileSync(join(BUILDER, "quartz.config.yaml"), "utf8"))
  // The Contents lists every page the explorer shows: any it misses is added at
  // its end in the copy Quartz reads (completeContents), so the front page and
  // the explorer, which follows the Contents, always show the same pages.
  const indexFile = join(book, "index.md")
  let indexText = existsSync(indexFile) ? readFileSync(indexFile, "utf8") : ""
  if (indexText) {
    const completed = bookContents(
      indexText,
      git(book, "ls-files", "-z", "--", ...ALLOWLIST).split("\0"),
      (path) => readFileSync(join(book, path), "utf8"),
    )
    if (completed.added.length) {
      indexText = completed.text
      writeFileSync(join(content, "index.md"), indexText)
      console.log(
        `prepare: added to the Contents, not in index.md's: ${completed.added.join(", ")}`,
      )
    }
  }
  const order = contentsOrder(indexText)
  // The header badge and the catalog: index.md's resource_type, else the registry's type.
  opts.type = bookType(frontOf(indexText).resource_type, opts.type)
  // The commit, and each published file's blob, the pages are built from.
  const bookCommit = git(book, "rev-parse", "HEAD")
  const sourceBlobs = parseLsTree(git(book, "ls-tree", "-r", "-z", "HEAD", "--", ...ALLOWLIST))
  const rendered = renderConfig(
    shared,
    { ...opts, sourceCommit: bookCommit, sourceBlobs },
    ignorePatternsFor(entries),
    order,
  )
  // CI's layout checks only: the annotation sidebar's layout is still checked on
  // every width, so they build with a Hypothes.is client (the public layer, as
  // editions have). A book's real build never sets this.
  if (process.env.TB_LAYOUT_ANNOTATIONS === "public") {
    const ei = rendered.plugins.find((p) => p.source?.name === "edition-integrations")
    if (ei) ei.options.publicAnnotations = true
  }
  writeFileSync(join(workDir, "quartz.config.yaml"), YAML.stringify(rendered))

  const builderDirty = git(BUILDER, "status", "--porcelain", "--untracked-files=no") !== ""
  const facts = {
    ...opts,
    bookCommit,
    // When the content being built was committed: every page's "published" date.
    bookCommitDate: git(book, "show", "-s", "--format=%cI", "HEAD"),
    builderCommit: git(BUILDER, "rev-parse", "HEAD") + (builderDirty ? "-dirty" : ""),
    registryDigest: registryDigest(registry, entry),
    platformPeople: platformPeopleOf(registry),
    status: entry.status,
    contentsOrder: order,
  }
  writeFileSync(join(workDir, "facts.json"), JSON.stringify(facts, null, 2) + "\n")

  // The recent history of the published files, for the catalog's recent
  // changes. A shallow checkout gives what it has; its boundary commits are
  // dropped because they show every file as added.
  const log = git(
    book,
    "log",
    `-n${HISTORY_COMMITS}`,
    "-M",
    "--name-status",
    "-z",
    `--format=${GIT_LOG_FORMAT}`,
    "--",
    ...ALLOWLIST,
  )
  const shallowPath = resolve(book, git(book, "rev-parse", "--git-path", "shallow"))
  const shallow = existsSync(shallowPath)
    ? readFileSync(shallowPath, "utf8").split(/\s+/).filter(Boolean)
    : []
  const commits = parseGitLog(log, shallow)
  writeFileSync(join(workDir, "history.json"), JSON.stringify(commits) + "\n")
  // Each page's revisions (the History panel), from the whole history: the
  // workflows check books out in full for this. A shallow checkout would cut
  // every list short, so it's refused rather than published incomplete.
  if (shallow.length)
    throw new BuildRefused(
      "the book checkout is shallow, so page histories would be cut short. Fetch the whole history (no --depth).",
    )
  const automation = isAutomation(platformPeopleOf(registry))
  // The author site's members, id -> current name (registry books[].members).
  const members = new Map(
    (Array.isArray(entry.members) ? entry.members : [])
      .filter((m) => m?.id && m?.name)
      .map((m) => [m.id, m.name]),
  )
  const info = parseCommitInfo(
    git(book, "log", "--no-merges", "-z", `--format=${COMMIT_INFO_FORMAT}`),
  )
  // Not needed to serve the text: if it fails, the pages go without their History
  // lists, and the build says so (problems.mjs).
  let revisions = {}
  try {
    for (const file of git(book, "ls-files", "-z", "--", ...ALLOWLIST).split("\0")) {
      if (!file.endsWith(".md")) continue
      const follow = git(
        book,
        "log",
        "--follow",
        "--no-merges",
        "-M",
        "--name-status",
        "-z",
        "--format=%x1e%H",
        "--",
        file,
      )
      revisions[file] = revisionsOf(parseFollowLog(follow), info, automation, members)
    }
  } catch (err) {
    revisions = {}
    noteProblem(workDir, "history", `the pages' History lists weren't made (${err.message}).`)
  }
  writeFileSync(join(workDir, "revisions.json"), JSON.stringify(revisions) + "\n")

  // The book's version history (batch 2a): each page's commits on the live
  // branch (Published) and on drafts but not yet live (Being edited), and the
  // releases (v* tags). The workflows fetch the live and drafts branches and the
  // tags beside the commit being built; a branch that isn't there is left out
  // with a note, never guessed.
  const refOk = (ref) => {
    try {
      return git(book, "rev-parse", "--verify", "-q", `${ref}^{commit}`)
    } catch {
      return null
    }
  }
  const live = entry.content.live_branch
  const draftsBranch = entry.content.drafts_branch
  const liveRef =
    branch === live
      ? "HEAD"
      : refOk(`refs/remotes/origin/${live}`)
        ? `refs/remotes/origin/${live}`
        : null
  const draftsRef = !draftsBranch
    ? null
    : branch === draftsBranch
      ? "HEAD"
      : ([`refs/remotes/origin/${draftsBranch}`, `refs/heads/${draftsBranch}`].find(refOk) ?? null)
  if (!liveRef)
    console.log(`prepare: no ${live} beside the build, so the history has no published versions`)
  if (draftsBranch && !draftsRef)
    console.log(
      `prepare: no ${draftsBranch} beside the build, so the history has nothing being edited`,
    )
  const lsMd = (ref) =>
    ref
      ? git(book, "ls-tree", "-r", "-z", "--name-only", ref, "--", ...ALLOWLIST)
          .split("\0")
          .filter(
            (f) => f.endsWith(".md") && !f.startsWith("community/") && !f.startsWith("assets/"),
          )
      : []
  // The book's version history isn't needed to serve the text either: if it
  // fails, the /history page says there is none yet, and the build says so.
  let history = historyData({})
  // History v3: each version's page (drawn here, written by finish.mjs) and the grid's order.
  let views = []
  let grid = {}
  try {
    const historyFiles = [...new Set([...lsMd(liveRef), ...lsMd(draftsRef)])].sort()
    const refs = [liveRef, draftsRef].filter(Boolean)
    const allInfo = parseCommitInfo(
      refs.length
        ? git(book, "log", "--no-merges", "-z", `--format=${COMMIT_INFO_FORMAT}`, ...refs)
        : "",
    )
    const publishes = parsePublishes(
      liveRef
        ? git(book, "log", "--first-parent", "-z", `--format=${PUBLISH_FORMAT}`, liveRef)
        : "",
    )
    const releases = git(
      book,
      "for-each-ref",
      "--format=%(refname:short)%09%(creatordate:iso-strict)",
      "refs/tags/v*",
    )
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [tag, date] = line.split("\t")
        return { tag, date }
      })
    const readAt = (ref, file) => {
      try {
        return git(book, "show", `${ref}:${file}`)
      } catch {
        return null
      }
    }
    // Who is never named in the history: the book's hidden people (credit-overrides.yml
    // `hide`, as on the contributors page), and anything like "Claude" or a bot (lib.mjs).
    let hide = []
    let merge = []
    try {
      const overrides = normaliseOverrides(
        YAML.parse(readAt(liveRef ?? draftsRef ?? "HEAD", CREDIT_OVERRIDES) ?? "") ?? {},
      )
      hide = overrides.hide
      merge = overrides.merge
    } catch (err) {
      noteProblem(workDir, "history", `${CREDIT_OVERRIDES} can't be read (${err.message}).`)
    }
    const indexFm = frontOf(readAt(liveRef ?? draftsRef ?? "HEAD", "index.md"))
    const bookPeople = { creators: creatorsOf(indexFm), editors: editorsOf(indexFm) }
    const info = historyFiles.map((file) => {
      const text = readAt(liveRef ?? "HEAD", file) ?? readAt(draftsRef, file) ?? ""
      return { file, text, title: pageTitle(text, file) }
    })
    // A file named in a summary reads as its page's title ("chapter-01.md" -> "Chapter 1").
    const titles = new Map()
    for (const { file, title } of info) {
      titles.set(file, title)
      if (!titles.has(file.split("/").pop())) titles.set(file.split("/").pop(), title)
    }
    const named = (s) => s.replace(/[\w./-]+\.md\b/g, (f) => titles.get(f) ?? f)
    const pages = info.map(({ file, text, title }) => {
      const fm = frontOf(text)
      const creators = creatorsOf(fm)
      const editors = editorsOf(fm)
      return {
        url: quartzUrl(file, ""),
        source: file,
        title,
        ...pageHistory({
          git: (...args) => git(book, ...args),
          file,
          liveRef,
          draftsRef,
          publishes,
          info: allInfo,
          automation,
          members,
          people: {
            creators: creators.length ? creators : bookPeople.creators,
            editors: editors.length ? editors : bookPeople.editors,
          },
          named,
          readTexts: catFileTexts(book),
          hidden: hiddenNames(hide),
          aliases: aliasesOf(merge),
        }),
      }
    })
    // What the authors declined (batch 2c): the function's /api/history, read with the
    // App; the build has no GitHub access of its own. Without an answer the history
    // still builds, and the page's script asks again when it is opened.
    const declined = facts.revisionEndpoint ? await fetchDeclined(facts.revisionEndpoint) : []
    // Every page's listed people, for the logins they sign in with.
    const listedPeople = { creators: [...bookPeople.creators], editors: [...bookPeople.editors] }
    for (const { text } of info) {
      const fm = frontOf(text)
      listedPeople.creators.push(...creatorsOf(fm))
      listedPeople.editors.push(...editorsOf(fm))
    }
    history = historyData({
      pages,
      releases,
      declined,
      hidden: hide,
      people: listedPeople,
      merge,
    })
    const textsOf = new Map(pages.map((p) => [p.source, p.texts]))
    views = historyViews(history, (source, sha) => textsOf.get(source)?.get(sha))
    // The grid: the Contents' order (chapters first), concept pages in one row, up to now.
    const contents = contentsOrder(readAt(liveRef ?? draftsRef ?? "HEAD", "index.md") ?? "")
    const slugOf = (file) => file.replace(/\.md$/i, "").replace(/\s+/g, "-").toLowerCase()
    const rank = (file) => {
      const i = contents.indexOf(slugOf(file))
      return i < 0 ? Infinity : i
    }
    grid = {
      repo: entry.content.repo,
      order: [...historyFiles].sort((a, b) => rank(a) - rank(b)),
      concepts: new Set(
        info
          .filter(({ file, text }) => {
            const fm = frontOf(text)
            return isConceptPage(file, fm, [].concat(fm.tags ?? []).map(String))
          })
          .map(({ file }) => file),
      ),
      now: (liveRef ? git(book, "log", "-1", "--format=%cI", liveRef) : "").slice(0, 7),
    }
    facts.historyToday = (liveRef ? git(book, "log", "-1", "--format=%cI", liveRef) : "").slice(
      0,
      10,
    )

    // History v3b: each version's text beside its page, for Quartz to render with the
    // book's own pipeline (unlisted: no listing, search, backlink or feed shows it).
    // finish.mjs makes the version's page from that rendering. An image the version
    // shows that has changed since (or is gone) is that commit's copy, under
    // assets/tb-history/<blob>/; one that hasn't is today's.
    const filesAt = (rev) => {
      const out = new Map()
      for (const e of git(book, "ls-tree", "-r", "-z", rev, "--", ...ALLOWLIST).split("\0")) {
        const m = /^\d+ blob ([0-9a-f]{40,64})\t(.+)$/.exec(e)
        if (m) out.set(m[2], m[1])
      }
      return out
    }
    const today = filesAt("HEAD")
    const IMAGE = /\.(png|jpe?g|gif|svg|webp|avif)$/i
    const withImagesOf = (text, sha, source) => {
      let at = null
      const dir = source.includes("/") ? source.slice(0, source.lastIndexOf("/")) : ""
      const copy = (path) => {
        at ??= filesAt(sha)
        const blob = at.get(path)
        if (!blob || today.get(path) === blob) return null
        const name = path.split("/").pop()
        const to = `assets/tb-history/${blob.slice(0, 12)}/${name}`
        mkdirSync(join(content, to, ".."), { recursive: true })
        writeFileSync(
          join(content, to),
          execFileSync("git", ["-C", book, "cat-file", "blob", blob]),
        )
        return to
      }
      return text
        .replace(/!\[\[([^\]|#]+)([^\]]*)\]\]/g, (all, name, rest) => {
          if (!IMAGE.test(name)) return all
          at ??= filesAt(sha)
          const path = [...at.keys()].find((f) => f === name || f.endsWith(`/${name}`))
          const to = path && copy(path)
          return to ? `![[${to}${rest}]]` : all
        })
        .replace(/!\[([^\]]*)\]\(([^)\s]+)([^)]*)\)/g, (all, alt, src, rest) => {
          if (/^[a-z]+:|^\//i.test(src) || !IMAGE.test(src)) return all
          const path = posix.normalize(posix.join(dir, decodeURIComponent(src)))
          const to = copy(path)
          return to ? `![${alt}](${posix.relative(dir || ".", to)}${rest})` : all
        })
    }
    const shaOf = new Map(
      history.pages.map((p) => [p.source, new Map(p.versions.map((v) => [v.id, v.sha]))]),
    )
    for (const view of views)
      for (const h of view.heads) {
        const file = join(content, versionSourceFile(view.source, h.id))
        mkdirSync(join(file, ".."), { recursive: true })
        writeFileSync(
          file,
          versionSource(
            keepBlockIds(
              withImagesOf(h.text, shaOf.get(view.source)?.get(h.id) ?? "HEAD", view.source),
            ),
            {
              yaml: YAML,
              id: h.id,
              page: view.source,
              title: view.title,
            },
          ),
        )
      }
  } catch (err) {
    noteProblem(workDir, "history", `the book's version history wasn't made (${err.message}).`)
  }
  // history.json without the rows' diffs (only /history draws them).
  writeFileSync(
    join(workDir, "history-data.json"),
    JSON.stringify(history, (k, v) => (k === "diff" ? undefined : v)) + "\n",
  )
  // The marker's other_commit: the other branch's head, as fetched beside the build.
  const otherRef = branch === live ? draftsRef : branch === draftsBranch ? liveRef : null
  facts.otherCommit = otherRef ? (refOk(otherRef) ?? "") : ""
  writeFileSync(join(workDir, "facts.json"), JSON.stringify(facts, null, 2) + "\n")
  writeFileSync(join(workDir, "history-views.json"), JSON.stringify(views) + "\n")
  writeFileSync(
    join(content, `${HISTORY_PAGE}.md`),
    historyGridMarkdown(history, { repo: entry.content.repo, ...grid }),
  )
  console.log(
    `prepare: ${facts.slug} @ ${facts.branch} (${facts.bookCommit.slice(0, 7)}), ${facts.noindex ? "preview, noindex" : "live branch"}, suggest ${facts.suggestEndpoint ? "on" : "off"}`,
  )
} catch (err) {
  console.error(`build-book: ${err instanceof BuildRefused ? "refused: " : ""}${err.message}`)
  process.exit(err instanceof BuildRefused ? 2 : 1)
}
