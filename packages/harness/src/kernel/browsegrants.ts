import type { BrowsingGrant } from "@kos/shared";

import type { Db } from "../store/db.js";

/**
 * The browsing grants the owner gave (risk/browsegrant.ts judges each call).
 *
 * One live grant a chat: a new one ends the last. A grant is that chat's
 * alone, for its window alone: another chat, a guest, a schedule or a grant
 * past its time is covered by nothing here. Kept out of sql's reach (a
 * trust table), so no tool can make, stretch or reword one. It keeps the
 * hosts and the exact searches the owner approved, and counts the steps it
 * has covered against its cap.
 */
export interface GrantRow extends BrowsingGrant {
  conversationId: string;
  createdAt: number;
  endedAt: number | null;
  /** Who ended it early: "owner", or "replaced" by a new grant; a grant that ran out of time says so by its time. */
  endedBy: string | null;
}

/** The most covered steps one grant runs, each step of an act and each address of a visit counted: past it, steps ask. */
export const GRANT_STEPS_MAX = 60;

interface Row {
  id: number;
  conversation_id: string;
  sites: string;
  searches: string;
  purpose: string;
  created_at: number;
  expires_at: number;
  ended_at: number | null;
  ended_by: string | null;
}

/** A JSON list of strings, or none when it does not read: a grant that does not read covers nothing. */
function strings(text: string): string[] {
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}

const COLUMNS = "id, conversation_id, sites, searches, purpose, created_at, expires_at, ended_at, ended_by";

export class BrowseGrants {
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.db.exec(`CREATE TABLE IF NOT EXISTS browse_grants (
      id INTEGER PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      sites TEXT NOT NULL,
      searches TEXT NOT NULL DEFAULT '[]',
      purpose TEXT NOT NULL,
      steps INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      ended_at INTEGER,
      ended_by TEXT
    )`);
    this.db.exec(`CREATE INDEX IF NOT EXISTS browse_grants_chat ON browse_grants (conversation_id, ended_at)`);
  }

  private row(r: Row): GrantRow {
    return { id: r.id, conversationId: r.conversation_id, sites: strings(r.sites), searches: strings(r.searches), purpose: r.purpose, until: r.expires_at, createdAt: r.created_at, endedAt: r.ended_at, endedBy: r.ended_by };
  }

  /** Give a grant for a chat, ending the one it had. */
  create(input: { conversationId: string; sites: readonly string[]; searches: readonly string[]; purpose: string; minutes: number }): GrantRow {
    const at = this.now();
    this.end(input.conversationId, "replaced");
    const id = Number(
      this.db
        .prepare(`INSERT INTO browse_grants (conversation_id, sites, searches, purpose, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(input.conversationId, JSON.stringify([...new Set(input.sites)]), JSON.stringify([...input.searches]), input.purpose, at, at + input.minutes * 60_000).lastInsertRowid,
    );
    return this.get(id)!;
  }

  get(id: number): GrantRow | undefined {
    const r = this.db.prepare(`SELECT ${COLUMNS} FROM browse_grants WHERE id = ?`).get(id) as Row | undefined;
    return r ? this.row(r) : undefined;
  }

  /** The chat's grant while it lives: not ended, not past its time. */
  live(conversationId: string): GrantRow | undefined {
    const r = this.db
      .prepare(`SELECT ${COLUMNS} FROM browse_grants WHERE conversation_id = ? AND ended_at IS NULL AND expires_at > ? ORDER BY id DESC LIMIT 1`)
      .get(conversationId, this.now()) as Row | undefined;
    return r ? this.row(r) : undefined;
  }

  /** End the chat's live grant now; the grant it was, if it had one. */
  end(conversationId: string, by: string): GrantRow | undefined {
    const live = this.live(conversationId);
    if (!live) return undefined;
    this.db.prepare(`UPDATE browse_grants SET ended_at = ?, ended_by = ? WHERE id = ?`).run(this.now(), by, live.id);
    return this.get(live.id);
  }

  /** Add hosts to a live grant: the owner's yes to a step that went to one. */
  addSites(id: number, sites: readonly string[]): void {
    const grant = this.get(id);
    if (!grant || grant.endedAt !== null || grant.until <= this.now()) return;
    this.db.prepare(`UPDATE browse_grants SET sites = ? WHERE id = ?`).run(JSON.stringify([...new Set([...grant.sites, ...sites])]), id);
  }

  /** Count steps that ran whether or not the grant covered them (moving about): they spend the cap all the same. */
  spend(id: number, steps: number): void {
    this.db.prepare(`UPDATE browse_grants SET steps = steps + ? WHERE id = ?`).run(steps, id);
  }

  /** How many steps the grant has left before its cap: none or fewer once spent. */
  left(id: number): number {
    const r = this.db.prepare(`SELECT steps FROM browse_grants WHERE id = ?`).get(id) as { steps: number } | undefined;
    return r ? GRANT_STEPS_MAX - r.steps : 0;
  }

  /**
   * Count `steps` covered steps against the grant's cap, or say they are past
   * it: what a choice among the page's links can spell is bounded by the
   * steps a grant runs.
   */
  take(id: number, steps: number): boolean {
    const r = this.db.prepare(`SELECT steps FROM browse_grants WHERE id = ?`).get(id) as { steps: number } | undefined;
    if (!r || r.steps + steps > GRANT_STEPS_MAX) return false;
    this.db.prepare(`UPDATE browse_grants SET steps = steps + ? WHERE id = ?`).run(steps, id);
    return true;
  }
}
