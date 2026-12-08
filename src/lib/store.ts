import type { Highlight, HighlightColour } from "../types.ts";
import { formatLocator, normalizeQuote } from "./locator.ts";

/** FNV-1a, 32 bit, hex. Deterministic and dependency free. */
export function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function highlightId(bookPath: string, chapter: number, start: number, end: number, quote: string): string {
  return fnv1a([bookPath, chapter, start, end, normalizeQuote(quote)].join("\u0000"));
}

export interface NewHighlight {
  chapter: number;
  chapterTitle: string;
  start: number;
  end: number;
  quote: string;
  colour: HighlightColour;
  note?: string;
  createdAt?: string;
}

export interface AddResult {
  highlights: Highlight[];
  added: Highlight | null;
}

/**
 * Add a highlight unless an equivalent one is already present. Identity is the
 * book, chapter, text range and the passage itself, so re-selecting or re-importing
 * the same sentence updates nothing and creates no duplicate.
 */
export function addHighlight(bookPath: string, existing: Highlight[], candidate: NewHighlight): AddResult {
  const normalized = normalizeQuote(candidate.quote);
  if (!normalized) return { highlights: existing, added: null };

  const duplicate = existing.find(
    (item) =>
      item.chapter === candidate.chapter &&
      item.start === candidate.start &&
      item.end === candidate.end &&
      normalizeQuote(item.quote) === normalized,
  );
  if (duplicate) return { highlights: existing, added: null };

  const highlight: Highlight = {
    id: highlightId(bookPath, candidate.chapter, candidate.start, candidate.end, normalized),
    chapter: candidate.chapter,
    chapterTitle: candidate.chapterTitle,
    start: candidate.start,
    end: candidate.end,
    quote: normalized,
    colour: candidate.colour,
    note: candidate.note ?? "",
    createdAt: candidate.createdAt ?? new Date().toISOString(),
  };
  return { highlights: [...existing, highlight].sort(compareHighlights), added: highlight };
}

export function compareHighlights(a: Highlight, b: Highlight): number {
  if (a.chapter !== b.chapter) return a.chapter - b.chapter;
  if (a.start !== b.start) return a.start - b.start;
  return a.createdAt.localeCompare(b.createdAt);
}

export function sortHighlights(highlights: Highlight[]): Highlight[] {
  return [...highlights].sort(compareHighlights);
}

export function updateHighlight(
  highlights: Highlight[],
  id: string,
  patch: Partial<Pick<Highlight, "note" | "colour" | "quote">>,
): Highlight[] {
  return highlights.map((item) => (item.id === id ? { ...item, ...patch } : item));
}

export function removeHighlight(highlights: Highlight[], id: string): Highlight[] {
  return highlights.filter((item) => item.id !== id);
}

export function highlightLocator(highlight: Pick<Highlight, "chapter" | "start" | "end">): string {
  return formatLocator(highlight.chapter, highlight.start, highlight.end);
}

export function escapeMarkdownText(text: string): string {
  return text.replace(/([\\`*_[\]<>])/g, "\\$1");
}
