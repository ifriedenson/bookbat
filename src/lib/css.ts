/**
 * Book stylesheets are injected into a shadow root, so they cannot leak into the
 * app. `html`, `body` and `:root` selectors are remapped onto the reader root, and
 * every `url()` is replaced with an in-memory data URL so a book never makes a
 * network request. `@import` is removed for the same reason.
 */
export function rewriteCssUrls(css: string, resolve: (href: string) => string | null): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (whole, _quote: string, raw: string) => {
    const target = raw.trim();
    if (!target || target.startsWith("data:") || target.startsWith("#")) return whole;
    const url = resolve(target);
    return url === null ? "none" : `url("${url}")`;
  });
}

export function scopeCss(css: string, scope: string): string {
  let out = css.replace(/\/\*[\s\S]*?\*\//g, "");
  out = out.replace(/@import[^;]*;?/gi, "");
  out = out.replace(/@charset[^;]*;?/gi, "");
  out = out.replace(/(^|[{};,])\s*(html|body|:root)\b/gi, (_whole, lead: string, tag: string) => {
    void tag;
    return `${lead} ${scope}`;
  });
  // Book markup keeps `epub:type` off the DOM, so rules targeting it simply never match.
  out = out.replace(/\[epub[|:][^\]]*\]/gi, "[data-epub-type]");
  return out;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  otf: "font/otf",
  ttf: "font/ttf",
  woff: "font/woff",
  woff2: "font/woff2",
  css: "text/css",
};

export function mimeForPath(path: string): string {
  const dot = path.lastIndexOf(".");
  const extension = dot === -1 ? "" : path.slice(dot + 1).toLowerCase();
  return MIME_BY_EXTENSION[extension] ?? "application/octet-stream";
}

export function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const base64 = typeof btoa === "function" ? btoa(binary) : Buffer.from(bytes).toString("base64");
  return `data:${mime};base64,${base64}`;
}
