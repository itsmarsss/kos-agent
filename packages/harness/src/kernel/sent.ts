import { createHash } from "node:crypto";

import { oneLine, type HadMessage } from "@kos/shared";

import type { Db } from "../store/db.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long an id is kept: well past any surface that would still send its message again. */
const KEEP_MS = 30 * DAY_MS;
const WHY_MAX = 300;

/** `print`, `asked`: what was sent under the id and the chat it named, so other words cannot pass for it. */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS sent_messages (
  mid TEXT PRIMARY KEY,
  chat TEXT,
  standing TEXT NOT NULL,
  why TEXT,
  print TEXT,
  asked TEXT,
  at INTEGER NOT NULL
);
`;

interface Row {
  mid: string;
  /** The chat it went to; empty once that chat is deleted. */
  chat: string | null;
  standing: HadMessage["standing"];
  why: string | null;
  print: string | null;
  asked: string | null;
}

/** A message as it was sent: a hash of its words and files, and the chat it named, if it named one. */
export interface SentAs {
  print: string;
  chat?: string;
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

/** A message's words and files as a hash of 18 bits: enough to tell a mistake, too few to find words (a password sent by one) from it. */
export const printOf = (text: string, files: readonly unknown[] = []): string => createHash("sha256").update(JSON.stringify([text, files])).digest("base64url").slice(0, 3);

/**
 * The messages KOS has, by the id each was sent with, and how each stands. An
 * id here runs nothing again but one that did not run, when the owner sends
 * it `again` themselves. One lost before it was written down is not here, so
 * its words may be sent again.
 */
export class SentMessages {
  private pruned = 0;

  constructor(
    private readonly db: Db,
    private readonly scrub: (text: string) => string = (text) => text,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(SCHEMA);
    this.prune();
  }

  /** After a restart: what still waits does, a turn that began is cut, and words in no chat were never had. */
  restarted({ waits, kept, why }: Left): void {
    const rows = this.db.prepare(`SELECT * FROM sent_messages WHERE standing IN ('waiting', 'running')`).all() as Row[];
    for (const { mid, chat, standing } of rows) {
      if (waits(mid)) continue;
      if (standing === "waiting" && !(chat && kept(chat, mid))) this.db.prepare(`DELETE FROM sent_messages WHERE mid = ?`).run(mid);
      else this.stands(mid, "failed", why);
    }
  }

  /** Takes a message in; or how it stands, where KOS has it already and is to run nothing. */
  claim(mid: string, as: SentAs, again = false): HadMessage | undefined {
    if (this.now() - this.pruned > DAY_MS) this.prune();
    const had = this.get(mid, as);
    if (had && !(again && had.standing === "notrun" && !had.other)) return had;
    this.db.prepare(`INSERT OR REPLACE INTO sent_messages (mid, standing, print, asked, at) VALUES (?, 'waiting', ?, ?, ?)`).run(mid, as.print, as.chat ?? null, this.now());
    return undefined;
  }

  get(mid: string, as?: SentAs): HadMessage | undefined {
    const row = this.db.prepare(`SELECT * FROM sent_messages WHERE mid = ?`).get(mid) as Row | undefined;
    if (!row) return undefined;
    const other = as !== undefined && ((row.print !== null && row.print !== as.print) || (row.asked !== null && as.chat !== undefined && row.asked !== as.chat));
    return { standing: row.standing, ...(row.chat ? { chat: row.chat } : {}), ...(row.why ? { why: row.why } : {}), ...(other ? { other: true as const } : {}) };
  }

  /** The chat it went to. */
  went(mid: string, chat: string): void {
    this.db.prepare(`UPDATE sent_messages SET chat = ? WHERE mid = ?`).run(chat, mid);
  }

  /** `why` is KOS's, a provider's or a program's words: no secret in it, one line, and none for a chat that is gone. */
  stands(mid: string, standing: Row["standing"], why?: string): void {
    // A turn that ends after the store closed has nothing to change: the next start finds what it came to.
    if (!this.db.open) return;
    const line = why === undefined ? null : oneLine(this.scrub(why)).slice(0, WHY_MAX);
    this.db.prepare(`UPDATE sent_messages SET standing = ?, why = CASE WHEN chat = '' THEN NULL ELSE ? END WHERE mid = ?`).run(standing, line, mid);
  }

  /** A chat was deleted: nothing of it stays here, and what was sent to it still does not run again. */
  chatGone(chat: string): void {
    this.db.prepare(`UPDATE sent_messages SET chat = '', why = NULL, print = NULL, asked = NULL WHERE chat = ?`).run(chat);
  }

  /** One message through whatever runs it: how that ends is how it stands. One that began nothing did not run. */
  async through<T extends { halted?: boolean; dropped?: boolean; steered?: boolean; notRun?: boolean; sessionId?: string; ended?: Promise<{ reply: string } | { stopped: string }> }>(mid: string, run: () => Promise<T>): Promise<T> {
    const began = (): boolean => this.db.open && this.get(mid)?.standing !== "waiting";
    try {
      const res = await run();
      if (res.dropped) {
        // Forked away, it is another chat's now, and stands as it does there.
        if (!this.db.open || this.get(mid)?.chat === res.sessionId) this.stands(mid, "dropped");
      } else if (res.notRun || (res.halted && !began())) this.stands(mid, "notrun", res.halted ? HALTED : undefined);
      else if (res.ended) void res.ended.then((end) => ("stopped" in end ? this.stands(mid, "failed", end.stopped) : this.stands(mid, "answered")));
      else if (!res.steered) this.stands(mid, "answered");
      return res;
    } catch (err) {
      this.stands(mid, began() ? "failed" : "notrun", err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  private prune(): void {
    this.pruned = this.now();
    this.db.prepare(`DELETE FROM sent_messages WHERE at < ?`).run(this.pruned - KEEP_MS);
  }
}

const HALTED = "KOS is halted.";
