import { App, Platform, Plugin, PluginSettingTab, Setting, addIcon } from "obsidian";
import { EditorView } from "@codemirror/view";
import { Extension, Compartment } from "@codemirror/state";
import {
  DEFAULT_SETTINGS,
  hideTasksField,
  TaskHiderSettings,
  taskHiderSettingsFacet,
} from "./decorations";

export default class TaskHiderPlugin extends Plugin {
  private statusBar: HTMLElement | null = null;
  settings: TaskHiderSettings;
  private settingsCompartment = new Compartment();

  async toggleCompletedTaskView() {
    this.settings.hiddenState = !this.settings.hiddenState;

    // Toggle body class for preview mode CSS
    document.body.toggleClass("hide-completed-tasks", this.settings.hiddenState);

    this.updateEditorExtensions();
    if (this.statusBar) this.updateStatusBar();
    await this.saveSettings();
  }

  updateStatusBar() {
    // A synced desktop preference can be true even on a phone or tablet.
    if (Platform.isMobile) return;

    try {
      if (!this.settings.showStatusBar) {
        this.statusBar?.remove();
        this.statusBar = null;
        return;
      }

      this.statusBar ??= this.addStatusBarItem();
      this.statusBar.setText(
        this.settings.hiddenState ? "Hiding Completed Tasks" : "Showing Completed Tasks",
      );
    } catch (error) {
      console.error("Failed to update Completed Task Display status bar:", error);
    }
  }

  /**
   * Update body classes to reflect current settings
   */
  updateBodyClasses() {
    document.body.toggleClass("hide-completed-tasks", this.settings.hiddenState);
    document.body.toggleClass("hide-sub-bullets", this.settings.hideSubBullets);
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  /**
   * Create the CodeMirror extension with current settings
   */
  createEditorExtension(): Extension {
    return [
      this.settingsCompartment.of(taskHiderSettingsFacet.of(this.settings)),
      hideTasksField,
    ];
  }

  /**
   * Update all editor instances to use the new settings
   */
  updateEditorExtensions() {
    // Get all markdown views and dispatch compartment reconfigure
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view.getViewType() === "markdown") {
        const view = (leaf.view as any).editor;
        if (view && view.cm) {
          const cm = view.cm as EditorView;

          // Use compartment reconfiguration to update settings
          // This properly updates the facet value without removing Obsidian's extensions
          cm.dispatch({
            effects: this.settingsCompartment.reconfigure(
              taskHiderSettingsFacet.of(this.settings)
            ),
          });
        }
      }
    });
  }

  async onload() {
    // Let Obsidian report failures in the required startup steps.
    await this.loadSettings();
    const toggle = () => this.toggleCompletedTaskView();
    this.addCommand({
      id: "toggle-completed-task-view",
      name: "Toggle Completed Task View",
      icon: "list-checks",
      callback: toggle,
    });
    this.registerEditorExtension(this.createEditorExtension());
    this.addSettingTab(new TaskHiderSettingTab(this.app, this));

    this.app.workspace.onLayoutReady(() => {
      this.updateBodyClasses();
      this.updateStatusBar();

      // Phones can use the command even when the ribbon is unavailable.
      try {
        addIcon("tasks", taskShowIcon);
        this.addRibbonIcon("tasks", "Task Hider", toggle);
      } catch (error) {
        console.error("Failed to add Completed Task Display ribbon button:", error);
      }
    });
  }
}

class TaskHiderSettingTab extends PluginSettingTab {
  plugin: TaskHiderPlugin;

  constructor(app: App, plugin: TaskHiderPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;

    containerEl.empty();

    containerEl.createEl("h2", { text: "Completed Task Display Settings" });

    if (!Platform.isMobile) {
      new Setting(containerEl)
        .setName("Show status bar message")
        .setDesc("Display 'Hiding/Showing Completed Tasks' in the status bar")
        .addToggle((toggle) =>
          toggle.setValue(this.plugin.settings.showStatusBar).onChange(async (value) => {
            this.plugin.settings.showStatusBar = value;
            this.plugin.updateStatusBar();
            await this.plugin.saveSettings();
          }),
        );
    }

    new Setting(containerEl)
      .setName("Hide sub-bullets")
      .setDesc(
        "In Edit/Live Preview mode: hide sub-bullets (indented items) beneath completed tasks. Note: In Reading view, sub-bullets are automatically hidden with their parent task.",
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.hideSubBullets).onChange(async (value) => {
          this.plugin.settings.hideSubBullets = value;
          await this.plugin.saveSettings();

          // Update body classes for CSS
          this.plugin.updateBodyClasses();

          // Update all editor extensions with new settings
          this.plugin.updateEditorExtensions();
        }),
      );
  }
}

const taskShowIcon = `<svg aria-hidden="true" focusable="false" data-prefix="fal" data-icon="tasks" class="svg-inline--fa fa-tasks fa-w-16" role="img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="currentColor" d="M145.35 207a8 8 0 0 0-11.35 0l-71 71-39-39a8 8 0 0 0-11.31 0L1.35 250.34a8 8 0 0 0 0 11.32l56 56a8 8 0 0 0 11.31 0l88-88a8 8 0 0 0 0-11.32zM62.93 384c-17.67 0-32.4 14.33-32.4 32s14.73 32 32.4 32a32 32 0 0 0 0-64zm82.42-337A8 8 0 0 0 134 47l-71 71-39-39a8 8 0 0 0-11.31 0L1.35 90.34a8 8 0 0 0 0 11.32l56 56a8 8 0 0 0 11.31 0l88-88a8 8 0 0 0 0-11.32zM503 400H199a8 8 0 0 0-8 8v16a8 8 0 0 0 8 8h304a8 8 0 0 0 8-8v-16a8 8 0 0 0-8-8zm0-320H199a8 8 0 0 0-8 8v16a8 8 0 0 0 8 8h304a8 8 0 0 0 8-8V88a8 8 0 0 0-8-8zm0 160H199a8 8 0 0 0-8 8v16a8 8 0 0 0 8 8h304a8 8 0 0 0 8-8v-16a8 8 0 0 0-8-8z"></path></svg>`;
