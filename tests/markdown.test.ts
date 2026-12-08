import assert from "node:assert/strict";
import test from "node:test";
import { backLink, bookNotePath, buildNote, mergeNote, sanitizeFileName } from "../src/lib/markdown.ts";
import type { Highlight } from "../src/types.ts";
import type { NoteInput } from "../src/lib/markdown.ts";

const FIRST: Highlight = {
  id: "a1",
  chapter: 0,
  chapterTitle: "A Beginning",
  start: 10,
  end: 40,
  quote: "The lighthouse keeper counted the boats.",
  colour: "yellow",
  note: "",
  createdAt: "2026-12-01T10:00:00.000Z",
};

const SECOND: Highlight = {
  id: "b2",
  chapter: 2,
  chapterTitle: "An Ending",
  start: 4,
  end: 20,
  quote: "Every ending is a locator in disguise.",
  colour: "green",
  note: "Check the metaphor",
  createdAt: "2026-12-02T10:00:00.000Z",
};

function input(highlights: Highlight[] = [FIRST, SECOND]): NoteInput {
  return {
    bookPath: "Books/sample.epub",
    title: "The BookBat Sample",
    author: "Ada Fixture",
    publisher: "BookBat Press",
    identifier: "urn:bookbat:fixture",
    highlights,
    progressPercent: 37.5,
    chapterCount: 3,
    lastReadAt: "2026-12-02T10:00:00.000Z",
  };
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

test("writes frontmatter, a heading per highlight, quote, colour and chapter", () => {
  const note = buildNote(input());
  assert.match(note, /^---\n/);
  assert.match(note, /title: "The BookBat Sample"/);
  assert.match(note, /author: "Ada Fixture"/);
  assert.match(note, /publisher: "BookBat Press"/);
  assert.match(note, /identifier: "urn:bookbat:fixture"/);
  assert.match(note, /book: "Books\/sample.epub"/);
  assert.match(note, /progress: 38/);
  assert.match(note, /highlights: 2/);
  assert.match(note, /updated: 2026-12-02/);
  assert.match(note, /# The BookBat Sample/);
  assert.match(note, /## Highlights/);
  assert.match(note, /### 1\. A Beginning/);
  assert.match(note, /### 2\. An Ending/);
  assert.match(note, /> The lighthouse keeper counted the boats\./);
  assert.match(note, /\*\*Colour:\*\* Yellow/);
  assert.match(note, /\*\*Chapter:\*\* 1/);
  assert.match(note, /\*\*Colour:\*\* Green/);
  assert.match(note, /\*\*Note:\*\* Check the metaphor/);
  assert.equal(count(note, "**Note:**"), 1);
});

test("the back-link opens the book at the exact highlight", () => {
  const note = buildNote(input());
  const expected = backLink("Books/sample.epub", "0:10-40");
  assert.ok(note.includes(expected));
  assert.ok(note.includes("obsidian://bookbat?action=locate"));
  assert.ok(note.includes("loc=0%3A10-40"));
  assert.ok(note.includes("loc=2%3A4-20"));
});

test("exporting twice produces the same file with no duplicate entries", () => {
  const note = buildNote(input());
  const first = mergeNote("", note);
  assert.equal(first, note);
  const second = mergeNote(first, note);
  assert.equal(second, first);
  const third = mergeNote(second, note);
  assert.equal(third, second);
  assert.equal(count(third, "### "), 2);
  assert.equal(count(third, "## Highlights"), 1);
  assert.equal(count(third, "> The lighthouse keeper counted the boats."), 1);
  assert.equal(count(third, "obsidian://bookbat?action=locate"), 2);
  assert.equal(count(third, "<!-- bookbat:start -->"), 1);
});

test("keeps the reader's own prose and frontmatter around the managed block", () => {
  const existing = [
    "---",
    'title: "An older title"',
    "tags:",
    "  - reading",
    "  - epub",
    "---",
    "",
    "My own introduction to this book.",
    "",
    "## Highlights",
    "",
  ].join("\n");

  const merged = mergeNote(existing, buildNote(input()));
  assert.ok(merged.includes("My own introduction to this book."));
  assert.ok(merged.includes("  - reading"));
  assert.ok(merged.includes("  - epub"));
  assert.match(merged, /title: "The BookBat Sample"/);
  assert.equal(count(merged, "## Highlights"), 1);
  assert.equal(count(merged, "### "), 2);
  assert.equal(mergeNote(merged, buildNote(input())), merged);
});

test("a re-export after a new highlight updates the list in place", () => {
  const first = mergeNote("", buildNote(input([FIRST])));
  assert.equal(count(first, "### "), 1);

  const extra: Highlight = { ...SECOND, id: "c3", chapter: 1, chapterTitle: "The Middle Path" };
  const updated = mergeNote(first, buildNote(input([FIRST, extra])));
  assert.equal(count(updated, "### "), 2);
  assert.equal(count(updated, "> The lighthouse keeper counted the boats."), 1);
  assert.ok(updated.includes("### 2. The Middle Path"));
  assert.equal(mergeNote(updated, buildNote(input([FIRST, extra]))), updated);
});

test("handles a book with no highlights yet", () => {
  const note = mergeNote("", buildNote(input([])));
  assert.match(note, /highlights: 0/);
  assert.match(note, /_No highlights yet\._/);
  assert.equal(mergeNote(note, buildNote(input([]))), note);
});

test("sanitises note file names", () => {
  assert.equal(sanitizeFileName("A: Title?"), "A- Title-");
  assert.equal(sanitizeFileName("  ...  "), "Untitled book");
  assert.equal(bookNotePath("Books/", "Pride and Prejudice"), "Books/Pride and Prejudice.md");
  assert.equal(bookNotePath("", "Solo"), "Solo.md");
});
