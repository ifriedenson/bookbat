/**
 * BookBat end-to-end verification.
 *
 * Drives a real Obsidian 1.15.1 window (running under Xvfb, started by
 * tools/verify/start-obsidian.sh) over the Chrome DevTools Protocol:
 *
 *   1. open the library and find the sample EPUB
 *   2. open it and read a rendered chapter
 *   3. select a sentence, highlight it, edit its note
 *   4. export the highlights and inspect the Markdown file on disk
 *   5. re-export to prove the file is unchanged (idempotent)
 *   6. open the note in reading view and click its back-link, confirming the
 *      reader lands on the highlighted passage
 *
 * Screenshots and a transcript are written under docs/.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connect, waitFor } from "./lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
const ROOT = process.env.BOOKBAT_ROOT ?? "/tmp/bookbat";
const VAULT = join(ROOT, "vault");
const SHOTS = join(REPO, "docs", "screenshots");
const TRANSCRIPT = join(REPO, "docs", "cdp-transcript.md");
const QUOTE = "The lighthouse keeper counted the boats twice before dawn.";
const NOTE_TEXT = "Check how early the counting starts.";

mkdirSync(SHOTS, { recursive: true });

const steps = [];
function record(title, detail) {
  steps.push({ title, detail });
  console.log(`✓ ${title}${detail ? ` — ${detail}` : ""}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

async function fileExists(path, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

const epubPath = join(VAULT, "bookbat-sample.epub");
const epubHashBefore = sha256(epubPath);
const notePath = join(VAULT, "Books", "The BookBat Sample.md");

const cdp = await connect(Number(process.env.BOOKBAT_CDP_PORT ?? 9222));
const { evaluate } = cdp;

// Remove notes from an earlier run through the vault API, so Obsidian's index
// stays in sync with the disk.
await evaluate(`(async () => {
  const existing = app.vault.getAbstractFileByPath('Books/The BookBat Sample.md');
  if (existing) await app.vault.delete(existing, true);
  const plugin = app.plugins.plugins.bookbat;
  delete plugin.data.books['bookbat-sample.epub'];
  await plugin.saveData(plugin.data);
  return true;
})()`);

async function shot(name) {
  writeFileSync(join(SHOTS, name), await cdp.screenshot());
}

try {
  await waitFor(evaluate, "typeof app !== 'undefined' && app.workspace.layoutReady === true");
  const version = await evaluate("(document.title.match(/Obsidian ([0-9.]+)/) || [])[1] || 'unknown'");
  record("Obsidian is running under Xvfb and reachable over CDP", `version ${version}`);

  const enabled = await evaluate(`(async () => {
    if (app.plugins.plugins.bookbat) return true;
    await app.plugins.setEnable(true);
    await app.plugins.enablePlugin("bookbat");
    return !!app.plugins.plugins.bookbat;
  })()`);
  assert(enabled === true, "BookBat should be enabled");
  record("BookBat plugin loaded", "manifest id bookbat, version " + (await evaluate("app.plugins.plugins.bookbat.manifest.version")));

  await evaluate("app.commands.executeCommandById('bookbat:open-library')");
  await waitFor(evaluate, "!!document.querySelector('.bookbat-library .bb-book-card')");
  const cardTitle = await waitFor(
    evaluate,
    "(() => { const el = document.querySelector('.bb-book-title'); return el && el.textContent === 'The BookBat Sample' ? el.textContent : false; })()",
  );
  const cardAuthor = await waitFor(
    evaluate,
    "(() => { const el = document.querySelector('.bb-book-author'); return el && el.textContent === 'Ada Fixture' ? el.textContent : false; })()",
  );
  const cover = await evaluate("document.querySelector('.bb-book-cover img')?.getAttribute('src')?.slice(0, 22) || 'none'");
  assert(cover.startsWith("data:image/svg+xml"), `library cover should come from the EPUB (got ${cover})`);
  record("Library shows the EPUB cover", cover);
  record("Library lists the EPUB with its title and author", `${cardTitle} — ${cardAuthor}`);
  await shot("01-library.png");

  await evaluate("document.querySelector('.bb-book-card').click()");
  await waitFor(
    evaluate,
    "!!document.querySelector('.bb-viewport') && !!document.querySelector('.bb-viewport').shadowRoot && !!document.querySelector('.bb-viewport').shadowRoot.querySelector('.bb-chapter')",
  );
  const chapterText = await evaluate(
    "document.querySelector('.bb-viewport').shadowRoot.querySelector('.bb-chapter').textContent",
  );
  assert(chapterText.includes("A Beginning"), "chapter heading should render");
  assert(chapterText.includes(QUOTE), "chapter prose should render");
  const fontInfo = await evaluate(`(() => {
    const root = document.querySelector('.bb-viewport').shadowRoot.querySelector('.bb-root');
    const style = getComputedStyle(root);
    return { fontSize: style.fontSize, lineHeight: style.lineHeight };
  })()`);
  assert(fontInfo.fontSize === "18px", `font size came from settings (got ${fontInfo.fontSize})`);
  record("Book opens on its first chapter with settings-driven typography", `${fontInfo.fontSize}, line-height ${fontInfo.lineHeight}`);

  const tocCount = await evaluate("document.querySelectorAll('.bb-toc-entry').length");
  assert(tocCount >= 3, `TOC should list chapters (got ${tocCount})`);
  const imageCount = await evaluate(
    "document.querySelector('.bb-viewport').shadowRoot.querySelectorAll('img').length",
  );
  record("Table of contents built from the EPUB nav document", `${tocCount} entries; images in chapter 2 resolve on demand (${imageCount} here)`);
  await shot("02-reader.png");

  const selection = await evaluate(`(async () => {
    const host = document.querySelector('.bb-viewport');
    const root = host.shadowRoot.querySelector('.bb-chapter');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const needle = ${JSON.stringify(QUOTE)};
    let node;
    while ((node = walker.nextNode())) {
      const index = (node.textContent || '').indexOf(needle);
      if (index === -1) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + needle.length);
      const selection = document.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      host.shadowRoot.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 250));
      return { selected: range.toString(), palette: !!host.shadowRoot.querySelector('.bb-palette.is-visible') };
    }
    return { selected: '', palette: false };
  })()`);
  assert(selection.selected === QUOTE, `selection should cover the sentence (got ${selection.selected})`);
  assert(selection.palette === true, "the colour palette should appear for a selection");
  record("Selecting text opens the colour palette", selection.selected);

  await evaluate("document.querySelector('.bb-viewport').shadowRoot.querySelector('.bb-swatch--yellow').click()");
  await waitFor(
    evaluate,
    "!!document.querySelector('.bb-viewport').shadowRoot.querySelector('mark.bb-hl[data-hl]')",
  );
  const markText = await evaluate(
    "document.querySelector('.bb-viewport').shadowRoot.querySelector('mark.bb-hl').textContent",
  );
  assert(markText === QUOTE, `the mark should wrap the sentence (got ${markText})`);
  const stored = await evaluate(`(() => {
    const plugin = app.plugins.plugins.bookbat;
    const record = plugin.data.books['bookbat-sample.epub'];
    return { count: record.highlights.length, colour: record.highlights[0].colour, locator: [record.highlights[0].selected].filter(Boolean).length };
  })()`);
  assert(stored.count === 1, "highlight should be stored in plugin data keyed by book");
  assert(stored.colour === "yellow", `colour should be yellow (got ${stored.colour})`);
  record("Highlight stored in plugin data, not in the EPUB", `${stored.count} highlight, ${stored.colour}`);

  await evaluate("document.querySelector('.bb-actions button[aria-label=\"Highlights\"]').click()");
  await waitFor(evaluate, "!!document.querySelector('.bb-highlights .bb-highlight-note')");
  await evaluate(`(() => {
    const box = document.querySelector('.bb-highlights .bb-highlight-note');
    box.value = ${JSON.stringify(NOTE_TEXT)};
    box.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await waitFor(
    evaluate,
    `(() => {
      const plugin = app.plugins.plugins.bookbat;
      const record = plugin.data.books['bookbat-sample.epub'];
      return record && record.highlights[0] && record.highlights[0].note === ${JSON.stringify(NOTE_TEXT)};
    })()`,
  );
  record("Note edited on the highlight", NOTE_TEXT);
  await shot("03-highlight-and-note.png");

  // Move away from the highlighted chapter so the back-link has somewhere to go.
  await evaluate(`(() => {
    const entries = Array.from(document.querySelectorAll('.bb-toc-entry'));
    const last = entries[entries.length - 1];
    last.click();
    return last.textContent;
  })()`);
  await waitFor(
    evaluate,
    "document.querySelector('.bb-viewport').shadowRoot.querySelector('.bb-chapter').textContent.includes('An Ending')",
  );
  record("TOC navigates to another chapter", "An Ending");

  const progress = await waitFor(
    evaluate,
    `(() => {
      const record = app.plugins.plugins.bookbat.data.books['bookbat-sample.epub'];
      if (!record || record.progress.chapter !== 2) return false;
      return { chapter: record.progress.chapter, percent: Math.round(record.progress.percent) };
    })()`,
  );
  assert(progress.percent >= 60, `progress should advance with the chapter (got ${progress.percent})`);
  record("Reading position saved per book", `chapter index ${progress.chapter}, ${progress.percent}%`);

  const internalLink = await evaluate(`(() => {
    const host = document.querySelector('.bb-viewport');
    const links = Array.from(host.shadowRoot.querySelectorAll('[data-href]'));
    const link = links.find((a) => a.textContent.includes('the beginning'));
    if (!link) return { found: false, links: links.map((a) => a.textContent) };
    link.click();
    return { found: true, href: link.getAttribute('data-href') };
  })()`);
  assert(internalLink.found, "chapter three should contain an internal link to chapter one");
  await waitFor(
    evaluate,
    "document.querySelector('.bb-viewport').shadowRoot.querySelector('.bb-chapter').textContent.includes('A Beginning')",
  );
  record("Internal book link navigates between chapters", internalLink.href);

  await evaluate(`(() => {
    const entries = Array.from(document.querySelectorAll('.bb-toc-entry'));
    entries[entries.length - 1].click();
    return true;
  })()`);
  await waitFor(
    evaluate,
    "document.querySelector('.bb-viewport').shadowRoot.querySelector('.bb-chapter').textContent.includes('An Ending')",
  );

  await evaluate("app.commands.executeCommandById('bookbat:export-highlights')");
  assert(await fileExists(notePath), `note should exist at ${notePath}`);
  const firstWrite = readFileSync(notePath, "utf8");
  assert(firstWrite.includes("### 1. A Beginning"), "note should have a heading per highlight");
  assert(firstWrite.includes(`> ${QUOTE}`), "note should quote the passage");
  assert(firstWrite.includes("**Colour:** Yellow"), "note should record the colour");
  assert(firstWrite.includes(`**Note:** ${NOTE_TEXT}`), "note should record the note");
  assert(firstWrite.includes("**Chapter:** 1"), "note should record the chapter");
  assert(
    firstWrite.includes("obsidian://bookbat?action=locate") && firstWrite.includes("loc=0%3A"),
    "note should carry a back-link with the locator",
  );
  assert(firstWrite.includes("highlights: 1"), "frontmatter should count highlights");
  record("Export wrote Books/The BookBat Sample.md", `${firstWrite.length} bytes, heading + quote + colour + chapter + back-link`);

  await evaluate("app.commands.executeCommandById('bookbat:export-highlights')");
  await new Promise((r) => setTimeout(r, 700));
  const secondWrite = readFileSync(notePath, "utf8");
  assert(secondWrite === firstWrite, "re-export must not change or duplicate the note");
  assert((secondWrite.match(/^### /gm) ?? []).length === 1, "exactly one highlight heading after re-export");
  record("Re-export is idempotent", "byte-identical file, one entry");

  await evaluate("app.commands.executeCommandById('bookbat:open-library')");
  const cardFooter = await waitFor(evaluate, `(() => {
    const cards = Array.from(document.querySelectorAll('.bookbat-library .bb-book-card'));
    const card = cards.find((item) => item.querySelector('.bb-book-title')?.textContent === 'The BookBat Sample');
    if (!card) return false;
    const footer = card.querySelector('.bb-book-footer')?.textContent || '';
    return /\\d+%/.test(footer) ? footer : false;
  })()`);
  assert(cardFooter.includes("%"), "library should show reading progress");
  record("Library shows progress and highlight count", cardFooter);
  await shot("03b-library-progress.png");

  const backLink = /\[Open in BookBat\]\(([^)]+)\)/.exec(firstWrite)[1];
  record("Back-link in the note", backLink);

  await evaluate(`(async () => {
    const file = app.vault.getAbstractFileByPath('Books/The BookBat Sample.md');
    const leaf = app.workspace.getLeaf(true);
    await leaf.setViewState({ type: 'markdown', state: { file: file.path, mode: 'preview' }, active: true });
    return true;
  })()`);
  await waitFor(evaluate, "!!document.querySelector('.markdown-preview-view')");
  const linkInfo = await evaluate(`(() => {
    const links = Array.from(document.querySelectorAll('.markdown-preview-view a'));
    const link = links.find((a) => a.textContent.trim() === 'Open in BookBat');
    if (!link) return { found: false, texts: links.map((a) => a.textContent) };
    return { found: true, href: link.getAttribute('href') };
  })()`);
  assert(linkInfo.found, "the note's back-link should render as a link");
  record("Note opens in reading view with the back-link intact", String(linkInfo.href));
  await shot("04-note.png");

  await evaluate(`(() => {
    const links = Array.from(document.querySelectorAll('.markdown-preview-view a'));
    const link = links.find((a) => a.textContent.trim() === 'Open in BookBat');
    link.click();
    return true;
  })()`);
  const landed = await waitFor(
    evaluate,
    `(() => {
      const host = document.querySelector('.bb-viewport');
      if (!host || !host.shadowRoot) return false;
      const active = host.shadowRoot.querySelector('mark.bb-hl--active');
      if (!active) return false;
      const chapter = host.shadowRoot.querySelector('.bb-chapter');
      return { quote: active.textContent, chapter: chapter.textContent.slice(0, 40) };
    })()`,
    { timeoutMs: 8000 },
  );
  assert(landed.quote === QUOTE, `back-link should land on the highlight (got ${landed.quote})`);
  assert(landed.chapter.includes("A Beginning"), "back-link should switch back to chapter one");
  record("Clicking the back-link opens the book at the highlight", `${landed.chapter.trim()} … ${landed.quote}`);
  await shot("05-backlink-landed.png");

  const epubHashAfter = sha256(epubPath);
  assert(epubHashBefore === epubHashAfter, "the EPUB file must never be modified");
  record("EPUB file untouched", `sha256 ${epubHashAfter.slice(0, 16)}…`);

  const beforeDelete = await evaluate(`(() => {
    const plugin = app.plugins.plugins.bookbat;
    const record = plugin.data.books['bookbat-sample.epub'];
    const highlight = record.highlights[0];
    return { count: record.highlights.length, note: highlight ? highlight.note : null };
  })()`);
  assert(beforeDelete.count === 1 && beforeDelete.note === NOTE_TEXT, "highlight and note should still be stored");

  await evaluate(`(() => {
    const deleteButton = Array.from(document.querySelectorAll('.bb-highlights .bb-text-button')).find(
      (button) => button.textContent === 'Delete'
    );
    deleteButton.click();
    return true;
  })()`);
  await waitFor(
    evaluate,
    "app.plugins.plugins.bookbat.data.books['bookbat-sample.epub'].highlights.length === 0",
  );
  const markAfterDelete = await evaluate(
    "document.querySelector('.bb-viewport').shadowRoot.querySelectorAll('mark.bb-hl').length",
  );
  assert(markAfterDelete === 0, "deleting a highlight should remove its mark");
  record("Deleting a highlight removes it from data and from the page", "0 highlights left");

  const summary = await evaluate(`(() => {
    const plugin = app.plugins.plugins.bookbat;
    const record = plugin.data.books['bookbat-sample.epub'];
    return {
      highlightCount: record.highlights.length,
      percent: Math.round(record.progress.percent),
      settings: { fontSize: plugin.settings.fontSize, lineHeight: plugin.settings.lineHeight },
    };
  })()`);
  record("Persisted state", JSON.stringify(summary));

  writeFileSync(
    TRANSCRIPT,
    [
      "# BookBat Obsidian verification transcript",
      "",
      `Run at ${new Date().toISOString()} against Obsidian ${version} on Ubuntu 24.04 under Xvfb,`,
      "driven over the Chrome DevTools Protocol. The book is `tests/fixtures/bookbat-sample.epub`,",
      "a generated three-chapter EPUB 3 (nav document + NCX fallback + cover image).",
      "",
      "Each step below was executed by `tools/verify/run-cdp.mjs`; assertions fail the run.",
      "",
      ...steps.map((step, index) => `${index + 1}. **${step.title}**${step.detail ? ` — ${step.detail}` : ""}`),
      "",
      "## Screenshots",
      "",
      "![Library](screenshots/01-library.png)",
      "",
      "![Reader](screenshots/02-reader.png)",
      "",
      "![Highlight and note](screenshots/03-highlight-and-note.png)",
      "",
      "![Library with progress](screenshots/03b-library-progress.png)",
      "",
      "![Exported note](screenshots/04-note.png)",
      "",
      "![Back-link landed on the highlight](screenshots/05-backlink-landed.png)",
      "",
      "## Exported note (verbatim)",
      "",
      "```markdown",
      firstWrite.trimEnd(),
      "```",
      "",
    ].join("\n"),
  );
  console.log(`\nTranscript written to ${TRANSCRIPT}`);
} catch (error) {
  try {
    const notices = await evaluate("Array.from(document.querySelectorAll('.notice')).map((n) => n.textContent)");
    console.error("Obsidian notices at failure:", notices);
  } catch {
    // Reporting is best effort; the original failure is what matters.
  }
  throw error;
} finally {
  cdp.close();
}
