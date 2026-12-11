# Changelog

## 1.0.2 — 2026-12-11

Fixes the findings from Obsidian's automated scan of 1.0.1.

- Raised `minAppVersion` to 1.7.2, the version that returns the promise from `Workspace.revealLeaf`.
- Removed the plugin name from the settings heading.
- Removed the injected `<style>` element and the shadow root from the reader. The reader rules now live in
  `styles.css` under `.bookbat-reader-view`; the book's own CSS is adopted as a scoped stylesheet.
- Used `createDiv`/`createSpan` in place of `createEl("div")`/`createEl("span")` where the scan asked.
- Removed the `make-fixture` build tool. `tests/fixtures.ts` still builds the sample book for the tests.

## 1.0.0 — 2026-12-08

First release.

- Library pane listing the vault's EPUBs with cover, title, author, progress, highlight count and last read.
- README reader tab: spine order, book CSS, images and fonts from the container, EPUB 3 nav and EPUB 2
  NCX tables of contents, internal links, paged and scrolling layouts, one or two columns, font size,
  line height, reading width and four themes; reading position saved per book.
- Highlighting in five colours from a selection palette, with a sidebar to jump to, annotate and delete
  highlights. Highlights are stored in plugin data keyed by book path; the EPUB is never modified.
- Idempotent export to `Books/<title>.md`: heading, quote, colour, chapter, optional note and a
  back-link that reopens the book at the passage. Re-export replaces only the managed block and preserves
  the reader's own prose and frontmatter keys.
- EPUB import with the file picker, copying the book into the vault.
- DRM-protected EPUBs are refused with a clear message; no circumvention is attempted.
- 36 unit tests (ZIP/OPF/spine/TOC, DRM detection, locators, highlight dedupe, note export and merge,
  renderer allow-list, CSS scoping) and an Obsidian 1.15.1 run under Xvfb over CDP, recorded in
  `docs/cdp-transcript.md`.
- Verified against a real full-length public-domain EPUB as well; see `docs/real-book.md`.
