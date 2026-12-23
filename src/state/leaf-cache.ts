import type { CapturedPaneState } from "../base/pane-state";

export class LeafCache {
  private entries = new Map<string, CapturedPaneState>();

  get(id: string): CapturedPaneState | undefined {
    return this.entries.get(id);
  }

  set(id: string, state: CapturedPaneState | null): void {
    if (!state) return;
    this.entries.set(id, state);
  }

  delete(id: string): void {
    this.entries.delete(id);
  }

  rekey(oldId: string, newId: string): void {
    const state = this.entries.get(oldId);
    if (!state) return;
    this.entries.delete(oldId);
    this.entries.set(newId, state);
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
