import assert from "node:assert/strict";
import test from "node:test";
import { makeWindow } from "./dom.ts";
import {
  applyHighlights,
  clearHighlights,
  formatLocator,
  normalizeQuote,
  offsetOfPoint,
  parseLocator,
  resolveTextRange,
  textLength,
  textSlots,
} from "../src/lib/locator.ts";

function makeRoot(markup: string): { root: HTMLElement; document: Document } {
  const window = makeWindow();
  const document = window.document;
  const root = document.createElement("div") as unknown as HTMLElement;
  root.innerHTML = markup;
  return { root, document: document as unknown as Document };
}

test("formats and parses locators", () => {
  assert.equal(formatLocator(3, 120, 168), "3:120-168");
  assert.equal(formatLocator(3, 120), "3:120");
  assert.deepEqual(parseLocator("3:120-168"), { chapter: 3, start: 120, end: 168 });
  assert.deepEqual(parseLocator("3:120"), { chapter: 3, start: 120, end: null });
  assert.equal(parseLocator("nonsense"), null);
  assert.equal(parseLocator("3:200-100"), null);
});

test("normalises quotes for storage and dedupe", () => {
  assert.equal(normalizeQuote("  a\n  b\tc  "), "a b c");
});

test("maps text offsets across nested inline markup", () => {
  const { root } = makeRoot("<p>Alpha <em>beta</em> gamma.</p><p>Second para.</p>");
  assert.equal(root.textContent, "Alpha beta gamma.Second para.");
  assert.equal(textLength(root), 29);

  const em = root.querySelector("em")!;
  assert.equal(offsetOfPoint(root, em.firstChild!, 0), 6);
  assert.equal(offsetOfPoint(root, em.firstChild!, 2), 8);

  const firstP = root.querySelector("p")!;
  const secondP = root.querySelectorAll("p")[1]!;
  assert.equal(offsetOfPoint(root, firstP, 2), 10);
  assert.equal(offsetOfPoint(root, secondP.firstChild!, 0), 17);

  const resolved = resolveTextRange(root, 6, 10);
  assert.ok(resolved);
  assert.equal(resolved.startNode.textContent, "beta");
  assert.equal(resolved.startOffset, 0);
  assert.equal(resolved.endOffset, 4);
});

test("wraps a highlight without changing the text", () => {
  const { root } = makeRoot("<p>Alpha <em>beta</em> gamma.</p>");
  const before = root.textContent;
  applyHighlights(root, [{ id: "h1", start: 0, end: 5, colour: "yellow" }]);
  assert.equal(root.textContent, before);
  const marks = root.querySelectorAll("mark.bb-hl");
  assert.equal(marks.length, 1);
  assert.equal(marks[0].getAttribute("data-hl"), "h1");
  assert.equal(marks[0].textContent, "Alpha");
});

test("keeps every offset valid when several highlights are applied", () => {
  const { root } = makeRoot("<p>Alpha <em>beta</em> gamma.</p><p>Second para.</p>");
  const before = root.textContent ?? "";
  applyHighlights(root, [
    { id: "a", start: 0, end: 5, colour: "yellow" },
    { id: "b", start: 6, end: 10, colour: "green" },
    { id: "c", start: 17, end: 23, colour: "blue" },
  ]);
  assert.equal(root.textContent, before);
  assert.equal(root.querySelectorAll("mark.bb-hl").length, 3);

  for (const [id, start, end] of [
    ["a", 0, 5],
    ["b", 6, 10],
    ["c", 17, 23],
  ] as Array<[string, number, number]>) {
    const mark = root.querySelector(`mark[data-hl="${id}"]`)!;
    assert.equal(mark.textContent, before.slice(start, end));
  }

  const again = resolveTextRange(root, 6, 10);
  assert.ok(again);
  assert.equal(again.startNode.textContent, "beta");

  clearHighlights(root);
  assert.equal(root.querySelectorAll("mark").length, 0);
  assert.equal(root.textContent, before);
  assert.equal(textSlots(root).length, 4);
});

test("wraps a selection that spans block boundaries", () => {
  const { root } = makeRoot("<p>Alpha beta</p><p>Second para.</p>");
  applyHighlights(root, [{ id: "span", start: 3, end: 20, colour: "pink" }]);
  assert.equal(root.textContent, "Alpha betaSecond para.");
  const marks = root.querySelectorAll('mark[data-hl="span"]');
  assert.equal(marks.length, 2);
  assert.equal(marks[0].textContent, "ha beta");
  assert.equal(marks[1].textContent, "Second par");
});

test("rejects ranges outside the chapter", () => {
  const { root } = makeRoot("<p>Short.</p>");
  assert.equal(resolveTextRange(root, 0, 999), null);
  assert.equal(resolveTextRange(root, 5, 5), null);
});
