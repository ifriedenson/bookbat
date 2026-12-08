import assert from "node:assert/strict";
import test from "node:test";
import { EpubError, parseEpub } from "../src/lib/epub.ts";
import { buildEpub } from "./fixtures.ts";

test("reads metadata, cover and the spine in reading order", () => {
  const book = parseEpub(buildEpub());
  assert.equal(book.metadata.title, "The BookBat Sample");
  assert.equal(book.metadata.author, "Ada Fixture");
  assert.equal(book.metadata.publisher, "BookBat Press");
  assert.equal(book.metadata.identifier, "urn:bookbat:fixture");
  assert.equal(book.metadata.language, "en");
  assert.equal(book.version, "3.0");
  assert.equal(book.coverHref, "OEBPS/images/cover.svg");
  assert.deepEqual(
    book.chapters.map((chapter) => chapter.href),
    ["OEBPS/chapter1.xhtml", "OEBPS/chapter2.xhtml", "OEBPS/chapter3.xhtml"],
  );
  assert.deepEqual(
    book.chapters.map((chapter) => chapter.title),
    ["A Beginning", "The Middle Path", "An Ending"],
  );
  assert.equal(book.encrypted, false);
});

test("builds a nested table of contents from the EPUB 3 nav document", () => {
  const book = parseEpub(buildEpub());
  assert.equal(book.toc.length, 3);
  assert.equal(book.toc[0].label, "A Beginning");
  assert.equal(book.toc[0].chapter, 0);
  assert.equal(book.toc[2].label, "An Ending");
  assert.equal(book.toc[2].chapter, 2);
  assert.equal(book.toc[2].anchor, "chapter-3");
  assert.equal(book.toc[2].children.length, 1);
  assert.equal(book.toc[2].children[0].label, "Last words");
});

test("falls back to the NCX when a book has no nav document", () => {
  const book = parseEpub(buildEpub({ withNav: false }));
  assert.equal(book.toc.length, 3);
  assert.equal(book.toc[0].label, "NCX A Beginning");
  assert.equal(book.toc[0].chapter, 0);
});

test("flags real encryption but not font obfuscation", () => {
  const drm = parseEpub(buildEpub({ drm: true }));
  assert.equal(drm.encrypted, true);
  assert.deepEqual(drm.encryptionSchemes, ["http://www.w3.org/2001/04/xmlenc#aes256-cbc"]);

  const obfuscated = parseEpub(buildEpub({ obfuscatedFont: true }));
  assert.equal(obfuscated.encrypted, false);
  assert.deepEqual(obfuscated.encryptionSchemes, []);
});

test("rejects files that are not EPUBs with a clear message", () => {
  assert.throws(() => parseEpub(new Uint8Array([1, 2, 3, 4])), (error: unknown) => {
    assert.ok(error instanceof EpubError);
    assert.match((error as Error).message, /ZIP archive/);
    return true;
  });
});
