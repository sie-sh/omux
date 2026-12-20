import type { WorkspaceLeaf } from "obsidian";

export interface DomScrollSnapshot {
  key: string;
  index: number;
  top: number;
  left: number;
}

export interface CapturedPaneState {
  ephemeral: Record<string, unknown> | null;
  scrolls: DomScrollSnapshot[];
}

const DYNAMIC_CLASS = /^(is-|has-)|^mod-(active|focused|cta|hovered|selected|dragging|being-dragged|loaded)$/;

function elementScrollKey(el: Element): string {
  const className = typeof el.className === "string" ? el.className : "";
  const classes = className
    .trim()
    .split(/\s+/)
    .filter((cls) => Boolean(cls) && !DYNAMIC_CLASS.test(cls))
    .sort()
    .join(".");
  return classes ? `${el.tagName}.${classes}` : el.tagName;
}

function scrollableElements(root: Element): Element[] {
  const out: Element[] = [];
  const visit = (parent: ParentNode): void => {
    for (const el of Array.from(parent.querySelectorAll("*"))) {
      out.push(el);
      const shadow = (el as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot;
      if (shadow) visit(shadow);
    }
  };
  visit(root);
  return out;
}

export function capturePaneState(leaf: WorkspaceLeaf): CapturedPaneState | null {
  let ephemeral: Record<string, unknown> | null = null;
  try {
    const deferred = Boolean((leaf as unknown as { isDeferred?: boolean }).isDeferred);
    const view = leaf.view as unknown as { estate?: unknown } | undefined;
    if (deferred && view?.estate && typeof view.estate === "object") {
      const state = { ...(view.estate as Record<string, unknown>) };
      delete state.focus;
      delete state.rename;
      if (Object.keys(state).length > 0) ephemeral = state;
    } else {
      const raw = (leaf as unknown as { getEphemeralState?: () => unknown }).getEphemeralState?.();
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
  const root = (leaf as unknown as { containerEl?: HTMLElement }).containerEl;
  if (root) {
    const counts = new Map<string, number>();
    for (const el of scrollableElements(root)) {
      const key = elementScrollKey(el);
      const index = counts.get(key) ?? 0;
      counts.set(key, index + 1);
      const scrollEl = el as unknown as { scrollTop?: number; scrollLeft?: number };
      const top = typeof scrollEl.scrollTop === "number" ? scrollEl.scrollTop : 0;
      const left = typeof scrollEl.scrollLeft === "number" ? scrollEl.scrollLeft : 0;
      if (top > 0 || left > 0) scrolls.push({ key, index, top, left });
    }
  }

  if (!ephemeral && scrolls.length === 0) return null;
  return { ephemeral, scrolls };
}

export function restorePaneScrolls(leaf: WorkspaceLeaf, captured: CapturedPaneState): void {
  if (captured.scrolls.length === 0) return;
  const applyScrolls = (): void => {
    const root = (leaf as unknown as { containerEl?: HTMLElement }).containerEl;
    if (!root) return;
    const snapshots = new Map<string, DomScrollSnapshot>();
    for (const snapshot of captured.scrolls) snapshots.set(`${snapshot.key}#${snapshot.index}`, snapshot);
    const counts = new Map<string, number>();
    for (const el of scrollableElements(root)) {
      const key = elementScrollKey(el);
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
        // Ignore read-only scroll containers.
      }
    }
  };

  applyScrolls();
  window.setTimeout(applyScrolls, 0);
}

export function restorePaneState(leaf: WorkspaceLeaf, captured: CapturedPaneState, active = true): void {
  if (captured.ephemeral) {
    try {
      const ephemeral = captured.ephemeral;
      const anyLeaf = leaf as unknown as {
        isDeferred?: boolean;
        setEphemeralState?: (state: unknown) => void;
        view?: {
          getViewType?: () => string;
          getMode?: () => string;
          editor?: {
            setSelection?: (anchor: unknown, head?: unknown) => void;
            setCursor?: (position: unknown) => void;
          };
        };
      };
      const view = anyLeaf.view;
      const isInactiveMarkdownEditor =
        !active &&
        !anyLeaf.isDeferred &&
        view?.getViewType?.() === "markdown" &&
        !!view.editor;
      if (isInactiveMarkdownEditor && ephemeral.cursor) {
        // EditMode.setState focuses the editor whenever it restores a cursor;
        // restore inactive stacked tabs without stealing focus.
        const cursor = ephemeral.cursor as {
          from?: { line: number; ch: number };
          to?: { line: number; ch: number };
        };
        const rest: Record<string, unknown> = { ...ephemeral };
        delete rest.cursor;
        if (cursor.from && cursor.to) view.editor?.setSelection?.(cursor.from, cursor.to);
        else if (cursor.from) view.editor?.setCursor?.(cursor.from);
        if (Object.keys(rest).length > 0) anyLeaf.setEphemeralState?.(rest);
      } else {
        anyLeaf.setEphemeralState?.(ephemeral);
      }
    } catch (err) {
      console.error("omux: failed to restore pane state", err);
    }
  }
  restorePaneScrolls(leaf, captured);
}
