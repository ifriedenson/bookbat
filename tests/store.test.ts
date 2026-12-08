import assert from "node:assert/strict";
import test from "node:test";
import {
  addHighlight,
  highlightId,
  highlightLocator,
  removeHighlight,
  sortHighlights,
  updateHighlight,
} from "../src/lib/store.ts";
import type { NewHighlight } from "../src/lib/store.ts";

const draft: NewHighlight = {
  chapter: 1,
  chapterTitle: "Chapter Two",
  start: 120,
  end: 168,
  quote: "A sentence worth keeping.",
  colour: "yellow",
};

test("creates a deterministic id from book, range and passage", () => {
  const first = highlightId("Books/a.epub", 1, 120, 168, "A sentence worth keeping.");
  const second = highlightId("Books/a.epub", 1, 120, 168, "A sentence   worth keeping.");
  assert.equal(first, second);
  assert.notEqual(first, highlightId("Books/b.epub", 1, 120, 168, "A sentence worth keeping."));
  assert.match(first, /^[0-9a-f]{8}$/);
});

test("adding the same passage twice never duplicates it", () => {
  const first = addHighlight("Books/a.epub", [], draft);
  assert.equal(first.highlights.length, 1);
  assert.ok(first.added);

  const second = addHighlight("Books/a.epub", first.highlights, { ...draft, colour: "blue" });
  assert.equal(second.highlights.length, 1);
  assert.equal(second.added, null);
  assert.equal(second.highlights[0].colour, "yellow");

  const third = addHighlight("Books/a.epub", second.highlights, {
    ...draft,
    quote: "A sentence worth keeping.",
    start: 120,
    end: 168,
  });
  assert.equal(third.highlights.length, 1);
});

test("a different passage in the same chapter is a new highlight", () => {
  const first = addHighlight("Books/a.epub", [], draft);
  const second = addHighlight("Books/a.epub", first.highlights, { ...draft, start: 200, end: 240, quote: "Another." });
  assert.equal(second.highlights.length, 2);
  assert.deepEqual(
    second.highlights.map((item) => item.start),
    [120, 200],
  );
});

test("ignores empty selections", () => {
  const result = addHighlight("Books/a.epub", [], { ...draft, quote: "   " });
  assert.equal(result.added, null);
  assert.equal(result.highlights.length, 0);
});

test("updates, removes and orders highlights", () => {
  let highlights = addHighlight("Books/a.epub", [], draft).highlights;
  highlights = addHighlight("Books/a.epub", highlights, { ...draft, chapter: 0, start: 4, end: 9, quote: "Early." }).highlights;
  highlights = updateHighlight(highlights, highlights[1].id, { note: "Remember this one." });
  assert.equal(highlights[1].note, "Remember this one.");

  const ordered = sortHighlights(highlights);
  assert.equal(ordered[0].chapter, 0);

  const removed = removeHighlight(highlights, highlights[0].id);
  assert.equal(removed.length, 1);
  assert.equal(highlightLocator(removed[0]), "1:120-168");
});
