export interface CycleQueueOptions {
  getNames: () => string[];
  getActive: () => string;
  run: (name: string) => Promise<boolean | void>;
  isBusy?: () => boolean;
}

export class CycleQueue {
  private pending = false;
  private plannedTarget: string | null = null;
  private cycling = false;

  constructor(private options: CycleQueueOptions) {}

  /**
   * Coalesces rapid delta requests into the latest pending target.
   * `onPlanned` may throw without leaving the queue permanently busy; state resets in `finally`.
   */
  async cycle(
    delta: number,
    onPlanned?: (info: { target: string; exited: string }) => void,
    onFailed?: (info: { target: string; active: string }) => void,
  ): Promise<void> {
    const names = this.options.getNames();
    if (names.length === 0) return;
    const stepFrom = (current: string, list: string[]): string | undefined => {
      const index = Math.max(0, list.indexOf(current));
      return list[(index + delta + list.length) % list.length];
    };
    const runStep = async (target: string): Promise<boolean> => {
      try {
        return (await this.options.run(target)) !== false;
      } catch {
        return false;
      }
    };
    if (this.cycling) {
      const plannedCurrent = this.plannedTarget && names.includes(this.plannedTarget)
        ? this.plannedTarget
        : this.options.getActive();
      const target = stepFrom(plannedCurrent, names);
      if (!target) return;
      this.plannedTarget = target;
      this.pending = true;
      try {
        onPlanned?.({ target, exited: plannedCurrent });
      } catch {
        // A UI callback failure must not leave the coalescing state busy.
      }
      return;
    }
    const before = this.options.getActive();
    let target = stepFrom(before, names);
    if (!target) return;
    try {
      this.plannedTarget = target;
      try {
        onPlanned?.({ target, exited: before });
      } catch {
        // A UI callback failure must not leave the coalescing state busy.
      }
      this.cycling = true;
      await this.waitForIdle();
      if (this.pending && this.plannedTarget && this.plannedTarget !== target) {
        target = this.plannedTarget;
      }
      this.pending = false;
      if (!(await runStep(target))) {
        onFailed?.({ target, active: this.options.getActive() });
        return;
      }
      while (this.pending) {
        this.pending = false;
        const namesNow = this.options.getNames();
        if (namesNow.length === 0) break;
        const current = this.options.getActive();
        const next = this.plannedTarget && namesNow.includes(this.plannedTarget)
          ? this.plannedTarget
          : null;
        if (!next || next === current) continue;
        await this.waitForIdle();
        if (!(await runStep(next))) {
          onFailed?.({ target: next, active: this.options.getActive() });
          break;
        }
      }
    } finally {
      this.cycling = false;
      this.plannedTarget = null;
      this.pending = false;
    }
  }

  private async waitForIdle(): Promise<void> {
    while (this.options.isBusy?.()) {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 16);
      await promise;
    }
  }
}
