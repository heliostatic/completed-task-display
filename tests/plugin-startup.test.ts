import { EditorState, type Extension, type TransactionSpec } from "@codemirror/state";
import { App, Platform, type PluginManifest, Setting } from "obsidian";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hideTasksField, type TaskHiderSettings } from "../decorations";
import TaskHiderPlugin from "../main";

function setup({ deferLayout = false } = {}) {
  const toggleClass = vi.fn();
  vi.stubGlobal("document", { body: { toggleClass } });
  let ready: () => void;
  let registered: Extension;
  const leaves: unknown[] = [];
  function openEditor(extra: Extension = []) {
    let state = EditorState.create({
      doc: "- [ ] Open\n- [x] Done",
      extensions: [registered, extra],
    });
    const cm = {
      dispatch(spec: TransactionSpec) {
        state = state.update(spec).state;
      },
    };
    leaves.push({ view: { getViewType: () => "markdown", editor: { cm } } });
    return () => state.field(hideTasksField).size;
  }
  const app = Object.assign(new App(), {
    workspace: {
      onLayoutReady(callback: () => void) {
        ready = callback;
        if (!deferLayout) ready();
      },
      iterateAllLeaves: (visit: (leaf: unknown) => void) => leaves.forEach(visit),
    },
  });
  const plugin = new TaskHiderPlugin(app, {} as PluginManifest);
  let decorations: () => number;
  vi.spyOn(plugin, "registerEditorExtension").mockImplementation((extensions) => {
    registered = extensions;
    decorations = openEditor();
  });
  const command = vi.spyOn(plugin, "addCommand");
  const tab = vi.spyOn(plugin, "addSettingTab");
  const status = vi.spyOn(plugin, "addStatusBarItem");
  const ribbon = vi.spyOn(plugin, "addRibbonIcon");
  let disk: Partial<TaskHiderSettings> = {};
  const replaceOnDisk = (data: Partial<TaskHiderSettings>) => {
    disk = { ...data };
  };
  const load = vi.spyOn(plugin, "loadData").mockImplementation(async () => ({ ...disk }));
  const save = vi.spyOn(plugin, "saveData").mockImplementation(async (data) => replaceOnDisk(data));
  const toggle = () => command.mock.calls[0][0].callback!();
  return {
    plugin, toggleClass, command, tab, status, ribbon, save, toggle, openEditor,
    load, replaceOnDisk, ready: () => ready(), decorations: () => decorations(),
  };
}

afterEach(() => {
  Platform.isMobile = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("plugin startup and toggle (#46)", () => {
  it("skips the mobile status bar and toggles both views without a ribbon", async () => {
    Platform.isMobile = true;
    const { plugin, toggleClass, command, tab, status, ribbon, save, toggle, decorations } = setup();
    ribbon.mockImplementation(() => {
      throw new Error("No ribbon");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await plugin.onload();

    expect(status).not.toHaveBeenCalled();
    expect(command).toHaveBeenCalledWith(expect.objectContaining({
      id: "toggle-completed-task-view",
      name: "Toggle Completed Task View",
      icon: "list-checks",
    }));
    const settings = tab.mock.calls[0][0];
    Object.assign(settings.containerEl, { empty: vi.fn(), createEl: vi.fn() });
    const names = vi.spyOn(Setting.prototype, "setName");
    settings.display();
    expect(names).not.toHaveBeenCalledWith("Show status bar message");
    expect(names).toHaveBeenCalledWith("Hide sub-bullets");

    expect(toggleClass).toHaveBeenCalledWith("hide-completed-tasks", true);
    expect(decorations()).toBe(2);
    await toggle();
    expect(decorations()).toBe(0);
    expect(toggleClass).toHaveBeenCalledWith("hide-completed-tasks", false);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      hiddenState: false, showStatusBar: true,
    }));
    toggleClass.mockClear();
    await toggle();
    expect(decorations()).toBe(2);
    expect(toggleClass).toHaveBeenCalledWith("hide-completed-tasks", true);
    expect(toggleClass).toHaveBeenCalledWith("hide-sub-bullets", false);
    expect(status).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("keeps desktop controls working if status bar creation fails", async () => {
    const { plugin, status, ribbon, toggle, decorations, save } = setup();
    status.mockImplementation(() => {
      throw new Error("No status bar");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await plugin.onload();
    expect(log).toHaveBeenCalled();
    expect(ribbon).toHaveBeenCalledOnce();
    await toggle();
    expect(decorations()).toBe(0);
    expect(save).toHaveBeenCalledOnce();
  });

  it("updates one desktop indicator and removes it when disabled", async () => {
    const { plugin, status, toggle } = setup();
    const item = { setText: vi.fn(), remove: vi.fn() };
    status.mockReturnValue(item as unknown as HTMLElement);
    await plugin.onload();
    expect(item.setText).toHaveBeenCalledWith("Hiding Completed Tasks");
    await toggle();
    expect(item.setText).toHaveBeenLastCalledWith("Showing Completed Tasks");
    expect(status).toHaveBeenCalledOnce();
    await plugin.syncSettings({ showStatusBar: false });
    expect(item.remove).toHaveBeenCalledOnce();
  });

  it("reports a settings read failure to Obsidian", async () => {
    const { plugin, command, load } = setup();
    load.mockRejectedValue(new Error("Cannot read settings"));
    await expect(plugin.onload()).rejects.toThrow("Cannot read settings");
    expect(command).not.toHaveBeenCalled();
  });
});

describe("editor isolation", () => {
  it("keeps a throwing edit filter out of the display-only transaction", async () => {
    const { plugin, openEditor, toggle } = setup();
    await plugin.onload();
    const count = openEditor(EditorState.transactionFilter.of(() => {
      throw new Error("Filter expects a document edit");
    }));
    await toggle();
    expect(count()).toBe(0);
  });

  it("updates other leaves, status, Reading view and disk when one editor throws", async () => {
    const { plugin, openEditor, decorations, status, toggleClass, toggle, save } = setup();
    const item = { setText: vi.fn() };
    status.mockReturnValue(item as unknown as HTMLElement);
    await plugin.onload();
    // Extenders still run on unfiltered transactions.
    const error = new Error("Broken editor");
    openEditor(EditorState.transactionExtender.of(() => {
      throw error;
    }));
    const last = openEditor();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await toggle();
    expect(log).toHaveBeenCalledWith(expect.any(String), error);
    expect([decorations(), last()]).toEqual([0, 0]);
    expect(toggleClass).toHaveBeenCalledWith("hide-completed-tasks", false);
    expect(item.setText).toHaveBeenLastCalledWith("Showing Completed Tasks");
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ hiddenState: false }));
  });
});

describe("plugin lifetime", () => {
  it("does not attach UI when the layout becomes ready after unload", async () => {
    const { plugin, toggleClass, ready, status, ribbon } = setup({ deferLayout: true });
    await plugin.onload();
    plugin.onunload();
    toggleClass.mockClear();
    ready();
    expect(toggleClass).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
    expect(ribbon).not.toHaveBeenCalled();
  });

  it("ignores a settings read that finishes after the plugin is disabled", async () => {
    const { plugin, status, ribbon, command } = setup();
    const pending = plugin.onload();
    plugin.onunload();
    await pending;
    expect(command).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
    expect(ribbon).not.toHaveBeenCalled();
  });

  it("removes both body classes and ignores a pending sync after unload", async () => {
    const { plugin, load, replaceOnDisk, toggleClass, status } = setup();
    replaceOnDisk({ hideSubBullets: true, showStatusBar: false });
    await plugin.onload();
    let resolve!: (data: Partial<TaskHiderSettings>) => void;
    load.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const pending = plugin.onExternalSettingsChange();
    await Promise.resolve();
    plugin.onunload();
    expect(toggleClass).toHaveBeenCalledWith("hide-completed-tasks", false);
    expect(toggleClass).toHaveBeenCalledWith("hide-sub-bullets", false);
    toggleClass.mockClear();
    resolve({ showStatusBar: true });
    await pending;
    expect(toggleClass).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
  });
});

describe("synced settings", () => {
  it("applies external changes to open and future editors without writing them back", async () => {
    const { plugin, status, toggleClass, replaceOnDisk, decorations, openEditor, save } = setup();
    const item = { setText: vi.fn(), remove: vi.fn() };
    status.mockReturnValue(item as unknown as HTMLElement);
    await plugin.onload();
    replaceOnDisk({ hiddenState: false, showStatusBar: false, hideSubBullets: true });
    await plugin.onExternalSettingsChange();
    const newEditor = openEditor();
    expect([decorations(), newEditor()]).toEqual([0, 0]);
    expect(toggleClass).toHaveBeenCalledWith("hide-completed-tasks", false);
    expect(toggleClass).toHaveBeenCalledWith("hide-sub-bullets", true);
    expect(item.remove).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
  });

  it("retains rapid local changes while a sync notification is pending", async () => {
    const { plugin, load, replaceOnDisk, toggle, decorations, save } = setup();
    await plugin.onload();
    let resolve!: (data: Partial<TaskHiderSettings>) => void;
    load.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const pending = plugin.onExternalSettingsChange();
    await Promise.resolve();
    const first = toggle();
    const second = plugin.syncSettings({ hideSubBullets: true });
    expect(decorations()).toBe(0);
    replaceOnDisk({ showStatusBar: false });
    resolve({ hiddenState: true });
    await Promise.all([pending, first, second]);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith({
      hiddenState: false, showStatusBar: false, hideSubBullets: true,
    });
    expect(decorations()).toBe(0);
  });

  it("leaves disk untouched on read failure and retries on the next change", async () => {
    const { plugin, load, save, toggle, replaceOnDisk } = setup();
    await plugin.onload();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    replaceOnDisk({ showStatusBar: false });
    load.mockRejectedValueOnce(new Error("Temporary read failure"));
    await toggle();
    expect(save).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();
    await toggle();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ showStatusBar: false }));
  });

  it.each([true, false])("keeps a synced desktop preference on mobile (notified=%s)", async (notify) => {
    Platform.isMobile = true;
    const { plugin, replaceOnDisk, toggle, save, status } = setup();
    await plugin.onload();
    replaceOnDisk({ showStatusBar: false, hideSubBullets: true });
    if (notify) await plugin.onExternalSettingsChange();
    await toggle();
    expect(save).toHaveBeenCalledWith({
      hiddenState: false, showStatusBar: false, hideSubBullets: true,
    });
    expect(status).not.toHaveBeenCalled();
  });
});
