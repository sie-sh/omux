import type { LeafHistoryState } from "./tree";

export interface DomScrollSnapshot {
  key: string;
  index: number;
  top: number;
  left: number;
}

export interface FileExplorerPaneState {
  expandedFolders: string[];
  scrollTop: number;
  scrollLeft: number;
}

export interface CapturedPaneState {
  ephemeral: Record<string, unknown> | null;
  scrolls: DomScrollSnapshot[];
  history?: LeafHistoryState;
  fileExplorer?: FileExplorerPaneState;
}
