import { EditorState, type TransactionSpec } from "@codemirror/state";
import { App, Platform, type PluginManifest, Setting } from "obsidian";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hideTasksField } from "../decorations";
import TaskHiderPlugin from "../main";

function setup() {
  const toggleClass = vi.fn();
  vi.stubGlobal("document", { body: { toggleClass } });
  let state: EditorState;
  const cm = {
    dispatch(spec: TransactionSpec) {
      state = state.update(spec).state;
    },
  };
  const app = Object.assign(new App(), {
    workspace: {
      onLayoutReady: (ready: () => void) => ready(),
      iterateAllLeaves: (visit: (leaf: unknown) => void) =>
        visit({ view: { getViewType: () => "markdown", editor: { cm } } }),
    },
  });
  const plugin = new TaskHiderPlugin(app, {} as PluginManifest);
  vi.spyOn(plugin, "registerEditorExtension").mockImplementation((extensions) => {
    state = EditorState.create({ doc: "- [ ] Open\n- [x] Done", extensions });
  });
  const command = vi.spyOn(plugin, "addCommand");
  const tab = vi.spyOn(plugin, "addSettingTab");
  const status = vi.spyOn(plugin, "addStatusBarItem");
  const ribbon = vi.spyOn(plugin, "addRibbonIcon");
  const save = vi.spyOn(plugin, "saveData");
  const toggle = () => command.mock.calls[0][0].callback!();
  const decorations = () => state.field(hideTasksField).size;
  return { plugin, toggleClass, command, tab, status, ribbon, save, toggle, decorations };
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
    expect(toggleClass).toHaveBeenLastCalledWith("hide-completed-tasks", true);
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
    plugin.settings.showStatusBar = false;
    plugin.updateStatusBar();
    expect(item.remove).toHaveBeenCalledOnce();
  });

  it("reports a settings read failure to Obsidian", async () => {
    const { plugin, command } = setup();
    vi.spyOn(plugin, "loadData").mockRejectedValue(new Error("Cannot read settings"));
    await expect(plugin.onload()).rejects.toThrow("Cannot read settings");
    expect(command).not.toHaveBeenCalled();
  });
});
