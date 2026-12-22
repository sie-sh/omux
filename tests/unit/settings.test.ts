import { describe, expect, test } from "bun:test";
import { defaultOmuxSettings, normalizeSettings } from "../../src/settings/model";

describe("settings normalization", () => {
  test("fills defaults and maps legacy keys", () => {
    const settings = normalizeSettings({
      autoSelectSidebarWithPane: false,
      saveSidebarDimensions: true,
      captureSidebarOpenState: false,
      debugLogging: true,
    });
    expect(settings).toEqual({
      ...defaultOmuxSettings(),
      uniqueSidebarPanes: false,
      saveSidebarWidth: true,
      captureSidebarOpenState: false,
      debugLogging: true,
    });
  });

  test("keeps only known toggle and symbol keys and groups move actions", () => {
    const settings = normalizeSettings({
      pickerSymbols: { workspace: "^", unknown: "x", actions: "" },
      commandActions: {
        "workspace:move-next": true,
        "workspace:next": false,
        unknown: true,
      },
      ribbonItems: { all: false, workspace: true, unknown: true },
    });
    expect(settings.pickerSymbols).toEqual({ workspace: "^", actions: ">" });
    expect(settings.commandActions).toEqual({ "workspace:swap": true, "workspace:navigate": false });
    expect(settings.ribbonItems).toEqual({ all: false, workspace: true });
    expect(normalizeSettings({ pickerKeybinds: { moveUp: "ctrl-up", moveDown: "alt-down" } }).pickerKeybinds)
      .toEqual({ swapPrevious: "ctrl-up", swapNext: "alt-down" });
    expect(normalizeSettings({ ribbonItems: { individual: true }, pickerSymbols: { workspacesOnly: "#", individual: "$" } }))
      .toMatchObject({ ribbonItems: { panes: true }, pickerSymbols: { entities: "#", items: "$" } });
    expect(normalizeSettings({ commandActions: { "go-anywhere:open-picker": false, "workspace:open-picker": false } }).commandActions)
      .toEqual({ all: false, workspace: false });
  });
});
