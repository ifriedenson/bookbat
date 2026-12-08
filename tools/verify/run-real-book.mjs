/**
 * Opens a real, full-length EPUB (Project Gutenberg's Pride and Prejudice) in the
 * running Obsidian and checks that parsing and rendering hold up outside the
 * synthetic fixture. The book is fetched separately and only lives in /tmp.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connect, waitFor } from "./lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
const SHOTS = join(REPO, "docs", "screenshots");
mkdirSync(SHOTS, { recursive: true });

const cdp = await connect(Number(process.env.BOOKBAT_CDP_PORT ?? 9222));
const { evaluate } = cdp;

try {
  await waitFor(evaluate, "typeof app !== 'undefined' && !!app.plugins.plugins.bookbat");
  await evaluate("app.plugins.plugins.bookbat.openBook('pride-and-prejudice.epub')");
  await waitFor(evaluate, "!!document.querySelector('.bb-viewport')?.shadowRoot");

  const meta = await waitFor(evaluate, `(() => {
    const title = document.querySelector('.bb-title')?.textContent;
    const meta = document.querySelector('.bb-meta')?.textContent || '';
    if (!title || !title.includes('Pride')) return false;
    const book = app.plugins.plugins.bookbat.data.books['pride-and-prejudice.epub'];
    const entries = Array.from(document.querySelectorAll('.bb-toc-entry')).map((entry) => entry.textContent);
    return { title, meta, chapterCount: book ? book.chapterCount : 0, tocCount: entries.length, entries };
  })()`, { timeoutMs: 30000 });

  const clicked = await evaluate(`(() => {
    const entries = Array.from(document.querySelectorAll('.bb-toc-entry'));
    const target = entries.find((entry) => /^Chapter I\\.?$/.test(entry.textContent.trim()));
    if (!target) return false;
    target.click();
    return target.textContent.trim();
  })()`);
  if (!clicked) throw new Error(`Could not find "Chapter I." in the book's contents: ${meta.entries.slice(0, 5).join(", ")}`);

  const body = await waitFor(evaluate, `(() => {
    const root = document.querySelector('.bb-viewport').shadowRoot;
    const chapter = root.querySelector('.bb-chapter');
    if (!chapter || chapter.textContent.length < 1000) return false;
    if (!chapter.textContent.includes('truth universally acknowledged')) return false;
    return {
      length: chapter.textContent.length,
      startsWith: chapter.textContent.trim().slice(0, 90),
      headings: Array.from(root.querySelectorAll('h1, h2, h3')).slice(0, 4).map((h) => h.textContent.trim()),
      images: root.querySelectorAll('img').length,
    };
  })()`, { timeoutMs: 40000 });

  const message = await evaluate("document.querySelector('.bb-viewport').shadowRoot.querySelector('.bb-message')?.textContent || null");
  if (message) throw new Error(`Reader showed a message: ${message}`);

  writeFileSync(join(SHOTS, "06-real-book.png"), await cdp.screenshot());

  const lines = [
    "# Real-book check",
    "",
    "A second run against a full-length public-domain book, not the generated fixture:",
    "Project Gutenberg's *Pride and Prejudice* (`pride-and-prejudice.epub`, EPUB 3).",
    "",
    `- Title in the reader: **${meta.title}**`,
    `- Metadata line: ${meta.meta}`,
    `- Spine documents parsed: ${meta.chapterCount}`,
    `- Table of contents entries: ${meta.tocCount}`,
    `- Followed the contents entry “${clicked}”`,
    `- First chapter rendered: ${body.length} characters, beginning “${body.startsWith}…”`,
    `- Headings in that chapter: ${body.headings.join(" · ") || "(none)"}`,
    `- Images in that chapter: ${body.images}`,
    "",
    "This book packs many chapters into each XHTML file (so the spine has 17 documents for 61",
    "chapters); BookBat renders the document and jumps to the anchor the contents entry names.",
    "",
    "![Pride and Prejudice in BookBat](screenshots/06-real-book.png)",
    "",
  ];
  writeFileSync(join(REPO, "docs", "real-book.md"), lines.join("\n"));
  console.log(JSON.stringify({ meta: { title: meta.title, meta: meta.meta, chapters: meta.chapterCount, toc: meta.tocCount }, clicked, body }, null, 2));
  console.log(`\nWrote ${join(REPO, "docs", "real-book.md")}`);
} finally {
  cdp.close();
}
