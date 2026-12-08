import assert from "node:assert/strict";
import test from "node:test";
import { findAll, findFirstDescendant, getAttr, normalizedTextOf, parseXml, textOf } from "../src/lib/xml.ts";

const SAMPLE = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "xhtml11.dtd">
<!-- a comment with <tags> inside -->
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Tom &amp; Jerry &#8212; a story</title></head>
  <body>
    <p class="lead" data-x="a > b">Fish &lt; chips</p>
    <p>Second<br/>line</p>
    <div><span>nested</span><span><![CDATA[raw <not markup>]]></span></div>
    <img src="a.png" alt="A &quot;quoted&quot; alt"/>
  </body>
</html>`;

test("parses elements, attributes and text", () => {
  const tree = parseXml(SAMPLE);
  const body = findFirstDescendant(tree, "body");
  assert.ok(body);
  const paragraphs = findAll(tree, "p");
  assert.equal(paragraphs.length, 2);
  assert.equal(getAttr(paragraphs[0], "class"), "lead");
  assert.equal(getAttr(paragraphs[0], "data-x"), "a > b");
  assert.equal(normalizedTextOf(paragraphs[0]), "Fish < chips");
  assert.equal(normalizedTextOf(paragraphs[1]), "Secondline");
});

test("decodes entities and CDATA without decoding markup", () => {
  const tree = parseXml(SAMPLE);
  const title = findFirstDescendant(tree, "title");
  assert.ok(title);
  assert.equal(normalizedTextOf(title), "Tom & Jerry \u2014 a story");
  const cdata = findAll(tree, "span")[1];
  assert.equal(textOf(cdata), "raw <not markup>");
});

test("handles void elements, self closing tags and quoted greater-than signs", () => {
  const tree = parseXml(SAMPLE);
  const brs = findAll(tree, "br");
  assert.equal(brs.length, 1);
  const image = findAll(tree, "img")[0];
  assert.equal(getAttr(image, "alt"), 'A "quoted" alt');
});

test("ignores declarations and comments", () => {
  const tree = parseXml(SAMPLE);
  assert.equal(findAll(tree, "html").length, 1);
  assert.equal(findAll(tree, "p").length, 2);
});

test("unwraps namespace prefixes for lookups but keeps attributes addressable", () => {
  const tree = parseXml(
    `<package><metadata><dc:title>T</dc:title></metadata><spine><itemref idref="a"/></spine></package>`,
  );
  assert.equal(normalizedTextOf(findFirstDescendant(tree, "title")!), "T");
  const itemref = findFirstDescendant(tree, "itemref")!;
  assert.equal(getAttr(itemref, "idref"), "a");
});
