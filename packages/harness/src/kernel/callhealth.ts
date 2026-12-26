import type { HealthMonitor, HealthNotice } from "../ops/health.js";

/**
 * A step KOS does after each call, as health knows it: told when it fails
 * and when it works again, and not at every call between. What broke the
 * step (a full disk) may keep health from being told as well: the failure
 * is then held, and told first, before the step is said to work again.
 */
export class CallHealth {
  private untold: string | undefined;
  /** Assumed at the start, so a failure from before a restart ends with the first call whose step works. */
  private failing = true;

  constructor(
    private readonly key: string,
    private readonly label: string,
    private readonly health: Pick<HealthMonitor, "observe">,
    private readonly tell: (notice: HealthNotice) => void,
  ) {}

  /** Whether the step failed and has not been seen to work since. */
  get unwell(): boolean {
    return this.failing;
  }

  failed(why: string): void {
    this.failing = true;
    this.untold = why;
    this.report();
  }

  worked(): void {
    if (this.failing && this.report()) this.failing = !this.observe(true, null);
  }

  private report(): boolean {
    if (this.untold === undefined) return true;
    if (!this.observe(false, this.untold)) return false;
    this.untold = undefined;
    return true;
  }

  private observe(ok: boolean, why: string | null): boolean {
    try {
      const notice = this.health.observe(this.key, this.label, ok, why);
      if (notice) this.tell(notice);
      return true;
    } catch (err) {
      console.error(`health was not told of "${this.label}": ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }
}
