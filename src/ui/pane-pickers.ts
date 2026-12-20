import { FuzzyMatch, FuzzySuggestModal, setIcon } from "obsidian";
import type OmuxPlugin from "../main";
import type { PaneOption } from "../types";

export class PanePickerModal extends FuzzySuggestModal<PaneOption> {
  private plugin: OmuxPlugin;

  constructor(plugin: OmuxPlugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.setPlaceholder("Pick a sidebar pane to add…");
    this.emptyStateText = "No available panes";
  }

  getItems(): PaneOption[] {
    return this.plugin.sidebars.getAvailablePanes();
  }

  getItemText(item: PaneOption): string {
    return `${item.label} ${item.type}`;
  }

  renderSuggestion(item: FuzzyMatch<PaneOption>, el: HTMLElement): void {
    const pane = item.item;
    const row = el.createDiv({ cls: "omux-pane-row" });
    const title = row.createDiv({ cls: "omux-pane-title" });
    if (pane.icon) {
      const icon = title.createSpan({ cls: "omux-pane-icon" });
      setIcon(icon, pane.icon);
    }
    title.createSpan({ text: pane.label });
    row.createDiv({ cls: "omux-pane-type", text: pane.type });
  }

  onChooseItem(item: PaneOption): void {
    this.close();
    void this.plugin.sidebars.pickOrFocusPane(item.type).then((handled) => {
      if (!handled) new SidePickerModal(this.plugin, item).open();
    });
  }
}

export class SidePickerModal extends FuzzySuggestModal<"left" | "right"> {
  private plugin: OmuxPlugin;
  private pane: PaneOption;

  constructor(plugin: OmuxPlugin, pane: PaneOption) {
    super(plugin.app);
    this.plugin = plugin;
    this.pane = pane;
    this.setPlaceholder(`Add "${pane.label}" to which sidebar?`);
    this.emptyStateText = "No sidebars";
  }

  getItems(): Array<"left" | "right"> {
    return this.plugin.sidebars.getOrderedSides();
  }

  getItemText(item: "left" | "right"): string {
    return item === "left" ? "Left sidebar" : "Right sidebar";
  }

  renderSuggestion(item: FuzzyMatch<"left" | "right">, el: HTMLElement): void {
    const side = item.item;
    const row = el.createDiv({ cls: "omux-side-row" });
    const icon = row.createSpan({ cls: "omux-pane-icon" });
    setIcon(icon, side === "left" ? "panel-left" : "panel-right");
    row.createSpan({ text: side === "left" ? "Left sidebar" : "Right sidebar" });
  }

  onChooseItem(item: "left" | "right"): void {
    this.close();
    void this.plugin.sidebars.addPane(item, this.pane.type);
  }
}
