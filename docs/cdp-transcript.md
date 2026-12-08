# BookBat Obsidian verification transcript

Run at 2026-12-08T09:59:27.943Z against Obsidian 1.15.1 on Ubuntu 24.04 under Xvfb,
driven over the Chrome DevTools Protocol. The book is `tests/fixtures/bookbat-sample.epub`,
a generated three-chapter EPUB 3 (nav document + NCX fallback + cover image).

Each step below was executed by `tools/verify/run-cdp.mjs`; assertions fail the run.

1. **Obsidian is running under Xvfb and reachable over CDP** — version 1.15.1
2. **BookBat plugin loaded** — manifest id bookbat, version 1.0.0
3. **Library shows the EPUB cover** — data:image/svg+xml;bas
4. **Library lists the EPUB with its title and author** — The BookBat Sample — Ada Fixture
5. **Book opens on its first chapter with settings-driven typography** — 18px, line-height 28.8px
6. **Table of contents built from the EPUB nav document** — 4 entries; images in chapter 2 resolve on demand (0 here)
7. **Selecting text opens the colour palette** — The lighthouse keeper counted the boats twice before dawn.
8. **Highlight stored in plugin data, not in the EPUB** — 1 highlight, yellow
9. **Note edited on the highlight** — Check how early the counting starts.
10. **TOC navigates to another chapter** — An Ending
11. **Reading position saved per book** — chapter index 2, 67%
12. **Internal book link navigates between chapters** — chapter1.xhtml
13. **Export wrote Books/The BookBat Sample.md** — 534 bytes, heading + quote + colour + chapter + back-link
14. **Re-export is idempotent** — byte-identical file, one entry
15. **Library shows progress and highlight count** — 67% · 1 highlight · just now
16. **Back-link in the note** — obsidian://bookbat?action=locate&book=bookbat-sample.epub&loc=0%3A17-75
17. **Note opens in reading view with the back-link intact** — obsidian://bookbat?action=locate&book=bookbat-sample.epub&loc=0%3A17-75
18. **Clicking the back-link opens the book at the highlight** — A Beginning
  The lighthouse keeper c … The lighthouse keeper counted the boats twice before dawn.
19. **EPUB file untouched** — sha256 a91dd44de20d8c3d…
20. **Deleting a highlight removes it from data and from the page** — 0 highlights left
21. **Persisted state** — {"highlightCount":0,"percent":67,"settings":{"fontSize":18,"lineHeight":1.6}}

## Screenshots

![Library](screenshots/01-library.png)

![Reader](screenshots/02-reader.png)

![Highlight and note](screenshots/03-highlight-and-note.png)

![Library with progress](screenshots/03b-library-progress.png)

![Exported note](screenshots/04-note.png)

![Back-link landed on the highlight](screenshots/05-backlink-landed.png)

## Exported note (verbatim)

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
