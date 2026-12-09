import { Window } from "happy-dom";

interface ElementInfo {
  cls?: string | string[];
  text?: string;
  attr?: Record<string, string | number | boolean | null>;
  parent?: Node;
  prepend?: boolean;
}

/**
 * Obsidian adds `createEl` to the DOM prototypes. happy-dom does not, so the
 * tests add the same small helper to `Document` to exercise the code that uses it.
 */
export function makeWindow(): Window {
  const window = new Window();
  const proto = Object.getPrototypeOf(window.document) as {
    createEl?: (tag: string, info?: ElementInfo | string) => Element;
  };
  if (typeof proto.createEl !== "function") {
    proto.createEl = function createEl(this: Document, tag: string, info?: ElementInfo | string): Element {
      const element = this.createElement(tag);
      const options = typeof info === "string" ? { cls: info } : info;
      if (!options) return element;
      if (options.cls) element.className = Array.isArray(options.cls) ? options.cls.join(" ") : options.cls;
      if (options.text !== undefined) element.textContent = options.text;
      if (options.attr) {
        for (const [name, value] of Object.entries(options.attr)) {
          if (value !== null) element.setAttribute(name, String(value));
        }
      }
      if (options.parent) options.parent.appendChild(element);
      return element;
    };
  }
  return window;
}
