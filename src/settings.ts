import { App, PluginSettingTab, Setting } from "obsidian";
import type BookBatPlugin from "./main.ts";
import type { BookBatSettings } from "./types.ts";

export class BookBatSettingTab extends PluginSettingTab {
  plugin: BookBatPlugin;

  constructor(app: App, plugin: BookBatPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "BookBat" });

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
            const allowed: BookBatSettings["theme"][] = ["vault", "light", "sepia", "dark"];
            const theme = allowed.find((candidate) => candidate === value) ?? "vault";
            this.plugin.settings.theme = theme;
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
