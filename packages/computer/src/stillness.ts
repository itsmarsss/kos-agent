/**
 * Whether a screen that is being waited on has changed once and then held
 * still.
 *
 * A wait is for something to come: a result, a page, the end of a job. Read
 * every so often, the screen tells when it has, if it comes all at once: it
 * changed, and then stopped changing for `least`, which the caller sets by
 * how long it was asked to wait. A screen that changes again has a beat (a
 * progress count, a log, a clock): it is still between two beats as well, so
 * stillness says nothing of it and it is never settled; the wait then runs
 * its time, or ends on the words the model named. So is a screen that never
 * changes.
 */
export class Stillness {
  private last: string;
  private changedAt: number | undefined;
  private changes = 0;

  /** `first` is the screen the wait is measured against; times are milliseconds into the wait. */
  constructor(first: string, private readonly least: number) {
    this.last = first;
  }

  /** A reading of the screen, `at` milliseconds in. */
  read(screen: string, at: number): void {
    if (screen === this.last) return;
    this.changes += 1;
    this.changedAt = at;
    this.last = screen;
  }

  /** Whether, `at` milliseconds in, the screen has changed exactly once and held still long enough since. */
  settled(at: number): boolean {
    return this.changes === 1 && this.changedAt !== undefined && at - this.changedAt >= this.least;
  }
}
