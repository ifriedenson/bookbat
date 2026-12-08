import {
  Notice,
  Plugin,
  SuggestModal,
  TFile,
  normalizePath,
  type App,
  type TAbstractFile,
} from "obsidian";
import {
  DEFAULT_SETTINGS,
  type BookBatData,
  type BookBatSettings,
  type BookProgress,
  type BookRecord,
  type Highlight,
  type HighlightColour,
} from "./types.ts";
import { EpubError, parseEpub, type EpubBook } from "./lib/epub.ts";
import { bytesToDataUrl, mimeForPath } from "./lib/css.ts";
import { addHighlight, removeHighlight, sortHighlights, updateHighlight, type NewHighlight } from "./lib/store.ts";
import { buildNote, bookNotePath, mergeNote } from "./lib/markdown.ts";
import { parseLocator } from "./lib/locator.ts";
import { BookBatSettingTab } from "./settings.ts";
import { LibraryView, VIEW_TYPE_LIBRARY } from "./view/LibraryView.ts";
import { ReaderView, VIEW_TYPE_READER } from "./view/ReaderView.ts";

export interface BookSummary {
  title: string;
  author: string;
  cover: string | null;
  chapters: number;
  encrypted: boolean;
  error?: string;
}

function baseName(path: string): string {
  const name = path.split("/").pop() ?? path;
  return name.replace(/\.epub$/i, "");
}

export default class BookBatPlugin extends Plugin {
  settings: BookBatSettings = { ...DEFAULT_SETTINGS };
  data: BookBatData = { settings: { ...DEFAULT_SETTINGS }, books: {} };

  private epubCache = new Map<string, Promise<EpubBook>>();
  private summaryCache = new Map<string, Promise<BookSummary>>();

  async onload(): Promise<void> {
    await this.loadPluginData();

    this.registerView(VIEW_TYPE_LIBRARY, (leaf) => new LibraryView(leaf, this));
    this.registerView(VIEW_TYPE_READER, (leaf) => new ReaderView(leaf, this));
    this.addRibbonIcon("book-open", "Open BookBat library", () => void this.openLibrary());
    this.addSettingTab(new BookBatSettingTab(this.app, this));

    this.addCommand({ id: "open-library", name: "Open library", callback: () => void this.openLibrary() });
    this.addCommand({
      id: "open-book",
      name: "Open an EPUB from the vault",
      callback: () => new BookPickerModal(this.app, this).open(),
    });
    this.addCommand({ id: "import-epub", name: "Import an EPUB file", callback: () => void this.importEpub() });
    this.addCommand({
      id: "export-highlights",
      name: "Export highlights of the open book",
      callback: () => void this.exportActiveBook(),
    });

    this.registerObsidianProtocolHandler("bookbat", (params) => {
      const book = params.book;
      if (!book) return;
      const loc = params.loc ? parseLocator(params.loc) : null;
      void this.openBook(book, loc ?? undefined);
    });

    this.registerMarkdownPostProcessor((element) => this.rewriteBackLinks(element));

    this.registerEvent(this.app.vault.on("modify", (file) => this.invalidate(file)));
    this.registerEvent(this.app.vault.on("delete", (file) => this.invalidate(file)));
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        this.invalidate(file);
        this.migrateRecord(oldPath, file.path);
      }),
    );
  }

  private async loadPluginData(): Promise<void> {
    const stored = (await this.loadData()) as Partial<BookBatData> | null;
    this.data = {
      settings: { ...DEFAULT_SETTINGS, ...(stored?.settings ?? {}) },
      books: stored?.books ?? {},
    };
    this.settings = this.data.settings;
  }

  async saveSettings(): Promise<void> {
    this.data.settings = this.settings;
    await this.saveData(this.data);
  }

  private invalidate(file: TAbstractFile): void {
    if (!file.path.toLowerCase().endsWith(".epub")) return;
    this.epubCache.delete(file.path);
    this.summaryCache.delete(file.path);
  }

  private migrateRecord(oldPath: string, newPath: string): void {
    const record = this.data.books[oldPath];
    if (!record) return;
    delete this.data.books[oldPath];
    record.path = newPath;
    this.data.books[newPath] = record;
    this.epubCache.delete(oldPath);
    this.epubCache.delete(newPath);
    this.summaryCache.delete(newPath);
    void this.saveData(this.data);
  }

  listBooks(): TFile[] {
    return this.app.vault
      .getFiles()
      .filter((file) => file.extension.toLowerCase() === "epub")
      .sort((a, b) => a.basename.localeCompare(b.basename));
  }

  getRecord(path: string): BookRecord {
    let record = this.data.books[path];
    if (!record) {
      record = {
        path,
        title: baseName(path),
        author: "",
        publisher: "",
        identifier: "",
        chapterCount: 0,
        highlightedAt: null,
        lastReadAt: null,
        progress: { chapter: 0, withinChapter: 0, percent: 0 },
        highlights: [],
      };
      this.data.books[path] = record;
    }
    return record;
  }

  ensureRecord(path: string, book: EpubBook): BookRecord {
    const record = this.getRecord(path);
    record.title = book.metadata.title || baseName(path);
    record.author = book.metadata.author;
    record.publisher = book.metadata.publisher;
    record.identifier = book.metadata.identifier;
    record.chapterCount = book.chapters.length;
    return record;
  }

  async loadEpub(path: string): Promise<EpubBook> {
    const cached = this.epubCache.get(path);
    if (cached) return cached;
    const promise = (async () => {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) throw new EpubError(`BookBat could not find ${path} in this vault.`);
      const buffer = await this.app.vault.readBinary(file);
      return parseEpub(new Uint8Array(buffer));
    })();
    this.epubCache.set(path, promise);
    try {
      return await promise;
    } catch (error) {
      this.epubCache.delete(path);
      throw error;
    }
  }

  async summary(path: string): Promise<BookSummary> {
    const cached = this.summaryCache.get(path);
    if (cached) return cached;
    const promise = (async (): Promise<BookSummary> => {
      try {
        const book = await this.loadEpub(path);
        const record = this.ensureRecord(path, book);
        await this.saveData(this.data);
        return {
          title: record.title,
          author: record.author,
          cover: this.coverDataUrl(book),
          chapters: book.chapters.length,
          encrypted: book.encrypted,
        };
      } catch (error) {
        return {
          title: baseName(path),
          author: "",
          cover: null,
          chapters: 0,
          encrypted: false,
          error: (error as Error).message,
        };
      }
    })();
    this.summaryCache.set(path, promise);
    return promise;
  }

  private coverDataUrl(book: EpubBook): string | null {
    if (!book.coverHref) return null;
    const bytes = book.files.get(book.coverHref) ?? null;
    if (bytes === null) return null;
    return bytesToDataUrl(bytes, mimeForPath(book.coverHref));
  }

  async openLibrary(): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_LIBRARY);
    if (leaves.length > 0) {
      await this.app.workspace.revealLeaf(leaves[0]);
      const view = leaves[0].view;
      if (view instanceof LibraryView) await view.refresh();
      return;
    }
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE_LIBRARY, active: true });
  }

  async openBook(path: string, target?: { chapter: number; start: number; end: number | null }): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_READER);
    if (leaves.length > 0) {
      const leaf = leaves[0];
      await this.app.workspace.revealLeaf(leaf);
      this.app.workspace.setActiveLeaf(leaf, { focus: true });
      const view = leaf.view;
      if (view instanceof ReaderView) {
        await view.showBook(path, target ?? null);
        return;
      }
    }
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({
      type: VIEW_TYPE_READER,
      active: true,
      state: { path, chapter: target?.chapter ?? 0, locator: target ?? null },
    });
  }

  async addHighlight(path: string, draft: NewHighlight): Promise<Highlight | null> {
    const record = this.getRecord(path);
    const result = addHighlight(path, record.highlights, draft);
    if (result.added === null) return null;
    record.highlights = result.highlights;
    record.highlightedAt = new Date().toISOString();
    await this.saveData(this.data);
    return result.added;
  }

  async setHighlightNote(path: string, id: string, note: string): Promise<void> {
    const record = this.getRecord(path);
    record.highlights = updateHighlight(record.highlights, id, { note });
    await this.saveData(this.data);
  }

  async setHighlightColour(path: string, id: string, colour: HighlightColour): Promise<void> {
    const record = this.getRecord(path);
    record.highlights = updateHighlight(record.highlights, id, { colour });
    await this.saveData(this.data);
  }

  async deleteHighlight(path: string, id: string): Promise<void> {
    const record = this.getRecord(path);
    record.highlights = removeHighlight(record.highlights, id);
    await this.saveData(this.data);
  }

  async updateProgress(path: string, progress: BookProgress): Promise<void> {
    const record = this.getRecord(path);
    record.progress = progress;
    record.lastReadAt = new Date().toISOString();
    await this.saveData(this.data);
  }

  async exportBook(path: string): Promise<string> {
    const book = await this.loadEpub(path);
    if (book.encrypted) {
      throw new Error("This book is protected by DRM. BookBat will not export highlights from it.");
    }
    const record = this.ensureRecord(path, book);
    const note = buildNote({
      bookPath: path,
      title: record.title || baseName(path),
      author: record.author,
      publisher: record.publisher,
      identifier: record.identifier,
      highlights: sortHighlights(record.highlights),
      progressPercent: record.progress.percent,
      chapterCount: book.chapters.length,
      lastReadAt: record.lastReadAt,
    });
    const folder = this.settings.notesFolder;
    const target = normalizePath(bookNotePath(folder, record.title || baseName(path)));
    await this.ensureFolder(folder);
    const existing = this.app.vault.getAbstractFileByPath(target);
    let text = note;
    if (existing instanceof TFile) {
      text = mergeNote(await this.app.vault.read(existing), note);
      await this.app.vault.modify(existing, text);
    } else if (existing) {
      throw new Error(`${target} is a folder, not a note.`);
    } else {
      await this.app.vault.create(target, text);
    }
    await this.saveData(this.data);
    return target;
  }

  private async exportActiveBook(): Promise<void> {
    const view = this.app.workspace.getActiveViewOfType(ReaderView);
    if (!view || !view.bookPath) {
      new Notice("Open a book in BookBat first.");
      return;
    }
    try {
      const target = await this.exportBook(view.bookPath);
      new Notice(`Highlights exported to ${target}`);
    } catch (error) {
      new Notice(`BookBat could not export: ${(error as Error).message}`);
    }
  }

  private async ensureFolder(folder: string): Promise<void> {
    const clean = normalizePath(folder);
    if (!clean || clean === ".") return;
    const parts = clean.split("/");
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (this.app.vault.getAbstractFileByPath(current)) continue;
      try {
        await this.app.vault.createFolder(current);
      } catch (error) {
        if (!this.app.vault.getAbstractFileByPath(current)) throw error;
      }
    }
  }

  async importEpub(): Promise<void> {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".epub,application/epub+zip";
    input.addEventListener("change", () => {
      const file = input.files && input.files.length > 0 ? input.files[0] : null;
      if (!file) return;
      void (async () => {
        try {
          const buffer = await file.arrayBuffer();
          const folder = this.settings.importFolder;
          await this.ensureFolder(folder);
          const target = this.uniquePath(folder, file.name || "imported.epub");
          await this.app.vault.createBinary(target, buffer);
          new Notice(`Imported ${target}`);
          await this.openBook(target);
        } catch (error) {
          new Notice(`BookBat could not import that file: ${(error as Error).message}`);
        }
      })();
    });
    input.click();
  }

  private uniquePath(folder: string, name: string): string {
    const cleanFolder = normalizePath(folder);
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const extension = dot > 0 ? name.slice(dot) : "";
    const prefix = cleanFolder && cleanFolder !== "." ? `${cleanFolder}/` : "";
    let candidate = `${prefix}${name}`;
    let counter = 2;
    while (this.app.vault.getAbstractFileByPath(candidate)) {
      candidate = `${prefix}${stem} ${counter}${extension}`;
      counter += 1;
    }
    return candidate;
  }

  refreshReaders(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_READER)) {
      const view = leaf.view;
      if (view instanceof ReaderView) void view.applySettings();
    }
  }

  private rewriteBackLinks(element: HTMLElement): void {
    const links = element.querySelectorAll<HTMLElement>('a[href^="obsidian://bookbat"]');
    for (const link of Array.from(links)) {
      if (link.dataset.bookbatBound === "1") continue;
      link.dataset.bookbatBound = "1";
      link.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.handleBookBatUrl(link.getAttribute("href") ?? "");
      });
    }
  }

  handleBookBatUrl(url: string): void {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    const book = parsed.searchParams.get("book");
    if (!book) return;
    const action = parsed.searchParams.get("action") ?? "open";
    const loc = parsed.searchParams.get("loc");
    const target = action === "locate" && loc ? parseLocator(loc) : null;
    void this.openBook(book, target ?? undefined);
  }
}

class BookPickerModal extends SuggestModal<TFile> {
  private plugin: BookBatPlugin;

  constructor(app: App, plugin: BookBatPlugin) {
    super(app);
    this.plugin = plugin;
    this.setPlaceholder("Find an EPUB in this vault…");
  }

  getSuggestions(query: string): TFile[] {
    const lowered = query.toLowerCase();
    return this.plugin.listBooks().filter((file) => file.basename.toLowerCase().includes(lowered));
  }

  renderSuggestion(file: TFile, element: HTMLElement): void {
    element.createEl("div", { text: file.basename });
    element.createEl("small", { text: file.path, cls: "bb-suggest-path" });
  }

  onChooseSuggestion(file: TFile): void {
    void this.plugin.openBook(file.path);
  }
}
