import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import Database from "better-sqlite3";

import type { ArtifactState } from "./artifacts.js";
import type { FileState } from "./files.js";
import type { Row } from "./rows.js";

/**
 * Each turn's journal: for everything KOS's own tools changed, what it was
 * before the turn's first change and what the turn left, so the owner can
 * put it back; and what the turn did beyond KOS, listed and never undone.
 *
 * Its own database in KOS's home, not a table in the workspace's: nothing a
 * chat reaches (sql, files, a jailed program) can read a pre-image or
 * rewrite one into something else to restore. Pre-images are kept exactly,
 * secrets and all, since an undo must put back what was there; the sheet
 * never shows a value whole (undo/sheet.ts).
 */

/** A turn's key: its run id, or an approval's when a yes ran after its turn ended. */
export interface TurnRef {
  key: string;
  conversationId: string;
}

export interface MigrationMade {
  id: number;
  slug: string;
  op: string;
  /** What it did, as the ledger said: for the sheet. */
  sql: string;
}

interface EntryOf<K extends string, S> {
  kind: K;
  /** What it was made to, unique within the turn: a path, table#rowid, a migration's id, an artifact's id. */
  target: string;
  before: S;
  after: S;
  /** False when what it was could not be kept, or the change has no reverse. */
  kept: boolean;
  why?: string;
}

export type Entry =
  | EntryOf<"file", FileState>
  | EntryOf<"row", Row | null>
  | EntryOf<"schema", MigrationMade | null>
  | EntryOf<"artifact", ArtifactState | null>
  | EntryOf<"outside", null>;

export type JournalItem = Entry & { id: number; turn: string; tool: string; at: number; undoneAt?: number };

export interface JournalTurn {
  key: string;
  conversationId: string;
  first: number;
  last: number;
  undoneAt?: number;
}

const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS turns (
  key TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  undone_at INTEGER
);
CREATE INDEX IF NOT EXISTS turns_chat ON turns (conversation_id, first_at);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY,
  turn TEXT NOT NULL REFERENCES turns (key) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  tool TEXT NOT NULL,
  at INTEGER NOT NULL,
  before_json TEXT,
  after_json TEXT,
  kept INTEGER NOT NULL,
  why TEXT,
  undone_at INTEGER,
  UNIQUE (turn, kind, target)
);
CREATE INDEX IF NOT EXISTS items_target ON items (kind, target);
`;

interface ItemRow {
  id: number;
  turn: string;
  kind: Entry["kind"];
  target: string;
  tool: string;
  at: number;
  before_json: string | null;
  after_json: string | null;
  kept: number;
  why: string | null;
  undone_at: number | null;
}

interface TurnRow {
  key: string;
  conversation_id: string;
  first_at: number;
  last_at: number;
  undone_at: number | null;
}

/** The journal's own schema, by user_version: a newer one than this build knows is refused rather than guessed at. */
export function migrate(db: Database.Database): void {
  const version = db.pragma("user_version", { simple: true }) as number;
  if (version > SCHEMA_VERSION) throw new Error(`the undo journal is from a newer KOS (version ${version})`);
  db.exec(SCHEMA);
  db.pragma(`user_version = ${SCHEMA_VERSION}`);
}

const parse = (json: string | null): unknown => (json === null ? null : JSON.parse(json));

function itemOf(r: ItemRow): JournalItem {
  return {
    id: r.id,
    turn: r.turn,
    kind: r.kind,
    target: r.target,
    tool: r.tool,
    at: r.at,
    before: parse(r.before_json),
    after: parse(r.after_json),
    kept: r.kept === 1,
    ...(r.why ? { why: r.why } : {}),
    ...(r.undone_at !== null ? { undoneAt: r.undone_at } : {}),
  } as JournalItem;
}

const turnOf = (r: TurnRow): JournalTurn => ({ key: r.key, conversationId: r.conversation_id, first: r.first_at, last: r.last_at, ...(r.undone_at !== null ? { undoneAt: r.undone_at } : {}) });

export class UndoJournal {
  private opened?: Database.Database;
  private outsideSeq = 0;

  /** Opened at its first use: a workspace whose turns never change anything has no journal file. */
  constructor(private readonly file: string, private readonly now: () => number = Date.now) {}

  private get db(): Database.Database {
    if (!this.opened) {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const db = new Database(this.file);
      db.pragma("journal_mode = WAL");
      db.pragma("foreign_keys = ON");
      // What is forgotten is overwritten, not left in free pages: pre-images may hold secrets.
      db.pragma("secure_delete = ON");
      migrate(db);
      this.opened = db;
    }
    return this.opened;
  }

  /**
   * Add what one call changed to its turn's journal. A thing changed twice
   * in a turn keeps what it was before the first change and what the last
   * one left, and whether that first state was kept.
   */
  record(turn: TurnRef, tool: string, entries: readonly Entry[]): void {
    if (!entries.length) return;
    const at = this.now();
    const upsert = this.db.prepare(
      `INSERT INTO items (turn, kind, target, tool, at, before_json, after_json, kept, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (turn, kind, target) DO UPDATE SET after_json = excluded.after_json, at = excluded.at`,
    );
    this.db.transaction(() => {
      this.db
        .prepare(`INSERT INTO turns (key, conversation_id, first_at, last_at) VALUES (?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET last_at = excluded.last_at`)
        .run(turn.key, turn.conversationId, at, at);
      for (const e of entries) {
        const target = e.kind === "outside" ? `${e.target}#${at}.${++this.outsideSeq}` : e.target;
        upsert.run(turn.key, e.kind, target, tool, at, JSON.stringify(e.before), JSON.stringify(e.after), e.kept ? 1 : 0, e.why ?? null);
      }
    })();
  }

  turn(key: string): JournalTurn | undefined {
    const row = this.db.prepare(`SELECT * FROM turns WHERE key = ?`).get(key) as TurnRow | undefined;
    return row ? turnOf(row) : undefined;
  }

  /** A chat's turns with a journal, oldest first. */
  turns(conversationId: string): JournalTurn[] {
    return (this.db.prepare(`SELECT * FROM turns WHERE conversation_id = ? ORDER BY first_at, key`).all(conversationId) as TurnRow[]).map(turnOf);
  }

  /** A turn's items in the order they were first changed. */
  items(key: string): JournalItem[] {
    return (this.db.prepare(`SELECT * FROM items WHERE turn = ? ORDER BY id`).all(key) as ItemRow[]).map(itemOf);
  }

  /** Later turns in the same chat, not undone, that changed what this item changed. */
  later(turn: JournalTurn, item: Pick<JournalItem, "kind" | "target">): string[] {
    return (
      this.db
        .prepare(
          `SELECT DISTINCT t.key FROM items i JOIN turns t ON t.key = i.turn
           WHERE i.kind = ? AND i.target = ? AND t.conversation_id = ? AND t.key <> ? AND t.first_at >= ? AND i.undone_at IS NULL ORDER BY t.first_at`,
        )
        .all(item.kind, item.target, turn.conversationId, turn.key, turn.first) as { key: string }[]
    ).map((r) => r.key);
  }

  /** These items were put back; `whole` when nothing the turn changed is left in place. */
  markUndone(key: string, ids: readonly number[], whole: boolean): void {
    const at = this.now();
    this.db.transaction(() => {
      const mark = this.db.prepare(`UPDATE items SET undone_at = ? WHERE turn = ? AND id = ?`);
      for (const id of ids) mark.run(at, key, id);
      if (whole) this.db.prepare(`UPDATE turns SET undone_at = ? WHERE key = ? AND undone_at IS NULL`).run(at, key);
    })();
  }

  /** Forget turns whose last change is older than `before`; how many went. */
  sweep(before: number): number {
    const gone = this.db.prepare(`DELETE FROM turns WHERE last_at < ?`).run(before).changes;
    this.db.pragma("wal_checkpoint(TRUNCATE)");
    return gone;
  }

  /** Forget the turn whose last change is oldest; false when none is left. */
  dropOldest(): boolean {
    const oldest = this.db.prepare(`SELECT key FROM turns ORDER BY last_at, key LIMIT 1`).get() as { key: string } | undefined;
    if (!oldest) return false;
    this.db.prepare(`DELETE FROM turns WHERE key = ?`).run(oldest.key);
    // The write-ahead log gives its room back, so what is on disk says what is kept.
    this.db.pragma("wal_checkpoint(TRUNCATE)");
    return true;
  }

  /** Every blob a kept item still names, so the rest can go. */
  liveBlobs(): Set<string> {
    const out = new Set<string>();
    const rows = this.db.prepare(`SELECT before_json FROM items WHERE kind = 'file' AND kept = 1 AND undone_at IS NULL`).all() as { before_json: string }[];
    for (const { before_json } of rows) {
      const state = JSON.parse(before_json) as FileState;
      if (state.kind === "file" && state.sha) out.add(state.sha);
    }
    return out;
  }

  close(): void {
    this.opened?.close();
    this.opened = undefined;
  }
}
