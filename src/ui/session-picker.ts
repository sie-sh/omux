import { FuzzyMatch, FuzzySuggestModal, setIcon } from "obsidian";
import type OmuxPlugin from "../main";

interface SessionPickItem {
  kind: "session" | "create";
  name: string;
}

function selectedValue<T>(modal: FuzzySuggestModal<T>): T | undefined {
  const chooser = (modal as unknown as {
    chooser?: { selectedItem: number; values?: FuzzyMatch<T>[] | null };
  }).chooser;
  const values = chooser?.values;
  if (!Array.isArray(values) || values.length === 0) return undefined;
  const index = Math.max(0, Math.min(values.length - 1, chooser?.selectedItem ?? 0));
  return values[index]?.item;
}

export type SessionPickerMode = "switch" | "move-tab";

export class SessionPickerModal extends FuzzySuggestModal<SessionPickItem> {
  private plugin: OmuxPlugin;
  private mode: SessionPickerMode;

  constructor(plugin: OmuxPlugin, mode: SessionPickerMode = "switch") {
    super(plugin.app);
    this.plugin = plugin;
    this.mode = mode;
    this.setPlaceholder(mode === "move-tab" ? "Move current tab to session…" : "Switch session… (type a new name to create)");
    this.emptyStateText = mode === "move-tab" ? "No other sessions" : "No saved sessions";
    this.setInstructions([
      { command: "↵", purpose: "switch or create" },
      { command: "shift ⌫", purpose: "close highlighted session" },
      { command: "esc", purpose: "cancel" },
    ]);
    this.scope.register(["Shift"], "Delete", () => {
      const item = selectedValue(this);
      if (item?.kind === "session") void this.deleteAndRefresh(item.name);
      return false;
    });
  }

  getItems(): SessionPickItem[] {
    const names = this.plugin.sessions.names;
    const filtered = this.mode === "move-tab" ? names.filter((name) => name !== this.plugin.sessions.activeName) : names;
    return filtered.map((name) => ({ kind: "session", name }));
  }

  getItemText(item: SessionPickItem): string {
    return item.name;
  }

  getSuggestions(query: string): FuzzyMatch<SessionPickItem>[] {
    const matches = super.getSuggestions(query);
    const typed = query.trim();
    if (matches.length === 0 && typed && this.mode === "switch") {
      return [{ item: { kind: "create", name: typed }, match: { score: 0, matches: [] } }];
    }
    return matches;
  }

  renderSuggestion(item: FuzzyMatch<SessionPickItem>, el: HTMLElement): void {
    const pick = item.item;
    if (pick.kind === "create") {
      el.addClass("omux-session-row", "omux-create-row");
      el.createSpan({ cls: "omux-create-label", text: `Create session "${pick.name}"` });
      return;
    }
    const name = pick.name;
    el.addClass("omux-session-row");
    const main = el.createDiv({ cls: "omux-session-main" });
    const title = main.createDiv({ cls: "omux-session-title" });
    title.createSpan({ text: name });
    if (name === this.plugin.sessions.activeName) {
      title.createSpan({ cls: "flair mod-pop", text: "active" });
    }
    const tabs = this.plugin.sessions.getTabs(name);
    const list = main.createDiv({ cls: "omux-session-tabs" });
    if (tabs.length === 0) {
      list.createDiv({ cls: "omux-session-tab", text: "No open tabs" });
    } else {
      for (const tab of tabs) {
        const row = list.createDiv({ cls: "omux-session-tab" });
        row.createSpan({ text: tab.title });
        if (tab.stacked) row.createSpan({ cls: "omux-session-tab-annotation", text: "stacked" });
      }
    }

    const closeBtn = el.createEl("button", {
      cls: "omux-session-close clickable-icon",
      attr: { "aria-label": `Close session ${name}` },
    });
    setIcon(closeBtn, "lucide-x");
    closeBtn.addEventListener("mousedown", (evt) => evt.preventDefault());
    closeBtn.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      void this.deleteAndRefresh(name);
    });
  }

  onChooseItem(item: SessionPickItem): void {
    this.close();
    if (item.kind === "create") {
      void this.plugin.sessions.create(item.name);
    } else if (this.mode === "move-tab") {
      void this.plugin.sessions.moveCurrentTab(item.name);
    } else {
      void this.plugin.sessions.load(item.name);
    }
  }

  private async deleteAndRefresh(name: string): Promise<void> {
    await this.plugin.sessions.delete(name);
    if (this.plugin.sessions.names.length === 0) {
      this.close();
      return;
    }
    const update = (this as unknown as { updateSuggestions?: () => void }).updateSuggestions;
    if (typeof update === "function") update.call(this);
  }
}
