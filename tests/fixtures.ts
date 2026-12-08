import { strToU8, zipSync } from "fflate";

export interface FixtureChapter {
  id: string;
  title: string;
  paragraphs: string[];
  extraBody?: string;
}

export interface FixtureOptions {
  title?: string;
  author?: string;
  chapters?: FixtureChapter[];
  drm?: boolean;
  obfuscatedFont?: boolean;
  withNav?: boolean;
}

const ONE_PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** A small drawn cover so the library has something real to show. */
const SAMPLE_COVER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1b2a41"/>
      <stop offset="1" stop-color="#3a5570"/>
    </linearGradient>
  </defs>
  <rect width="600" height="900" fill="url(#sky)"/>
  <circle cx="436" cy="214" r="82" fill="#f2e6bf" opacity="0.92"/>
  <path d="M0 636 Q150 606 300 634 T600 632 L600 900 L0 900 Z" fill="#0e1a26"/>
  <path d="M0 660 Q160 636 320 660 T600 654 L600 706 Q440 682 300 706 T0 700 Z" fill="#6f92ad" opacity="0.45"/>
  <rect x="112" y="392" width="96" height="250" fill="#ece2cc"/>
  <rect x="112" y="368" width="96" height="26" fill="#a83b3b"/>
  <rect x="140" y="300" width="40" height="72" fill="#ece2cc"/>
  <rect x="130" y="284" width="60" height="18" fill="#a83b3b"/>
  <circle cx="160" cy="332" r="11" fill="#f7d978"/>
  <rect x="144" y="430" width="32" height="42" fill="#f7d978" opacity="0.85"/>
  <text x="300" y="806" font-family="Georgia, serif" font-size="44" fill="#f2e6bf" text-anchor="middle">The BookBat Sample</text>
</svg>`;

export const DEFAULT_CHAPTERS: FixtureChapter[] = [
  {
    id: "chapter1",
    title: "A Beginning",
    paragraphs: [
      "The lighthouse keeper counted the boats twice before dawn.",
      "BookBat turns a passage into a note that leads back to its place.",
    ],
  },
  {
    id: "chapter2",
    title: "The Middle Path",
    paragraphs: ["Between the first page and the last there is a road with no map."],
    extraBody: '<p><img src="images/cover.png" alt="A small square"/></p>',
  },
  {
    id: "chapter3",
    title: "An Ending",
    paragraphs: ["Every ending is a locator in disguise."],
    extraBody: '<p>See <a href="chapter1.xhtml">the beginning</a> again.</p>',
  },
];

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function chapterDocument(chapter: FixtureChapter, index: number): string {
  const paragraphs = chapter.paragraphs.map((text) => `<p>${escapeXml(text)}</p>`).join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head>
  <title>${escapeXml(chapter.title)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <h1 id="chapter-${index + 1}">${escapeXml(chapter.title)}</h1>
  ${paragraphs}
  ${chapter.extraBody ?? ""}
</body>
</html>`;
}

function navDocument(chapters: FixtureChapter[]): string {
  const items = chapters
    .map((chapter, index) => {
      const anchor = index === chapters.length - 1 ? "#chapter-3" : "";
      const nested =
        index === chapters.length - 1
          ? `<ol><li><a href="chapter3.xhtml${anchor}">Last words</a></li></ol>`
          : "";
      return `<li><a href="chapter${index + 1}.xhtml${anchor}">${escapeXml(chapter.title)}</a>${nested}</li>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Contents</title></head>
<body>
<nav epub:type="toc" id="toc">
  <h1>Contents</h1>
  <ol>${items}</ol>
</nav>
</body>
</html>`;
}

function ncxDocument(chapters: FixtureChapter[]): string {
  const points = chapters
    .map(
      (chapter, index) => `<navPoint id="ncx-${index + 1}" playOrder="${index + 1}">
  <navLabel><text>NCX ${escapeXml(chapter.title)}</text></navLabel>
  <content src="chapter${index + 1}.xhtml"/>
</navPoint>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="urn:bookbat:fixture"/></head>
<docTitle><text>Contents</text></docTitle>
<navMap>${points}</navMap>
</ncx>`;
}

function opfDocument(
  chapters: FixtureChapter[],
  options: Required<Pick<FixtureOptions, "title" | "author">> & FixtureOptions,
): string {
  const navItem =
    options.withNav === false
      ? ""
      : `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`;
  // Manifest order deliberately differs from spine order to prove the spine wins.
  const items = [...chapters]
    .reverse()
    .map(
      (chapter, reverseIndex) => {
        const index = chapters.length - 1 - reverseIndex;
        return `<item id="${chapter.id}" href="chapter${index + 1}.xhtml" media-type="application/xhtml+xml"/>`;
      },
    )
    .join("\n    ");
  const spine = chapters
    .map((chapter) => `<itemref idref="${chapter.id}"/>`)
    .join("\n    ");
  return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:bookbat:fixture</dc:identifier>
    <dc:title>${escapeXml(options.title)}</dc:title>
    <dc:creator>${escapeXml(options.author)}</dc:creator>
    <dc:publisher>BookBat Press</dc:publisher>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
    <meta name="cover" content="cover-image"/>
  </metadata>
  <manifest>
    ${items}
    ${navItem}
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="style" href="style.css" media-type="text/css"/>
    <item id="cover-image" href="images/cover.svg" media-type="image/svg+xml" properties="cover-image"/>
  </manifest>
  <spine toc="ncx">
    ${spine}
  </spine>
</package>`;
}

function encryptionDocument(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
            xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes256-cbc"/>
    <enc:CipherData><enc:CipherReference URI="OEBPS/chapter1.xhtml"/></enc:CipherData>
  </enc:EncryptedData>
</encryption>`;
}

function obfuscationDocument(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
            xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/>
    <enc:CipherData><enc:CipherReference URI="OEBPS/fonts/body.otf"/></enc:CipherData>
  </enc:EncryptedData>
</encryption>`;
}

/** Build a small, valid EPUB 3 file with an NCX fallback and a cover image. */
export function buildEpub(options: FixtureOptions = {}): Uint8Array {
  const title = options.title ?? "The BookBat Sample";
  const author = options.author ?? "Ada Fixture";
  const chapters = options.chapters ?? DEFAULT_CHAPTERS;

  const files: Record<string, Uint8Array | [Uint8Array, { level: number }]> = {
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(`<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`),
    "OEBPS/content.opf": strToU8(opfDocument(chapters, { title, author, ...options })),
    "OEBPS/nav.xhtml": strToU8(navDocument(chapters)),
    "OEBPS/toc.ncx": strToU8(ncxDocument(chapters)),
    "OEBPS/style.css": strToU8(`html { background: #ffffff; }
body { font-family: serif; line-height: 1.5; margin: 0 2em; }
h1 { font-size: 1.6em; }
p { margin: 0 0 1em; }
blockquote { font-style: italic; }
`),
    "OEBPS/images/cover.png": new Uint8Array(Buffer.from(ONE_PIXEL_PNG, "base64")),
    "OEBPS/images/cover.svg": strToU8(SAMPLE_COVER_SVG),
    "OEBPS/fonts/body.otf": new Uint8Array([0, 1, 2, 3]),
  };

  chapters.forEach((chapter, index) => {
    files[`OEBPS/chapter${index + 1}.xhtml`] = strToU8(chapterDocument(chapter, index));
  });

  if (options.drm) {
    files["META-INF/encryption.xml"] = strToU8(encryptionDocument());
  } else if (options.obfuscatedFont) {
    files["META-INF/encryption.xml"] = strToU8(obfuscationDocument());
  }

  return zipSync(files as Parameters<typeof zipSync>[0]);
}
