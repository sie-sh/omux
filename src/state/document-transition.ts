export interface DocumentTransition<T> {
  snapshot(): T;
  apply(): Promise<void> | void;
  verify?: () => void | Promise<void>;
  commit(): Promise<void>;
  restore(snapshot: T): Promise<void> | void;
}

/**
 * Runs one document mutation with a single snapshot, optional verification, commit, and rollback.
 * Apply/verify/commit failures restore the snapshot; a restore failure is surfaced with both errors.
 */
export async function runDocumentTransition<T>(transition: DocumentTransition<T>): Promise<void> {
  const snapshot = transition.snapshot();
  try {
    await transition.apply();
    await transition.verify?.();
    await transition.commit();
  } catch (err) {
    try {
      await transition.restore(snapshot);
    } catch (restoreErr) {
      const failure = new Error(`document transition failed and rollback failed: ${String(restoreErr)}`, { cause: err });
      throw failure;
    }
    throw err;
  }
}
