import { debugLog } from "../debug";

export interface CycleQueueOptions {
  getNames: () => string[];
  getActive: () => string;
  run: (name: string) => Promise<boolean | void>;
  isBusy?: () => boolean;
}

/**
 * Serializes Next/Previous hits so rapid repeats are never dropped, and reports
 * the planned target/exited item immediately for the navigation HUD.
 */
export class CycleQueue {
  private pendingDeltas: number[] = [];
  private plannedTarget: string | null = null;
  private cycling = false;

  constructor(private options: CycleQueueOptions) {}

  async cycle(
    delta: number,
    onPlanned?: (info: { target: string; exited: string }) => void,
    onFailed?: (info: { target: string; active: string }) => void,
  ): Promise<void> {
    const names = this.options.getNames();
    if (names.length === 0) {
      debugLog("cycle", "ignored: no names", () => ({ delta }));
      return;
    }
    const stepFrom = (current: string, list: string[]): string | undefined => {
      const index = Math.max(0, list.indexOf(current));
      return list[(index + delta + list.length) % list.length];
    };
    const runStep = async (target: string): Promise<boolean> => {
      try {
        return (await this.options.run(target)) !== false;
      } catch (err) {
        console.error("omux: failed to switch during cycle", err);
        return false;
      }
    };
    if (this.cycling) {
      const plannedCurrent =
        this.plannedTarget && names.includes(this.plannedTarget)
          ? this.plannedTarget
          : this.options.getActive();
      const target = stepFrom(plannedCurrent, names);
      if (!target) return;
      this.plannedTarget = target;
      this.pendingDeltas.push(delta);
      debugLog("cycle", "queued", () => ({ delta, target, exited: plannedCurrent, pending: this.pendingDeltas.length }));
      onPlanned?.({ target, exited: plannedCurrent });
      return;
    }
    const before = this.options.getActive();
    const target = stepFrom(before, names);
    if (!target) return;
    this.cycling = true;
    this.plannedTarget = target;
    debugLog("cycle", "start", () => ({ delta, active: before, target, names }));
    onPlanned?.({ target, exited: before });
    try {
      await this.waitForIdle();
      if (!(await runStep(target))) {
        debugLog("cycle", "failed", () => ({ target, active: this.options.getActive() }));
        onFailed?.({ target, active: this.options.getActive() });
        return;
      }
      while (this.pendingDeltas.length > 0) {
        const step = this.pendingDeltas.shift();
        if (step === undefined) continue;
        const namesNow = this.options.getNames();
        if (namesNow.length === 0) break;
        const current = this.options.getActive();
        const currentIndex = Math.max(0, namesNow.indexOf(current));
        const next = namesNow[(currentIndex + step + namesNow.length) % namesNow.length];
        if (next && next !== current) {
          debugLog("cycle", "drain pending", () => ({ step, current, next }));
          await this.waitForIdle();
          if (!(await runStep(next))) {
            debugLog("cycle", "drain failed", () => ({ target: next, active: this.options.getActive() }));
            onFailed?.({ target: next, active: this.options.getActive() });
            break;
          }
        }
      }
    } finally {
      debugLog("cycle", "complete", () => ({ active: this.options.getActive() }));
      this.cycling = false;
      this.plannedTarget = null;
      this.pendingDeltas = [];
    }
  }

  private async waitForIdle(): Promise<void> {
    while (this.options.isBusy?.()) {
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
    }
  }
}
