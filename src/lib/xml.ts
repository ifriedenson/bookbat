/**
 * A small, dependency-free XML reader.
 *
 * EPUB container files, OPF packages, NCX and XHTML chapters are all XML. Rather
 * than pulling in a DOM implementation (or trusting an HTML parser with XHTML),
 * BookBat walks the markup itself. Everything the plugin renders is built from
 * this tree with an allow-list, so nothing from a book can inject script.
 */

export interface XmlElement {
  type: "element";
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}

export interface XmlText {
  type: "text";
  text: string;
}

export type XmlNode = XmlElement | XmlText;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  shy: "\u00ad",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  laquo: "\u00ab",
  raquo: "\u00bb",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
  deg: "\u00b0",
  middot: "\u00b7",
  bull: "\u2022",
  dagger: "\u2020",
  sect: "\u00a7",
  para: "\u00b6",
  eacute: "\u00e9",
  egrave: "\u00e8",
  agrave: "\u00e0",
  uuml: "\u00fc",
  ouml: "\u00f6",
  auml: "\u00e4",
  szlig: "\u00df",
  ccedil: "\u00e7",
  ntilde: "\u00f1",
  eur: "\u20ac",
  pound: "\u00a3",
  yen: "\u00a5",
  thinsp: "\u2009",
  ensp: "\u2002",
  emsp: "\u2003",
  zwj: "\u200d",
  zwnj: "\u200c",
};

const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

export function decodeEntities(input: string): string {
  if (input.indexOf("&") === -1) return input;
  return input.replace(/&(#[0-9]+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
    if (body.charAt(0) === "#") {
      const hex = body.charAt(1) === "x" || body.charAt(1) === "X";
      const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    const named = NAMED_ENTITIES[body];
    return named === undefined ? whole : named;
  });
}

function findTagEnd(input: string, from: number): number {
  let quote: string | null = null;
  for (let i = from; i < input.length; i += 1) {
    const ch = input.charAt(i);
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function skipDeclaration(input: string, from: number): number {
  // Skips <!DOCTYPE ...> including an internal subset in square brackets.
  let depth = 0;
  let quote: string | null = null;
  for (let i = from; i < input.length; i += 1) {
    const ch = input.charAt(i);
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth = Math.max(0, depth - 1);
    } else if (ch === ">" && depth === 0) {
      return i + 1;
    }
  }
  return input.length;
}

function parseStartTag(raw: string): { name: string; attrs: Record<string, string> } {
  let i = 0;
  while (i < raw.length && !/\s/.test(raw.charAt(i))) i += 1;
  const name = raw.slice(0, i);
  const attrs: Record<string, string> = {};
  while (i < raw.length) {
    while (i < raw.length && /\s/.test(raw.charAt(i))) i += 1;
    if (i >= raw.length) break;
    const nameStart = i;
    while (i < raw.length && !/[\s=]/.test(raw.charAt(i))) i += 1;
    const attrName = raw.slice(nameStart, i);
    while (i < raw.length && /\s/.test(raw.charAt(i))) i += 1;
    let value = "";
    if (raw.charAt(i) === "=") {
      i += 1;
      while (i < raw.length && /\s/.test(raw.charAt(i))) i += 1;
      const quote = raw.charAt(i);
      if (quote === '"' || quote === "'") {
        i += 1;
        const valueStart = i;
        while (i < raw.length && raw.charAt(i) !== quote) i += 1;
        value = raw.slice(valueStart, i);
        i += 1;
      } else {
        const valueStart = i;
        while (i < raw.length && !/\s/.test(raw.charAt(i))) i += 1;
        value = raw.slice(valueStart, i);
      }
    }
    if (attrName) attrs[attrName] = decodeEntities(value);
  }
  return { name, attrs };
}

export function parseXml(input: string): XmlElement {
  const document: XmlElement = { type: "element", name: "#document", attrs: {}, children: [] };
  const stack: XmlElement[] = [document];
  const pushText = (raw: string, decode: boolean): void => {
    if (!raw) return;
    const text = decode ? decodeEntities(raw) : raw;
    stack[stack.length - 1].children.push({ type: "text", text });
  };

  let i = 0;
  while (i < input.length) {
    const lt = input.indexOf("<", i);
    if (lt === -1) {
      pushText(input.slice(i), true);
      break;
    }
    if (lt > i) pushText(input.slice(i, lt), true);

    if (input.startsWith("<!--", lt)) {
      const end = input.indexOf("-->", lt + 4);
      i = end === -1 ? input.length : end + 3;
      continue;
    }
    if (input.startsWith("<![CDATA[", lt)) {
      const end = input.indexOf("]]>", lt + 9);
      pushText(input.slice(lt + 9, end === -1 ? input.length : end), false);
      i = end === -1 ? input.length : end + 3;
      continue;
    }
    if (input.startsWith("<?", lt)) {
      const end = input.indexOf("?>", lt + 2);
      i = end === -1 ? input.length : end + 2;
      continue;
    }
    if (input.startsWith("<!", lt)) {
      i = skipDeclaration(input, lt);
      continue;
    }

    const gt = findTagEnd(input, lt + 1);
    if (gt === -1) {
      pushText(input.slice(lt), true);
      break;
    }
    const raw = input.slice(lt + 1, gt);
    i = gt + 1;

    if (raw.startsWith("/")) {
      const name = raw.slice(1).trim().toLowerCase();
      for (let depth = stack.length - 1; depth > 0; depth -= 1) {
        if (stack[depth].name.toLowerCase() === name) {
          stack.length = depth;
          break;
        }
      }
      continue;
    }

    const selfClosing = raw.endsWith("/");
    const parsed = parseStartTag(selfClosing ? raw.slice(0, -1) : raw);
    if (!parsed.name) continue;
    const element: XmlElement = {
      type: "element",
      name: parsed.name,
      attrs: parsed.attrs,
      children: [],
    };
    stack[stack.length - 1].children.push(element);
    if (!selfClosing && !VOID_ELEMENTS.has(parsed.name.toLowerCase())) {
      stack.push(element);
    }
  }

  return document;
}

export function localName(name: string): string {
  const colon = name.indexOf(":");
  return colon === -1 ? name : name.slice(colon + 1);
}

export function childElements(element: XmlElement): XmlElement[] {
  return element.children.filter((child): child is XmlElement => child.type === "element");
}

export function findChild(element: XmlElement, name: string): XmlElement | null {
  const wanted = name.toLowerCase();
  for (const child of element.children) {
    if (child.type === "element" && localName(child.name).toLowerCase() === wanted) return child;
  }
  return null;
}

export function findChildren(element: XmlElement, name: string): XmlElement[] {
  const wanted = name.toLowerCase();
  return childElements(element).filter((child) => localName(child.name).toLowerCase() === wanted);
}

export function findAll(element: XmlElement, name: string): XmlElement[] {
  const wanted = name.toLowerCase();
  const found: XmlElement[] = [];
  const walk = (node: XmlElement): void => {
    for (const child of node.children) {
      if (child.type !== "element") continue;
      if (localName(child.name).toLowerCase() === wanted) found.push(child);
      walk(child);
    }
  };
  walk(element);
  return found;
}

export function findFirstDescendant(element: XmlElement, name: string): XmlElement | null {
  const found = findAll(element, name);
  return found.length > 0 ? found[0] : null;
}

export function getAttr(element: XmlElement, name: string): string | undefined {
  if (Object.prototype.hasOwnProperty.call(element.attrs, name)) return element.attrs[name];
  const wanted = name.toLowerCase();
  for (const key of Object.keys(element.attrs)) {
    if (key.toLowerCase() === wanted || localName(key).toLowerCase() === wanted) {
      return element.attrs[key];
    }
  }
  return undefined;
}

export function textOf(element: XmlNode): string {
  if (element.type === "text") return element.text;
  let out = "";
  for (const child of element.children) out += textOf(child);
  return out;
}

export function normalizedTextOf(element: XmlNode): string {
  return textOf(element).replace(/\s+/g, " ").trim();
}
