/**
 * Whether a screen that is being waited on has changed and then held still.
 *
 * A wait is for something to come: a result, a page, the end of a job. Read
 * every so often, the screen tells when it has: it changed, and then stopped
 * changing. One still reading after a change is not enough for a screen that
 * moves in steps (a progress count, a log): it is still between two steps as
 * well. So it is taken as still only once it has held for twice the longest
 * gap seen between its changes, and never less than `least`, which the
 * caller sets by how long it was asked to wait. A screen that steps more
 * slowly than `least` is still taken as settled after its first step: the
 * wait then ends early, and says so. A screen that never changes is never
 * settled; the wait then runs its time.
 */
export class Stillness {
  private last: string;
  private changedAt: number | undefined;
  private gap = 0;

  /** `first` is the screen the wait began on; times are milliseconds into the wait. */
  constructor(first: string, private readonly least: number) {
    this.last = first;
  }

  /** A reading of the screen, `at` milliseconds in. */
  read(screen: string, at: number): void {
    if (screen === this.last) return;
    if (this.changedAt !== undefined) this.gap = Math.max(this.gap, at - this.changedAt);
    this.changedAt = at;
    this.last = screen;
  }

  /** Whether, `at` milliseconds in, the screen has changed and held still long enough since. */
  settled(at: number): boolean {
    return this.changedAt !== undefined && at - this.changedAt >= Math.max(this.least, 2 * this.gap);
  }
}
