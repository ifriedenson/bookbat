/**
 * Locators
 * --------
 * A highlight is anchored to character offsets in the *text* of one chapter,
 * not to DOM paths. Text offsets survive markup changes and, importantly, survive
 * BookBat wrapping passages in `<mark>` elements: adding a wrapper does not add
 * characters, so every other highlight keeps its offsets.
 *
 * A locator is the string `<chapter>:<start>-<end>`; a point locator is
 * `<chapter>:<start>`. Chapter is the spine index.
 */

export interface ParsedLocator {
  chapter: number;
  start: number;
  end: number | null;
}

export function formatLocator(chapter: number, start: number, end?: number): string {
  return end === undefined ? `${chapter}:${start}` : `${chapter}:${start}-${end}`;
}

export function parseLocator(locator: string): ParsedLocator | null {
  const match = /^(\d+):(\d+)(?:-(\d+))?$/.exec(locator.trim());
  if (!match) return null;
  const chapter = Number.parseInt(match[1], 10);
  const start = Number.parseInt(match[2], 10);
  const end = match[3] === undefined ? null : Number.parseInt(match[3], 10);
  if (end !== null && end < start) return null;
  return { chapter, start, end };
}

export function normalizeQuote(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export interface TextSlot {
  node: Text;
  start: number;
  end: number;
}

/** Every text node in document order, with its character range in `root.textContent`. */
export function textSlots(root: Node): TextSlot[] {
  const slots: TextSlot[] = [];
  let offset = 0;
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      const text = node.textContent ?? "";
      slots.push({ node: node as Text, start: offset, end: offset + text.length });
      offset += text.length;
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = (node as Element).tagName.toLowerCase();
    if (tag === "script" || tag === "style") return;
    const children = node.childNodes;
    for (let i = 0; i < children.length; i += 1) walk(children[i]);
  };
  walk(root);
  return slots;
}

export function textLength(root: Node): number {
  const slots = textSlots(root);
  return slots.length === 0 ? 0 : slots[slots.length - 1].end;
}

interface SlotPoint {
  node: Text;
  local: number;
}

function slotAt(slots: TextSlot[], offset: number, forEnd: boolean): SlotPoint | null {
  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i];
    if (offset < slot.start || offset > slot.end) continue;
    if (offset === slot.end && i < slots.length - 1 && !forEnd) {
      return { node: slots[i + 1].node, local: 0 };
    }
    return { node: slot.node, local: offset - slot.start };
  }
  return null;
}

export interface ResolvedTextRange {
  startNode: Text;
  startOffset: number;
  endNode: Text;
  endOffset: number;
}

/** Map a global text range back onto concrete text nodes. */
export function resolveTextRange(root: Node, start: number, end: number): ResolvedTextRange | null {
  const slots = textSlots(root);
  if (slots.length === 0) return null;
  const total = slots[slots.length - 1].end;
  if (start < 0 || end > total || end <= start) return null;
  const first = slotAt(slots, start, false);
  const last = slotAt(slots, end, true);
  if (first === null || last === null) return null;
  return { startNode: first.node, startOffset: first.local, endNode: last.node, endOffset: last.local };
}

/** Global text offset of a DOM point, used when a selection is made. */
export function offsetOfPoint(root: Node, node: Node, offset: number): number {
  let result = -1;
  let consumed = 0;

  const textLengthOf = (target: Node): number => {
    if (target.nodeType === 3) return (target.textContent ?? "").length;
    if (target.nodeType !== 1) return 0;
    const tag = (target as Element).tagName.toLowerCase();
    if (tag === "script" || tag === "style") return 0;
    let total = 0;
    for (let i = 0; i < target.childNodes.length; i += 1) {
      total += textLengthOf(target.childNodes[i]);
    }
    return total;
  };

  const walk = (current: Node): boolean => {
    if (current === node) {
      if (current.nodeType === 3) {
        result = consumed + offset;
      } else {
        let local = 0;
        const children = current.childNodes;
        for (let i = 0; i < Math.min(offset, children.length); i += 1) local += textLengthOf(children[i]);
        result = consumed + local;
      }
      return true;
    }
    if (current.nodeType === 3) {
      consumed += (current.textContent ?? "").length;
      return false;
    }
    if (current.nodeType !== 1) return false;
    const tag = (current as Element).tagName.toLowerCase();
    if (tag === "script" || tag === "style") return false;
    for (let i = 0; i < current.childNodes.length; i += 1) {
      if (walk(current.childNodes[i])) return true;
    }
    return false;
  };

  walk(root);
  return result === -1 ? consumed : result;
}

export interface HighlightSpan {
  id: string;
  start: number;
  end: number;
  colour: string;
}

/**
 * Wrap the given text ranges in `<mark>` elements. Because this only splits text
 * nodes, `root.textContent` is unchanged, so ranges stay valid across calls.
 */
export function applyHighlights(root: Node, spans: HighlightSpan[]): void {
  const doc = root.ownerDocument ?? document;
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    wrapRange(root, span, doc);
  }
}

function wrapRange(root: Node, span: HighlightSpan, doc: Document): void {
  const total = textLength(root);
  const start = Math.max(0, Math.min(span.start, total));
  const end = Math.max(start, Math.min(span.end, total));
  if (end <= start) return;

  const slots = textSlots(root);
  const first = slotAt(slots, start, false);
  if (first !== null && first.local > 0) first.node.splitText(first.local);

  const afterStart = textSlots(root);
  const last = slotAt(afterStart, end, true);
  if (last !== null) {
    const length = (last.node.textContent ?? "").length;
    if (last.local > 0 && last.local < length) last.node.splitText(last.local);
  }

  for (const slot of textSlots(root)) {
    if (slot.start < start || slot.end > end || slot.end <= slot.start) continue;
    const parent = slot.node.parentNode;
    if (parent === null) continue;
    const parentTag = parent.nodeType === 1 ? (parent as Element).tagName.toLowerCase() : "";
    if (parentTag === "mark") {
      const existing = parent as HTMLElement;
      existing.classList.add("bb-hl", `bb-hl--${span.colour}`);
      existing.dataset.hl = span.id;
      continue;
    }
    const mark = doc.createElement("mark");
    mark.className = `bb-hl bb-hl--${span.colour}`;
    mark.dataset.hl = span.id;
    parent.insertBefore(mark, slot.node);
    mark.appendChild(slot.node);
  }
}

/** Remove all highlight wrappers, restoring plain text. */
export function clearHighlights(root: Node): void {
  const marks = Array.from((root as ParentNode).querySelectorAll("mark.bb-hl")) as HTMLElement[];
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (parent === null) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
  }
  // Re-join the text nodes that splitting created, so a cleared chapter is
  // structurally identical to a fresh render.
  const parents = new Set<Node>();
  for (const slot of textSlots(root)) {
    if (slot.node.parentNode) parents.add(slot.node.parentNode);
  }
  for (const parent of parents) {
    let child = parent.firstChild;
    while (child) {
      const next = child.nextSibling;
      if (child.nodeType === 3 && next !== null && next.nodeType === 3) {
        (child as Text).appendData(next.textContent ?? "");
        parent.removeChild(next);
        continue;
      }
      child = next;
    }
  }
}
