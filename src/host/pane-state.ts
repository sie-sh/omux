import type { WorkspaceLeaf } from "obsidian";
import type { LeafHistoryState } from "../types";
import { deepClone } from "../core/utils";

export interface DomScrollSnapshot {
  key: string;
  index: number;
  top: number;
  left: number;
}

export interface CapturedPaneState {
  ephemeral: Record<string, unknown> | null;
  scrolls: DomScrollSnapshot[];
  history?: LeafHistoryState;
}

const DYNAMIC_CLASS = /^(is-|has-)|^mod-(active|focused|cta|hovered|selected|dragging|being-dragged|loaded)$/;

function scrollKey(el: Element): string {
  const className = typeof el.className === "string" ? el.className : "";
  const classes = className
    .trim()
    .split(/\s+/)
    .filter((cls) => Boolean(cls) && !DYNAMIC_CLASS.test(cls))
    .sort()
    .join(".");
  return classes ? `${el.tagName}.${classes}` : el.tagName;
}

function scrollTargets(root: Element): Element[] {
  const out = new Set<Element>();
  const add = (el: Element | null | undefined): void => {
    if (el) out.add(el);
  };
  add(root);
  for (const child of Array.from(root.children)) add(child);
  const content = root.querySelector(".view-content");
  if (content) {
    add(content);
    for (const child of Array.from(content.children)) add(child);
  }
  add(root.querySelector(".cm-scroller"));
  add(root.querySelector(".markdown-preview-view"));
  return [...out];
}

function normalizeHistoryList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object" && !Array.isArray(entry))
    .map((entry) => deepClone(entry));
}

export function captureLeafHistory(leaf: WorkspaceLeaf): LeafHistoryState | null {
  const history = (leaf as unknown as {
    history?: { backHistory?: unknown; forwardHistory?: unknown };
  }).history;
  if (!history) return null;
  const backHistory = normalizeHistoryList(history.backHistory);
  const forwardHistory = normalizeHistoryList(history.forwardHistory);
  if (backHistory.length === 0 && forwardHistory.length === 0) return null;
  return { backHistory, forwardHistory };
}

export function restoreLeafHistory(
  leaf: WorkspaceLeaf,
  history: LeafHistoryState | null | undefined,
): void {
  const native = (leaf as unknown as {
    history?: { deserialize?: (state: LeafHistoryState) => void };
  }).history;
  if (!native?.deserialize) return;
  native.deserialize({
    backHistory: deepClone(history?.backHistory ?? []),
    forwardHistory: deepClone(history?.forwardHistory ?? []),
  });
}

export function capturePaneState(leaf: WorkspaceLeaf): CapturedPaneState | null {
  let ephemeral: Record<string, unknown> | null = null;
  try {
    const anyLeaf = leaf as unknown as {
      isDeferred?: boolean;
      getEphemeralState?: () => unknown;
      view?: { estate?: unknown };
    };
    if (anyLeaf.isDeferred && anyLeaf.view?.estate && typeof anyLeaf.view.estate === "object") {
      const state = { ...(anyLeaf.view.estate as Record<string, unknown>) };
      delete state.focus;
      delete state.rename;
      if (Object.keys(state).length > 0) ephemeral = state;
    } else {
      const raw = anyLeaf.getEphemeralState?.();
      if (raw && typeof raw === "object") {
        const state = { ...(raw as Record<string, unknown>) };
        delete state.focus;
        delete state.rename;
        if (Object.keys(state).length > 0) ephemeral = state;
      }
    }
  } catch (err) {
    console.error("omux: failed to capture pane state", err);
  }
  const scrolls: DomScrollSnapshot[] = [];
  const deferred = Boolean((leaf as unknown as { isDeferred?: boolean }).isDeferred);
  const root = deferred ? undefined : (leaf as unknown as { containerEl?: HTMLElement }).containerEl;
  if (root) {
    const counts = new Map<string, number>();
    for (const el of scrollTargets(root)) {
      const key = scrollKey(el);
      const index = counts.get(key) ?? 0;
      counts.set(key, index + 1);
      const scrollEl = el as unknown as { scrollTop?: number; scrollLeft?: number };
      const top = typeof scrollEl.scrollTop === "number" ? scrollEl.scrollTop : 0;
      const left = typeof scrollEl.scrollLeft === "number" ? scrollEl.scrollLeft : 0;
      if (top > 0 || left > 0) scrolls.push({ key, index, top, left });
    }
  }
  const history = captureLeafHistory(leaf);
  if (!ephemeral && scrolls.length === 0 && !history) return null;
  return { ephemeral, scrolls, ...(history ? { history } : {}) };
}

export function restorePaneScrolls(leaf: WorkspaceLeaf, captured: CapturedPaneState): void {
  if (captured.scrolls.length === 0) return;
  const apply = (): void => {
    const root = (leaf as unknown as { containerEl?: HTMLElement }).containerEl;
    if (!root) return;
    const snapshots = new Map<string, DomScrollSnapshot>();
    for (const snapshot of captured.scrolls) snapshots.set(`${snapshot.key}#${snapshot.index}`, snapshot);
    const counts = new Map<string, number>();
    for (const el of scrollTargets(root)) {
      const key = scrollKey(el);
      const index = counts.get(key) ?? 0;
      counts.set(key, index + 1);
      const snapshot = snapshots.get(`${key}#${index}`);
      if (!snapshot) continue;
      const scrollEl = el as unknown as { scrollTop: number; scrollLeft: number };
      if (typeof scrollEl.scrollTop !== "number") continue;
      try {
        scrollEl.scrollTop = snapshot.top;
        scrollEl.scrollLeft = snapshot.left;
      } catch {
        // Read-only scroll containers are ignored.
      }
    }
  };
  apply();
  window.setTimeout(apply, 0);
}

export function restorePaneState(leaf: WorkspaceLeaf, captured: CapturedPaneState, active = true): void {
  if (captured.ephemeral) {
    try {
      const anyLeaf = leaf as unknown as {
        isDeferred?: boolean;
        setEphemeralState?: (state: unknown) => void;
        view?: {
          getViewType?: () => string;
          editor?: {
            setSelection?: (anchor: unknown, head?: unknown) => void;
            setCursor?: (position: unknown) => void;
          };
        };
      };
      const view = anyLeaf.view;
      const inactiveMarkdown = !active && !anyLeaf.isDeferred && view?.getViewType?.() === "markdown" && !!view.editor;
      if (inactiveMarkdown && captured.ephemeral.cursor) {
        const cursor = captured.ephemeral.cursor as {
          from?: { line: number; ch: number };
          to?: { line: number; ch: number };
        };
        const rest: Record<string, unknown> = { ...captured.ephemeral };
        delete rest.cursor;
        if (cursor.from && cursor.to) view.editor?.setSelection?.(cursor.from, cursor.to);
        else if (cursor.from) view.editor?.setCursor?.(cursor.from);
        if (Object.keys(rest).length > 0) anyLeaf.setEphemeralState?.(rest);
      } else {
        anyLeaf.setEphemeralState?.(captured.ephemeral);
      }
    } catch (err) {
      console.error("omux: failed to restore pane state", err);
    }
  }
  restorePaneScrolls(leaf, captured);
}
