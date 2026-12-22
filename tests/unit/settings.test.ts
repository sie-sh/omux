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
    expect(settings.commandActions).toEqual({ "workspace:move": true, "workspace:next": false });
    expect(settings.ribbonItems).toEqual({ all: false, workspace: true });
  });
});
