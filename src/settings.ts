import { App, PluginSettingTab, Setting, type SettingDefinitionItem } from "obsidian";
import type BookBatPlugin from "./main.ts";
import type { BookBatSettings } from "./types.ts";

function clampNumber(value: unknown, min: number, max: number): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.min(max, Math.max(min, number));
}

const THEMES: BookBatSettings["theme"][] = ["vault", "light", "sepia", "dark"];

export class BookBatSettingTab extends PluginSettingTab {
  plugin: BookBatPlugin;

  constructor(app: App, plugin: BookBatPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  /**
   * Obsidian 1.13.0 and later renders and searches these definitions. Older
   * versions ignore them and call `display()` below.
   */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        type: "group",
        heading: "Reading",
        items: [
          {
            name: "Font size",
            desc: "Body text size in pixels.",
            control: { type: "slider", key: "fontSize", min: 12, max: 32, step: 1 },
          },
          {
            name: "Line height",
            desc: "Multiple of the font size.",
            control: { type: "slider", key: "lineHeight", min: 1.2, max: 2.4, step: 0.05 },
          },
          {
            name: "Reading width",
            desc: "Maximum measure of the text, in characters.",
            control: { type: "slider", key: "measure", min: 40, max: 110, step: 2 },
          },
          {
            name: "Columns",
            desc: "One or two columns in paged layout.",
            control: {
              type: "dropdown",
              key: "columns",
              options: { "1": "One column", "2": "Two columns" },
            },
          },
          {
            name: "Layout",
            desc: "Turn pages sideways, or scroll the chapter.",
            control: {
              type: "dropdown",
              key: "layout",
              options: { paged: "Paged", scroll: "Scroll" },
            },
          },
          {
            name: "Theme",
            desc: "Colours for the reading pane.",
            control: {
              type: "dropdown",
              key: "theme",
              options: { vault: "Match the vault", light: "Light", sepia: "Sepia", dark: "Dark" },
            },
          },
          {
            name: "Notes folder",
            desc: "Where exported highlight notes are written.",
            control: { type: "text", key: "notesFolder", placeholder: "Books" },
          },
          {
            name: "Import folder",
            desc: "Where imported EPUB files are copied inside the vault.",
            control: { type: "text", key: "importFolder", placeholder: "Books" },
          },
        ],
      },
    ];
  }

  getControlValue(key: string): unknown {
    switch (key) {
      case "fontSize":
        return this.plugin.settings.fontSize;
      case "lineHeight":
        return this.plugin.settings.lineHeight;
      case "measure":
        return this.plugin.settings.measure;
      case "columns":
        return String(this.plugin.settings.columns);
      case "layout":
        return this.plugin.settings.layout;
      case "theme":
        return this.plugin.settings.theme;
      case "notesFolder":
        return this.plugin.settings.notesFolder;
      case "importFolder":
        return this.plugin.settings.importFolder;
      default:
        return undefined;
    }
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const settings = this.plugin.settings;
    switch (key) {
      case "fontSize":
        settings.fontSize = clampNumber(value, 12, 32);
        break;
      case "lineHeight":
        settings.lineHeight = clampNumber(value, 1.2, 2.4);
        break;
      case "measure":
        settings.measure = clampNumber(value, 40, 110);
        break;
      case "columns":
        settings.columns = value === "2" ? 2 : 1;
        break;
      case "layout":
        settings.layout = value === "scroll" ? "scroll" : "paged";
        break;
      case "theme":
        settings.theme = THEMES.find((candidate) => candidate === value) ?? "vault";
        break;
      case "notesFolder":
        settings.notesFolder = String(value).trim() || "Books";
        break;
      case "importFolder":
        settings.importFolder = String(value).trim() || "Books";
        break;
      default:
        return;
    }
    await this.plugin.saveSettings();
    this.plugin.refreshReaders();
  }

  /** Fallback for Obsidian versions older than 1.13.0. */
  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl).setName("Reading").setHeading();

    new Setting(containerEl)
      .setName("Font size")
      .setDesc("Body text size in pixels.")
      .addSlider((slider) =>
        slider
          .setLimits(12, 32, 1)
          .setValue(this.plugin.settings.fontSize)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.fontSize = value;
            await this.plugin.saveSettings();
            this.plugin.refreshReaders();
          }),
      );

    new Setting(containerEl)
      .setName("Line height")
      .setDesc("Multiple of the font size.")
      .addSlider((slider) =>
        slider
          .setLimits(1.2, 2.4, 0.05)
          .setValue(this.plugin.settings.lineHeight)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.lineHeight = value;
            await this.plugin.saveSettings();
            this.plugin.refreshReaders();
          }),
      );

    new Setting(containerEl)
      .setName("Reading width")
      .setDesc("Maximum measure of the text, in characters.")
      .addSlider((slider) =>
        slider
          .setLimits(40, 110, 2)
          .setValue(this.plugin.settings.measure)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.measure = value;
            await this.plugin.saveSettings();
            this.plugin.refreshReaders();
          }),
      );

    new Setting(containerEl)
      .setName("Columns")
      .setDesc("One or two columns in paged layout.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("1", "One column")
          .addOption("2", "Two columns")
          .setValue(String(this.plugin.settings.columns))
          .onChange(async (value) => {
            this.plugin.settings.columns = value === "2" ? 2 : 1;
            await this.plugin.saveSettings();
            this.plugin.refreshReaders();
          }),
      );

    new Setting(containerEl)
      .setName("Layout")
      .setDesc("Turn pages sideways, or scroll the chapter.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("paged", "Paged")
          .addOption("scroll", "Scroll")
          .setValue(this.plugin.settings.layout)
          .onChange(async (value) => {
            this.plugin.settings.layout = value === "scroll" ? "scroll" : "paged";
            await this.plugin.saveSettings();
            this.plugin.refreshReaders();
          }),
      );

    new Setting(containerEl)
      .setName("Theme")
      .setDesc("Colours for the reading pane.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("vault", "Match the vault")
          .addOption("light", "Light")
          .addOption("sepia", "Sepia")
          .addOption("dark", "Dark")
          .setValue(this.plugin.settings.theme)
          .onChange(async (value) => {
            this.plugin.settings.theme = THEMES.find((candidate) => candidate === value) ?? "vault";
            await this.plugin.saveSettings();
            this.plugin.refreshReaders();
          }),
      );

    new Setting(containerEl)
      .setName("Notes folder")
      .setDesc("Where exported highlight notes are written.")
      .addText((text) =>
        text.setValue(this.plugin.settings.notesFolder).onChange(async (value) => {
          this.plugin.settings.notesFolder = value.trim() || "Books";
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Import folder")
      .setDesc("Where imported EPUB files are copied inside the vault.")
      .addText((text) =>
        text.setValue(this.plugin.settings.importFolder).onChange(async (value) => {
          this.plugin.settings.importFolder = value.trim() || "Books";
          await this.plugin.saveSettings();
        }),
      );
  }
}
