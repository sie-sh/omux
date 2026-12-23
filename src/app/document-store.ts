import type { OmuxData } from "../base/data";

/** Holds the single in-memory document. Mutations are committed by the coordinator. */
export class DocumentStore {
  constructor(private current: OmuxData) {}

  get(): OmuxData {
    return this.current;
  }

  replace(next: OmuxData): void {
    this.current = next;
  }
}
