import {
  childElements,
  findFirstDescendant,
  getAttr,
  localName,
  normalizedTextOf,
  type XmlElement,
  type XmlNode,
} from "./xml.ts";

/**
 * Chapters are built element by element from BookBat's own XML tree into an
 * allow-list of harmless tags. Book markup is never assigned to `innerHTML`,
 * and unknown elements are unwrapped rather than trusted.
 */
const ALLOWED_TAGS = new Set([
  "a",
  "abbr",
  "address",
  "article",
  "aside",
  "b",
  "bdi",
  "bdo",
  "big",
  "blockquote",
  "br",
  "caption",
  "center",
  "cite",
  "code",
  "col",
  "colgroup",
  "dd",
  "del",
  "dfn",
  "div",
  "dl",
  "dt",
  "em",
  "figcaption",
  "figure",
  "font",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "i",
  "img",
  "ins",
  "kbd",
  "li",
  "main",
  "mark",
  "nav",
  "ol",
  "p",
  "pre",
  "q",
  "rp",
  "rt",
  "ruby",
  "s",
  "samp",
  "section",
  "small",
  "span",
  "strike",
  "strong",
  "sub",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "tt",
  "u",
  "ul",
  "var",
  "wbr",
]);

const DROPPED_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "form",
  "input",
  "button",
  "select",
  "option",
  "textarea",
  "noscript",
  "link",
  "meta",
  "base",
  "audio",
  "video",
  "canvas",
  "svg",
  "math",
  "template",
  "portal",
]);

const ALLOWED_ATTRS = new Set([
  "id",
  "class",
  "title",
  "lang",
  "dir",
  "width",
  "height",
  "colspan",
  "rowspan",
  "span",
  "alt",
  "abbr",
  "datetime",
  "start",
  "reversed",
  "value",
  "type",
]);

export interface RenderContext {
  document: Document;
  /** Maps a book-relative resource path to a displayable URL, or null if missing. */
  resolveResource: (href: string) => string | null;
}

export interface RenderedChapter {
  root: HTMLElement;
  stylesheetHrefs: string[];
  title: string;
  anchors: string[];
}

function sanitizeStyle(value: string): string | null {
  const lowered = value.toLowerCase();
  if (
    lowered.includes("url(") ||
    lowered.includes("expression") ||
    lowered.includes("javascript") ||
    lowered.includes("@import") ||
    lowered.includes("behavior") ||
    lowered.includes("position:fixed") ||
    lowered.includes("position: fixed")
  ) {
    return null;
  }
  return value;
}

function sanitizeClass(value: string): string {
  return value
    .split(/\s+/)
    .filter((token) => token && !token.startsWith("bb-"))
    .join(" ");
}

function copyAttributes(source: XmlElement, target: Element): void {
  for (const name of Object.keys(source.attrs)) {
    const lowered = name.toLowerCase();
    const value = source.attrs[name];
    if (lowered === "href") {
      target.setAttribute("data-href", value);
      target.setAttribute("role", "link");
      target.setAttribute("tabindex", "0");
      continue;
    }
    if (lowered === "src") continue;
    if (lowered === "style") {
      const safe = sanitizeStyle(value);
      if (safe !== null) target.setAttribute("style", safe);
      continue;
    }
    if (lowered === "class") {
      const safe = sanitizeClass(value);
      if (safe) target.setAttribute("class", `bb-book ${safe}`);
      continue;
    }
    if (ALLOWED_ATTRS.has(lowered)) target.setAttribute(lowered, value);
  }
  if (!target.getAttribute("class")) target.setAttribute("class", "bb-book");
}

function appendChildren(source: XmlElement | XmlNode, target: Element, ctx: RenderContext): void {
  if (source.type === "element") {
    for (const child of source.children) appendNode(child, target, ctx);
    return;
  }
  const text = source.text;
  if (!text) return;
  target.appendChild(ctx.document.createTextNode(text));
}

function appendNode(source: XmlNode, parent: Element, ctx: RenderContext): void {
  if (source.type === "text") {
    if (source.text) parent.appendChild(ctx.document.createTextNode(source.text));
    return;
  }
  const tag = localName(source.name).toLowerCase();
  if (DROPPED_TAGS.has(tag)) return;
  if (!ALLOWED_TAGS.has(tag)) {
    appendChildren(source, parent, ctx);
    return;
  }

  if (tag === "img") {
    const href = getAttr(source, "src") ?? "";
    const url = href ? ctx.resolveResource(href) : null;
    if (url === null) {
      const alt = getAttr(source, "alt")?.trim();
      if (alt) {
        const placeholder = ctx.document.createEl("span");
        placeholder.className = "bb-missing-image";
        placeholder.textContent = alt;
        parent.appendChild(placeholder);
      }
      return;
    }
    const image = ctx.document.createEl("img");
    image.className = "bb-image";
    image.setAttribute("src", url);
    const alt = getAttr(source, "alt");
    if (alt !== undefined) image.setAttribute("alt", alt);
    image.setAttribute("loading", "lazy");
    parent.appendChild(image);
    return;
  }

  const element = ctx.document.createEl(tag as keyof HTMLElementTagNameMap);
  copyAttributes(source, element);
  if (tag === "a") element.classList.add("bb-link");
  if (tag === "blockquote") element.classList.add("bb-quote");
  parent.appendChild(element);
  appendChildren(source, element, ctx);
}

export function renderChapter(tree: XmlElement, chapterHref: string, ctx: RenderContext): RenderedChapter {
  const head = findFirstDescendant(tree, "head");
  const stylesheetHrefs: string[] = [];
  let headTitle = "";
  if (head !== null) {
    for (const child of childElements(head)) {
      const tag = localName(child.name).toLowerCase();
      if (tag === "link") {
        const rel = (getAttr(child, "rel") ?? "").toLowerCase();
        const href = getAttr(child, "href");
        if (href && rel.split(/\s+/).includes("stylesheet")) stylesheetHrefs.push(href);
      } else if (tag === "title") {
        headTitle = normalizedTextOf(child);
      }
    }
  }

  const body = findFirstDescendant(tree, "body") ?? tree;
  const root = ctx.document.createEl("div");
  root.className = "bb-chapter";
  root.setAttribute("data-src", chapterHref);
  appendChildren(body, root, ctx);

  const anchors: string[] = [];
  for (const element of Array.from(root.querySelectorAll("[id]"))) {
    const id = element.getAttribute("id");
    if (id) anchors.push(id);
  }

  let title = "";
  for (const tag of ["h1", "h2", "h3"]) {
    const heading = root.querySelector(tag);
    if (heading) {
      title = normalizedTextOf({
        type: "element",
        name: tag,
        attrs: {},
        children: [{ type: "text", text: heading.textContent ?? "" }],
      });
      if (title) break;
    }
  }
  if (!title) title = headTitle;

  return { root, stylesheetHrefs, title, anchors };
}
