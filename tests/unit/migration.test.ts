import { describe, expect, test } from "bun:test";
import {
  defaultOmuxSettings,
  migrateOmuxData,
  OMUX_DATA_VERSION,
} from "../../src/core/migration";

describe("whole-data migration", () => {
  test("migrates old workspace setup and sidebar presets to the new schema", () => {
    const oldData = {
      version: 1,
      settings: {
        autoSelectSidebarWithPane: false,
        saveSidebarDimensions: true,
        captureSidebarOpenState: false,
        debugLogging: true,
      },
      workspaces: {
        active: "work",
        recent: ["work", "notes"],
        items: {
          work: {
            main: {
              type: "split",
              direction: "vertical",
              children: [
                {
                  type: "tabs",
                  currentTab: 1,
                  children: [
                    { type: "leaf", id: "leaf-a", state: { type: "markdown", state: { file: "A.md" } } },
                    { type: "leaf", id: "leaf-b", state: { type: "markdown", state: { file: "B.md" } }, pinned: true },
                  ],
                },
              ],
            },
            activeLeafId: "leaf-b",
          },
          notes: {
            main: {
              type: "split",
              direction: "vertical",
              children: [
                { type: "tabs", children: [{ type: "leaf", id: "leaf-c", state: { type: "empty", state: {} } }] },
              ],
            },
          },
        },
      },
      sidebars: {
        active: "file",
        presets: {
          file: {
            left: { tree: ["search"], open: true, width: 320 },
            right: {
              tree: {
                type: "split",
                direction: "horizontal",
                children: [
                  {
                    type: "tabs",
                    currentTab: 1,
                    children: [
                      { type: "leaf", viewType: "outline" },
                      { type: "leaf", viewType: "file-properties" },
                    ],
                  },
                ],
              },
              open: false,
            },
          },
          related: {
            left: { tree: null },
            right: {
              tree: {
                type: "split",
                direction: "horizontal",
                children: [
                  {
                    type: "tabs",
                    children: [{ type: "leaf", viewType: "backlink" }],
                  },
                ],
              },
            },
          },
        },
        mobile: { left: { tree: null }, right: { tree: null } },
      },
      sidebarPresetRecency: ["related", "file"],
      sidebarSideRecency: ["left", "right"],
      paneRecency: ["outline", "search"],
    };

    const migrated = migrateOmuxData(oldData);
    expect(migrated.version).toBe(OMUX_DATA_VERSION);
    expect(migrated.settings).toEqual({
      ...defaultOmuxSettings(),
      uniqueSidebarPanes: false,
      saveSidebarWidth: true,
      captureSidebarOpenState: false,
      debugLogging: true,
    });
    expect(migrated.workspaces?.active).toBe("work");
    const work = migrated.workspaces?.items.work?.surfaces.main;
    expect(work?.activeLeafId).toBe("leaf-b");
    expect(work?.root.type).toBe("split");
    expect(work?.root.children[0]?.type).toBe("tabs");
    const leafB = work?.root.children[0];
    if (leafB?.type !== "tabs") throw new Error("expected tabs");
    expect(leafB.children[1]?.id).toBe("leaf-b");
    expect(leafB.children[1]?.pinned).toBe(true);
    expect(leafB.children[1]?.viewState).toEqual({ type: "markdown", state: { file: "B.md" } });
    expect(leafB.currentTab).toBe(1);

    expect(migrated.sidebars?.active).toBe("file");
    expect(migrated.sidebars?.recent).toEqual(["related", "file"]);
    const file = migrated.sidebars?.presets.file;
    expect(file?.surfaces.left.open).toBe(true);
    expect(file?.surfaces.left.width).toBe(320);
    expect(file?.surfaces.right.open).toBe(false);
    expect(file?.surfaces.right.root.children[0]?.type).toBe("tabs");
    expect(file?.surfaces.right.root.children[0]?.type === "tabs" ? file.surfaces.right.root.children[0].currentTab : undefined).toBe(1);
    const related = migrated.sidebars?.presets.related;
    expect(related?.surfaces.right.root.children[0]?.type).toBe("tabs");
    expect(migrated.sidebarSideRecency).toEqual(["left", "right"]);
    expect(migrated.paneRecency).toEqual(["outline", "search"]);
    expect(migrated.sidebars?.mobile).toBeDefined();
  });

  test("returns defaults for no data and rejects unsupported shapes", () => {
    const empty = migrateOmuxData(null);
    expect(empty.version).toBe(OMUX_DATA_VERSION);
    expect(empty.settings).toEqual(defaultOmuxSettings());
    expect(() => migrateOmuxData([])).toThrow();
    expect(() => migrateOmuxData({ version: OMUX_DATA_VERSION + 1 })).toThrow();
  });
});
