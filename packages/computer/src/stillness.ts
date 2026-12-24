/**
 * Whether a screen that is being waited on has changed and then held still.
 *
 * A wait is for something to come: a result, a page, the end of a job. Read
 * every so often, the screen tells when it has: it changed, and then stopped
 * changing. What comes often comes in a few quick steps (a field loses the
 * keyboard, a spinner goes, the result is drawn), so more than one change is
 * no sign of anything. A beat is: a count, a log or a clock is still between
 * two beats as well, and stillness there says nothing. So a screen is taken
 * as still only once it has held for `least`, which the caller sets by how
 * long it was asked to wait, and for twice the longest gap seen between two
 * of its changes: a screen that keeps a beat quicker than `least` is then
 * never settled while it beats. One whose beat is slower than `least` can
 * still be taken as settled between two beats; the wait then ends early and
 * says so. A screen that never changes is never settled.
 */
export class Stillness {
  private last: string;
  private changedAt: number | undefined;
  private gap = 0;

  /** `first` is the screen the wait is measured against; times are milliseconds into the wait. */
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
