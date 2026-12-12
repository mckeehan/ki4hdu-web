/*
 * gatsby-remark-obsidian-vault-links
 *
 * Rewrites links written in Obsidian style so they point at the pages this
 * site actually generates:
 *
 *   [[Note]]                      -> <a href="/url/of/note">Note</a>
 *   [[Note|Alias]]                -> <a href="/url/of/note">Alias</a>
 *   [[Note#Heading]]              -> <a href="/url/of/note#heading">Note</a>
 *   [[Public/Folder/Note]]        -> vault-relative path form
 *   [Text](Public/Folder/Note.md) -> vault-relative markdown link
 *   [Text](../Other%20Note.md)    -> file-relative markdown link
 *
 * A link whose target is not published on the site (a private vault folder,
 * or a note without `public: yes`) is replaced by its plain text, so the site
 * never carries a dead link; a warning is logged during the build.
 *
 * Wikilinks inside code are not touched. Embeds (![[...]]) and links to non-markdown files are left alone for
 * gatsby-remark-obsidian, which runs after this plugin.
 *
 * Options:
 *   collections: [
 *     {
 *       vaultFolder: "Public",      // folder name inside the Obsidian vault
 *       dir: `${__dirname}/notes`,  // where that folder is on this machine
 *       urlPrefix: "",              // prefix gatsby-node.js puts on the slug
 *       requirePublic: true,        // only `public: yes` notes get a page
 *     },
 *     ...
 *   ]
 *   warn: true                      // log unresolved links during the build
 */
const fs = require("fs")
const path = require("path")

const INDEX_TTL_MS = 5000

let cachedIndex = null
let cachedKey = null
let cachedAt = 0

// Must match the slug logic in gatsby-node.js (createFilePath + cleanup).
const slugFor = relativePath => {
  const { dir, name } = path.posix.parse(relativePath)
  const raw = path.posix.join("/", dir, name === "index" ? "" : name)
  return raw
    .replace(/[|&;$%@"<>()+,]/g, "")
    .replaceAll(/ /g, "-")
    .toLowerCase()
}

// Matches the anchors gatsby-remark-autolink-headers (github-slugger) makes.
const headingAnchor = heading =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-")

const isPublic = file => {
  const text = fs.readFileSync(file, "utf8")
  const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!fm) return false
  return /^public:\s*["']?yes["']?\s*$/im.test(fm[1])
}

const walk = (dir, out = []) => {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch (e) {
    return out
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue
    const full = path.join(dir, entry.name)
    let stat
    try {
      stat = fs.statSync(full) // follows symlinks
    } catch (e) {
      continue
    }
    if (stat.isDirectory()) walk(full, out)
    else if (/\.md$/i.test(entry.name)) out.push(full)
  }
  return out
}

const key = s => s.normalize("NFC").toLowerCase()

const buildIndex = collections => {
  // vault path (lowercase, no .md) -> entry
  const byPath = new Map()
  // file basename (lowercase, no .md) -> [entry]
  const byName = new Map()
  // absolute dir of collection -> collection (for locating the current file)
  const roots = []

  for (const c of collections) {
    const root = path.resolve(c.dir)
    roots.push({ root, collection: c })
    for (const file of walk(root)) {
      const rel = path.relative(root, file).split(path.sep).join("/")
      const vaultPath = path.posix.join(c.vaultFolder, rel).replace(/\.md$/i, "")
      const published = c.requirePublic ? isPublic(file) : true
      const entry = {
        vaultPath,
        url: published ? (c.urlPrefix || "") + slugFor(rel) : null,
      }
      // gatsby-node.js gives the /maps root a trailing slash; keep it tidy
      if (entry.url === "") entry.url = "/"
      if (entry.url && entry.url.length > 1) entry.url = entry.url.replace(/\/$/, "")

      byPath.set(key(vaultPath), entry)
      const base = key(path.posix.basename(vaultPath))
      if (!byName.has(base)) byName.set(base, [])
      byName.get(base).push(entry)
    }
  }
  return { byPath, byName, roots }
}

const getIndex = collections => {
  const k = JSON.stringify(collections)
  const now = Date.now()
  if (!cachedIndex || cachedKey !== k || now - cachedAt > INDEX_TTL_MS) {
    cachedIndex = buildIndex(collections)
    cachedKey = k
    cachedAt = now
  }
  return cachedIndex
}

// Vault path of the markdown file being processed, e.g. "Public/Foo/Bar"
const currentVaultPath = (index, absolutePath) => {
  if (!absolutePath) return null
  for (const { root, collection } of index.roots) {
    const rel = path.relative(root, absolutePath)
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
      return path.posix
        .join(collection.vaultFolder, rel.split(path.sep).join("/"))
        .replace(/\.md$/i, "")
    }
  }
  return null
}

const dirDepth = p => p.split("/").length

// Obsidian-style resolution: exact vault path, path relative to the current
// note, then shortest-path match on the file name (closest to the current
// note wins when the same name exists in several folders).
const resolveTarget = (index, target, fromVaultPath) => {
  let t = target.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\//, "")
  t = t.replace(/\.md$/i, "")
  if (!t) return undefined

  const exact = index.byPath.get(key(t))
  if (exact) return exact

  if (fromVaultPath) {
    const fromDir = path.posix.dirname(fromVaultPath)
    const rel = index.byPath.get(key(path.posix.normalize(path.posix.join(fromDir, t))))
    if (rel) return rel
  }

  // A path to a vault folder that is not published at all ends here
  const candidates = index.byName.get(key(path.posix.basename(t))) || []
  const matching = t.includes("/")
    ? candidates.filter(e => key(e.vaultPath).endsWith("/" + key(t)))
    : candidates
  if (matching.length === 0) return undefined
  if (matching.length === 1 || !fromVaultPath) {
    return matching.sort((a, b) => dirDepth(a.vaultPath) - dirDepth(b.vaultPath))[0]
  }

  const fromParts = fromVaultPath.split("/")
  const shared = e => {
    const parts = e.vaultPath.split("/")
    let n = 0
    while (n < parts.length - 1 && n < fromParts.length - 1 && key(parts[n]) === key(fromParts[n])) n++
    return n
  }
  return matching.sort(
    (a, b) => shared(b) - shared(a) || dirDepth(a.vaultPath) - dirDepth(b.vaultPath)
  )[0]
}

const WIKILINK = /\[\[([^\[\]\n]+?)\]\]/g

const textOf = node =>
  node.value != null ? node.value : (node.children || []).map(textOf).join("")

const isExternal = url => /^([a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(url)

const safeDecode = s => {
  try {
    return decodeURIComponent(s)
  } catch (e) {
    return s
  }
}

module.exports = ({ markdownAST, markdownNode, getNode, reporter }, pluginOptions = {}) => {
  const collections = pluginOptions.collections || []
  const warnEnabled = pluginOptions.warn !== false
  if (collections.length === 0) return markdownAST

  const index = getIndex(collections)
  const fileNode = markdownNode && markdownNode.parent && getNode ? getNode(markdownNode.parent) : null
  const fromVaultPath = currentVaultPath(index, fileNode && fileNode.absolutePath)
  const where = fromVaultPath || (fileNode && fileNode.relativePath) || "markdown"

  const warn = msg => {
    if (!warnEnabled) return
    if (reporter && reporter.warn) reporter.warn(`[obsidian-vault-links] ${where}: ${msg}`)
  }

  const hrefFor = (target, heading) => {
    const entry = resolveTarget(index, target, fromVaultPath)
    if (!entry) return { found: false }
    if (!entry.url) return { found: true, url: null, vaultPath: entry.vaultPath }
    const anchor = heading ? `#${headingAnchor(heading)}` : ""
    return { found: true, url: entry.url + anchor }
  }

  // Returns the mdast node to use for [[raw]], or null to leave it as is
  const wikilinkNode = raw => {
    let [target, alias] = raw.split(/\\?\|/)
    let heading = ""
    if (target.includes("#")) {
      ;[target, heading] = target.split("#")
    }
    target = target.trim()

    const label = (alias || (target ? path.posix.basename(target) : heading) || raw).trim()
    const link = url => ({ type: "link", url, title: null, children: [{ type: "text", value: label }] })

    if (!target && heading) return link(`#${headingAnchor(heading)}`)
    const res = hrefFor(target, heading)
    if (res.url) return link(res.url)
    // Not a note: leave attachments (pdf, images, ...) to gatsby-remark-obsidian
    if (!res.found && /\.[a-z0-9]{2,5}$/i.test(target) && !/\.md$/i.test(target)) return null
    warn(res.found
      ? `[[${raw}]] points to "${res.vaultPath}", which is not published; rendering as text`
      : `[[${raw}]] could not be found; rendering as text`)
    return { type: "text", value: label }
  }

  const walkTree = node => {
    if (!node.children) return
    const kids = node.children

    for (let i = 0; i < kids.length; i++) {
      const child = kids[i]

      // ---- [[wikilinks]] ------------------------------------------------
      // remark-parse 9 (used by gatsby-transformer-remark) leaves them as text
      if (child.type === "text" && child.value.includes("[[")) {
        const parts = []
        let last = 0
        let m
        WIKILINK.lastIndex = 0
        while ((m = WIKILINK.exec(child.value))) {
          const start = m.index
          if (start > 0 && child.value[start - 1] === "!") continue // embed
          const replacement = wikilinkNode(m[1])
          if (!replacement) continue
          if (start > last) parts.push({ type: "text", value: child.value.slice(last, start) })
          parts.push(replacement)
          last = start + m[0].length
        }
        if (parts.length) {
          if (last < child.value.length) parts.push({ type: "text", value: child.value.slice(last) })
          kids.splice(i, 1, ...parts)
          i += parts.length - 1
        }
        continue
      }

      // ---- [text](Vault/Path/Note.md) -------------------------------------
      if (child.type === "link" && child.url && !isExternal(child.url)) {
        const [rawPath, rawHash = ""] = child.url.split("#")
        const target = safeDecode(rawPath)
        const isMd = /\.md$/i.test(target)
        const res = hrefFor(target, safeDecode(rawHash))
        if (res.url) {
          child.url = res.url
        } else if (isMd) {
          warn(res.found
            ? `[${textOf(child)}](${child.url}) points to "${res.vaultPath}", which is not published; rendering as text`
            : `[${textOf(child)}](${child.url}) could not be found; rendering as text`)
          kids.splice(i, 1, ...child.children)
          i += child.children.length - 1
          continue
        }
      }

      walkTree(child)
    }
  }

  walkTree(markdownAST)
  return markdownAST
}
