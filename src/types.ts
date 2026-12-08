export type HighlightColour = "yellow" | "green" | "blue" | "pink" | "orange";

export const HIGHLIGHT_COLOURS: HighlightColour[] = ["yellow", "green", "blue", "pink", "orange"];

export interface Highlight {
  id: string;
  /** Spine index of the chapter the passage lives in. */
  chapter: number;
  chapterTitle: string;
  /** Character offsets into the chapter's text. */
  start: number;
  end: number;
  quote: string;
  colour: HighlightColour;
  note: string;
  createdAt: string;
}

export interface BookProgress {
  chapter: number;
  /** Position within the chapter, 0..1. */
  withinChapter: number;
  percent: number;
}

export interface BookRecord {
  path: string;
  title: string;
  author: string;
  publisher: string;
  identifier: string;
  chapterCount: number;
  highlightedAt: string | null;
  lastReadAt: string | null;
  progress: BookProgress;
  highlights: Highlight[];
}

export interface BookBatSettings {
  /** Body font size in pixels. */
  fontSize: number;
  lineHeight: number;
  /** Reading measure in characters. */
  measure: number;
  columns: 1 | 2;
  layout: "paged" | "scroll";
  theme: "light" | "sepia" | "dark" | "vault";
  notesFolder: string;
  importFolder: string;
}

export interface BookBatData {
  settings: BookBatSettings;
  books: Record<string, BookRecord>;
}

export const DEFAULT_SETTINGS: BookBatSettings = {
  fontSize: 18,
  lineHeight: 1.6,
  measure: 68,
  columns: 1,
  layout: "paged",
  theme: "vault",
  notesFolder: "Books",
  importFolder: "Books",
};
