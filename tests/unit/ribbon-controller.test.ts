import { beforeEach, describe, expect, test } from "bun:test";
import { actionById } from "../../src/core/actions";
import type { RibbonControllerHost } from "../../src/features/ribbon-controller";
import { mock } from "bun:test";

const platform = { isMobile: false };
mock.module("obsidian", () => ({
  Platform: platform,
}));

// Dynamic import is required to install the Obsidian runtime mock before the controller module loads.
const { RibbonController, isLeftRibbonState, removeRibbonItem } =
  await import("../../src/features/ribbon-controller");

interface FakeElement {
  removed: boolean;
  remove(): void;
}

function createSubject() {
  const settings: Record<string, boolean> = {};
  const elements = new Map<string, FakeElement>();
  const icons = new Map<string, string>();
  let adds = 0;
  let removes = 0;

  const host: RibbonControllerHost = {
    addRibbonIcon(icon, title, _callback) {
      adds += 1;
      const el: FakeElement = {
        removed: false,
        remove() {
          this.removed = true;
        },
      };
      elements.set(title, el);
      icons.set(title, icon);
      return el as unknown as HTMLElement;
    },
    removeRibbonIcon(title, element) {
      removes += 1;
      const el = elements.get(title);
      if (el) {
        expect(element as unknown as FakeElement).toBe(el);
        el.remove();
        elements.delete(title);
        icons.delete(title);
      }
    },
    isActionEnabled(id) {
      return settings[id] ?? actionById(id)?.ribbon?.defaultEnabled ?? false;
    },
    context() {
      return {} as never;
    },
    reportError() {},
  };

  return {
    controller: new RibbonController(host),
    settings,
    elements,
    icons,
    counts: () => ({ adds, removes }),
  };
}

describe("RibbonController registration", () => {
  beforeEach(() => {
    platform.isMobile = false;
  });

  test("registers only default-enabled ribbon actions and toggles registry entries", () => {
    const { controller, settings, elements, icons, counts } = createSubject();
    controller.setup();

    expect([...elements.keys()]).toEqual(["Omux: Open All…", "Omux: Open Workspace…"]);
    expect(counts()).toEqual({ adds: 2, removes: 0 });

    settings.sidebar = true;
    controller.sync();
    expect(elements.has("Omux: Open Sidebar…")).toBe(true);
    expect(icons.get("Omux: Open Sidebar…")).toBe("lucide-panel-right");
    expect(counts()).toEqual({ adds: 3, removes: 0 });

    controller.sync();
    expect(elements.size).toBe(3);
    expect(counts()).toEqual({ adds: 3, removes: 0 });

    settings.sidebar = false;
    controller.sync();
    expect(elements.has("Omux: Open Sidebar…")).toBe(false);
    expect(counts()).toEqual({ adds: 3, removes: 1 });

    controller.sync();
    expect(counts()).toEqual({ adds: 3, removes: 1 });

    settings.sidebar = true;
    controller.sync();
    expect(elements.has("Omux: Open Sidebar…")).toBe(true);
    expect(elements.size).toBe(3);
    expect(counts()).toEqual({ adds: 4, removes: 1 });

    const sidebarEl = elements.get("Omux: Open Sidebar…");
    controller.destroy();
    expect(elements.size).toBe(0);
    expect(sidebarEl?.removed).toBe(true);
    expect(counts()).toEqual({ adds: 4, removes: 4 });
  });

  test("does not register desktop-only ribbon actions on mobile", () => {
    platform.isMobile = true;
    const { controller, settings, elements } = createSubject();
    settings.sidebar = true;
    settings.all = false;
    settings.workspace = false;
    controller.setup();
    expect(elements.size).toBe(0);
  });
});

describe("removeRibbonItem", () => {
  test("splices the matching item from the Obsidian ribbon registry and notifies", () => {
    const items = [
      { id: "omux:Omux: Open All…", title: "Omux: Open All…", hidden: false },
      { id: "omux:Omux: Open Sidebar…", title: "Omux: Open Sidebar…", hidden: false },
      { id: "other:Thing", title: "Other", hidden: false },
    ];
    let saves = 0;
    const ribbon = {
      items,
      onChange(save: boolean) {
        saves += 1;
        expect(save).toBe(false);
      },
    };
    expect(isLeftRibbonState(ribbon)).toBe(true);

    removeRibbonItem(ribbon, "omux:Omux: Open Sidebar…", "Omux: Open Sidebar…");
    expect(items.map((item) => item.id)).toEqual(["omux:Omux: Open All…", "other:Thing"]);
    expect(saves).toBe(1);

    removeRibbonItem(ribbon, "omux:missing", "Missing");
    expect(saves).toBe(1);
    expect(isLeftRibbonState({ items: [{ id: 1 }], onChange() {} })).toBe(false);
  });
});
