import { ItemView, type WorkspaceLeaf } from "obsidian";
import type BookBatPlugin from "../main.ts";

export const VIEW_TYPE_LIBRARY = "bookbat-library";

function initials(title: string): string {
  const words = title.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0].charAt(0) + words[1].charAt(0)).toUpperCase();
}

function relativeDate(iso: string | null): string {
  if (!iso) return "not started";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "not started";
  const minutes = Math.round((Date.now() - then) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} d ago`;
  return new Date(iso).toISOString().slice(0, 10);
}

export class LibraryView extends ItemView {
  plugin: BookBatPlugin;
  private generation = 0;

  constructor(leaf: WorkspaceLeaf, plugin: BookBatPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE_LIBRARY;
  }

  getDisplayText(): string {
    return "BookBat library";
  }

  getIcon(): string {
    return "library";
  }

  async onOpen(): Promise<void> {
    await this.render();
  }

  async refresh(): Promise<void> {
    await this.render();
  }

  private async render(): Promise<void> {
    const generation = (this.generation += 1);
    const root = this.contentEl;
    root.empty();
    root.addClass("bookbat-library");

    const header = root.createDiv("bb-library-header");
    const titleBlock = header.createDiv();
    titleBlock.createEl("h2", { text: "BookBat" });
    titleBlock.createEl("p", { cls: "bb-library-subtitle", text: "EPUBs in this vault" });

    const actions = header.createDiv("bb-library-actions");
    const importButton = actions.createEl("button", { cls: "mod-cta", text: "Import EPUB" });
    importButton.addEventListener("click", () => void this.plugin.importEpub());
    const refreshButton = actions.createEl("button", { text: "Refresh" });
    refreshButton.addEventListener("click", () => void this.render());

    const books = this.plugin.listBooks();
    if (books.length === 0) {
      const empty = root.createDiv("bb-library-empty");
      empty.createEl("h3", { text: "No EPUBs yet" });
      empty.createEl("p", {
        text: "Drop an .epub file into the vault, or import one with the button above. BookBat reads DRM-free EPUB 2 and EPUB 3.",
      });
      return;
    }

    const grid = root.createDiv("bb-library-grid");
    for (const file of books) {
      const card = grid.createDiv("bb-book-card");
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.setAttribute("aria-label", `Open ${file.basename}`);
      const open = (): void => void this.plugin.openBook(file.path);
      card.addEventListener("click", open);
      card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          open();
        }
      });

      const cover = card.createDiv("bb-book-cover");
      const spinner = cover.createDiv("bb-cover-fallback");
      spinner.setText("…");

      const body = card.createDiv("bb-book-body");
      const known = this.plugin.getRecord(file.path);
      const name = body.createDiv("bb-book-title");
      name.setText(known.title || file.basename);
      const author = body.createDiv("bb-book-author");
      author.setText(known.author || "Reading details…");
      const progress = body.createDiv("bb-progress");
      const fill = progress.createDiv("bb-progress-fill");
      const footer = body.createDiv("bb-book-footer");

      void this.plugin.summary(file.path).then((summary) => {
        if (generation !== this.generation) return;
        cover.empty();
        if (summary.cover) {
          cover.addClass("has-cover");
          const image = cover.createEl("img", { attr: { src: summary.cover, alt: "" } });
          image.setAttribute("loading", "lazy");
        } else {
          cover.createDiv("bb-cover-fallback").setText(initials(summary.title || file.basename));
        }
        name.setText(summary.title || file.basename);
        if (summary.error) {
          author.setText("Could not read this EPUB");
          author.addClass("bb-error");
        } else {
          author.setText(summary.encrypted ? "Encrypted (DRM)" : summary.author || "Unknown author");
        }
        const record = this.plugin.getRecord(file.path);
        const percent = Math.max(0, Math.min(100, record.progress.percent));
        fill.style.setProperty("width", `${percent.toFixed(1)}%`);
        const parts: string[] = [];
        if (summary.chapters > 0) parts.push(`${Math.round(percent)}%`);
        if (record.highlights.length > 0) parts.push(`${record.highlights.length} highlight${record.highlights.length === 1 ? "" : "s"}`);
        parts.push(relativeDate(record.lastReadAt));
        footer.setText(parts.join(" · "));
      });
    }
  }
}
