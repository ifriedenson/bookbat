/**
 * BookBat visual verification for 1.0.2.
 *
 * Drives a real Obsidian 1.15.1 window under Xvfb over CDP in two passes:
 * desktop 1280x800 with isMobile=false, and phone 390x844 with
 * app.emulateMobile(true). Each pass walks the checklist: library, book,
 * reader, table of contents, highlighting, saving to a note, opening the note,
 * jumping back, settings and one dialog. PNGs go to
 * docs/screenshots/1.0.2/visual/; console errors fail the run.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connect, waitFor } from "./lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
const OUT = join(REPO, "docs", "screenshots", "1.0.2", "visual");
const QUOTE = "The lighthouse keeper counted the boats twice before dawn.";
const NOTE = "Check how early the counting starts.";
const BOOK = "bookbat-sample.epub";
const NOTE_PATH = "Books/The BookBat Sample.md";

mkdirSync(OUT, { recursive: true });

const consoleErrors = [];
function noteError(text) {
  consoleErrors.push(text);
  console.error(`  ! ${text}`);
}

const cdp = await connect(Number(process.env.BOOKBAT_CDP_PORT ?? 9222), (event) => {
  if (event.method === "Runtime.exceptionThrown") {
    const details = event.params.exceptionDetails;
    noteError(details.exception?.description ?? details.text);
  }
  if (event.method === "Runtime.consoleAPICalled" && event.params.type === "error") {
    noteError(event.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" "));
  }
  if (
    event.method === "Log.entryAdded" &&
    event.params.entry.level === "error" &&
    event.params.entry.source !== "network"
  ) {
    noteError(event.params.entry.text);
  }
});
const { evaluate, send, screenshot } = cdp;

const shots = [];
function record(text) {
  console.log(`✓ ${text}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

async function shot(name) {
  // Export shows a transient notice; it is not part of the screen under test.
  await evaluate("Array.from(document.querySelectorAll('.notice')).forEach((notice) => notice.remove()); true");
  await new Promise((resolve) => setTimeout(resolve, 250));
  writeFileSync(join(OUT, name), await screenshot());
  shots.push(name);
  record(`screenshot ${name}`);
}

async function setViewport(width, height, mobile) {
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile,
    screenWidth: width,
    screenHeight: height,
  });
}

async function setTheme(theme) {
  const result = await evaluate(`(async () => {
    const dark = ${theme === "dark"};
    try { app.vault.setConfig("theme", dark ? "moonstone" : "obsidian"); } catch (error) {}
    document.body.classList.toggle("theme-dark", dark);
    document.body.classList.toggle("theme-light", !dark);
    await new Promise((resolve) => setTimeout(resolve, 250));
    return document.body.classList.contains("theme-dark");
  })()`);
  assert(result === (theme === "dark"), `theme should be ${theme}`);
  record(`theme ${theme}`);
}

async function waitForApp() {
  await waitFor(
    evaluate,
    "typeof app !== 'undefined' && app.workspace && app.workspace.layoutReady === true",
    { timeoutMs: 60000 },
  );
}

async function enablePlugin() {
  const enabled = await evaluate(`(async () => {
    if (app.plugins.plugins.bookbat) return true;
    await app.plugins.setEnable(true);
    await app.plugins.enablePlugin("bookbat");
    return !!app.plugins.plugins.bookbat;
  })()`);
  assert(enabled === true, "BookBat should be enabled");
  return evaluate("app.plugins.plugins.bookbat.manifest.version");
}

async function resetState() {
  await evaluate(`(async () => {
    const note = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE_PATH)});
    if (note) await app.vault.delete(note, true);
    const plugin = app.plugins.plugins.bookbat;
    delete plugin.data.books[${JSON.stringify(BOOK)}];
    await plugin.saveData(plugin.data);
    plugin.settings.theme = "vault";
    plugin.settings.layout = "paged";
    plugin.settings.columns = 1;
    await plugin.saveSettings();
    return true;
  })()`);
}

async function closeSettings() {
  await evaluate("(() => { app.setting.close(); return true; })()");
  await new Promise((resolve) => setTimeout(resolve, 300));
}

async function pressEscape() {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await new Promise((resolve) => setTimeout(resolve, 300));
}

async function openLibrary() {
  await evaluate("app.commands.executeCommandById('bookbat:open-library')");
  await waitFor(evaluate, "!!document.querySelector('.bookbat-library .bb-book-card')");
}

async function openReader() {
  await evaluate("document.querySelector('.bookbat-library .bb-book-card').click()");
  await waitFor(evaluate, "!!document.querySelector('.bookbat-reader-view .bb-root .bb-chapter')");
}

async function checkReader() {
  const info = await evaluate(`(() => {
    const chapter = document.querySelector('.bookbat-reader-view .bb-chapter');
    const root = document.querySelector('.bookbat-reader-view .bb-root');
    const style = getComputedStyle(root);
    return {
      text: chapter.textContent,
      fontSize: style.fontSize,
      lineHeight: style.lineHeight,
      empty: chapter.textContent.trim().length === 0,
    };
  })()`);
  assert(info.text.includes("A Beginning"), "the first chapter should render");
  assert(info.text.includes(QUOTE), "the chapter prose should render");
  assert(!info.empty, "the reader pane must not be empty");
  assert(info.fontSize === "18px", `font size should come from settings (got ${info.fontSize})`);
  record(`reader shows the chapter at ${info.fontSize}, line-height ${info.lineHeight}`);
}

async function openToc() {
  const hidden = await evaluate("document.querySelector('.bb-toc')?.classList.contains('is-hidden')");
  if (hidden) await evaluate("document.querySelector('.bb-actions button[aria-label=\"Table of contents\"]').click()");
  await waitFor(evaluate, "(() => { const p = document.querySelector('.bb-toc'); return !!p && !p.classList.contains('is-hidden'); })()");
  const count = await evaluate("document.querySelectorAll('.bb-toc-entry').length");
  assert(count >= 3, `the table of contents should list the chapters (got ${count})`);
  record(`table of contents lists ${count} entries`);
}

async function selectPassage() {
  const result = await evaluate(`(async () => {
    const root = document.querySelector('.bookbat-reader-view .bb-chapter');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const needle = ${JSON.stringify(QUOTE)};
    let node;
    while ((node = walker.nextNode())) {
      const index = (node.textContent || "").indexOf(needle);
      if (index === -1) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + needle.length);
      const selection = document.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.querySelector('.bookbat-reader-view .bb-root').dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
      return { selected: range.toString(), palette: !!document.querySelector('.bb-palette.is-visible') };
    }
    return { selected: "", palette: false };
  })()`);
  assert(result.selected === QUOTE, `the selection should cover the sentence (got ${result.selected})`);
  assert(result.palette === true, "the colour palette should appear for a selection");
  record("selecting a passage opens the colour palette");
}

async function saveHighlight() {
  await evaluate("document.querySelector('.bb-swatch--yellow').click()");
  await waitFor(evaluate, "!!document.querySelector('.bookbat-reader-view mark.bb-hl[data-hl]')");
  const hidden = await evaluate("document.querySelector('.bb-highlights')?.classList.contains('is-hidden')");
  if (hidden) await evaluate("document.querySelector('.bb-actions button[aria-label=\"Highlights\"]').click()");
  await waitFor(evaluate, "!!document.querySelector('.bb-highlights .bb-highlight-note')");
  await evaluate(`(() => {
    const box = document.querySelector('.bb-highlights .bb-highlight-note');
    box.value = ${JSON.stringify(NOTE)};
    box.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  await waitFor(
    evaluate,
    `(() => {
      const record = app.plugins.plugins.bookbat.data.books[${JSON.stringify(BOOK)}];
      return !!record && record.highlights.length === 1 && record.highlights[0].note === ${JSON.stringify(NOTE)};
    })()`,
  );
  record("the highlight is stored with its note");
}

async function exportNote() {
  await evaluate("app.commands.executeCommandById('bookbat:export-highlights')");
  const text = await waitFor(
    evaluate,
    `(async () => {
      const file = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE_PATH)});
      if (!file) return false;
      const text = await app.vault.read(file);
      return text.includes(${JSON.stringify(QUOTE)}) ? text : false;
    })()`,
  );
  assert(text.includes(`**Note:** ${NOTE}`), "the exported note should carry the note");
  assert(text.includes("obsidian://bookbat?action=locate"), "the exported note should carry a back-link");
  record(`export wrote ${NOTE_PATH}`);
  return text;
}

async function openNote() {
  await evaluate(`(async () => {
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE_PATH)});
    const leaf = app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: "markdown", state: { file: file.path, mode: "preview" }, active: true });
    return true;
  })()`);
  await waitFor(evaluate, "!!document.querySelector('.markdown-preview-view a[href^=\"obsidian://bookbat\"]')");
  await evaluate(`(() => {
    const scroller = [".markdown-preview-view", ".markdown-reading-view", ".view-content"]
      .map((selector) => document.querySelector(selector))
      .find((element) => element && element.scrollHeight > element.clientHeight + 4);
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    return !!scroller;
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 350));
  record("the note opens in reading view with its back-link");
}

async function jumpBack() {
  await evaluate(`(() => {
    const link = document.querySelector('.markdown-preview-view a[href^="obsidian://bookbat"]');
    link.click();
    return true;
  })()`);
  await waitFor(
    evaluate,
    "!!document.querySelector('.bookbat-reader-view mark.bb-hl--active')",
    { timeoutMs: 10000, intervalMs: 100 },
  );
  record("the back-link returns to the highlighted passage");
}

async function openSettings() {
  await evaluate(`(async () => {
    try { app.vault.setConfig("settingsPopoutWindow", false); } catch (error) {}
    await app.setting.open();
    await app.setting.openTabById("bookbat");
    return true;
  })()`);
  await waitFor(
    evaluate,
    "(() => (document.querySelector('.modal-container')?.innerText ?? '').includes('Font size'))()",
  );
  record("the settings page shows the BookBat controls");
}

async function openDialog() {
  await evaluate("app.commands.executeCommandById('bookbat:open-book')");
  await waitFor(evaluate, "!!document.querySelector('.prompt input')");
  record("the book picker dialog opens");
}

async function closeDialog() {
  await pressEscape();
  await new Promise((resolve) => setTimeout(resolve, 300));
}

try {
  await waitForApp();
  const version = await enablePlugin();
  record(`Obsidian ${version} is ready`);

  // ---------- desktop pass ----------
  await setViewport(1280, 800, false);
  await resetState();
  await setTheme("light");
  await openLibrary();
  await waitFor(
    evaluate,
    "(() => { const title = document.querySelector('.bb-book-title')?.textContent; return title === 'The BookBat Sample' ? title : false; })()",
  );
  record(`library shows ${await evaluate("document.querySelector('.bb-book-author')?.textContent")}`);
  await shot("desktop-01-library-light.png");

  await openReader();
  await checkReader();
  await shot("desktop-02-reader-light.png");

  await openToc();
  await shot("desktop-03-toc-light.png");

  await selectPassage();
  await shot("desktop-04-highlight-palette-light.png");

  await saveHighlight();
  await shot("desktop-05-highlight-saved-light.png");

  await exportNote();
  await openNote();
  await shot("desktop-06-note-light.png");

  await jumpBack();
  await shot("desktop-07-backlink-light.png");

  await setTheme("dark");
  await shot("desktop-08-reader-dark.png");

  await openSettings();
  await shot("desktop-09-settings-dark.png");
  await closeSettings();
  await setTheme("light");
  await openSettings();
  await shot("desktop-10-settings-light.png");
  await closeSettings();

  await openDialog();
  await shot("desktop-11-dialog-light.png");
  await closeDialog();

  // ---------- phone pass ----------
  const emulate = await evaluate("typeof app.emulateMobile === 'function'");
  assert(emulate === true, "app.emulateMobile should exist for the phone pass");
  await evaluate("(async () => { app.emulateMobile(true); return true; })()");
  await new Promise((resolve) => setTimeout(resolve, 3000));
  await waitForApp();
  await enablePlugin();
  await setViewport(390, 844, true);
  const isMobile = await evaluate("app.isMobile === true || (window.Platform && Platform.isMobile) === true");
  assert(isMobile === true, "Obsidian should report isMobile=true in the phone pass");
  record("phone pass: isMobile=true, viewport 390x844");

  await setTheme("light");
  await resetState();
  await openLibrary();
  await shot("phone-01-library-light.png");

  await openReader();
  await checkReader();
  await shot("phone-02-reader-light.png");

  await openToc();
  await shot("phone-03-toc-light.png");

  await selectPassage();
  await saveHighlight();
  await shot("phone-04-highlight-light.png");

  await exportNote();
  await openNote();
  await shot("phone-05-note-light.png");
  await jumpBack();

  await setTheme("dark");
  await shot("phone-06-reader-dark.png");

  await openSettings();
  await shot("phone-07-settings-dark.png");
  await closeSettings();

  await setTheme("light");
  await openDialog();
  await shot("phone-08-dialog-light.png");
  await closeDialog();

  if (consoleErrors.length > 0) {
    console.error(`\n${consoleErrors.length} console error(s):`);
    for (const error of consoleErrors) console.error(`  - ${error}`);
    process.exitCode = 1;
  } else {
    record(`no console errors; ${shots.length} screenshots in ${OUT}`);
  }
} finally {
  cdp.close();
}
