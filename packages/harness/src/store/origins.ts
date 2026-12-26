import { outsideCaller, type OutsideCaller } from "../kernel/caller.js";
import type { Db } from "./db.js";

/**
 * Whose work made a thing, when it was an outside app's.
 *
 * One table for everything an app's work can leave behind: a chat, a
 * schedule, an ask, an artifact, and the words a later chat of the owner's
 * reads: a project, a claim, a task, an event, a file. The store that inserts the thing writes
 * its origin here in the same transaction, from the work it runs in
 * (`outsideCaller`), so no instance of a store and no path to one can make
 * a thing without it, and a copy takes its original's. Nothing here means
 * the owner's or KOS's own.
 *
 * Rows name the app by id and by name: an id is never another app's
 * (memory/callers.ts), and the name stays true after its key is revoked.
 */

export type MadeKind = "chat" | "schedule" | "ask" | "artifact" | "project" | "claim" | "task" | "event" | "file";

export interface Origin extends OutsideCaller {
  /** The chat is a job the app started itself, whose id it was given; false for all its work opened besides. */
  job: boolean;
  /** For a schedule, when it was made: a schedule by the same id made at another time is not this one. */
  stamp: number | null;
  at: number;
}

export const ORIGINS_SCHEMA = `
CREATE TABLE IF NOT EXISTS caller_origins (
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,
  caller_id INTEGER NOT NULL,
  caller TEXT NOT NULL,
  job INTEGER NOT NULL DEFAULT 0,
  stamp INTEGER,
  at INTEGER NOT NULL,
  PRIMARY KEY (kind, ref)
);
CREATE INDEX IF NOT EXISTS idx_caller_origins_caller ON caller_origins (caller_id, kind, at);
`;

interface Row {
  caller_id: number;
  caller: string;
  job: number;
  stamp: number | null;
  at: number;
}

type Ref = string | number;

export class Origins {
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(ORIGINS_SCHEMA);
  }

  /** Mark a thing just made as the app's whose work this is, when it is one's. The first mark stands. */
  mark(kind: MadeKind, ref: Ref, stamp: number | null = null): void {
    const by = outsideCaller();
    if (by) this.write(kind, ref, by, stamp);
  }

  /** Said again from the start: whoever's work wrote it now is its maker, and nobody's work leaves no mark. */
  remake(kind: MadeKind, ref: Ref): void {
    this.drop(kind, ref);
    this.mark(kind, ref);
  }

  /** A copy is its original's maker's, whoever made the copy; a copy of nobody's is marked as anything made is. */
  copy(kind: MadeKind, from: Ref, to: Ref): void {
    const was = this.of(kind, from);
    if (was) this.write(kind, to, was, null);
    else this.mark(kind, to);
  }

  /** A chat is a job its app asked for, by an id it is given. */
  markJob(chat: string): void {
    this.db.prepare(`UPDATE caller_origins SET job = 1 WHERE kind = 'chat' AND ref = ?`).run(chat);
  }

  of(kind: MadeKind, ref: Ref): Origin | undefined {
    const r = this.db.prepare(`SELECT caller_id, caller, job, stamp, at FROM caller_origins WHERE kind = ? AND ref = ?`).get(kind, String(ref)) as Row | undefined;
    return r ? { id: r.caller_id, name: r.caller, job: r.job === 1, stamp: r.stamp, at: r.at } : undefined;
  }

  /** The app that made each thing of a kind, by its ref: one lookup for a whole list. */
  names(kind: MadeKind): Map<string, string> {
    return new Map(this.db.prepare(`SELECT ref, caller FROM caller_origins WHERE kind = ?`).raw().all(kind) as [string, string][]);
  }

  /** The name an app goes by, once anything is marked as its. */
  nameOf(callerId: number): string | undefined {
    return this.db.prepare(`SELECT caller FROM caller_origins WHERE caller_id = ? LIMIT 1`).pluck().get(callerId) as string | undefined;
  }

  /** Who made a schedule: the one with this id made at this moment, never another that has its id. */
  scheduleMaker(schedule: { id: number; createdAt: number }): Origin | undefined {
    const made = this.of("schedule", schedule.id);
    return made?.stamp === schedule.createdAt ? made : undefined;
  }

  /** What an app's work made of one kind, by id, newest first. */
  madeBy(callerId: number, kind: MadeKind): string[] {
    return this.db.prepare(`SELECT ref FROM caller_origins WHERE caller_id = ? AND kind = ? ORDER BY at DESC, rowid DESC`).pluck().all(callerId, kind) as string[];
  }

  /** What is marked of a kind under a name's prefix: a folder's files. */
  under(kind: MadeKind, prefix: string): string[] {
    return this.db.prepare(`SELECT ref FROM caller_origins WHERE kind = ? AND substr(ref, 1, ?) = ?`).pluck().all(kind, prefix.length, prefix) as string[];
  }

  /** The highest number a thing of this kind was marked under, still there or not: the next one made is past it. */
  highest(kind: MadeKind): number {
    return (this.db.prepare(`SELECT MAX(CAST(ref AS INTEGER)) FROM caller_origins WHERE kind = ?`).pluck().get(kind) as number | null) ?? 0;
  }

  drop(kind: MadeKind, ref: Ref): void {
    this.db.prepare(`DELETE FROM caller_origins WHERE kind = ? AND ref = ?`).run(kind, String(ref));
  }

  private write(kind: MadeKind, ref: Ref, by: OutsideCaller, stamp: number | null): void {
    this.db.prepare(`INSERT OR IGNORE INTO caller_origins (kind, ref, caller_id, caller, stamp, at) VALUES (?, ?, ?, ?, ?, ?)`).run(kind, String(ref), by.id, by.name, stamp, this.now());
  }
}
