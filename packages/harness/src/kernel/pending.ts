import type { TaintSource } from "@kos/shared";

import type { Guest } from "../channels/types.js";
import type { MessageFrom, MessageOrigin, MessageRoom, Quote } from "../models/types.js";
import type { Db } from "../store/db.js";
import type { Attachment } from "./attachments.js";
import { outsideCaller, type GuestOrigin, type OutsideCaller } from "./caller.js";

/**
 * Messages sent while a turn was already running.
 *
 * Turns run one at a time, so a follow-up waits. Where it waits matters: kept
 * only in the browser it was lost on a reload, and written into the session
 * history it was lost anyway, because the turn already running rewrites that
 * history wholesale when it lands and would take the waiting message with it.
 *
 * So it waits here, in a table only the queue touches. The turn that picks it
 * up removes it and records it the ordinary way, which keeps one writer of
 * the transcript rather than two racing.
 */

export interface PendingMessage {
  id: number;
  conversationId: string;
  text: string;
  attachments: Attachment[];
  createdAt: number;
  /**
   * Where it came from, when not typed on the dashboard: a surface and the
   * room on it, a guest, the chat that sent it. Shown under the queued
   * bubble as it will be under the sent one, so a message waiting from
   * Discord reads as one on the dashboard too.
   */
  origin?: MessageOrigin;
  /** Who it was to the fences when it was sent, so a restart runs it as that and no more. */
  flags?: PendingFlags;
}

/** What a waiting message's turn was going to be run as: whose it was, and what it could reach. */
export interface PendingFlags {
  owner?: boolean;
  attended?: boolean;
  origin?: "owner" | "system";
  channel?: string;
  grant?: string[];
  allow?: string[];
  guest?: Guest;
  room?: MessageRoom;
  members?: { id: string; name: string }[];
  context?: string;
  /** The context only says where it was said, so it rides with the words into a running turn. */
  contextRides?: boolean;
  /** What the context quoted that the owner did not write, tainting the turn. */
  contextTaint?: TaintSource;
  /** What the owner quoted with the words, kept with them when they run. */
  quote?: Quote;
  roomTalk?: string;
  /** Heard by a device's microphone: kept with the words when they run. */
  spoken?: boolean;
  /** Heard while KOS worked that device: the turn that takes the words is tainted with them. */
  duringSession?: boolean;
  via?: string;
  from?: MessageFrom;
  /** The chats this work passed through, so a replayed handoff cannot pass it on forever. */
  trail?: string[];
  maxIterations?: number;
  /** Files a guest sent, by name: named to the turn, never kept. */
  guestFiles?: string[];
  /** The outside app whose work sent it (store/origins.ts): its turn is that app's, and Revoke drops it. */
  app?: OutsideCaller;
  /** The guest's room behind work a guest's turn passed on. */
  guested?: GuestOrigin;
  /** When the surface says it was sent, in ms: a restart judges its age by this, not by when it was queued. */
  sentAt?: number;
  /** What the turn starts as having read that the owner did not write (an ask about an artifact): kept, so a replay is no cleaner. */
  tainted?: readonly TaintSource[];
  /** The comment it was sent from, the one thread it may reply in. */
  replyNote?: { artifact: string; note: number };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS pending_messages (
  id INTEGER PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  text TEXT NOT NULL,
  attachments_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  origin_json TEXT,
  flags_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_pending_messages_conversation
  ON pending_messages (conversation_id, id);
`;

interface Row {
  id: number;
  conversation_id: string;
  text: string;
  attachments_json: string;
  created_at: number;
  origin_json: string | null;
  flags_json: string | null;
}

function parsed<T>(json: string | null, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    // A row we cannot parse still has its text, which is the part the owner
    // wrote and the part they would miss.
    return fallback;
  }
}

function toMessage(row: Row): PendingMessage {
  const origin = parsed<MessageOrigin | undefined>(row.origin_json, undefined);
  const flags = parsed<PendingFlags | undefined>(row.flags_json, undefined);
  return {
    id: row.id,
    conversationId: row.conversation_id,
    text: row.text,
    attachments: parsed<Attachment[]>(row.attachments_json, []),
    createdAt: row.created_at,
    ...(origin ? { origin } : {}),
    ...(flags ? { flags } : {}),
  };
}

export class PendingMessages {
  /** The newest row a previous process left. */
  private readonly bootLast: number;

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(SCHEMA);
    // A table made before these columns learns them; a row from before has
    // no flags, so a restart announces it rather than running it.
    const columns = new Set((this.db.prepare(`PRAGMA table_info(pending_messages)`).all() as { name: string }[]).map((c) => c.name));
    if (!columns.has("origin_json")) this.db.exec(`ALTER TABLE pending_messages ADD COLUMN origin_json TEXT`);
    if (!columns.has("flags_json")) this.db.exec(`ALTER TABLE pending_messages ADD COLUMN flags_json TEXT`);
    // What a previous process left waiting: its queue died with it, but the
    // messages did not. Kept for the kernel to run or announce after boot.
    this.bootLast = (this.db.prepare(`SELECT MAX(id) AS id FROM pending_messages`).get() as { id: number | null }).id ?? 0;
  }

  /** What was still waiting when this process started, oldest first. */
  leftover(): PendingMessage[] {
    return (this.db.prepare(`SELECT * FROM pending_messages WHERE id <= ? ORDER BY id`).all(this.bootLast) as Row[]).map(toMessage);
  }

  /** Park a message. Returns its id so the turn can claim it. */
  add(conversationId: string, text: string, attachments: Attachment[] = [], origin?: MessageOrigin, flags?: PendingFlags): number {
    // Whose work sent it is written with the row, by this store alone.
    const { app: _given, ...said } = flags ?? {};
    const by = outsideCaller();
    const kept = by ? { ...said, app: by } : flags && said;
    const info = this.db
      .prepare(
        `INSERT INTO pending_messages (conversation_id, text, attachments_json, created_at, origin_json, flags_json)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(conversationId, text, JSON.stringify(attachments), this.now(), origin ? JSON.stringify(origin) : null, kept ? JSON.stringify(kept) : null);
    return Number(info.lastInsertRowid);
  }

  /** Claim a parked message: it is about to be run, so it is no longer waiting. */
  take(id: number): void {
    this.db.prepare(`DELETE FROM pending_messages WHERE id = ?`).run(id);
  }

  /** One waiting message, or nothing if it has already been taken. */
  get(id: number): PendingMessage | undefined {
    const row = this.db
      .prepare(`SELECT * FROM pending_messages WHERE id = ?`)
      .get(id) as Row | undefined;
    return row ? toMessage(row) : undefined;
  }

  /**
   * Change what a waiting message says.
   *
   * Only while it is still waiting: once its turn has started the message has
   * been asked, and editing it then would change the record of a question
   * that was already answered. Returns false if it was already taken.
   */
  edit(id: number, text: string): boolean {
    return (
      this.db
        .prepare(`UPDATE pending_messages SET text = ? WHERE id = ?`)
        .run(text, id).changes > 0
    );
  }

  /** Drop a waiting message. Returns false if its turn already started. */
  remove(id: number): boolean {
    return (
      this.db.prepare(`DELETE FROM pending_messages WHERE id = ?`).run(id)
        .changes > 0
    );
  }

  /** What is still waiting in a conversation, oldest first. */
  forConversation(conversationId: string): PendingMessage[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM pending_messages WHERE conversation_id = ? ORDER BY id`,
      )
      .all(conversationId) as Row[];
    return rows.map(toMessage);
  }

  /** Everything waiting that an app's work sent, in whatever chat. */
  sentBy(app: number): PendingMessage[] {
    return (this.db.prepare(`SELECT * FROM pending_messages ORDER BY id`).all() as Row[]).map(toMessage).filter((m) => m.flags?.app?.id === app);
  }

  /** How many are waiting in each conversation, for the chat list. */
  counts(): Record<string, number> {
    const rows = this.db
      .prepare(
        `SELECT conversation_id, COUNT(*) AS n FROM pending_messages
         GROUP BY conversation_id`,
      )
      .all() as { conversation_id: string; n: number }[];
    const out: Record<string, number> = {};
    for (const row of rows) out[row.conversation_id] = row.n;
    return out;
  }

  /** Drop everything waiting in a conversation, as when the owner clears it. */
  clear(conversationId: string): void {
    this.db
      .prepare(`DELETE FROM pending_messages WHERE conversation_id = ?`)
      .run(conversationId);
  }
}
