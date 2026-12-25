import type { TaintSource } from "@kos/shared";

import type { Db } from "../store/db.js";

/**
 * Where text read from the owner's connected accounts has gone: the chats,
 * files and artifacts that may hold it, so an outside app whose key was
 * not granted the accounts is given them by name only (mcpserver/reads.ts).
 *
 * Taint says a turn read outside text and bars what it may do; it is the
 * owner's to clear, by trusting a chat. This says only what an app may
 * read, changes nothing for the owner's own turns, and is not cleared by
 * trust: a chat's goes when its history does, a file's or an artifact's
 * when it does. It follows what KOS writes and copies with its own tools;
 * a program that reads one file and writes another by its own means, and
 * words the owner retypes, leave no mark.
 */

export type HolderKind = "chat" | "file" | "artifact";

/** What a read of a connected account leaves on a turn: mail, or an account's files and calendar (connections/module.ts, calendar/module.ts). */
const ACCOUNT_KINDS: ReadonlySet<TaintSource["kind"]> = new Set(["mail", "doc"]);

/** Of what a turn read, what came from a connected account. */
export const accountSources = (sources: readonly TaintSource[]): TaintSource[] => sources.filter((source) => ACCOUNT_KINDS.has(source.kind));

/** A file's own name and each folder it is in, without what follows the last dot: an artifact is kept under its id, whole or as a folder. */
const namesIn = (path: string): string[] => path.split("/").flatMap((part) => [part, part.replace(/\.[^.]+$/, "")]);

export class AccountText {
  constructor(private readonly db: Db) {
    this.db.exec(`CREATE TABLE IF NOT EXISTS account_text (kind TEXT NOT NULL, ref TEXT NOT NULL, PRIMARY KEY (kind, ref))`);
  }

  mark(kind: HolderKind, refs: readonly string[]): void {
    const add = this.db.prepare(`INSERT OR IGNORE INTO account_text (kind, ref) VALUES (?, ?)`);
    for (const ref of refs) add.run(kind, ref);
  }

  clear(kind: HolderKind, ref: string): void {
    this.db.prepare(`DELETE FROM account_text WHERE kind = ? AND ref = ?`).run(kind, ref);
  }

  holds(kind: HolderKind, ref: string): boolean {
    return this.db.prepare(`SELECT 1 FROM account_text WHERE kind = ? AND ref = ?`).get(kind, ref) !== undefined;
  }

  /** Whether a file may hold it, by its path from the workspace's root: written so itself, or part of an artifact that was. */
  inFile(path: string): boolean {
    return this.holds("file", path) || namesIn(path).some((name) => this.holds("artifact", name));
  }

  /** A copy holds what its original does; a copied or moved folder's files go with it. */
  carry(kind: HolderKind, from: string, to: string): void {
    if (this.holds(kind, from)) this.mark(kind, [to]);
    if (kind !== "file") return;
    const inside = this.db.prepare(`SELECT ref FROM account_text WHERE kind = 'file' AND substr(ref, 1, ?) = ?`).pluck().all(from.length + 1, `${from}/`) as string[];
    this.mark(kind, inside.map((ref) => `${to}${ref.slice(from.length)}`));
  }
}
