import type { Highlight } from "../types.ts";
import { normalizeQuote } from "./locator.ts";
import { highlightLocator } from "./store.ts";

/**
 * Notes
 * -----
 * BookBat writes one Markdown note per book. The highlight list lives between two
 * HTML comment markers; re-exporting replaces exactly that region, so exporting
 * twice produces byte-identical output and never duplicates an entry. Everything
 * the reader writes outside the markers is left alone.
 */
export const MANAGED_START = "<!-- bookbat:start -->";
export const MANAGED_END = "<!-- bookbat:end -->";
const MANAGED_RE = /<!-- bookbat:start -->[\s\S]*?<!-- bookbat:end -->/;

export function sanitizeFileName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|#^[\]]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  return (cleaned || "Untitled book").slice(0, 120);
}

export function bookNotePath(folder: string, title: string): string {
  const cleanFolder = folder.replace(/^\/+|\/+$/g, "");
  const name = `${sanitizeFileName(title)}.md`;
  return cleanFolder ? `${cleanFolder}/${name}` : name;
}

export function backLink(bookPath: string, locator: string): string {
  const params = new URLSearchParams();
  params.set("action", "locate");
  params.set("book", bookPath);
  params.set("loc", locator);
  return `obsidian://bookbat?${params.toString()}`;
}

export function bookLink(bookPath: string): string {
  const params = new URLSearchParams();
  params.set("action", "open");
  params.set("book", bookPath);
  return `obsidian://bookbat?${params.toString()}`;
}

export interface NoteInput {
  bookPath: string;
  title: string;
  author: string;
  publisher: string;
  identifier: string;
  highlights: Highlight[];
  progressPercent: number;
  chapterCount: number;
  lastReadAt: string | null;
}

function yamlString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function dayOf(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

function managedFrontmatter(input: NoteInput): string[] {
  const lines: string[] = [];
  lines.push(`title: ${yamlString(input.title)}`);
  if (input.author) lines.push(`author: ${yamlString(input.author)}`);
  if (input.publisher) lines.push(`publisher: ${yamlString(input.publisher)}`);
  if (input.identifier) lines.push(`identifier: ${yamlString(input.identifier)}`);
  lines.push(`book: ${yamlString(input.bookPath)}`);
  lines.push(`progress: ${Math.max(0, Math.min(100, Math.round(input.progressPercent)))}`);
  lines.push(`highlights: ${input.highlights.length}`);
  const created = input.highlights
    .map((highlight) => highlight.createdAt)
    .filter(Boolean)
    .sort();
  const updated = dayOf(created.length > 0 ? created[created.length - 1] : input.lastReadAt);
  if (updated) lines.push(`updated: ${updated}`);
  return lines;
}

function renderEntry(highlight: Highlight, index: number, bookPath: string): string[] {
  const title = highlight.chapterTitle || `Chapter ${highlight.chapter + 1}`;
  const lines: string[] = [];
  lines.push(`### ${index + 1}. ${title}`);
  lines.push("");
  const quote = normalizeQuote(highlight.quote);
  for (const line of quote.split("\n")) lines.push(`> ${line}`);
  lines.push("");
  const colour = highlight.colour.charAt(0).toUpperCase() + highlight.colour.slice(1);
  const details = [`**Colour:** ${colour}`, `**Chapter:** ${highlight.chapter + 1}`];
  lines.push(details.join(" · "));
  const note = highlight.note.trim();
  if (note) {
    lines.push("");
    lines.push(`**Note:** ${note}`);
  }
  lines.push("");
  lines.push(`[Open in BookBat](${backLink(bookPath, highlightLocator(highlight))})`);
  return lines;
}

export function renderManagedBlock(input: NoteInput): string {
  const lines: string[] = [MANAGED_START];
  if (input.highlights.length === 0) {
    lines.push("_No highlights yet._");
  } else {
    input.highlights.forEach((highlight, index) => {
      if (index > 0) lines.push("");
      lines.push(...renderEntry(highlight, index, input.bookPath));
    });
  }
  lines.push(MANAGED_END);
  return lines.join("\n");
}

export function buildNote(input: NoteInput): string {
  const frontmatter = managedFrontmatter(input);
  const lines = ["---", ...frontmatter, "---", "", `# ${input.title}`, "", "## Highlights", "", renderManagedBlock(input)];
  return `${lines.join("\n")}\n`;
}

export function extractManaged(note: string): string {
  const match = MANAGED_RE.exec(note);
  return match ? match[0] : "";
}

interface FrontmatterSplit {
  lines: string[] | null;
  body: string;
}

export function splitFrontmatter(text: string): FrontmatterSplit {
  if (!text.startsWith("---\n")) return { lines: null, body: text };
  const end = text.indexOf("\n---", 4);
  if (end === -1) return { lines: null, body: text };
  const lines = text.slice(4, end).split("\n");
  let bodyStart = end + 4;
  if (text.charAt(bodyStart) === "\n") bodyStart += 1;
  return { lines, body: text.slice(bodyStart) };
}

interface Chunk {
  key: string | null;
  lines: string[];
}

function chunkFrontmatter(lines: string[]): Chunk[] {
  const chunks: Chunk[] = [];
  for (const line of lines) {
    const match = /^([A-Za-z0-9_-]+):/.exec(line);
    if (match) {
      chunks.push({ key: match[1], lines: [line] });
    } else if (chunks.length > 0) {
      chunks[chunks.length - 1].lines.push(line);
    } else {
      chunks.push({ key: null, lines: [line] });
    }
  }
  return chunks;
}

export function mergeFrontmatter(existing: string[], generated: string[]): string[] {
  if (existing.length === 0) return [...generated];
  const managedKeys = new Set(
    chunkFrontmatter(generated)
      .map((chunk) => chunk.key)
      .filter((key): key is string => key !== null),
  );
  const out: string[] = [...generated];
  for (const chunk of chunkFrontmatter(existing)) {
    if (chunk.key !== null && managedKeys.has(chunk.key)) continue;
    out.push(...chunk.lines);
  }
  return out;
}

function ensureTrailingNewline(text: string): string {
  return `${text.replace(/\s+$/, "")}\n`;
}

/** Merge a freshly generated note into what is already on disk. */
export function mergeNote(existing: string, generated: string): string {
  if (!existing.trim()) return ensureTrailingNewline(generated);

  const fresh = splitFrontmatter(generated);
  const managedBlock = extractManaged(generated);
  if (!managedBlock) return ensureTrailingNewline(existing);

  const current = splitFrontmatter(existing);
  const frontmatter = mergeFrontmatter(current.lines ?? [], fresh.lines ?? []);
  let body = current.body;

  if (MANAGED_RE.test(body)) {
    body = body.replace(MANAGED_RE, managedBlock);
  } else {
    let trimmed = body.replace(/\s+$/, "");
    if (!/^##\s+Highlights\s*$/m.test(trimmed)) {
      trimmed = `${trimmed}\n\n## Highlights`;
    }
    body = `${trimmed}\n\n${managedBlock}`;
  }

  const head = frontmatter.length > 0 ? `---\n${frontmatter.join("\n")}\n---\n\n` : "";
  return ensureTrailingNewline(head + body.replace(/^\n+/, ""));
}
