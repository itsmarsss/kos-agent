import type { Db } from "../store/db.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS kill_switch (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  halted INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

/**
 * The global kill switch: one flag that halts all crons and self-prompts.
 * Persisted in a single row so a halt survives a restart. Exposes a `halted`
 * getter, so it satisfies the scheduler's KillSwitch interface directly.
 */
export class PersistentKillSwitch {
  private readonly listeners = new Set<(halted: boolean) => void>();

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(SCHEMA);
    // A workspace from before flips were counted gets the column in place, at 0.
    const columns = this.db.prepare(`PRAGMA table_info(kill_switch)`).all() as { name: string }[];
    if (!columns.some((c) => c.name === "flips")) {
      try {
        this.db.exec(`ALTER TABLE kill_switch ADD COLUMN flips INTEGER NOT NULL DEFAULT 0`);
      } catch (err) {
        // Another process on its first boot after the upgrade added it between the look and this: the column is there, which is all that was wanted.
        if (!(err instanceof Error && /duplicate column name/i.test(err.message))) throw err;
      }
    }
    this.db
      .prepare(
        `INSERT OR IGNORE INTO kill_switch (id, halted, updated_at) VALUES (1, 0, ?)`,
      )
      .run(this.now());
  }

  get halted(): boolean {
    const row = this.db
      .prepare(`SELECT halted FROM kill_switch WHERE id = 1`)
      .get() as { halted: number } | undefined;
    return row?.halted === 1;
  }

  /**
   * How many times the switch has been flipped, by any process: a halt
   * thrown and released between two reads leaves `halted` false both times,
   * and this two higher.
   */
  get flips(): number {
    const row = this.db.prepare(`SELECT flips FROM kill_switch WHERE id = 1`).get() as { flips: number } | undefined;
    return row?.flips ?? 0;
  }

  halt(): void {
    this.set(true);
  }

  resume(): void {
    this.set(false);
  }

  /** Told of every halt made here, and of a resume that flips the switch; a flip from another process is seen by reading `halted`. */
  onChange(listener: (halted: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * One statement decides whether this is a flip and counts it, on the row
   * as it stands when it is written: two processes halting at once count
   * one flip. A halt tells this process's listeners whoever made the flip:
   * what they do (stop live turns, clear Auto) is wanted at once here too,
   * and is safe done twice. A resume tells them only when it is the flip.
   */
  private set(halted: boolean): void {
    const to = halted ? 1 : 0;
    const flipped = this.db.prepare(`UPDATE kill_switch SET halted = ?, updated_at = ?, flips = flips + 1 WHERE id = 1 AND halted <> ?`).run(to, this.now(), to).changes === 1;
    if (!flipped) this.db.prepare(`UPDATE kill_switch SET updated_at = ? WHERE id = 1`).run(this.now());
    if (flipped || halted) for (const listener of this.listeners) listener(halted);
  }
}
