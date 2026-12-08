import { ItemView, Notice, setIcon, type WorkspaceLeaf } from "obsidian";
import type BookBatPlugin from "../main.ts";
import type { EpubBook } from "../lib/epub.ts";
import { readBookFile, readBookText } from "../lib/epub.ts";
import { parseXml } from "../lib/xml.ts";
import { renderChapter } from "../lib/render.ts";
import { resolveHref } from "../lib/zip.ts";
import { bytesToDataUrl, mimeForPath, rewriteCssUrls, scopeCss } from "../lib/css.ts";
import {
  applyHighlights,
  normalizeQuote,
  offsetOfPoint,
  parseLocator,
  resolveTextRange,
  type ParsedLocator,
} from "../lib/locator.ts";
import { sortHighlights } from "../lib/store.ts";
import { HIGHLIGHT_COLOURS, type HighlightColour } from "../types.ts";

export const VIEW_TYPE_READER = "bookbat-reader";

interface SelectionDraft {
  start: number;
  end: number;
  quote: string;
}

interface ShadowParts {
  style: HTMLStyleElement;
  root: HTMLElement;
  scroll: HTMLElement;
  columns: HTMLElement;
  palette: HTMLElement;
}

export class ReaderView extends ItemView {
  plugin: BookBatPlugin;
  bookPath = "";
  private book: EpubBook | null = null;
  private chapterIndex = 0;
  private parts: ShadowParts | null = null;
  private chapterRoot: HTMLElement | null = null;
  private pendingSelection: SelectionDraft | null = null;
  private resourceCache = new Map<string, string>();
  private titleEl: HTMLElement | null = null;
  private metaEl: HTMLElement | null = null;
  private tocPane: HTMLElement | null = null;
  private highlightsPane: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private progressTimer: number | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: BookBatPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE_READER;
  }

  getDisplayText(): string {
    return this.bookPath ? this.bookPath.split("/").pop()?.replace(/\.epub$/i, "") ?? "BookBat" : "BookBat";
  }

  getIcon(): string {
    return "book-open";
  }

  getState(): Record<string, unknown> {
    return { path: this.bookPath, chapter: this.chapterIndex };
  }

  async setState(state: Record<string, unknown>, result: { history: boolean }): Promise<void> {
    await super.setState(state, result);
    const path = typeof state.path === "string" ? state.path : "";
    if (path) {
      const parsed = typeof state.chapter === "number" ? { chapter: state.chapter } : null;
      await this.showBook(path, parsed);
    }
  }

  async onOpen(): Promise<void> {
    this.buildShell();
    this.registerDomEvent(this.contentEl, "keydown", (event) => this.onKeyDown(event));
    this.contentEl.tabIndex = 0;
  }

  async onClose(): Promise<void> {
    this.saveProgress();
  }

  private buildShell(): void {
    if (this.parts) return;
    const root = this.contentEl;
    root.empty();
    root.addClass("bookbat-reader-view");

    const toolbar = root.createDiv("bb-toolbar");
    const heading = toolbar.createDiv("bb-heading");
    this.titleEl = heading.createDiv("bb-title");
    this.titleEl.setText("BookBat");
    this.metaEl = heading.createDiv("bb-meta");

    const actions = toolbar.createDiv("bb-actions");
    this.addIconButton(actions, "library", "Open library", () => void this.plugin.openLibrary());
    this.addIconButton(actions, "list", "Table of contents", () => this.togglePane("toc"));
    this.addIconButton(actions, "highlighter", "Highlights", () => this.togglePane("highlights"));
    this.addIconButton(actions, "columns", "Toggle paged or scrolling", () => void this.toggleLayout());
    this.addIconButton(actions, "minus", "Smaller text", () => void this.changeFontSize(-1));
    this.addIconButton(actions, "plus", "Larger text", () => void this.changeFontSize(1));
    this.addIconButton(actions, "download", "Export highlights to a note", () => void this.exportCurrent());

    const main = root.createDiv("bb-main");
    this.tocPane = main.createDiv("bb-sidebar bb-toc is-hidden");
    const stage = main.createDiv("bb-stage");
    const viewport = stage.createDiv("bb-viewport");
    this.highlightsPane = main.createDiv("bb-sidebar bb-highlights is-hidden");
    this.statusEl = stage.createDiv("bb-status");

    const shadow = viewport.attachShadow({ mode: "open" });
    const style = shadow.ownerDocument.createElement("style");
    shadow.appendChild(style);
    const contentRoot = shadow.ownerDocument.createElement("div");
    contentRoot.className = "bb-root";
    contentRoot.setAttribute("data-layout", this.plugin.settings.layout);
    contentRoot.setAttribute("data-theme", this.plugin.settings.theme);
    shadow.appendChild(contentRoot);

    const scroll = shadow.ownerDocument.createElement("div");
    scroll.className = "bb-scroll";
    contentRoot.appendChild(scroll);
    const columns = shadow.ownerDocument.createElement("div");
    columns.className = "bb-columns";
    scroll.appendChild(columns);

    const palette = shadow.ownerDocument.createElement("div");
    palette.className = "bb-palette";
    contentRoot.appendChild(palette);
    HIGHLIGHT_COLOURS.forEach((colour) => {
      const swatch = shadow.ownerDocument.createElement("button");
      swatch.className = `bb-swatch bb-swatch--${colour}`;
      swatch.setAttribute("type", "button");
      swatch.setAttribute("aria-label", `Highlight in ${colour}`);
      swatch.addEventListener("mousedown", (event) => event.preventDefault());
      swatch.addEventListener("click", () => void this.createHighlight(colour));
      palette.appendChild(swatch);
    });

    this.parts = { style, root: contentRoot, scroll, columns, palette };

    scroll.addEventListener("scroll", () => this.scheduleProgress());
    scroll.addEventListener("mouseup", () => window.setTimeout(() => this.captureSelection(), 0));
    shadow.addEventListener("mouseup", () => window.setTimeout(() => this.captureSelection(), 0));
    shadow.addEventListener("keyup", (event) => {
      if ((event as KeyboardEvent).shiftKey) window.setTimeout(() => this.captureSelection(), 0);
    });
    contentRoot.addEventListener("click", (event) => this.onContentClick(event));
    contentRoot.addEventListener("mousedown", () => this.hidePalette());

    this.renderHighlightsPane();
  }

  private addIconButton(parent: HTMLElement, icon: string, label: string, action: () => void): HTMLElement {
    const button = parent.createEl("button", { cls: "bb-icon-button", attr: { "aria-label": label, title: label } });
    setIcon(button, icon);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      action();
    });
    return button;
  }

  async showBook(path: string, target?: { chapter: number } | ParsedLocator | null): Promise<void> {
    this.buildShell();
    this.bookPath = path;
    this.parts?.root.setAttribute("data-layout", this.plugin.settings.layout);
    this.parts?.root.setAttribute("data-theme", this.plugin.settings.theme);
    let book: EpubBook;
    try {
      book = await this.plugin.loadEpub(path);
    } catch (error) {
      this.showMessage("This book could not be opened", (error as Error).message);
      return;
    }
    this.book = book;
    this.resourceCache.clear();
    this.plugin.ensureRecord(path, book);
    this.updateHeading();

    if (book.encrypted) {
      this.showMessage(
        "This EPUB is encrypted",
        `BookBat cannot open DRM-protected books, and will not try to remove the protection. (Scheme: ${book.encryptionSchemes.join(", ") || "unspecified"})`,
      );
      this.renderToc();
      return;
    }

    this.renderToc();
    const record = this.plugin.getRecord(path);
    const requested = target ?? null;
    let chapter = record.progress.chapter;
    let locator: ParsedLocator | null = null;
    if (requested !== null) {
      chapter = requested.chapter;
      if ("start" in requested) {
        const exact = requested as ParsedLocator;
        locator = { chapter: exact.chapter, start: exact.start, end: exact.end ?? null };
      }
    }
    if (!Number.isFinite(chapter) || chapter < 0) chapter = 0;
    await this.renderChapter(Math.min(chapter, book.chapters.length - 1), locator);
    this.renderHighlightsPane();
    this.contentEl.focus();
  }

  async applySettings(): Promise<void> {
    if (!this.parts) return;
    this.parts.root.setAttribute("data-layout", this.plugin.settings.layout);
    this.parts.root.setAttribute("data-theme", this.plugin.settings.theme);
    const ratio = this.scrollRatio();
    await this.renderChapter(this.chapterIndex, null, ratio);
  }

  private updateHeading(): void {
    if (!this.book || !this.titleEl || !this.metaEl) return;
    const record = this.plugin.getRecord(this.bookPath);
    this.titleEl.setText(record.title || this.book.metadata.title || "BookBat");
    const meta: string[] = [];
    if (record.author) meta.push(record.author);
    if (this.book.chapters.length > 0) {
      meta.push(`Chapter ${this.chapterIndex + 1} of ${this.book.chapters.length}`);
    }
    if (record.progress.percent > 0) meta.push(`${Math.round(record.progress.percent)}% read`);
    this.metaEl.setText(meta.join(" · "));
  }

  private showMessage(title: string, body: string): void {
    if (!this.parts) return;
    const doc = this.parts.columns.ownerDocument;
    this.parts.columns.replaceChildren();
    const wrapper = doc.createElement("div");
    wrapper.className = "bb-message";
    const heading = doc.createElement("h2");
    heading.textContent = title;
    const text = doc.createElement("p");
    text.textContent = body;
    wrapper.appendChild(heading);
    wrapper.appendChild(text);
    this.parts.columns.appendChild(wrapper);
    this.parts.style.textContent = this.readerCss();
  }

  private async renderChapter(
    index: number,
    target: ParsedLocator | null,
    restoreRatio?: number,
  ): Promise<void> {
    if (!this.book || !this.parts) return;
    if (this.book.chapters.length === 0) {
      this.showMessage("This book has no chapters", "The EPUB spine did not contain any readable documents.");
      return;
    }
    const chapter = this.book.chapters[Math.max(0, Math.min(index, this.book.chapters.length - 1))];
    this.chapterIndex = chapter.index;
    const xmlText = readBookText(this.book, chapter.href);
    if (xmlText === null) {
      this.showMessage("Chapter missing", `The EPUB does not contain ${chapter.href}.`);
      return;
    }

    const tree = parseXml(xmlText);
    const rendered = renderChapter(tree, chapter.href, {
      document: this.parts.columns.ownerDocument,
      resolveResource: (href) => this.resourceUrl(chapter.href, href),
    });
    this.chapterRoot = rendered.root;
    this.parts.columns.replaceChildren(rendered.root);
    this.parts.style.textContent = this.composeCss(rendered.stylesheetHrefs, chapter.href);
    this.hidePalette();
    this.statusEl?.setText("");
    this.applyChapterHighlights();
    this.updateHeading();
    this.markTocActive();

    const ratio = restoreRatio ?? (target === null ? this.plugin.getRecord(this.bookPath).progress.withinChapter : null);
    await this.afterLayout();

    if (target !== null) {
      this.scrollToLocator(target);
      if (target.end !== null) {
        const match = this.plugin
          .getRecord(this.bookPath)
          .highlights.find(
            (highlight) =>
              highlight.chapter === target.chapter && highlight.start === target.start && highlight.end === target.end,
          );
        if (match) this.flashHighlight(match.id);
      }
    } else if (ratio !== null && ratio > 0) {
      this.scrollToRatio(ratio);
    }
    this.renderHighlightsPane();
    // Remember the chapter as soon as it is shown, not only after scrolling.
    this.scheduleProgress();
  }

  private async afterLayout(): Promise<void> {
    await new Promise<void>((resolve) => {
      const view = this.containerEl.ownerDocument.defaultView;
      if (view && typeof view.requestAnimationFrame === "function") {
        view.requestAnimationFrame(() => view.requestAnimationFrame(() => resolve()));
      } else {
        setTimeout(resolve, 0);
      }
    });
  }

  private composeCss(stylesheetHrefs: string[], chapterHref: string): string {
    const parts: string[] = [];
    for (const href of stylesheetHrefs) {
      const resolved = resolveHref(chapterHref, href).path;
      const text = this.book ? readBookText(this.book, resolved) : null;
      if (text === null) continue;
      const scoped = scopeCss(text, ".bb-root");
      parts.push(rewriteCssUrls(scoped, (target) => this.resourceUrl(resolved, target)));
    }
    parts.push(this.readerCss());
    return parts.join("\n\n");
  }

  private readerCss(): string {
    const settings = this.plugin.settings;
    return `
:host { display: block; height: 100%; }
.bb-root {
  --bb-fs: ${settings.fontSize}px;
  --bb-lh: ${settings.lineHeight};
  --bb-measure: ${settings.measure}ch;
  --bb-cols: ${settings.columns};
  position: relative;
  height: 100%;
  overflow: hidden;
  font-family: var(--font-text, Georgia, "Iowan Old Style", serif);
  font-size: var(--bb-fs);
  line-height: var(--bb-lh);
  background: var(--bb-bg);
  color: var(--bb-fg);
}
.bb-root[data-theme="vault"] {
  --bb-bg: var(--background-primary);
  --bb-fg: var(--text-normal);
  --bb-muted: var(--text-muted);
  --bb-link: var(--text-accent);
  --bb-surface: var(--background-secondary);
  --bb-border: var(--background-modifier-border);
  --bb-accent: var(--interactive-accent);
}
.bb-root[data-theme="light"] {
  --bb-bg: #fbfaf7; --bb-fg: #1c1c1e; --bb-muted: #6b6b70; --bb-link: #1f5c99;
  --bb-surface: #ffffff; --bb-border: #dedbd3; --bb-accent: #b07d1a;
}
.bb-root[data-theme="sepia"] {
  --bb-bg: #f4ecd8; --bb-fg: #4a3b2c; --bb-muted: #8a7660; --bb-link: #8c4b1f;
  --bb-surface: #efe4cb; --bb-border: #d9cbb0; --bb-accent: #a25d24;
}
.bb-root[data-theme="dark"] {
  --bb-bg: #17191d; --bb-fg: #e4e4e7; --bb-muted: #9a9aa2; --bb-link: #7aa7e0;
  --bb-surface: #23262c; --bb-border: #343841; --bb-accent: #d5a63a;
}
.bb-scroll { position: absolute; inset: 0; }
.bb-root[data-layout="paged"] .bb-scroll { overflow-x: auto; overflow-y: hidden; }
.bb-root[data-layout="scroll"] .bb-scroll { overflow-y: auto; overflow-x: hidden; }
.bb-root[data-layout="paged"] .bb-columns {
  height: 100%;
  box-sizing: border-box;
  column-count: var(--bb-cols);
  column-gap: 56px;
  column-fill: auto;
  padding: 28px 24px 40px;
}
.bb-root[data-layout="scroll"] .bb-columns {
  box-sizing: border-box;
  padding: 32px 24px 96px;
}
.bb-columns { scrollbar-width: none; }
.bb-columns::-webkit-scrollbar { display: none; }
.bb-scroll::-webkit-scrollbar { height: 0; width: 0; }
.bb-chapter { overflow-wrap: break-word; }
.bb-root[data-layout="scroll"] .bb-chapter { max-width: var(--bb-measure); margin: 0 auto; }
.bb-chapter p { margin: 0 0 0.9em; }
.bb-chapter h1, .bb-chapter h2, .bb-chapter h3 { line-height: 1.25; margin: 1.4em 0 0.6em; }
.bb-chapter img, .bb-chapter svg { max-width: 100%; height: auto; }
.bb-chapter img.bb-image { display: block; margin: 1em auto; }
.bb-chapter blockquote { margin: 1em 1.4em; font-style: italic; color: var(--bb-muted); }
.bb-chapter table { border-collapse: collapse; margin: 1em 0; }
.bb-chapter td, .bb-chapter th { border: 1px solid var(--bb-border); padding: 0.3em 0.6em; }
.bb-chapter a, .bb-chapter .bb-link { color: var(--bb-link); text-decoration: underline; cursor: pointer; }
.bb-chapter hr { border: none; border-top: 1px solid var(--bb-border); margin: 1.6em 0; }
.bb-chapter pre { overflow-x: auto; padding: 0.6em; background: var(--bb-surface); }
.bb-missing-image { color: var(--bb-muted); font-style: italic; }
mark.bb-hl { color: inherit; background: rgba(255, 214, 64, 0.38); border-radius: 2px; padding: 0 1px; }
mark.bb-hl--yellow { background: rgba(255, 214, 64, 0.42); }
mark.bb-hl--green { background: rgba(96, 200, 120, 0.38); }
mark.bb-hl--blue { background: rgba(96, 160, 235, 0.38); }
mark.bb-hl--pink { background: rgba(240, 130, 190, 0.38); }
mark.bb-hl--orange { background: rgba(245, 155, 70, 0.42); }
mark.bb-hl--active { outline: 2px solid var(--bb-accent); outline-offset: 1px; }
.bb-palette {
  display: none;
  position: absolute;
  left: var(--bb-palette-x, 0px);
  top: var(--bb-palette-y, 0px);
  gap: 6px;
  padding: 6px;
  border-radius: 8px;
  background: var(--bb-surface);
  border: 1px solid var(--bb-border);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
  z-index: 20;
}
.bb-palette.is-visible { display: flex; }
.bb-swatch {
  width: 22px; height: 22px; border-radius: 50%; border: 1px solid rgba(0,0,0,0.18);
  padding: 0; cursor: pointer; box-shadow: none;
}
.bb-swatch--yellow { background: #ffd640; }
.bb-swatch--green { background: #60c878; }
.bb-swatch--blue { background: #60a0eb; }
.bb-swatch--pink { background: #f082be; }
.bb-swatch--orange { background: #f59b46; }
.bb-message { max-width: 34em; margin: 12vh auto; padding: 0 24px; color: var(--bb-fg); }
.bb-message h2 { margin-bottom: 0.5em; }
.bb-message p { color: var(--bb-muted); line-height: 1.6; }
`;
  }

  private resourceUrl(baseHref: string, href: string): string | null {
    if (!this.book) return null;
    if (href.startsWith("data:")) return href;
    const resolved = resolveHref(baseHref, href);
    const cached = this.resourceCache.get(resolved.path);
    if (cached !== undefined) return cached;
    const bytes = readBookFile(this.book, resolved.path);
    if (bytes === null) return null;
    const url = bytesToDataUrl(bytes, mimeForPath(resolved.path));
    this.resourceCache.set(resolved.path, url);
    return url;
  }

  private applyChapterHighlights(): void {
    if (!this.chapterRoot) return;
    const record = this.plugin.getRecord(this.bookPath);
    const spans = record.highlights
      .filter((highlight) => highlight.chapter === this.chapterIndex)
      .map((highlight) => ({
        id: highlight.id,
        start: highlight.start,
        end: highlight.end,
        colour: highlight.colour,
      }));
    if (spans.length > 0) applyHighlights(this.chapterRoot, spans);
  }

  private captureSelection(): void {
    if (!this.parts || !this.chapterRoot) return;
    const selection = this.shadowSelection();
    if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
      this.hidePalette();
      return;
    }
    const range = selection.getRangeAt(0);
    const root = this.chapterRoot;
    const startNode = range.startContainer;
    const endNode = range.endContainer;
    if (!root.contains(startNode) || !root.contains(endNode)) {
      this.hidePalette();
      return;
    }
    const start = offsetOfPoint(root, startNode, range.startOffset);
    const end = offsetOfPoint(root, endNode, range.endOffset);
    const quote = normalizeQuote(range.toString());
    if (!quote || end <= start) {
      this.hidePalette();
      return;
    }
    this.pendingSelection = { start, end, quote };
    this.showPalette(range.getBoundingClientRect());
  }

  private shadowSelection(): Selection | null {
    // Chromium keeps a range made inside a shadow tree on the document's
    // selection; `ShadowRoot.getSelection()` reports no ranges for it.
    return this.contentEl.ownerDocument.getSelection();
  }

  private showPalette(rect: DOMRect): void {
    if (!this.parts) return;
    const rootRect = this.parts.root.getBoundingClientRect();
    const palette = this.parts.palette;
    const width = 150;
    const x = Math.max(6, Math.min(rect.left + rect.width / 2 - rootRect.left - width / 2, rootRect.width - width - 6));
    const y = Math.max(6, rect.top - rootRect.top - 46);
    this.parts.root.style.setProperty("--bb-palette-x", `${Math.round(x)}px`);
    this.parts.root.style.setProperty("--bb-palette-y", `${Math.round(y)}px`);
    palette.classList.add("is-visible");
  }

  private hidePalette(): void {
    this.parts?.palette.classList.remove("is-visible");
    this.pendingSelection = null;
  }

  private async createHighlight(colour: HighlightColour): Promise<void> {
    const draft = this.pendingSelection;
    if (!draft || !this.book) return;
    const chapter = this.book.chapters[this.chapterIndex];
    const added = await this.plugin.addHighlight(this.bookPath, {
      chapter: this.chapterIndex,
      chapterTitle: chapter.title,
      start: draft.start,
      end: draft.end,
      quote: draft.quote,
      colour,
    });
    this.hidePalette();
    this.shadowSelection()?.removeAllRanges();
    if (added === null) {
      new Notice("That passage is already highlighted.");
      return;
    }
    if (this.chapterRoot) {
      applyHighlights(this.chapterRoot, [
        { id: added.id, start: added.start, end: added.end, colour: added.colour },
      ]);
    }
    this.renderHighlightsPane();
    this.flashHighlight(added.id);
  }

  private onContentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (target === null) return;
    const link = target.closest("[data-href]") as HTMLElement | null;
    if (link === null) return;
    event.preventDefault();
    const href = link.getAttribute("data-href");
    if (!href || !this.book) return;
    if (/^https?:/i.test(href) || /^mailto:/i.test(href)) {
      const view = this.containerEl.ownerDocument.defaultView;
      view?.open(href, "_blank");
      return;
    }
    const resolved = resolveHref(this.book.chapters[this.chapterIndex].href, href);
    if (resolved.path === this.book.chapters[this.chapterIndex].href) {
      this.jumpToAnchor(resolved.fragment);
      return;
    }
    const chapter = this.book.chapters.find((candidate) => candidate.href === resolved.path);
    if (chapter === undefined) {
      new Notice("That link points outside the book.");
      return;
    }
    void this.renderChapter(chapter.index, null, 0).then(() => {
      if (resolved.fragment) this.jumpToAnchor(resolved.fragment);
    });
  }

  private jumpToAnchor(anchor: string | null): void {
    if (!anchor || !this.chapterRoot) return;
    const target = this.chapterRoot.querySelector(`[id="${CSS.escape(anchor)}"]`) as HTMLElement | null;
    if (target === null) return;
    const hostRect = this.parts?.root.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    if (!hostRect || !this.parts) return;
    if (this.plugin.settings.layout === "paged") {
      this.parts.scroll.scrollLeft += rect.left - hostRect.left;
    } else {
      this.parts.scroll.scrollTop += rect.top - hostRect.top - 24;
    }
  }

  private scrollToLocator(target: ParsedLocator): void {
    if (!this.chapterRoot || !this.parts) return;
    const end = target.end ?? Math.min(target.start + 1, Math.max(target.start + 1, 1));
    const resolved = resolveTextRange(this.chapterRoot, target.start, Math.max(end, target.start + 1));
    if (resolved === null) return;
    const doc = this.parts.root.ownerDocument;
    const range = doc.createRange();
    try {
      range.setStart(resolved.startNode, resolved.startOffset);
      range.setEnd(resolved.endNode, resolved.endOffset);
    } catch {
      return;
    }
    const rect = range.getBoundingClientRect();
    const hostRect = this.parts.root.getBoundingClientRect();
    if (this.plugin.settings.layout === "paged") {
      this.parts.scroll.scrollLeft += rect.left - hostRect.left - 24;
    } else {
      this.parts.scroll.scrollTop += rect.top - hostRect.top - 48;
    }
  }

  private flashHighlight(id: string): void {
    if (!this.chapterRoot) return;
    const mark = this.chapterRoot.querySelector(`mark[data-hl="${id}"]`) as HTMLElement | null;
    if (mark === null) return;
    mark.classList.add("bb-hl--active");
    const hostRect = this.parts?.root.getBoundingClientRect();
    const rect = mark.getBoundingClientRect();
    if (hostRect && this.parts) {
      if (this.plugin.settings.layout === "paged") {
        this.parts.scroll.scrollLeft += rect.left - hostRect.left - 80;
      } else {
        this.parts.scroll.scrollTop += rect.top - hostRect.top - hostRect.height / 3;
      }
    }
    mark.scrollIntoView({ block: "center", inline: "nearest" });
    window.setTimeout(() => mark.classList.remove("bb-hl--active"), 2400);
  }

  private scrollRatio(): number {
    if (!this.parts) return 0;
    const { scroll } = this.parts;
    if (this.plugin.settings.layout === "paged") {
      const max = scroll.scrollWidth - scroll.clientWidth;
      return max > 0 ? scroll.scrollLeft / max : 0;
    }
    const max = scroll.scrollHeight - scroll.clientHeight;
    return max > 0 ? scroll.scrollTop / max : 0;
  }

  private scrollToRatio(ratio: number): void {
    if (!this.parts) return;
    const { scroll } = this.parts;
    if (this.plugin.settings.layout === "paged") {
      const max = scroll.scrollWidth - scroll.clientWidth;
      scroll.scrollLeft = Math.max(0, max * Math.max(0, Math.min(1, ratio)));
    } else {
      const max = scroll.scrollHeight - scroll.clientHeight;
      scroll.scrollTop = Math.max(0, max * Math.max(0, Math.min(1, ratio)));
    }
  }

  private scheduleProgress(): void {
    if (this.progressTimer !== null) window.clearTimeout(this.progressTimer);
    this.progressTimer = window.setTimeout(() => {
      this.progressTimer = null;
      void this.saveProgress();
    }, 350);
  }

  private async saveProgress(): Promise<void> {
    if (!this.bookPath || !this.book) return;
    const total = this.book.chapters.length;
    if (total === 0) return;
    const within = this.scrollRatio();
    const percent = Math.min(100, ((this.chapterIndex + within) / total) * 100);
    await this.plugin.updateProgress(this.bookPath, {
      chapter: this.chapterIndex,
      withinChapter: within,
      percent,
    });
  }

  private async changeFontSize(delta: number): Promise<void> {
    const next = Math.max(12, Math.min(32, this.plugin.settings.fontSize + delta));
    if (next === this.plugin.settings.fontSize) return;
    this.plugin.settings.fontSize = next;
    await this.plugin.saveSettings();
    await this.applySettings();
  }

  private async toggleLayout(): Promise<void> {
    this.plugin.settings.layout = this.plugin.settings.layout === "paged" ? "scroll" : "paged";
    await this.plugin.saveSettings();
    await this.applySettings();
    new Notice(this.plugin.settings.layout === "paged" ? "Paged layout" : "Scrolling layout");
  }

  private togglePane(which: "toc" | "highlights"): void {
    const pane = which === "toc" ? this.tocPane : this.highlightsPane;
    if (pane === null) return;
    const visible = !pane.hasClass("is-hidden");
    pane.toggleClass("is-hidden", visible);
    if (!visible && which === "highlights") this.renderHighlightsPane();
  }

  private async exportCurrent(): Promise<void> {
    if (!this.bookPath) return;
    try {
      const target = await this.plugin.exportBook(this.bookPath);
      new Notice(`Highlights exported to ${target}`);
    } catch (error) {
      new Notice(`BookBat could not export: ${(error as Error).message}`);
    }
  }

  private onKeyDown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    const paged = this.plugin.settings.layout === "paged";
    switch (event.key) {
      case "ArrowRight":
      case "PageDown":
      case " ":
        if (!paged) break;
        event.preventDefault();
        this.turnPage(1);
        break;
      case "ArrowLeft":
      case "PageUp":
        if (!paged) break;
        event.preventDefault();
        this.turnPage(-1);
        break;
      case "ArrowDown":
        event.preventDefault();
        this.scrollBy(this.parts?.scroll.clientHeight ?? 200);
        break;
      case "ArrowUp":
        event.preventDefault();
        this.scrollBy(-(this.parts?.scroll.clientHeight ?? 200));
        break;
      case "Escape":
        this.hidePalette();
        break;
      default:
        break;
    }
  }

  private scrollBy(delta: number): void {
    if (!this.parts) return;
    if (this.plugin.settings.layout === "paged") {
      this.parts.scroll.scrollLeft += delta;
    } else {
      this.parts.scroll.scrollTop += delta;
    }
  }

  private turnPage(direction: 1 | -1): void {
    if (!this.parts || !this.book) return;
    const { scroll } = this.parts;
    const max = scroll.scrollWidth - scroll.clientWidth;
    if (direction > 0 && scroll.scrollLeft >= max - 4) {
      if (this.chapterIndex < this.book.chapters.length - 1) {
        void this.renderChapter(this.chapterIndex + 1, null, 0);
      }
      return;
    }
    if (direction < 0 && scroll.scrollLeft <= 4) {
      if (this.chapterIndex > 0) {
        void this.renderChapter(this.chapterIndex - 1, null, 1);
      }
      return;
    }
    scroll.scrollLeft = Math.max(0, Math.min(max, scroll.scrollLeft + direction * scroll.clientWidth));
  }

  private renderToc(): void {
    if (!this.tocPane || !this.book) return;
    const pane = this.tocPane;
    pane.empty();
    pane.createEl("h4", { text: "Contents" });
    const list = pane.createDiv("bb-toc-list");
    const entries = this.book.toc.length > 0 ? this.book.toc : [];
    if (entries.length === 0) {
      for (const chapter of this.book.chapters) {
        const button = list.createEl("button", { cls: "bb-toc-entry", text: chapter.title });
        button.dataset.depth = "0";
        button.dataset.chapter = String(chapter.index);
        button.addEventListener("click", () => void this.goTo(chapter.index, null));
      }
      return;
    }
    const walk = (items: typeof entries, depth: number): void => {
      for (const entry of items) {
        if (entry.chapter < 0) {
          const label = list.createDiv("bb-toc-group");
          label.setText(entry.label);
          label.dataset.depth = String(depth);
          walk(entry.children, depth + 1);
          continue;
        }
        const button = list.createEl("button", { cls: "bb-toc-entry", text: entry.label });
        button.dataset.depth = String(depth);
        button.dataset.chapter = String(entry.chapter);
        button.addEventListener("click", () => void this.goTo(entry.chapter, entry.anchor));
        walk(entry.children, depth + 1);
      }
    };
    walk(entries, 0);
  }

  private markTocActive(): void {
    if (!this.tocPane) return;
    for (const button of Array.from(this.tocPane.querySelectorAll(".bb-toc-entry"))) {
      button.toggleClass("is-active", button.getAttribute("data-chapter") === String(this.chapterIndex));
    }
  }

  private async goTo(chapter: number, anchor: string | null): Promise<void> {
    await this.renderChapter(chapter, null, 0);
    if (anchor) this.jumpToAnchor(anchor);
  }

  private renderHighlightsPane(): void {
    if (!this.highlightsPane) return;
    const pane = this.highlightsPane;
    pane.empty();
    const header = pane.createDiv("bb-sidebar-header");
    header.createEl("h4", { text: "Highlights" });
    const record = this.bookPath ? this.plugin.getRecord(this.bookPath) : null;
    const highlights = record ? sortHighlights(record.highlights) : [];
    if (header) {
      const exportButton = header.createEl("button", { cls: "bb-text-button", text: "Export" });
      exportButton.addEventListener("click", () => void this.exportCurrent());
    }
    if (highlights.length === 0) {
      pane.createEl("p", { cls: "bb-empty", text: "Select a passage in the book to highlight it." });
      return;
    }
    const list = pane.createDiv("bb-highlight-list");
    for (const highlight of highlights) {
      const item = list.createDiv("bb-highlight-item");
      item.dataset.colour = highlight.colour;
      const head = item.createDiv("bb-highlight-head");
      const swatch = head.createDiv(`bb-swatch-dot bb-swatch-dot--${highlight.colour}`);
      swatch.setAttribute("aria-hidden", "true");
      const jump = head.createEl("button", { cls: "bb-text-button", text: "Jump" });
      jump.addEventListener("click", () => void this.jumpToHighlight(highlight.id));
      const remove = head.createEl("button", { cls: "bb-text-button bb-danger", text: "Delete" });
      remove.addEventListener("click", () => void this.deleteHighlight(highlight.id));
      const quote = item.createDiv("bb-highlight-quote");
      quote.setText(highlight.quote);
      const meta = item.createDiv("bb-highlight-meta");
      meta.setText(`${highlight.chapterTitle} · ${highlight.colour}`);
      const note = item.createEl("textarea", { cls: "bb-highlight-note", attr: { rows: "2", placeholder: "Add a note…" } });
      note.value = highlight.note;
      note.addEventListener("change", () => void this.saveNote(highlight.id, note.value));
    }
  }

  private async jumpToHighlight(id: string): Promise<void> {
    const record = this.plugin.getRecord(this.bookPath);
    const highlight = record.highlights.find((item) => item.id === id);
    if (!highlight) return;
    if (highlight.chapter !== this.chapterIndex) {
      await this.renderChapter(highlight.chapter, null, 0);
    }
    this.flashHighlight(id);
  }

  private async saveNote(id: string, note: string): Promise<void> {
    await this.plugin.setHighlightNote(this.bookPath, id, note);
  }

  private async deleteHighlight(id: string): Promise<void> {
    await this.plugin.deleteHighlight(this.bookPath, id);
    if (this.chapterRoot) {
      const mark = this.chapterRoot.querySelector(`mark[data-hl="${id}"]`) as HTMLElement | null;
      if (mark && mark.parentNode) {
        const parent = mark.parentNode;
        while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
        parent.removeChild(mark);
      }
    }
    this.renderHighlightsPane();
    new Notice("Highlight deleted.");
  }

}
