/** Serializes async document tasks; a rejected task does not poison later tasks. */
export class OperationLane {
  private tail: Promise<void> = Promise.resolve();

  /** Queues one task after all earlier tasks, returning its own result or rejection. */
  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }
}
