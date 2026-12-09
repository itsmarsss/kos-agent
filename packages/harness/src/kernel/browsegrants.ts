import { createHash } from "node:crypto";

import type { BrowsingGrant } from "@kos/shared";

import type { Db } from "../store/db.js";

/**
 * The browsing grants the owner gave (risk/browsegrant.ts judges each call).
 *
 * One live grant a chat: a new one ends the last. A grant is that chat's
 * alone, for its window alone: another chat, a guest, a schedule or a grant
 * past its time is covered by nothing here. Kept out of sql's reach (a
 * trust table), so no tool can make or stretch one.
 *
 * Beside its sites and purpose it keeps the words a call may carry: the
 * owner's own words said in the chat while it lives, and, as hashes, the
 * words of the owner's private data the chat read while it lived, so a turn
 * after the one that read them is held to them too. Hashes, not words: the
 * grant's row never becomes a second copy of what was read.
 */
export interface GrantRow extends BrowsingGrant {
  conversationId: string;
  createdAt: number;
  endedAt: number | null;
  /** Who ended it early: "owner", or "expired" is never stored (the time says it). */
  endedBy: string | null;
}

/** The most covered steps one grant runs, and in any one minute: past either, steps ask. */
export const GRANT_STEPS_MAX = 60;
export const GRANT_STEPS_PER_MINUTE = 10;

/** The most messages of the owner's a grant keeps. */
const MESSAGES_MAX = 200;

/** The most of the owner's words a grant keeps. */
const WORDS_MAX = 40_000;
/** The most private word hashes a grant keeps; past it, every word counts as private. */
const PRIVATE_MAX = 50_000;

/** A word as a grant keeps it: a short hash, so the row holds nothing readable of what the chat read. */
function hashWord(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

/** The owner's messages as a grant keeps them: the latest, within its caps. */
function kept(messages: readonly string[]): string[] {
  const out = messages.filter((m) => m.trim()).slice(-MESSAGES_MAX);
  while (out.join("").length > WORDS_MAX && out.length > 1) out.shift();
  return out;
}

interface Row {
  id: number;
  conversation_id: string;
  sites: string;
  purpose: string;
  created_at: number;
  expires_at: number;
  ended_at: number | null;
  ended_by: string | null;
}

export class BrowseGrants {
  /** Each grant's private word hashes, read once and kept in step with its row. */
  private readonly hashes = new Map<number, { set: Set<string>; full: boolean }>();

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(`CREATE TABLE IF NOT EXISTS browse_grants (
      id INTEGER PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      sites TEXT NOT NULL,
      purpose TEXT NOT NULL,
      words TEXT NOT NULL DEFAULT '[]',
      steps TEXT NOT NULL DEFAULT '[]',
      private TEXT NOT NULL DEFAULT '[]',
      private_full INTEGER NOT NULL DEFAULT 0,
      private_read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      ended_at INTEGER,
      ended_by TEXT
    )`);
    this.db.exec(`CREATE INDEX IF NOT EXISTS browse_grants_chat ON browse_grants (conversation_id, ended_at)`);
  }

  private row(r: Row): GrantRow {
    let sites: string[] = [];
    try {
      const v = JSON.parse(r.sites) as unknown;
      if (Array.isArray(v)) sites = v.filter((s): s is string => typeof s === "string");
    } catch {
      // A row that does not read names no site, and so covers nothing.
    }
    return { id: r.id, conversationId: r.conversation_id, sites, purpose: r.purpose, until: r.expires_at, createdAt: r.created_at, endedAt: r.ended_at, endedBy: r.ended_by };
  }

  /** Give a grant for a chat, ending the one it had. */
  create(input: { conversationId: string; sites: readonly string[]; purpose: string; minutes: number; words?: readonly string[] }): GrantRow {
    const at = this.now();
    this.end(input.conversationId, "replaced");
    const id = Number(
      this.db
        .prepare(`INSERT INTO browse_grants (conversation_id, sites, purpose, words, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(input.conversationId, JSON.stringify([...new Set(input.sites)]), input.purpose, JSON.stringify(kept(input.words ?? [])), at, at + input.minutes * 60_000).lastInsertRowid,
    );
    return this.get(id)!;
  }

  get(id: number): GrantRow | undefined {
    const r = this.db.prepare(`SELECT id, conversation_id, sites, purpose, created_at, expires_at, ended_at, ended_by FROM browse_grants WHERE id = ?`).get(id) as Row | undefined;
    return r ? this.row(r) : undefined;
  }

  /** The chat's grant while it lives: not ended, not past its time. */
  live(conversationId: string): GrantRow | undefined {
    const r = this.db
      .prepare(`SELECT id, conversation_id, sites, purpose, created_at, expires_at, ended_at, ended_by FROM browse_grants WHERE conversation_id = ? AND ended_at IS NULL AND expires_at > ? ORDER BY id DESC LIMIT 1`)
      .get(conversationId, this.now()) as Row | undefined;
    return r ? this.row(r) : undefined;
  }

  /** End the chat's live grant now; the grant it was, if it had one. */
  end(conversationId: string, by: string): GrantRow | undefined {
    const live = this.live(conversationId);
    if (!live) return undefined;
    this.db.prepare(`UPDATE browse_grants SET ended_at = ?, ended_by = ? WHERE id = ?`).run(this.now(), by, live.id);
    this.hashes.delete(live.id);
    return this.get(live.id);
  }

  /** Add sites to a live grant: the owner's yes to a step that went to one. */
  addSites(id: number, sites: readonly string[]): void {
    const grant = this.get(id);
    if (!grant || grant.endedAt !== null || grant.until <= this.now()) return;
    this.db.prepare(`UPDATE browse_grants SET sites = ? WHERE id = ?`).run(JSON.stringify([...new Set([...grant.sites, ...sites])]), id);
  }

  /** Keep one of the owner's own messages said in the chat while the grant lives: its runs are words a step may carry. */
  addWords(id: number, text: string): void {
    if (!text.trim()) return;
    this.db.prepare(`UPDATE browse_grants SET words = ? WHERE id = ?`).run(JSON.stringify(kept([...this.words(id), text])), id);
  }

  /** The owner's messages the grant kept, each whole: a step's value is one run of one of them. */
  words(id: number): string[] {
    const r = this.db.prepare(`SELECT words FROM browse_grants WHERE id = ?`).get(id) as { words: string } | undefined;
    try {
      const v = JSON.parse(r?.words ?? "[]") as unknown;
      return Array.isArray(v) ? v.filter((m): m is string => typeof m === "string") : [];
    } catch {
      return [];
    }
  }

  /**
   * Count a covered step against the grant's caps, or say it is past them:
   * at most GRANT_STEPS_MAX in all and GRANT_STEPS_PER_MINUTE in any minute.
   * A step past a cap asks, so what a choice among allowed values can spell
   * is bounded by the steps a grant runs.
   */
  take(id: number): boolean {
    const r = this.db.prepare(`SELECT steps FROM browse_grants WHERE id = ?`).get(id) as { steps: string } | undefined;
    let steps: number[] = [];
    try {
      const v = JSON.parse(r?.steps ?? "[]") as unknown;
      if (Array.isArray(v)) steps = v.filter((n): n is number => typeof n === "number");
    } catch {
      return false;
    }
    const at = this.now();
    if (steps.length >= GRANT_STEPS_MAX || steps.filter((t) => t > at - 60_000).length >= GRANT_STEPS_PER_MINUTE) return false;
    this.db.prepare(`UPDATE browse_grants SET steps = ? WHERE id = ?`).run(JSON.stringify([...steps, at]), id);
    return true;
  }

  private privateOf(id: number): { set: Set<string>; full: boolean } {
    const known = this.hashes.get(id);
    if (known) return known;
    const r = this.db.prepare(`SELECT private, private_full FROM browse_grants WHERE id = ?`).get(id) as { private: string; private_full: number } | undefined;
    let list: string[] = [];
    try {
      const v = JSON.parse(r?.private ?? "[]") as unknown;
      if (Array.isArray(v)) list = v.filter((s): s is string => typeof s === "string");
    } catch {
      // Unreadable: held as full, so a page's words carry nothing out.
      return { set: new Set(), full: true };
    }
    const kept = { set: new Set(list), full: r?.private_full === 1 };
    this.hashes.set(id, kept);
    return kept;
  }

  /** Note that the chat read the owner's private data by a tool while the grant lives: a page's words then carry nothing. */
  markRead(id: number): void {
    this.db.prepare(`UPDATE browse_grants SET private_read = 1 WHERE id = ?`).run(id);
  }

  /** Whether the chat read the owner's private data by a tool while the grant lived, or before it was given. */
  holdsPrivate(id: number): boolean {
    return (this.db.prepare(`SELECT private_read FROM browse_grants WHERE id = ?`).get(id) as { private_read: number } | undefined)?.private_read === 1;
  }

  /** Keep the words of private data the chat read while the grant lives. */
  addPrivate(id: number, tokens: Iterable<string>): void {
    const kept = this.privateOf(id);
    const before = kept.set.size;
    for (const token of tokens) {
      if (kept.set.size >= PRIVATE_MAX) {
        kept.full = true;
        break;
      }
      kept.set.add(hashWord(token));
    }
    if (kept.set.size === before && !kept.full) return;
    this.db.prepare(`UPDATE browse_grants SET private = ?, private_full = ? WHERE id = ?`).run(JSON.stringify([...kept.set]), kept.full ? 1 : 0, id);
  }

  /** Whether a word was in private data the chat read while the grant lived. */
  isPrivate(id: number, token: string): boolean {
    const kept = this.privateOf(id);
    return kept.full || kept.set.has(hashWord(token));
  }
}
