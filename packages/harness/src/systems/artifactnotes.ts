import { anchorOf, type PartAnchor } from "@kos/shared";

import type { Db } from "../store/db.js";

/**
 * Notes on artifacts: a thread pinned to a place in one (a slide, a section, a
 * sheet's tab or range, a page's element, by id; or the whole of it), the
 * owner's words and KOS's replies, which the owner can resolve. Kept in KOS's
 * own tables, apart from the artifact's versions, so a note survives every
 * edit of what it is on: it names its place by id, and is on a removed part
 * only once that id is gone (artifactfiles.ts describeAnchor, read live).
 *
 * Who wrote each reply is kept with it and never taken from a request: the
 * owner's come only from the dashboard's routes, KOS's only from its
 * artifacts.note tool, marked when the turn that wrote it had read text the
 * owner did not write. Only the owner's words are ever sent to KOS as a
 * request (Do it, @KOS); KOS's replies are shown, never sent back as asks.
 */

/** The owner's words, KOS's, or a line saying the owner sent the note to KOS (Do it), which is neither's words and never sent. */
export type NoteAuthor = "owner" | "kos" | "asked";

export interface NoteReply {
  id: number;
  by: NoteAuthor;
  text: string;
  at: number;
  /** KOS's: the chat it wrote from. */
  chat?: string;
  /**
   * KOS's, written after its turn read text the owner did not write: only
   * this artifact (every ask about one starts so), or other things too (a
   * page, mail, another file).
   */
  tainted?: "artifact" | "other";
  /** KOS's: the artifact's version as it wrote this, the one its change made. */
  version?: number;
}

export interface ArtifactNote {
  id: number;
  artifact: string;
  /** Where it is pinned; null for the whole artifact. */
  anchor: PartAnchor | null;
  /** The place's words when the note was written: what it says of a part since removed. */
  label?: string;
  /** The version it was written on. */
  version: number;
  at: number;
  resolvedAt?: number;
  replies: NoteReply[];
}

/** One reply's length at most: a note is a line or a paragraph, not a document. */
export const NOTE_TEXT_MAX = 4000;
/** Notes on one artifact, and replies in one thread, at most. */
export const NOTES_MAX = 500;
export const REPLIES_MAX = 200;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS artifact_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artifact TEXT NOT NULL,
  anchor TEXT,
  label TEXT,
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE INDEX IF NOT EXISTS artifact_notes_artifact ON artifact_notes (artifact);
CREATE TABLE IF NOT EXISTS artifact_note_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note INTEGER NOT NULL,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  chat TEXT,
  tainted INTEGER NOT NULL DEFAULT 0,
  version INTEGER,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS artifact_note_replies_note ON artifact_note_replies (note);
`;

/** Refused for the owner's or KOS's words as they are: said to whoever sent them. */
export class NoteRefusal extends Error {}

/** A reply's words, trimmed and held to their size; refused when empty. */
function words(text: unknown): string {
  const t = typeof text === "string" ? text.trim() : "";
  if (!t) throw new NoteRefusal("a note says something: its text is empty");
  if (t.length > NOTE_TEXT_MAX) throw new NoteRefusal(`a note is at most ${NOTE_TEXT_MAX} characters`);
  return t;
}

interface NoteRow {
  id: number;
  artifact: string;
  anchor: string | null;
  label: string | null;
  version: number;
  created_at: number;
  resolved_at: number | null;
}

interface ReplyRow {
  id: number;
  note: number;
  author: string;
  body: string;
  chat: string | null;
  tainted: number;
  version: number | null;
  at: number;
}

export class ArtifactNotes {
  private readonly watchers = new Set<(artifact: string) => void>();

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(SCHEMA);
    // A workspace whose tables came before these columns gets them.
    const has = (table: string, column: string): boolean => (this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column);
    if (!has("artifact_notes", "label")) this.db.exec(`ALTER TABLE artifact_notes ADD COLUMN label TEXT`);
    if (!has("artifact_note_replies", "version")) this.db.exec(`ALTER TABLE artifact_note_replies ADD COLUMN version INTEGER`);
  }

  /** Hear of every change to an artifact's notes, by the artifact's id; the returned function stops. */
  watch(listener: (artifact: string) => void): () => void {
    this.watchers.add(listener);
    return () => this.watchers.delete(listener);
  }

  private told(artifact: string): void {
    for (const w of this.watchers) w(artifact);
  }

  /** An artifact's notes, oldest first, each with its thread. */
  list(artifact: string): ArtifactNote[] {
    const rows = this.db.prepare(`SELECT * FROM artifact_notes WHERE artifact = ? ORDER BY id`).all(artifact) as NoteRow[];
    if (!rows.length) return [];
    const replies = this.db
      .prepare(`SELECT r.* FROM artifact_note_replies r JOIN artifact_notes n ON n.id = r.note WHERE n.artifact = ? ORDER BY r.id`)
      .all(artifact) as ReplyRow[];
    return rows.map((row) => this.shaped(row, replies.filter((r) => r.note === row.id)));
  }

  /** One note, on the artifact it says it is on; undefined for another artifact's or none. */
  get(artifact: string, id: number): ArtifactNote | undefined {
    const row = this.db.prepare(`SELECT * FROM artifact_notes WHERE id = ? AND artifact = ?`).get(id, artifact) as NoteRow | undefined;
    if (!row) return undefined;
    return this.shaped(row, this.db.prepare(`SELECT * FROM artifact_note_replies WHERE note = ? ORDER BY id`).all(id) as ReplyRow[]);
  }

  /** The owner's new note, pinned where they say (an anchor checked as anchorOf checks one, or null for the whole artifact). */
  create(artifact: string, given: { anchor: unknown; text: unknown; version: number; label?: string }): ArtifactNote {
    const anchor = given.anchor === null || given.anchor === undefined ? null : anchorOf(given.anchor);
    if (anchor === undefined) throw new NoteRefusal("a note is pinned to a part by its id, or to the whole artifact");
    const text = words(given.text);
    const count = (this.db.prepare(`SELECT COUNT(*) AS n FROM artifact_notes WHERE artifact = ?`).get(artifact) as { n: number }).n;
    if (count >= NOTES_MAX) throw new NoteRefusal(`an artifact holds at most ${NOTES_MAX} notes: delete some resolved ones first`);
    const at = this.now();
    const id = this.db.transaction(() => {
      const made = Number(this.db.prepare(`INSERT INTO artifact_notes (artifact, anchor, label, version, created_at) VALUES (?, ?, ?, ?, ?)`).run(artifact, anchor ? JSON.stringify(anchor) : null, anchor ? given.label?.slice(0, 120) ?? null : null, given.version, at).lastInsertRowid);
      this.db.prepare(`INSERT INTO artifact_note_replies (note, author, body, at) VALUES (?, 'owner', ?, ?)`).run(made, text, at);
      return made;
    })();
    this.told(artifact);
    return this.get(artifact, id)!;
  }

  /** A reply in a note's thread: the owner's from the dashboard, KOS's from its tool, with the chat it wrote from and whether it had read outside text. */
  reply(artifact: string, id: number, by: NoteAuthor, text: unknown, from: { chat?: string; tainted?: "artifact" | "other"; version?: number } = {}): ArtifactNote {
    const note = this.get(artifact, id);
    if (!note) throw new NoteRefusal(`no note ${id} on ${artifact}`);
    const body = words(text);
    // A line saying it went to KOS is no reply, and never fills a thread.
    if (by !== "asked" && this.full(note)) throw new NoteRefusal(`a comment's thread holds at most ${REPLIES_MAX} replies: start a new comment`);
    this.db
      .prepare(`INSERT INTO artifact_note_replies (note, author, body, chat, tainted, version, at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, by, body, by === "kos" ? from.chat ?? null : null, by === "kos" ? (from.tainted === "other" ? 2 : from.tainted === "artifact" ? 1 : 0) : 0, by === "kos" ? from.version ?? null : null, this.now());
    // An answer the owner gives opens a resolved note again; KOS's reply leaves it as the owner left it.
    if (by === "owner" && note.resolvedAt !== undefined) this.db.prepare(`UPDATE artifact_notes SET resolved_at = NULL WHERE id = ?`).run(id);
    this.told(artifact);
    return this.get(artifact, id)!;
  }

  /** Whether a thread has no room for another reply (the lines saying it went to KOS not counted). */
  full(note: ArtifactNote): boolean {
    return note.replies.filter((r) => r.by !== "asked").length >= REPLIES_MAX;
  }

  /** Resolve a note, or open it again. */
  resolve(artifact: string, id: number, resolved: boolean): ArtifactNote {
    if (!this.get(artifact, id)) throw new NoteRefusal(`no note ${id} on ${artifact}`);
    this.db.prepare(`UPDATE artifact_notes SET resolved_at = ? WHERE id = ?`).run(resolved ? this.now() : null, id);
    this.told(artifact);
    return this.get(artifact, id)!;
  }

  /** Delete a note and its thread. */
  remove(artifact: string, id: number): boolean {
    const gone = this.db.transaction(() => {
      const n = this.db.prepare(`DELETE FROM artifact_notes WHERE id = ? AND artifact = ?`).run(id, artifact).changes;
      if (n) this.db.prepare(`DELETE FROM artifact_note_replies WHERE note = ?`).run(id);
      return n > 0;
    })();
    if (gone) this.told(artifact);
    return gone;
  }

  /** The notes of every artifact that is gone (deleted while KOS was not running to hear it): none may reattach to a later artifact of the same id. */
  sweep(exists: (artifact: string) => boolean): void {
    const artifacts = (this.db.prepare(`SELECT DISTINCT artifact FROM artifact_notes`).all() as { artifact: string }[]).map((r) => r.artifact);
    for (const artifact of artifacts) if (!exists(artifact)) this.forget(artifact);
  }

  /** Every note on an artifact deleted for good. */
  forget(artifact: string): void {
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM artifact_note_replies WHERE note IN (SELECT id FROM artifact_notes WHERE artifact = ?)`).run(artifact);
      this.db.prepare(`DELETE FROM artifact_notes WHERE artifact = ?`).run(artifact);
    })();
    this.told(artifact);
  }

  private shaped(row: NoteRow, replies: ReplyRow[]): ArtifactNote {
    const anchor = row.anchor === null ? null : anchorOf(JSON.parse(row.anchor) as unknown) ?? null;
    return {
      id: row.id,
      artifact: row.artifact,
      anchor,
      ...(row.label ? { label: row.label } : {}),
      version: row.version,
      at: row.created_at,
      ...(row.resolved_at !== null ? { resolvedAt: row.resolved_at } : {}),
      replies: replies.map((r) => ({
        id: r.id,
        by: r.author === "kos" ? "kos" : r.author === "asked" ? "asked" : "owner",
        text: r.body,
        at: r.at,
        ...(r.chat ? { chat: r.chat } : {}),
        ...(r.tainted ? { tainted: r.tainted === 2 ? ("other" as const) : ("artifact" as const) } : {}),
        ...(r.version !== null ? { version: r.version } : {}),
      })),
    };
  }
}
