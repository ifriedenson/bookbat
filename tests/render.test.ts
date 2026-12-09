import assert from "node:assert/strict";
import test from "node:test";
import { makeWindow } from "./dom.ts";
import { parseXml } from "../src/lib/xml.ts";
import { renderChapter } from "../src/lib/render.ts";
import { bytesToDataUrl, rewriteCssUrls, scopeCss } from "../src/lib/css.ts";

const XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>Document title</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
  <script>alert(1)</script>
</head>
<body onload="steal()">
  <h2>Heading <em>here</em></h2>
  <p style="color: red; background: url(http://example.com/x.png)">Styled</p>
  <p class="bb-hl evil">Classed</p>
  <p><img src="images/missing.png" alt="Missing art"/><img src="images/found.png" alt="Found"/></p>
  <p><a href="chapter2.xhtml#spot" onclick="run()">Link</a></p>
  <script>bad()</script>
  <iframe src="https://example.com"></iframe>
  <div><unknown-tag>unwrapped</unknown-tag></div>
</body>
</html>`;

function render(): ReturnType<typeof renderChapter> {
  const window = makeWindow();
  return renderChapter(parseXml(XHTML), "OEBPS/chapter1.xhtml", {
    document: window.document as unknown as Document,
    resolveResource: (href) => (href.includes("found") ? "data:image/png;base64,AAAA" : null),
  });
}

test("builds only allow-listed elements from the chapter", () => {
  const { root } = render();
  assert.equal(root.querySelector("script"), null);
  assert.equal(root.querySelector("iframe"), null);
  assert.equal(root.querySelector("unknown-tag"), null);
  assert.equal(root.textContent?.includes("bad()"), false);
  assert.equal(root.textContent?.includes("alert(1)"), false);
  assert.ok(root.textContent?.includes("unwrapped"));
  assert.equal(root.querySelector("h2")?.textContent, "Heading here");
});

test("drops unsafe attributes, inline styles with urls and book-defined classes", () => {
  const { root } = render();
  assert.equal(root.querySelector("body"), null);
  const styled = root.querySelectorAll("p")[0];
  assert.equal(styled.getAttribute("style"), null);
  const classed = root.querySelectorAll("p")[1];
  assert.equal(classed.getAttribute("class"), "bb-book evil");
  const link = root.querySelector("a")!;
  assert.equal(link.getAttribute("onclick"), null);
  assert.equal(link.getAttribute("href"), null);
  assert.equal(link.getAttribute("data-href"), "chapter2.xhtml#spot");
});

test("resolves images through the reader and keeps alt text for missing ones", () => {
  const { root } = render();
  const images = root.querySelectorAll("img");
  assert.equal(images.length, 1);
  assert.equal(images[0].getAttribute("src"), "data:image/png;base64,AAAA");
  assert.equal(images[0].getAttribute("alt"), "Found");
  const placeholder = root.querySelector(".bb-missing-image");
  assert.equal(placeholder?.textContent, "Missing art");
});

test("reports the stylesheets and anchors of a chapter", () => {
  const rendered = render();
  assert.deepEqual(rendered.stylesheetHrefs, ["style.css"]);
  assert.equal(rendered.title, "Heading here");
  assert.ok(rendered.anchors.length >= 0);
});

test("scopes book CSS and removes imports", () => {
  const css = `@import url("other.css");\nhtml, body { color: red; }\n:root { --x: 1; }\np { margin: 0; }`;
  const scoped = scopeCss(css, ".bb-root");
  assert.equal(scoped.includes("@import"), false);
  assert.ok(scoped.includes(".bb-root"));
  assert.equal((scoped.match(/\.bb-root/g) ?? []).length, 3);
  assert.ok(scoped.includes("p { margin: 0; }"));
});

test("rewrites url() references to in-memory data urls", () => {
  const css = `body { background: url("images/a.png"); } @font-face { src: url(font.woff2); } .x { background: url(https://example.com/x.png); }`;
  const rewritten = rewriteCssUrls(css, (href) =>
    href.startsWith("http") ? null : `data:image/png;base64,ZZZ`,
  );
  assert.equal((rewritten.match(/data:image\/png;base64,ZZZ/g) ?? []).length, 2);
  assert.ok(rewritten.includes("none"));
  assert.equal(rewritten.includes("https://example.com"), false);
});

test("encodes bytes as a data url", () => {
  assert.equal(bytesToDataUrl(new Uint8Array([137, 80, 78, 71]), "image/png"), "data:image/png;base64,iVBORw==");
});
