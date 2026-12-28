import { App, type MarkdownView, Platform, Plugin, PluginSettingTab, Setting, addIcon } from "obsidian";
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
  private readonly settingsCompartment = new Compartment();

  // A new object on every load lets delayed callbacks recognize an old plugin instance.
  private session?: { layoutReady: boolean };
  private settingsQueue = Promise.resolve();
  private settingsTab: TaskHiderSettingTab;

  toggleCompletedTaskView() {
    return this.syncSettings({ hiddenState: !this.settings.hiddenState });
  }

  onExternalSettingsChange() {
    return this.syncSettings();
  }

  // Apply local changes immediately. Serialize reads and writes so a second toggle
  // or a sync notification can't cause an older snapshot to replace a newer one.
  syncSettings(change?: Partial<TaskHiderSettings>): Promise<void> {
    const session = this.session;
    if (!session) return Promise.resolve();
    if (change) this.applySettings(change);

    const task = this.settingsQueue.then(async () => {
      // Sync may already have replaced data.json before Obsidian notifies us.
      // Merge just the local field into the latest preferences.
      const data = await this.loadData();
      if (session !== this.session) return;
      const next: TaskHiderSettings = { ...DEFAULT_SETTINGS, ...data, ...change };
      if (change) await this.saveData(next);

      // Only the last queued operation can reconcile the UI with disk.
      if (session !== this.session || task !== this.settingsQueue) return;
      const refreshTab =
        next.hideSubBullets !== this.settings.hideSubBullets ||
        next.showStatusBar !== this.settings.showStatusBar;
      this.applySettings(next);
      if (refreshTab && this.settingsTab.containerEl?.isConnected) {
        this.settingsTab.display();
      }
    }).catch((error) => {
      console.error("Failed to sync Completed Task Display settings:", error);
    });
    this.settingsQueue = task;
    return task;
  }

  private applySettings(next: Partial<TaskHiderSettings>) {
    const { hiddenState, hideSubBullets, showStatusBar } = this.settings;
    // Newly opened editors use the object captured by createEditorExtension().
    Object.assign(this.settings, next);
    const toggled = hiddenState !== this.settings.hiddenState;
    const visibilityChanged = toggled || hideSubBullets !== this.settings.hideSubBullets;
    if (visibilityChanged) this.updateEditorExtensions();
    if (!this.session?.layoutReady) return;
    if (visibilityChanged) this.updateBodyClasses();
    if (showStatusBar !== this.settings.showStatusBar || (toggled && this.statusBar)) {
      this.updateStatusBar();
    }
  }

  private updateStatusBar() {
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
  private updateBodyClasses() {
    document.body.toggleClass("hide-completed-tasks", this.settings.hiddenState);
    document.body.toggleClass("hide-sub-bullets", this.settings.hideSubBullets);
  }

  /**
   * Create the CodeMirror extension with current settings
   */
  private createEditorExtension(): Extension {
    return [
      this.settingsCompartment.of(taskHiderSettingsFacet.of(this.settings)),
      hideTasksField,
    ];
  }

  /**
   * Update all editor instances to use the new settings
   */
  private updateEditorExtensions() {
    this.app.workspace.iterateAllLeaves((leaf) => {
      try {
        if (leaf.view.getViewType() !== "markdown") return;
        const editor = (leaf.view as MarkdownView).editor;
        const cm = (editor as typeof editor & { cm?: EditorView })?.cm;
        cm?.dispatch({
          // Only reconfigure this plugin. No text or selection changes to filter.
          filter: false,
          effects: this.settingsCompartment.reconfigure(taskHiderSettingsFacet.of(this.settings)),
        });
      } catch (error) {
        // A broken editor must not prevent updates to the rest of the vault.
        console.error("Failed to update Completed Task Display in one editor:", error);
      }
    });
  }

  async onload() {
    // Let Obsidian report failures in the required startup steps.
    const session = { layoutReady: false };
    this.session = session;
    this.settingsQueue = this.loadData().then((data) => {
      if (this.session === session) this.settings = { ...DEFAULT_SETTINGS, ...data };
    });
    await this.settingsQueue;
    if (this.session !== session) return;

    const toggle = () => this.toggleCompletedTaskView();
    this.addCommand({
      id: "toggle-completed-task-view",
      name: "Toggle Completed Task View",
      icon: "list-checks",
      callback: toggle,
    });
    this.registerEditorExtension(this.createEditorExtension());
    this.settingsTab = new TaskHiderSettingTab(this.app, this);
    this.addSettingTab(this.settingsTab);

    this.app.workspace.onLayoutReady(() => {
      if (this.session !== session) return;
      session.layoutReady = true;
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

  onunload() {
    const ready = this.session?.layoutReady;
    this.session = undefined;
    this.statusBar = null;
    if (ready) {
      document.body.toggleClass("hide-completed-tasks", false);
      document.body.toggleClass("hide-sub-bullets", false);
    }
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
          toggle.setValue(this.plugin.settings.showStatusBar)
            .onChange((showStatusBar) => this.plugin.syncSettings({ showStatusBar })),
        );
    }

    new Setting(containerEl)
      .setName("Hide sub-bullets")
      .setDesc(
        "In Edit/Live Preview mode: hide sub-bullets (indented items) beneath completed tasks. Note: In Reading view, sub-bullets are automatically hidden with their parent task.",
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.hideSubBullets)
          .onChange((hideSubBullets) => this.plugin.syncSettings({ hideSubBullets })),
      );
  }
}

const taskShowIcon = `<svg aria-hidden="true" focusable="false" data-prefix="fal" data-icon="tasks" class="svg-inline--fa fa-tasks fa-w-16" role="img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="currentColor" d="M145.35 207a8 8 0 0 0-11.35 0l-71 71-39-39a8 8 0 0 0-11.31 0L1.35 250.34a8 8 0 0 0 0 11.32l56 56a8 8 0 0 0 11.31 0l88-88a8 8 0 0 0 0-11.32zM62.93 384c-17.67 0-32.4 14.33-32.4 32s14.73 32 32.4 32a32 32 0 0 0 0-64zm82.42-337A8 8 0 0 0 134 47l-71 71-39-39a8 8 0 0 0-11.31 0L1.35 90.34a8 8 0 0 0 0 11.32l56 56a8 8 0 0 0 11.31 0l88-88a8 8 0 0 0 0-11.32zM503 400H199a8 8 0 0 0-8 8v16a8 8 0 0 0 8 8h304a8 8 0 0 0 8-8v-16a8 8 0 0 0-8-8zm0-320H199a8 8 0 0 0-8 8v16a8 8 0 0 0 8 8h304a8 8 0 0 0 8-8V88a8 8 0 0 0-8-8zm0 160H199a8 8 0 0 0-8 8v16a8 8 0 0 0 8 8h304a8 8 0 0 0 8-8v-16a8 8 0 0 0-8-8z"></path></svg>`;
