# BookBat

An EPUB reader for Obsidian. Read a DRM-free book inside a pane, highlight passages in colour, and
export them to one Markdown note per book — each entry carrying its chapter, quote, colour, your note,
and a link that reopens the book at that exact passage.

![The BookBat library](docs/screenshots/01-library.png)

## What it does

**Library.** A pane listing every `.epub` in the vault with its cover, title, author, reading progress,
highlight count and when you last read it. Import an EPUB with the file picker (it is copied into the
vault); open one by clicking its card.

**Reader.** Each book opens as a full tab:

- chapters rendered in spine order, with the book's own CSS, images and fonts (served from the EPUB as
  in-memory data URLs, never over the network);
- table of contents from the EPUB 3 nav document, or the NCX for EPUB 2, with nested entries;
- internal links between chapters and to anchors inside a chapter;
- font size, line height, reading width, one or two columns, paged or scrolling layout, and a
  light / sepia / dark / match-the-vault theme, all from settings;
- keyboard paging (`←`/`→`, `PageUp`/`PageDown`, `Space`, plus `↑`/`↓` in scroll mode);
- reading position remembered per book, so reopening resumes where you stopped.

**Highlights.** Select text and pick one of five colours from the palette. The Highlights sidebar lists
every passage with its chapter and colour; you can jump to one, edit its note in place, or delete it.
Highlights live in the plugin's own `data.json`, keyed by book path. The EPUB file is never written to.

**Notes.** *Export highlights* writes `Books/<title>.md` with frontmatter and one section per highlight.
Re-exporting replaces only the managed block, so it never duplicates entries and never touches prose you
added yourself.

![A highlight with its note](docs/screenshots/03-highlight-and-note.png)

## Install

BookBat is not in the community plugin browser yet. To install it manually:

1. Download `main.js`, `manifest.json` and `styles.css` from the release for the version you want.
2. Put them in `<vault>/.obsidian/plugins/bookbat/`.
3. Enable **BookBat** in *Settings → Community plugins*.

To build from source instead, see [Development](#development).

Requires Obsidian 1.7.2 or newer, on desktop or mobile.

## Commands

| Command | What it does |
| --- | --- |
| **BookBat: Open library** | Opens (or focuses) the library pane. Also on the ribbon. |
| **BookBat: Open an EPUB from the vault** | Searchable picker over the vault's EPUBs. |
| **BookBat: Import an EPUB file** | File picker; copies the EPUB into the import folder and opens it. |
| **BookBat: Export highlights of the open book** | Writes/updates `Books/<title>.md` and shows a notice with the path. |

The reader toolbar has buttons for the library, contents, highlights, layout, smaller/larger text, and export.

## The note format

`Books/The BookBat Sample.md`, after one highlight:

```markdown
---
title: "The BookBat Sample"
author: "Ada Fixture"
publisher: "BookBat Press"
identifier: "urn:bookbat:fixture"
book: "bookbat-sample.epub"
progress: 67
highlights: 1
updated: 2026-12-08
---

# The BookBat Sample

## Highlights

<!-- bookbat:start -->
### 1. A Beginning

> The lighthouse keeper counted the boats twice before dawn.

**Colour:** Yellow · **Chapter:** 1

**Note:** Check how early the counting starts.

[Open in BookBat](obsidian://bookbat?action=locate&book=bookbat-sample.epub&loc=0%3A17-75)
<!-- bookbat:end -->
```

- The managed region is everything between `<!-- bookbat:start -->` and `<!-- bookbat:end -->`. An export
  rewrites exactly that region and merges its own frontmatter keys, preserving other keys (including
  nested YAML) and anything outside the markers.
- The back-link uses `obsidian://bookbat?action=locate&book=…&loc=…`. In Reading view BookBat turns it
  into a clickable link that opens the book at the highlight; the same URL also works as a normal
  Obsidian protocol link.
- The locator is `<chapter>:<start>-<end>`: the spine index and character offsets into that chapter's
  *text*. Text offsets stay valid when markup changes and when other passages are wrapped as highlights.
  If a book is edited so a passage moves, the stored quote is still shown in the note.

## Settings

| Setting | Default | Notes |
| --- | --- | --- |
| Font size | 18 px | 12–32 |
| Line height | 1.6 | 1.2–2.4 |
| Reading width | 68 characters | Scroll layout |
| Columns | 1 | Paged layout |
| Layout | Paged | Paged or scroll |
| Theme | Match the vault | Light, Sepia, Dark, Match the vault |
| Notes folder | `Books` | Export destination |
| Import folder | `Books` | Where imported EPUBs are copied |

## Supported formats

- **EPUB 2** (OPF 2, NCX table of contents) and **EPUB 3** (nav document, `cover-image`), DRM-free.
- XHTML/HTML content documents, CSS stylesheets, images (PNG/JPEG/GIF/WebP/SVG) and embedded fonts.
- Cover images from `properties="cover-image"`, `<meta name="cover">`, or a cover-looking image.

## What it cannot do, and why

- **DRM-protected books cannot be opened.** If `META-INF/encryption.xml` declares real encryption,
  BookBat refuses with a message instead of half-rendering the book. It does not attempt to remove the
  protection. EPUB font obfuscation is not treated as DRM, because those fonts can be de-obfuscated
  without breaking anyone's protection.
- **Fixed-layout comics render as best they can.** They are treated as reflowable documents, so
  absolute positioning and spread layout will not match a dedicated comic reader. Images are shown;
  fixed page geometry is not preserved.
- **Mobile is the same pane with less room.** Everything works, but the sidebar and two-column layout
  are cramped on a phone; one column and scrolling layout are more comfortable there.
- **No in-book search yet.** Search is the next planned slice.
- **Book JavaScript is never executed**, and `<script>`, `<iframe>`, forms and similar elements are
  dropped. Inline MathML/SVG illustrations are dropped as well; normal images are not.
- **Not every book's CSS survives.** Book styles are scoped to the reader root with `html`/`body`
  rewritten and `@import` removed, which covers ordinary trade books but not exotic layouts.
- **One note per book.** Highlights are not exported as individual notes.

## Disclosures

- **Base64.** BookBat uses base64 only to decode images and fonts inside an EPUB file. It uses base64
  for nothing else. There is no hidden code, no downloaded code and no `eval`.
- **Vault files.** BookBat scans the vault to find your EPUB files for the library. It reads only EPUB
  files and the notes it writes.

## Privacy

- No network requests at runtime. Images, fonts and stylesheets come from the EPUB's own bytes as data
  URLs. There is no telemetry, analytics or update check.
- Clicking an external `http(s)` link inside a book hands that URL to your browser; BookBat itself does
  not fetch it.
- The only files written are the note(s) in your notes folder and the plugin's `data.json`. The EPUB is
  opened read-only and re-hashed by the verification run to prove it is unchanged.

## Development

Requires Node 24 (for built-in TypeScript type stripping) and npm.

```bash
npm install
npm run build        # bundles src/main.ts -> main.js with esbuild
npm test             # node --test over tests/*.test.ts
npm run typecheck    # tsc --noEmit
```

Source is TypeScript, bundled with esbuild; the only runtime dependency is
[fflate](https://github.com/101arrowz/fflate) (MIT) for ZIP reading. XML parsing, CFI-style locators,
highlight anchoring and Markdown export are BookBat's own code, so the test suite can import them
directly in Node.

```
src/
  main.ts            plugin entry: data, commands, views, export, protocol links
  settings.ts        settings tab
  types.ts           data model + defaults
  lib/
    zip.ts           ZIP + EPUB path resolution
    xml.ts           small XML reader (entities, CDATA, namespaces)
    epub.ts          container -> OPF -> metadata, spine, nav/NCX TOC, cover, DRM detection
    render.ts        allow-list DOM builder for chapters
    css.ts           CSS scoping, url() rewriting, data URLs
    locator.ts       text-offset locators + highlight wrapping
    store.ts         highlight identity, dedupe, mutations
    markdown.ts      note generation + idempotent merge
  view/
    ReaderView.ts    reader pane
    LibraryView.ts   library pane
```

Tests cover the parts that can be tested without Obsidian: ZIP/OPF/spine order and TOC nesting, DRM
detection, text-offset round trips across nested markup and after applying highlights, dedupe, note
generation, frontmatter merging and export idempotency, plus the renderer's allow-list and CSS scoping.
36 tests currently pass.

### End-to-end verification

`docs/cdp-transcript.md` is the transcript of a real run against **Obsidian 1.15.1 under Xvfb**, driven
over the Chrome DevTools Protocol. It opens the sample EPUB, reads a chapter, highlights a sentence,
edits the note, exports, checks the Markdown on disk, clicks its back-link, confirms the reader lands on
the highlight, and checks that the EPUB's SHA-256 is unchanged. Screenshots are in `docs/screenshots/`.

The 1.0.2 run is the current visual pass: `tools/verify/run-visual.mjs` drives a desktop pass (1280x800,
`isMobile=false`) and a phone pass (390x844, `isMobile=true` after `app.emulateMobile(true)`), walking
the library, reader, contents, highlighter, note export, back-link, settings and the book picker. It
fails if the page logs a console error. The 19 PNGs are in `docs/screenshots/1.0.2/visual/`.

A second run opened a full-length real book — Project Gutenberg's *Pride and Prejudice*, EPUB 3,
63 contents entries and 17 spine documents — followed its contents entry for Chapter I, and rendered the
chapter (30,823 characters). See `docs/real-book.md` and `docs/screenshots/06-real-book.png`.

To reproduce on a Linux box without root or X libraries (as this VM was):

```bash
tools/verify/fetch-linux-libs.sh /tmp/bookbat/sysroot       # GTK/NSS/X11/Xvfb into a private prefix
# put Obsidian's .deb contents at /tmp/bookbat/obsidian (dpkg-deb -x obsidian_*.deb ...)
tools/verify/start-obsidian.sh                              # Xvfb + Obsidian, scratch vault, CDP on :9222
node tools/verify/run-visual.mjs                            # 1.0.2 desktop and phone visual pass
```

`start-obsidian.sh` uses a user and mount namespace to expose `xkbcomp` to Xvfb without root; nothing
outside `/tmp/bookbat` and that namespace is changed. The scripts are development tools, not part of the
shipped plugin.

### Limitations of that verification

It proves the flow in one real Obsidian build on Ubuntu 24.04 with Xvfb. It does not prove behaviour on
macOS, Windows, Android or iOS, with a physical mouse and keyboard, with a large real-world library, or
with every book's CSS. The sample book is generated by `tests/fixtures.ts`; no store-bought or
DRM-protected book was tested, by design.

## Licence

MIT. See [LICENSE](LICENSE). Bundled runtime dependency: fflate (MIT).
