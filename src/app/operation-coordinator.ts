import { deepClone } from "../core/utils";
import { logError } from "../logging";
import { OperationLane } from "../state/operation-lane";
import type { DocumentStore } from "./document-store";
export type ErrorReporter = (message: string, source: string, event: string, details: Record<string, unknown>) => void;

export interface DocumentPersistence {
  save(): Promise<void>;
}

export interface OperationSpec<T> {
  description: string;
  source: string;
  details?: () => Record<string, unknown>;
  apply: () => Promise<T> | T;
  verify?: (result: T) => void | Promise<void>;
  commit?: boolean;
  mirror?: () => Promise<void>;
  restore?: () => void | Promise<void>;
  onSuccess?: (result: T) => void;
  onFailure?: () => void;
  failureResult?: (error: unknown) => T;
}

/**
 * Owns serialization, document snapshot/rollback, and the single persistence commit point.
 * Live/session restoration is delegated to the domain operation's `restore` callback. A mirror
 * failure after document save is reported but does not roll back the authoritative document.
 */
export class OperationCoordinator {
  private readonly lane = new OperationLane();

  constructor(
    private store: DocumentStore,
    private persistence: DocumentPersistence,
    private report: ErrorReporter = () => undefined,
  ) {}

  run<T>(spec: OperationSpec<T>): Promise<T> {
    return this.lane.run(() => this.execute(spec));
  }

  /** Commits the current document without applying (used by deferred initialization). */
  commit(spec: { description: string; source: string; mirror?: () => Promise<void> }): Promise<void> {
    return this.run({
      description: spec.description,
      source: spec.source,
      apply: async () => undefined,
      mirror: spec.mirror,
    });
  }

  private async execute<T>(spec: OperationSpec<T>): Promise<T> {
    const before = deepClone(this.store.get());
    try {
      const result = await spec.apply();
      await spec.verify?.(result);
      if (spec.commit !== false) {
        await this.persistence.save();
        if (spec.mirror) {
          try {
            await spec.mirror();
          } catch (err) {
            logError(spec.source, "post-commit mirror failed", () => ({ error: String(err) }));
            this.report("Could not save Obsidian workspace layout.", spec.source, "mirror failed", { error: String(err) });
          }
        }
      }
      if (spec.onSuccess) {
        try {
          spec.onSuccess(result);
        } catch (err) {
          logError(spec.source, "post-commit callback failed", () => ({ error: String(err) }));
        }
      }
      return result;
    } catch (err) {
      this.store.replace(before);
      try {
        await spec.restore?.();
      } catch (restoreErr) {
        logError(spec.source, "rollback restore failed", () => ({ error: String(restoreErr) }));
      }
      try {
        spec.onFailure?.();
      } catch (failureErr) {
        logError(spec.source, "failure callback failed", () => ({ error: String(failureErr) }));
      }
      this.report(`Failed to ${spec.description}.`, spec.source, "operation failed", {
        error: String(err),
        ...spec.details?.(),
      });
      if (spec.failureResult) return spec.failureResult(err);
      throw err;
    }
  }
}
