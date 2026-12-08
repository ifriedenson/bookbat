import {
  childElements,
  findAll,
  findChild,
  findChildren,
  findFirstDescendant,
  getAttr,
  localName,
  normalizedTextOf,
  parseXml,
  type XmlElement,
} from "./xml.ts";
import { findFile, readText, readZip, resolveHref, type EpubFiles } from "./zip.ts";

export class EpubError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EpubError";
  }
}

export interface EpubManifestItem {
  id: string;
  href: string;
  mediaType: string;
  properties: string[];
}

export interface EpubChapter {
  /** Index in reading order. */
  index: number;
  id: string;
  href: string;
  mediaType: string;
  linear: boolean;
  /** Label from the table of contents, when one exists. */
  title: string;
}

export interface TocEntry {
  label: string;
  href: string;
  chapter: number;
  anchor: string | null;
  children: TocEntry[];
}

export interface EpubMetadata {
  title: string;
  author: string;
  publisher: string;
  identifier: string;
  language: string;
  description: string;
}

export interface EpubBook {
  metadata: EpubMetadata;
  chapters: EpubChapter[];
  toc: TocEntry[];
  manifest: EpubManifestItem[];
  coverHref: string | null;
  opfPath: string;
  opfDir: string;
  version: string;
  encrypted: boolean;
  encryptionSchemes: string[];
  files: EpubFiles;
  lookup: Map<string, string>;
}

const FONT_OBFUSCATION = [
  "http://www.idpf.org/2008/embedding",
  "http://ns.adobe.com/pdf/enc#RC",
];

function asArray(value: string | undefined): string[] {
  return value === undefined ? [] : value.split(/\s+/).filter(Boolean);
}

function parseEncryption(xmlText: string): { encrypted: boolean; schemes: string[] } {
  const doc = parseXml(xmlText);
  const schemes: string[] = [];
  for (const data of findAll(doc, "EncryptedData")) {
    const method = findFirstDescendant(data, "EncryptionMethod");
    const algorithm = method === null ? "" : (getAttr(method, "Algorithm") ?? "");
    const known = FONT_OBFUSCATION.some((uri) => algorithm.startsWith(uri));
    if (!known) schemes.push(algorithm || "unspecified");
  }
  return { encrypted: schemes.length > 0, schemes };
}

function readMetadata(pkg: XmlElement): EpubMetadata {
  const metadata = findChild(pkg, "metadata");
  const meta: EpubMetadata = {
    title: "",
    author: "",
    publisher: "",
    identifier: "",
    language: "",
    description: "",
  };
  if (metadata === null) return meta;

  const authors: string[] = [];
  for (const element of childElements(metadata)) {
    const name = localName(element.name).toLowerCase();
    if (name === "title" && !meta.title) meta.title = normalizedTextOf(element);
    else if (name === "creator") authors.push(normalizedTextOf(element));
    else if (name === "publisher" && !meta.publisher) meta.publisher = normalizedTextOf(element);
    else if (name === "language" && !meta.language) meta.language = normalizedTextOf(element);
    else if (name === "description" && !meta.description) meta.description = normalizedTextOf(element);
    else if (name === "identifier" && !meta.identifier) meta.identifier = normalizedTextOf(element);
  }
  meta.author = authors.filter(Boolean).join(", ");
  return meta;
}

function chapterTitleFromTree(body: XmlElement): string {
  for (const tag of ["h1", "h2", "h3", "title"]) {
    const matching = findAll(body, tag)[0];
    if (matching) {
      const text = normalizedTextOf(matching);
      if (text) return text;
    }
  }
  return "";
}

function parseNav(navPath: string, navText: string, chapters: EpubChapter[]): TocEntry[] {
  const doc = parseXml(navText);
  const navs = findAll(doc, "nav");
  let chosen: XmlElement | null = null;
  for (const nav of navs) {
    const type = (getAttr(nav, "epub:type") ?? getAttr(nav, "type") ?? "").toLowerCase();
    if (type.split(/\s+/).includes("toc")) {
      chosen = nav;
      break;
    }
  }
  if (chosen === null && navs.length > 0) chosen = navs[0];
  if (chosen === null) return [];

  const build = (list: XmlElement): TocEntry[] => {
    const entries: TocEntry[] = [];
    for (const item of findChildren(list, "li")) {
      const anchor = findChild(item, "a") ?? findChild(item, "span");
      const label = anchor === null ? "" : normalizedTextOf(anchor);
      const href = anchor === null ? "" : (getAttr(anchor, "href") ?? "");
      const sublist = findChild(item, "ol") ?? findChild(item, "ul");
      const children = sublist === null ? [] : build(sublist);
      if (href) {
        const resolved = resolveHref(navPath, href);
        const index = chapters.findIndex((chapter) => chapter.href === resolved.path);
        entries.push({
          label: label || `Chapter ${index + 1}`,
          href: resolved.path + (resolved.fragment ? `#${resolved.fragment}` : ""),
          chapter: index,
          anchor: resolved.fragment,
          children,
        });
      } else if (label) {
        entries.push({ label, href: "", chapter: -1, anchor: null, children });
      }
    }
    return entries;
  };

  const top = findChild(chosen, "ol") ?? findChild(chosen, "ul");
  return top === null ? [] : build(top);
}

function parseNcx(ncxPath: string, ncxText: string, chapters: EpubChapter[]): TocEntry[] {
  const doc = parseXml(ncxText);
  const navMap = findFirstDescendant(doc, "navMap");
  if (navMap === null) return [];

  const build = (parent: XmlElement): TocEntry[] => {
    const entries: TocEntry[] = [];
    for (const point of findChildren(parent, "navPoint")) {
      const labelElement = findChild(point, "navLabel");
      const textElement = labelElement === null ? null : findChild(labelElement, "text");
      const contentElement = findChild(point, "content");
      const source = contentElement === null ? "" : (getAttr(contentElement, "src") ?? "");
      const label = textElement === null ? "" : normalizedTextOf(textElement);
      const children = build(point);
      if (source) {
        const resolved = resolveHref(ncxPath, source);
        const index = chapters.findIndex((chapter) => chapter.href === resolved.path);
        entries.push({
          label: label || `Chapter ${index + 1}`,
          href: resolved.path + (resolved.fragment ? `#${resolved.fragment}` : ""),
          chapter: index,
          anchor: resolved.fragment,
          children,
        });
      } else if (label) {
        entries.push({ label, href: "", chapter: -1, anchor: null, children });
      }
    }
    return entries;
  };

  return build(navMap);
}

function flattenToc(entries: TocEntry[]): TocEntry[] {
  const out: TocEntry[] = [];
  const walk = (list: TocEntry[]): void => {
    for (const entry of list) {
      out.push(entry);
      walk(entry.children);
    }
  };
  walk(entries);
  return out;
}

/**
 * Parse an EPUB from its bytes. Works for EPUB 2 (NCX) and EPUB 3 (nav doc).
 * Everything stays in memory; nothing is written and nothing is fetched.
 */
export function parseEpub(data: Uint8Array): EpubBook {
  let zip: ReturnType<typeof readZip>;
  try {
    zip = readZip(data);
  } catch (error) {
    throw new EpubError((error as Error).message);
  }
  const containerPath = findFile(zip.files, zip.lookup, "META-INF/container.xml");
  if (containerPath === null) {
    throw new EpubError("This file is not an EPUB: META-INF/container.xml is missing.");
  }
  const containerText = readText(zip.files, zip.lookup, containerPath);
  if (containerText === null) throw new EpubError("The EPUB container file could not be read.");

  const container = parseXml(containerText);
  const rootfile = findFirstDescendant(container, "rootfile");
  const opfPath = rootfile === null ? null : (getAttr(rootfile, "full-path") ?? null);
  if (opfPath === null) throw new EpubError("This EPUB does not declare a package document (OPF).");

  const opfText = readText(zip.files, zip.lookup, opfPath);
  if (opfText === null) throw new EpubError(`The EPUB package document (${opfPath}) is missing.`);

  const pkg = parseXml(opfText);
  const packageElement = findFirstDescendant(pkg, "package") ?? pkg;
  const opfDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const version = getAttr(packageElement, "version") ?? "2.0";

  const manifestElement = findChild(packageElement, "manifest");
  if (manifestElement === null) throw new EpubError("The EPUB package has no manifest.");

  const manifest: EpubManifestItem[] = [];
  for (const item of findChildren(manifestElement, "item")) {
    const id = getAttr(item, "id") ?? "";
    const href = getAttr(item, "href") ?? "";
    if (!id || !href) continue;
    const resolved = resolveHref(opfPath, href);
    manifest.push({
      id,
      href: resolved.path,
      mediaType: (getAttr(item, "media-type") ?? "").toLowerCase(),
      properties: asArray(getAttr(item, "properties")),
    });
  }

  const spineElement = findChild(packageElement, "spine");
  if (spineElement === null) throw new EpubError("The EPUB package has no spine, so it has no reading order.");

  const byId = new Map(manifest.map((item) => [item.id, item]));
  const chapters: EpubChapter[] = [];
  for (const itemref of findChildren(spineElement, "itemref")) {
    const idref = getAttr(itemref, "idref") ?? "";
    const item = byId.get(idref);
    if (item === undefined) continue;
    const looksLikeDocument =
      item.mediaType === "application/xhtml+xml" ||
      item.mediaType === "text/html" ||
      /\.x?html?$/i.test(item.href);
    if (!looksLikeDocument) continue;
    chapters.push({
      index: chapters.length,
      id: item.id,
      href: item.href,
      mediaType: item.mediaType,
      linear: (getAttr(itemref, "linear") ?? "yes").toLowerCase() !== "no",
      title: "",
    });
  }
  if (chapters.length === 0) throw new EpubError("The EPUB spine contains no readable chapters.");

  let coverHref: string | null = null;
  const coverItem = manifest.find((item) => item.properties.includes("cover-image"));
  if (coverItem) coverHref = coverItem.href;
  if (coverHref === null) {
    const metadataElement = findChild(packageElement, "metadata");
    if (metadataElement !== null) {
      for (const meta of findChildren(metadataElement, "meta")) {
        if ((getAttr(meta, "name") ?? "").toLowerCase() === "cover") {
          const content = getAttr(meta, "content");
          const target = content === undefined ? undefined : byId.get(content);
          if (target) coverHref = target.href;
        }
      }
    }
  }
  if (coverHref === null) {
    const candidate = manifest.find(
      (item) => item.mediaType.startsWith("image/") && /cover/i.test(item.id + " " + item.href),
    );
    if (candidate) coverHref = candidate.href;
  }

  let encrypted = false;
  let encryptionSchemes: string[] = [];
  const encryptionPath = findFile(zip.files, zip.lookup, "META-INF/encryption.xml");
  if (encryptionPath !== null) {
    const encryptionText = readText(zip.files, zip.lookup, encryptionPath);
    if (encryptionText !== null) {
      const result = parseEncryption(encryptionText);
      encrypted = result.encrypted;
      encryptionSchemes = result.schemes;
    }
  }

  const navItem = manifest.find((item) => item.properties.includes("nav"));
  const ncxId = getAttr(spineElement, "toc");
  const ncxItem =
    (ncxId === undefined ? undefined : byId.get(ncxId)) ??
    manifest.find((item) => item.mediaType === "application/x-dtbncx+xml");

  let toc: TocEntry[] = [];
  if (navItem) {
    const text = readText(zip.files, zip.lookup, navItem.href);
    if (text !== null) toc = parseNav(navItem.href, text, chapters);
  }
  if (toc.length === 0 && ncxItem) {
    const text = readText(zip.files, zip.lookup, ncxItem.href);
    if (text !== null) toc = parseNcx(ncxItem.href, text, chapters);
  }

  for (const entry of flattenToc(toc)) {
    if (entry.chapter >= 0 && !chapters[entry.chapter].title) {
      chapters[entry.chapter].title = entry.label;
    }
  }

  for (const chapter of chapters) {
    if (chapter.title) continue;
    const text = readText(zip.files, zip.lookup, chapter.href);
    if (text === null) continue;
    const tree = parseXml(text);
    const body = findFirstDescendant(tree, "body");
    if (body !== null) {
      const title = chapterTitleFromTree(body);
      if (title) chapter.title = title;
    }
  }
  for (const chapter of chapters) {
    if (!chapter.title) chapter.title = `Chapter ${chapter.index + 1}`;
  }

  return {
    metadata: readMetadata(packageElement),
    chapters,
    toc,
    manifest,
    coverHref,
    opfPath,
    opfDir,
    version,
    encrypted,
    encryptionSchemes,
    files: zip.files,
    lookup: zip.lookup,
  };
}

export function readBookFile(book: EpubBook, href: string): Uint8Array | null {
  const path = findFile(book.files, book.lookup, href);
  if (path === null) return null;
  return book.files.get(path) ?? null;
}

export function readBookText(book: EpubBook, href: string): string | null {
  return readText(book.files, book.lookup, href);
}

export function findChapter(book: EpubBook, href: string): EpubChapter | null {
  const resolved = resolveHref(book.opfPath, href);
  return book.chapters.find((chapter) => chapter.href === resolved.path) ?? null;
}
