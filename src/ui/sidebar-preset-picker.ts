import { FuzzyMatch, FuzzySuggestModal } from "obsidian";
import type OmuxPlugin from "../main";
import type { SidebarNode, SidebarPreset } from "../types";

function sidebarViewList(node: SidebarNode | null | undefined): string[] {
  const views: string[] = [];
  const walk = (current: SidebarNode | null | undefined): void => {
    if (!current) return;
    if (current.type === "leaf") {
      if (current.viewType) views.push(current.viewType);
      return;
    }
    for (const child of current.children ?? []) walk(child);
  };
  walk(node);
  return views;
}

interface PresetPickItem {
  kind: "preset" | "create" | "new";
  name: string;
}

export class SidebarPresetPickerModal extends FuzzySuggestModal<PresetPickItem> {
  private plugin: OmuxPlugin;

  constructor(plugin: OmuxPlugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.setPlaceholder("Select sidebar preset… (type a new name to create)");
    this.emptyStateText = "No sidebar presets";
    this.setInstructions([
      { command: "↵", purpose: "select or create" },
      { command: "esc", purpose: "cancel" },
    ]);
  }

  getItems(): PresetPickItem[] {
    const items: PresetPickItem[] = this.plugin.sidebars.presetNames.map((name) => ({ kind: "preset", name }));
    items.push({ kind: "new", name: "New sidebar preset" });
    return items;
  }

  getItemText(item: PresetPickItem): string {
    return item.name;
  }

  getSuggestions(query: string): FuzzyMatch<PresetPickItem>[] {
    const matches = super.getSuggestions(query);
    const typed = query.trim();
    if (matches.length === 0 && typed) {
      return [{ item: { kind: "create", name: typed }, match: { score: 0, matches: [] } }];
    }
    return matches;
  }

  renderSuggestion(item: FuzzyMatch<PresetPickItem>, el: HTMLElement): void {
    const pick = item.item;
    if (pick.kind === "create") {
      el.addClass("omux-preset-row", "omux-create-row");
      el.createSpan({ cls: "omux-create-label", text: `Create sidebar preset "${pick.name}"` });
      return;
    }
    if (pick.kind === "new") {
      el.addClass("omux-preset-row", "omux-create-row");
      el.createSpan({ cls: "omux-create-label", text: "New sidebar preset…" });
      return;
    }
    const name = pick.name;
    el.addClass("omux-preset-row");
    const main = el.createDiv({ cls: "omux-session-main" });
    const title = main.createDiv({ cls: "omux-session-title" });
    title.createSpan({ text: name });
    if (name === this.plugin.sidebars.activePresetName) {
      title.createSpan({ cls: "flair mod-pop", text: "active" });
    }
    const preset: SidebarPreset | undefined = this.plugin.sidebars.getPreset(name);
    const summarize = (views: string[]): string => views.join(", ");
    const left = sidebarViewList(preset?.left);
    const right = sidebarViewList(preset?.right);
    const list = main.createDiv({ cls: "omux-session-tabs" });
    if (left.length > 0) list.createDiv({ cls: "omux-session-tab", text: `Left: ${summarize(left)}` });
    if (right.length > 0) list.createDiv({ cls: "omux-session-tab", text: `Right: ${summarize(right)}` });
    if (left.length === 0 && right.length === 0) list.createDiv({ cls: "omux-session-tab", text: "empty" });
  }

  onChooseItem(item: PresetPickItem): void {
    this.close();
    if (item.kind === "new") {
      this.plugin.openNewSidebarPresetModal();
    } else if (item.kind === "create") {
      void this.plugin.sidebars.create(item.name);
    } else {
      void this.plugin.sidebars.select(item.name);
    }
  }
}
