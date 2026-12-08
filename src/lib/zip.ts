import { strFromU8, unzipSync } from "fflate";

export type EpubFiles = Map<string, Uint8Array>;

/** Collapse `.`/`..` segments and strip a leading `./`. */
export function normalizePath(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length > 0) out.pop();
      continue;
    }
    out.push(part);
  }
  return out.join("/");
}

/**
 * Resolve `href` against the directory of `baseFile`, dropping any query string
 * and returning the fragment separately.
 */
export function resolveHref(baseFile: string, href: string): { path: string; fragment: string | null } {
  const hashIndex = href.indexOf("#");
  const fragment = hashIndex === -1 ? null : href.slice(hashIndex + 1);
  let target = hashIndex === -1 ? href : href.slice(0, hashIndex);
  const queryIndex = target.indexOf("?");
  if (queryIndex !== -1) target = target.slice(0, queryIndex);
  target = decodeURIComponent(target);
  if (target === "") return { path: normalizePath(baseFile), fragment };
  if (target.startsWith("/")) return { path: normalizePath(target), fragment };
  const slash = baseFile.lastIndexOf("/");
  const directory = slash === -1 ? "" : baseFile.slice(0, slash + 1);
  return { path: normalizePath(directory + target), fragment };
}

export interface ZipContents {
  files: EpubFiles;
  names: string[];
  /** Names exactly as stored in the archive, for case-insensitive lookups. */
  lookup: Map<string, string>;
}

export function readZip(data: Uint8Array): ZipContents {
  let raw: Record<string, Uint8Array>;
  try {
    raw = unzipSync(data);
  } catch (error) {
    throw new Error(`This file is not a readable ZIP archive (${(error as Error).message}).`);
  }
  const files: EpubFiles = new Map();
  const lookup = new Map<string, string>();
  for (const name of Object.keys(raw)) {
    const normalized = normalizePath(name);
    if (!normalized) continue;
    files.set(normalized, raw[name]);
    if (!lookup.has(normalized.toLowerCase())) lookup.set(normalized.toLowerCase(), normalized);
  }
  return { files, names: [...files.keys()], lookup };
}

export function readText(files: EpubFiles, lookup: Map<string, string>, path: string): string | null {
  const normalized = normalizePath(path);
  const key = files.has(normalized) ? normalized : lookup.get(normalized.toLowerCase());
  if (key === undefined) return null;
  const bytes = files.get(key);
  if (bytes === undefined) return null;
  return strFromU8(bytes);
}

export function findFile(files: EpubFiles, lookup: Map<string, string>, path: string): string | null {
  const normalized = normalizePath(path);
  if (files.has(normalized)) return normalized;
  return lookup.get(normalized.toLowerCase()) ?? null;
}
