import type { HadMessage } from "@kos/shared";

import type { Db } from "../store/db.js";

/** How long an id is kept: well past any surface that would still send its message again. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sent_messages (
  mid TEXT PRIMARY KEY,
  chat TEXT,
  standing TEXT NOT NULL,
  why TEXT,
  at INTEGER NOT NULL
);
`;

interface Row {
  mid: string;
  chat: string | null;
  /** `hearing`: taken in by a turn that has not ended, so not in the chat for good yet. */
  standing: HadMessage["standing"] | "hearing";
  why: string | null;
}

/** What a restart finds out of each message a process left on the go. */
export interface Left {
  /** Whether it waits still, to be run. */
  waits: (mid: string) => boolean;
  /** Whether its words are in its chat. */
  kept: (chat: string, mid: string) => boolean;
  /** Why a turn that was running is over. */
  why: string;
}

/**
 * The messages KOS has, by the id each was sent with, and how each stands. An
 * id here runs nothing again; one KOS gave back, refused or lost before it
 * was written down is not here, so its words may be sent again.
 */
export class SentMessages {
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(SCHEMA);
    this.db.prepare(`DELETE FROM sent_messages WHERE at < ?`).run(this.now() - KEEP_MS);
  }

  /** After a restart: what still waits does, a turn that began is cut, and words in no chat were never had. */
  restarted({ waits, kept, why }: Left): void {
    const rows = this.db.prepare(`SELECT * FROM sent_messages WHERE standing IN ('waiting', 'running', 'hearing')`).all() as Row[];
    for (const { mid, chat, standing } of rows) {
      if (waits(mid)) continue;
      if (standing !== "running" && (chat === null || !kept(chat, mid))) this.forget(mid);
      else if (standing === "hearing") this.stands(mid, "heard");
      else this.stands(mid, "failed", why);
    }
  }

  /** Takes a message in; or how it stands, where KOS has it already and is to run nothing. */
  claim(mid: string): HadMessage | undefined {
    const had = this.get(mid);
    if (!had) this.db.prepare(`INSERT INTO sent_messages (mid, standing, at) VALUES (?, 'waiting', ?)`).run(mid, this.now());
    return had;
  }

  get(mid: string): HadMessage | undefined {
    const row = this.db.prepare(`SELECT * FROM sent_messages WHERE mid = ?`).get(mid) as Row | undefined;
    if (!row) return undefined;
    return { standing: row.standing === "hearing" ? "heard" : row.standing, ...(row.chat ? { chat: row.chat } : {}), ...(row.why ? { why: row.why } : {}) };
  }

  /** The chat it went to. */
  went(mid: string, chat: string): void {
    this.db.prepare(`UPDATE sent_messages SET chat = ? WHERE mid = ?`).run(chat, mid);
  }

  stands(mid: string, standing: Row["standing"], why?: string): void {
    // A turn that ends after the store closed has nothing to change: the next start finds what it came to.
    if (!this.db.open) return;
    this.db.prepare(`UPDATE sent_messages SET standing = ?, why = ? WHERE mid = ?`).run(standing, why ?? null, mid);
  }

  /** The turn that took words in has ended, and they are in the chat. */
  heardIn(chat: string): void {
    this.db.prepare(`UPDATE sent_messages SET standing = 'heard' WHERE chat = ? AND standing = 'hearing'`).run(chat);
  }

  /** KOS has it no more: given back, or never run. */
  forget(mid: string): void {
    if (!this.db.open) return;
    this.db.prepare(`DELETE FROM sent_messages WHERE mid = ?`).run(mid);
  }

  /**
   * One message through whatever runs it: how that ends is how it stands. One
   * that began no turn and was refused is not had, and may be sent again.
   */
  async through<T extends { halted?: boolean; dropped?: boolean; steered?: boolean; ended?: Promise<unknown> }>(mid: string, run: () => Promise<T>): Promise<T> {
    const began = (): boolean => this.db.open && this.get(mid)?.standing !== "waiting";
    try {
      const res = await run();
      if (res.dropped) this.stands(mid, "dropped");
      else if (res.halted && !began()) this.forget(mid);
      else if (res.ended) void res.ended.then(() => this.stands(mid, "answered"));
      else if (!res.steered) this.stands(mid, "answered");
      return res;
    } catch (err) {
      if (began()) this.stands(mid, "failed", err instanceof Error ? err.message : String(err));
      else this.forget(mid);
      throw err;
    }
  }
}
