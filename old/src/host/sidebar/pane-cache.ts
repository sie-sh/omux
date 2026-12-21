import type { Workspace, WorkspaceLeaf, ViewState } from "obsidian";
import type { SidebarSideId } from "../../core/sidebars";
import { deepClone } from "../../utils";
import { collectLiveLeaves } from "../reconcile";
import { capturePaneState, type CapturedPaneState } from "../pane-state";
import { debugLog } from "../../debug";

export interface SidebarPaneSlot {
  state: Record<string, unknown>;
  capture?: CapturedPaneState;
}

export interface PreparedPaneCache {
  defaults: Record<string, Record<string, unknown>>;
  capturedByLeaf: Map<WorkspaceLeaf, CapturedPaneState>;
  cachedSlots: Record<SidebarSideId, Map<string, SidebarPaneSlot[]>>;
}

export class SidebarPaneCache {
  private slots: Record<SidebarSideId, Map<string, SidebarPaneSlot[]>> = {
    left: new Map(),
    right: new Map(),
  };

  prepare(
    ws: Workspace,
    sideRoots: Record<SidebarSideId, unknown>,
  ): PreparedPaneCache {
    const defaults: Record<string, Record<string, unknown>> = {};
    const capturedByLeaf = new Map<WorkspaceLeaf, CapturedPaneState>();
    const liveSlots: Record<SidebarSideId, Map<string, SidebarPaneSlot[]>> = {
      left: new Map(),
      right: new Map(),
    };

    for (const side of ["left", "right"] as const) {
      for (const leaf of collectLiveLeaves(sideRoots[side])) {
        let viewState: ViewState;
        try {
          viewState = leaf.getViewState();
        } catch (err) {
          console.error("omux: failed to read sidebar leaf state", err);
          continue;
        }
        const viewType = typeof viewState.type === "string" ? viewState.type : "";
        const state = viewState.state && typeof viewState.state === "object"
          ? deepClone(viewState.state as Record<string, unknown>)
          : {};
        const capture = capturePaneState(leaf) ?? undefined;
        if (capture) capturedByLeaf.set(leaf, capture);
        const slot: SidebarPaneSlot = { state, ...(capture ? { capture } : {}) };
        const slots = liveSlots[side].get(viewType) ?? [];
        slots.push(slot);
        liveSlots[side].set(viewType, slots);
        if (viewType && !(viewType in defaults)) defaults[viewType] = deepClone(state);
      }
      // Merge live occurrences into the cache, retaining trailing slots for
      // panes that are absent from the current preset.
      for (const [viewType, slots] of liveSlots[side]) {
        const cached = this.slots[side].get(viewType) ?? [];
        for (let index = 0; index < slots.length; index += 1) {
          const slot = slots[index];
          if (slot) cached[index] = slot;
        }
        this.slots[side].set(viewType, cached);
      }
      debugLog("pane-cache", "merged live side", () => ({
        side,
        live: [...liveSlots[side].entries()].map(([type, slots]) => [type, slots.length]),
      }));
    }

    const cachedSlots: Record<SidebarSideId, Map<string, SidebarPaneSlot[]>> = {
      left: new Map(),
      right: new Map(),
    };
    for (const side of ["left", "right"] as const) {
      for (const [viewType, slots] of this.slots[side]) {
        cachedSlots[side].set(viewType, slots.map((slot) => ({
          state: deepClone(slot.state),
          ...(slot.capture ? { capture: slot.capture } : {}),
        })));
      }
    }

    return { defaults, capturedByLeaf, cachedSlots };
  }
}
