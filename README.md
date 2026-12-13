# ki4hdu-web

Gatsby source for [ki4hdu.com](https://ki4hdu.com), the personal website of William McKeehan (KI4HDU).

The site is built from content kept outside this repository:

| Source | Local path | Published at |
|---|---|---|
| Obsidian vault `Blog/` | `blog/` | `/blog/...` |
| Obsidian vault `Public/` | `notes/` | `/...` and `/notes` |
| Obsidian vault `MapData/` (markdown, GPX, KML) | `gpx/` | `/maps/...` |
| digiKam MySQL database (`digikam4`) | n/a | `/photos/...`, `/phototags/...` |

`blog/`, `notes/` and `gpx/` are symlinks into the vault and are git-ignored. Blog posts and notes are published only when their frontmatter has `public: yes`. Frontmatter `tags` also generate `/tags/...` pages.

## Obsidian links

`plugins/gatsby-remark-obsidian-vault-links` rewrites Obsidian links into site URLs: `[[Note]]`, `[[Note|Alias]]`, `[[Note#Heading]]`, and vault-path markdown links such as `[text](Public/Folder/Note.md)`. A link to a note that is not published is rendered as plain text, and the build logs a warning. Embeds (`![[...]]`), PDFs, images and `==highlights==` are handled by [gatsby-remark-obsidian](https://github.com/mckeehan/gatsby-remark-obsidian).

The plugin's `collections` option in `gatsby-config.js` maps each vault folder to its local path and URL prefix. Keep it in step with the page paths in `gatsby-node.js`.

## Building

You need Node, the three content symlinks, and a local MySQL server with the digiKam database (see `gatsby-source-mysql` in `gatsby-config.js`).

```bash
npm install
```

```bash
make develop   # clean, then gatsby develop on 0.0.0.0
```

```bash
make build     # gatsby build into public/
```

```bash
make publish   # build, then rsync public/ to /Library/WebServer/ki4hdu.com
```

## Layout

- `gatsby-node.js`: slugs and page creation for blog, notes, maps, photos and tags
- `src/templates/`: page templates
- `src/components/`: shared components (layout, cards, Leaflet map, search, TOC)
- `src/pages/`: home, photos index, tags, 404
- `static/`: files copied as-is (GPX icons, etc.)
- `plugins/`: local Gatsby plugins
