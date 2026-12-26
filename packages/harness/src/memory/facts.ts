import { createHash } from "node:crypto";

import { appOfScope } from "@kos/shared";

import type { Db } from "../store/db.js";
import { Origins } from "../store/origins.js";
import { lengthNorm, onePerKey, rarity, standingWeight } from "./rank.js";
import type { CandidateFact, FactKind } from "./salience.js";

export type ClaimScope = string;

export interface Fact {
  id: number;
  userId: string;
  key: string;
  value: string;
  kind: FactKind;
  /** global, project:<slug>, or caller:<name>#<id>. */
  scope: ClaimScope;
  /** Who wrote it: a conversation id, "chat", "dashboard". */
  source: string | null;
  /** Free-form labels, for grouping and for scoped recall. */
  tags: string[];
  /**
   * Always in context, regardless of what the message matched. For the handful
   * of things every agent should know without having to search for them.
   */
  pinned: boolean;
  /** How far the claim can be trusted: owner said it, an agent inferred it, a tool produced it. */
  trust: "owner" | "agent" | "tool" | "external";
  confidence: number;
  createdAt: number;
  updatedAt: number;
  /** Set once a newer claim replaced this one. Current claims have null. */
  supersededAt: number | null;
  /** The claim this one replaced. */
  supersedes: number | null;
  lastUsedAt: number | null;
  useCount: number;
  /** The outside app whose work wrote it. */
  by?: string;
}

/**
 * Claims: what KOS believes, with where it came from and what came before.
 *
 * A fact used to be one row per key, overwritten on restatement. A claim is
 * a row that is never overwritten: a new value closes the old row and
 * writes a new one pointing at it, so "what did you believe last month"
 * has an answer. Each claim carries a scope (global, a project, an outside
 * caller), a trust level, and links to the events it was drawn from.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS memory_claims (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  kind TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'global',
  source TEXT,
  tags TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  trust TEXT NOT NULL DEFAULT 'owner',
  confidence REAL NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  superseded_at INTEGER,
  supersedes INTEGER,
  last_used_at INTEGER,
  use_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS memory_claims_key ON memory_claims (user_id, key);
CREATE TABLE IF NOT EXISTS memory_evidence (
  claim_id INTEGER NOT NULL,
  event_id INTEGER NOT NULL,
  PRIMARY KEY (claim_id, event_id)
);
CREATE TABLE IF NOT EXISTS memory_revisions (
  id INTEGER PRIMARY KEY,
  claim_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  actor TEXT,
  at INTEGER NOT NULL,
  detail TEXT
);
CREATE TABLE IF NOT EXISTS memory_forgotten (
  user_id TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (user_id, key_hash)
);
`;

interface Row {
  id: number;
  user_id: string;
  key: string;
  value: string;
  kind: string;
  scope: string;
  source: string | null;
  tags: string | null;
  pinned: number;
  trust: string;
  confidence: number;
  created_at: number;
  updated_at: number;
  superseded_at: number | null;
  supersedes: number | null;
  last_used_at: number | null;
  use_count: number;
  forgotten_at: number | null;
  forgotten_hold: number | null;
}

export const GLOBAL_SCOPE = "global";

/** The longest key KOS keeps. */
export const KEY_LONGEST = 60;

/**
 * A claim's key as KOS keeps it, one way for every writer: the model's
 * tools, the extractor, the confirmer, memory pages, outside apps and the
 * dashboard, so a name the owner gives is the name "forget it" in a chat
 * finds. It is the rule KOS has always kept keys by, unchanged for every
 * name it ever gave a key for: lower case, each run of anything but a-z and
 * 0-9 one underscore, none at either end, cut at 60. Only a name with no
 * ASCII letter or digit at all (which that rule left with no key: "住所")
 * is kept by its own letters and numbers, of any script, NFC-normalised,
 * an accent kept with its letter, the same way otherwise. Undefined when
 * nothing is left.
 */
export function normalizeKey(raw: string): string | undefined {
  const given = raw.trim();
  const ascii = given.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, KEY_LONGEST);
  // A key that rule cut at 60 can end in an underscore, which the rule strips given back: such a key is itself, so a stored key always finds itself.
  if (given.length === KEY_LONGEST && given.endsWith("_") && ascii === given.slice(0, KEY_LONGEST - 1)) return given;
  if (ascii) return ascii;
  const any = [...raw.trim().normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "")].slice(0, KEY_LONGEST).join("").replace(/_+$/, "");
  return any || undefined;
}

/** The most tags a claim carries, and the longest one. */
export const TAGS_MOST = 20;
export const TAG_LONGEST = 64;
/** A tag: letters and numbers of any script, with spaces, dots, dashes and underscores between. */
export const TAG_WORD = /^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u;

/** Whether one tag is one KOS keeps. */
export function tagOk(tag: string): boolean {
  return tag.length <= TAG_LONGEST && TAG_WORD.test(tag);
}

/**
 * Tags as any writer gives them, kept to what every writer can save: trimmed,
 * each once, the ill-formed left out, at most 20. A model or an outside app
 * never writes a tag the owner's page could not write back. One the claim
 * carries already (`had`, written before these rules) stays.
 */
export function cleanTags(raw: readonly string[], had: readonly string[] = []): string[] {
  const given = [...new Set(raw.map((t) => t.trim()))];
  // Those it carries already first, so a cap never drops one of them for a new one.
  const old = given.filter((t) => had.includes(t));
  const fresh = given.filter((t) => !had.includes(t) && tagOk(t));
  return [...old, ...fresh.slice(0, Math.max(0, TAGS_MOST - old.length))];
}

/** A rename refused: no claim under the old name, or one under the new name already. */
export class RenameError extends Error {
  constructor(
    message: string,
    readonly reason: "missing" | "taken" | "history",
  ) {
    super(message);
    this.name = "RenameError";
  }
}

/** How long a forget asked with `hold` waits for its Undo before it is for good. */
export const FORGET_HOLD_MS = 2 * 60_000;

/** A forgotten key as its tombstone keeps it: a hash, so what was forgotten is not kept to say it was. */
function forgottenHash(userId: string, key: string, scope: ClaimScope): string {
  return createHash("sha256").update(`${userId}\u0000${scope}\u0000${key}`).digest("hex");
}
/** Key words too common to suggest two claims are about one thing. */
const GENERIC = new Set(["owner", "the", "and", "for", "with", "has", "is", "user", "my", "name", "info", "preference", "pref"]);
export const projectScope = (slug: string): string => `project:${slug}`;
/** An outside app's own scope, and what it signs its claims by: by its id, so no later app of its name has it, with the name to read. */
export const callerScope = (app: { id: number; name: string }): string => `caller:${app.name}#${app.id}`;

function parseTags(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((t): t is string => typeof t === "string")
      : [];
  } catch {
    return [];
  }
}

/**
 * Words carrying no retrieval signal. Kept deliberately short: this filters
 * question scaffolding ("what did I say my X was again"), not vocabulary.
 */
const STOPWORDS = new Set([
  "the", "and", "for", "you", "your", "yours", "was", "were", "are", "did",
  "does", "do", "done", "have", "has", "had", "with", "that", "this", "these",
  "those", "what", "when", "where", "which", "who", "whom", "why", "how",
  "can", "could", "would", "should", "will", "shall", "may", "might", "must",
  "about", "again", "just", "from", "into", "than", "then", "them", "they",
  "there", "here", "some", "any", "all", "not", "but", "our", "out", "get",
  "got", "tell", "told", "say", "said", "please", "thanks", "hey", "now",
]);

const MIN_TOKEN_LENGTH = 3;
const MAX_TOKENS = 12;

/**
 * Split a message into retrieval tokens: lowercase alphanumerics, stopwords
 * and very short words dropped, deduped, capped so one long message cannot
 * match everything.
 */
/** What a claim must score to be recalled by words: one key hit, a phrase, or two words of its value; a single value word is retrieval, not relevance. */
export const RECALL_MIN_SCORE = 2;

/**
 * A token reduced to what a related word shares with it.
 *
 * Matching is substring containment, so a query token that is shorter than
 * the stored word already matches: "budget" finds "budgets". The reverse did
 * not, and asking about "meetings" or "expenses" when the entry says
 * "meeting" or "expense" is the ordinary way to ask. Cutting a plural suffix
 * off the query makes the two meet in the middle.
 *
 * Deliberately not a stemmer. It handles the suffixes an owner's phrasing
 * actually varies by, and leaves anything shorter than five letters alone so
 * "gas" does not become "ga".
 */
export function stem(token: string): string {
  if (token.length < 5) return token;
  if (token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.endsWith("oes")) return token.slice(0, -2);
  if (token.endsWith("sses") || token.endsWith("shes") || token.endsWith("ches")) {
    return token.slice(0, -2);
  }
  if (token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
}

export function tokenize(text: string): string[] {
  const raw = text.toLowerCase().match(/[a-z0-9][a-z0-9'_-]*/g) ?? [];
  const seen = new Set<string>();
  for (const word of raw) {
    // A possessive names the thing: "sister's" asks about the sister.
    const token = word.endsWith("'s") ? word.slice(0, -2) : word;
    if (token.length < MIN_TOKEN_LENGTH) continue;
    if (STOPWORDS.has(token)) continue;
    seen.add(token);
    if (seen.size >= MAX_TOKENS) break;
  }
  return [...seen];
}

function toFact(row: Row): Fact {
  return {
    id: row.id,
    userId: row.user_id,
    key: row.key,
    value: row.value,
    kind: row.kind as FactKind,
    scope: row.scope,
    source: row.source,
    tags: parseTags(row.tags),
    pinned: row.pinned === 1,
    trust: row.trust as Fact["trust"],
    confidence: row.confidence,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    supersededAt: row.superseded_at,
    supersedes: row.supersedes,
    lastUsedAt: row.last_used_at,
    useCount: row.use_count,
  };
}

export interface ClaimInput extends CandidateFact {
  tags?: string[];
  /** Tags given that passed when they were first written (a claim moved, as a promote moves one): kept, though the rules now refuse them. */
  vouched?: readonly string[];
  pinned?: boolean;
  scope?: ClaimScope;
  trust?: Fact["trust"];
  confidence?: number;
  /** Ids of the log events this claim was drawn from. */
  evidence?: number[];
  /** When it was said, when that was not now: a claim read from a turn after the fact is dated by the turn. */
  at?: number;
}

export interface ClaimQuery {
  tags?: string[];
  /** Which scopes to read. Default: everything current. */
  scopes?: ClaimScope[];
  /** Lowest match score worth returning. Default 0: any token hit. */
  minScore?: number;
  /** Only the claims these wrote, by source. Default: whoever wrote them. */
  sources?: string[];
}

export interface Trace {
  claim: Fact;
  /** The log events it was drawn from. */
  evidence: number[];
  /** What it replaced, newest first. */
  before: Fact[];
  revisions: { action: string; actor: string | null; at: number; detail: string | null }[];
}

/** One change to what memory believes, for the owner to read back: what it was, what it is, who did it. */
export interface MemoryChange {
  id: number;
  at: number;
  action: "supersede" | "merge" | "archive";
  /** Who changed it: a schedule (cron:<id>), a conversation, the owner. */
  actor: string | null;
  key: string;
  scope: string;
  /** The claim's value after the change; for an archive, the value put away. */
  value: string;
  /** What it said before, or what a merge folded in. */
  was: string | null;
  /** Why it was archived. */
  reason: string | null;
}

/** Where `token` starts a word of `text`: "budget" in "budgets", not "run" in "truncate". */
function startsWord(text: string, token: string): boolean {
  let at = text.indexOf(token);
  while (at >= 0) {
    if (at === 0 || !/[a-z0-9]/.test(text[at - 1]!)) return true;
    at = text.indexOf(token, at + 1);
  }
  return false;
}

/**
 * What one token is worth on one claim before its rarity: 2 when it is one
 * of the key's words, 1 on a word of the value. The same word in another
 * number is the same word ("tomatoes" names tomato_varieties). A key's
 * words are whole: matched inside them, "list" found http_allowlist and
 * "run" every key with "runs" in it. A value is prose, where a word's start
 * is the word ("budget" in "budgets").
 */
function tokenHit(fact: Fact, token: string): number {
  const root = stem(token);
  if (fact.key.toLowerCase().split(/[^a-z0-9]+/).some((word) => word === token || stem(word) === root)) return 2;
  const value = fact.value.toLowerCase();
  if (startsWord(value, token) || startsWord(value, root)) return 1;
  return 0;
}

/** Structured claims: the cheap, exact tier of memory, consulted every turn. */
export class FactsStore {
  private readonly origins: Origins;

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.origins = new Origins(db, now);
    this.db.exec(SCHEMA);
    this.ensureHold();
    this.migrateFacts();
  }

  /**
   * A forget held for its Undo (`hold`): the columns it is marked by (when,
   * and which hold, so an Undo takes back that hold and no other), the index
   * the sweep finds them by, and the one current claim per key and scope
   * counting only claims not held, so the key can be said again while the
   * forget waits; and the holds' own counter. Checked and changed in one
   * immediate transaction, so two
   * processes opening the workspace at once cannot both alter it; safe to
   * run on every open.
   */
  private ensureHold(): void {
    this.db.transaction(() => {
      const columns = new Set((this.db.prepare(`PRAGMA table_info(memory_claims)`).all() as { name: string }[]).map((c) => c.name));
      if (!columns.has("forgotten_at")) this.db.exec(`ALTER TABLE memory_claims ADD COLUMN forgotten_at INTEGER`);
      if (!columns.has("forgotten_hold")) this.db.exec(`ALTER TABLE memory_claims ADD COLUMN forgotten_hold INTEGER`);
      this.db.exec(`CREATE INDEX IF NOT EXISTS memory_claims_held ON memory_claims (forgotten_at) WHERE forgotten_at IS NOT NULL`);
      // One row per hold ever made, so an id is never given twice, after a restore or a sweep alike.
      // An earlier shape of it (an owner and a time on each hold) is rebuilt to the counter alone, its ids carried on.
      const holdCols = (this.db.prepare(`PRAGMA table_info(memory_holds)`).all() as { name: string }[]).map((c) => c.name);
      if (holdCols.length > 1) {
        this.db.exec(`ALTER TABLE memory_holds RENAME TO memory_holds_old`);
        this.db.exec(`CREATE TABLE memory_holds (id INTEGER PRIMARY KEY AUTOINCREMENT)`);
        this.db.exec(`INSERT INTO memory_holds (id) SELECT max(id) FROM memory_holds_old WHERE id IS NOT NULL`);
        this.db.exec(`DROP TABLE memory_holds_old`);
      }
      this.db.exec(`CREATE TABLE IF NOT EXISTS memory_holds (id INTEGER PRIMARY KEY AUTOINCREMENT)`);
      const index = this.db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'memory_claims_current'`).get() as { sql: string } | undefined;
      if (index?.sql.includes("forgotten_at")) return;
      this.db.exec(`DROP INDEX IF EXISTS memory_claims_current`);
      this.db.exec(`CREATE UNIQUE INDEX memory_claims_current ON memory_claims (user_id, scope, key) WHERE superseded_at IS NULL AND forgotten_at IS NULL`);
    }).immediate();
  }

  /** An older workspace's memory_facts become the first claims, once. The old table stays. */
  private migrateFacts(): void {
    const has = this.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memory_facts'`).get();
    if (!has) return;
    const filled = (this.db.prepare(`SELECT count(*) AS n FROM memory_claims`).get() as { n: number }).n > 0;
    if (filled) return;
    const old = this.db.prepare(`SELECT * FROM memory_facts ORDER BY id`).all() as {
      user_id: string; key: string; value: string; kind: string; source: string | null; tags: string | null; pinned: number | null; created_at: number; updated_at: number;
    }[];
    const insert = this.db.prepare(
      `INSERT INTO memory_claims (user_id, key, value, kind, scope, source, tags, pinned, trust, confidence, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'global', ?, ?, ?, 'owner', 1, ?, ?)`,
    );
    this.db.transaction(() => {
      for (const r of old) insert.run(r.user_id, r.key, r.value, r.kind, r.source, r.tags, r.pinned ? 1 : 0, r.created_at, r.updated_at);
    })();
  }

  /**
   * Claims kept when an app's scope was its name alone are now its own by
   * id. Those from before it was made were another app's of that name: they
   * stay under the name, the owner's to see and forget, and no app's.
   */
  keyByApp(apps: readonly { id: number; name: string; createdAt: number }[]): void {
    this.db.transaction(() => {
      for (const app of apps) {
        for (const column of ["scope", "source"]) this.db.prepare(`UPDATE memory_claims SET ${column} = ? WHERE ${column} = ? AND created_at >= ?`).run(callerScope(app), `caller:${app.name}`, app.createdAt);
      }
    })();
  }

  private revise(claimId: number, action: string, actor: string | null, detail: string | null = null, at = this.now()): void {
    this.db.prepare(`INSERT INTO memory_revisions (claim_id, action, actor, at, detail) VALUES (?, ?, ?, ?, ?)`)
      .run(claimId, action, actor, at, detail);
  }

  private link(claimId: number, evidence: number[] | undefined): void {
    if (!evidence?.length) return;
    const stmt = this.db.prepare(`INSERT OR IGNORE INTO memory_evidence (claim_id, event_id) VALUES (?, ?)`);
    for (const e of evidence) stmt.run(claimId, e);
  }

  /**
   * Write a claim. A restatement with the same value touches the current
   * row and adds evidence; a new value supersedes it: the old row is
   * closed and a new one written pointing back, tags and pin carried
   * unless given. Nothing is overwritten.
   */
  upsert(userId: string, fact: ClaimInput, source: string | null = null): Fact {
    const ts = fact.at ?? this.now();
    const scope = fact.scope ?? GLOBAL_SCOPE;
    const current = this.current(userId, fact.key, scope);
    const given = fact.tags ? cleanTags(fact.tags, [...(current?.tags ?? []), ...(fact.vouched ?? [])]) : undefined;
    const tags = given ? (given.length ? JSON.stringify(given) : null) : current?.tags.length ? JSON.stringify(current.tags) : null;
    const pinned = fact.pinned ?? current?.pinned ?? false;
    return this.db.transaction((): Fact => {
      if (current && current.value === fact.value) {
        this.db.prepare(
          `UPDATE memory_claims SET kind = ?, source = COALESCE(?, source), tags = ?, pinned = ?, updated_at = ?,
             trust = ?, confidence = ? WHERE id = ?`,
        ).run(fact.kind, source, tags, pinned ? 1 : 0, Math.max(ts, current.updatedAt), fact.trust ?? current.trust, fact.confidence ?? current.confidence, current.id);
        this.link(current.id, fact.evidence);
        return this.byId(current.id)!;
      }
      if (current) {
        this.db.prepare(`UPDATE memory_claims SET superseded_at = ? WHERE id = ?`).run(ts, current.id);
      }
      // A claim dated in the past counts as seen now, so a sweep for stale claims does not put it away the day it arrives.
      const info = this.db.prepare(
        `INSERT INTO memory_claims (user_id, key, value, kind, scope, source, tags, pinned, trust, confidence, created_at, updated_at, supersedes, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(userId, fact.key, fact.value, fact.kind, scope, source, tags, pinned ? 1 : 0, fact.trust ?? "owner", fact.confidence ?? 1, ts, ts, current?.id ?? null, fact.at === undefined ? null : this.now());
      const id = Number(info.lastInsertRowid);
      this.origins.remake("claim", id);
      this.link(id, fact.evidence);
      this.revise(id, current ? "supersede" : "add", source, current ? `was: ${current.value}` : null, ts);
      return this.byId(id)!;
    })();
  }

  private fact(row: Row, maker: string | null = this.origins.of("claim", row.id)?.name ?? null): Fact {
    // One an app kept before makers were, or through the caller routes, names it as its source.
    const by = maker ?? (row.source === null ? undefined : appOfScope(row.source));
    return { ...toFact(row), ...(by === undefined ? {} : { by }) };
  }

  /** A list's makers are looked up once: every recall reads every claim. */
  private facts(rows: Row[]): Fact[] {
    const makers = this.origins.names("claim");
    return rows.map((row) => this.fact(row, makers.get(String(row.id)) ?? null));
  }

  private byId(id: number): Fact | undefined {
    const row = this.db.prepare(`SELECT * FROM memory_claims WHERE id = ?`).get(id) as Row | undefined;
    return row ? this.fact(row) : undefined;
  }

  private current(userId: string, key: string, scope: ClaimScope): Fact | undefined {
    const row = this.db.prepare(
      `SELECT * FROM memory_claims WHERE user_id = ? AND key = ? AND scope = ? AND superseded_at IS NULL AND forgotten_at IS NULL`,
    ).get(userId, key, scope) as Row | undefined;
    return row ? this.fact(row) : undefined;
  }

  /** The current claim for a key: in the scope given, else global first, then any. */
  get(userId: string, key: string, scope?: ClaimScope): Fact | undefined {
    if (scope) return this.current(userId, key, scope);
    const row = this.db.prepare(
      `SELECT * FROM memory_claims WHERE user_id = ? AND key = ? AND superseded_at IS NULL AND forgotten_at IS NULL
       ORDER BY CASE WHEN scope = 'global' THEN 0 ELSE 1 END, updated_at DESC LIMIT 1`,
    ).get(userId, key) as Row | undefined;
    return row ? this.fact(row) : undefined;
  }

  /**
   * Every current claim, newest first, in the scopes given or all of them,
   * the newest `limit` when one is given (-1, the default, is no limit).
   * No list is every scope; an empty list is none: a guest with no project
   * reads nothing of the owner's.
   */
  all(userId: string, scopes?: ClaimScope[], limit = -1): Fact[] {
    if (scopes?.length === 0) return [];
    const rows = scopes
      ? (this.db.prepare(
          `SELECT * FROM memory_claims WHERE user_id = ? AND superseded_at IS NULL AND forgotten_at IS NULL AND scope IN (${scopes.map(() => "?").join(",")})
           ORDER BY updated_at DESC LIMIT ?`,
        ).all(userId, ...scopes, limit) as Row[])
      : (this.db.prepare(`SELECT * FROM memory_claims WHERE user_id = ? AND superseded_at IS NULL AND forgotten_at IS NULL ORDER BY updated_at DESC LIMIT ?`).all(userId, limit) as Row[]);
    return this.facts(rows);
  }

  /** Entries that go into every prompt without needing to be matched. */
  pinned(userId: string, scopes?: ClaimScope[]): Fact[] {
    return this.all(userId, scopes).filter((f) => f.pinned);
  }

  /**
   * What every conversation should know before the owner says a word that
   * matches it: the pinned entries, and the owner's standing preferences in
   * the scopes in play, the most recently stated first. A preference only
   * found when the message happened to name it was no preference at all: told
   * "I'm vegetarian" in one chat, a new one asked to plan dinner matched none
   * of its words and planned chicken. Only the owner's own preferences
   * stand, those whose evidence is the owner's words: one an agent wrote down
   * or a tool produced would otherwise go into every prompt unasked, and
   * waits to be matched like any other claim.
   *
   * `limit` bounds the whole list. The owner's own pins always stand; other
   * pins share what is left after the preferences keep half of it.
   * Pins came first and took every place: agents pin freely, and fifteen
   * pins left none of the owner's six preferences in any turn. Pins are read
   * in the scopes in play too, the owner's own first, then the chat's own
   * project's: a project's pin is that project's, not every chat's, and a
   * guest's work is told none of the owner's. One claim per key, the
   * narrower scope's.
   */
  standing(userId: string, scopes: ClaimScope[], limit = 8): Fact[] {
    const here = this.all(userId, scopes);
    // One per key within pins and within preferences, each apart: an unpinned
    // claim under a pin's key must not take the pin's place.
    const pinned = onePerKey(here.filter((f) => f.pinned)).sort((a, b) => Number(b.scope !== GLOBAL_SCOPE) - Number(a.scope !== GLOBAL_SCOPE));
    const prefs = onePerKey(here.filter((f) => f.kind === "preference" && !f.pinned && f.trust === "owner"));
    // The owner's own pins always stand; the rest share what the preferences leave.
    const ownerPins = pinned.filter((f) => f.trust === "owner");
    const otherPins = pinned.filter((f) => f.trust !== "owner");
    const room = Math.max(limit - ownerPins.length - Math.min(prefs.length, Math.ceil(limit / 2)), 0);
    const chosen = onePerKey([...ownerPins, ...otherPins.slice(0, room), ...prefs]);
    return chosen.slice(0, limit);
  }

  setPinned(userId: string, key: string, pinned: boolean, scope?: ClaimScope): Fact | undefined {
    const claim = this.get(userId, key, scope);
    if (!claim) return undefined;
    // The outside world's word does not go into every prompt unasked.
    if (pinned && claim.trust === "external") throw new Error(`${key} came from outside (${claim.source ?? "a caller"}); say it yourself to pin it`);
    this.db.prepare(`UPDATE memory_claims SET pinned = ?, updated_at = ? WHERE id = ?`).run(pinned ? 1 : 0, this.now(), claim.id);
    this.revise(claim.id, pinned ? "pin" : "unpin", null);
    return this.byId(claim.id);
  }

  /**
   * A claim's tags or kind, or both at once, and nothing else: its words,
   * source, trust and pin stay as they are, so tagging a claim that came from
   * outside does not make it the owner's. Revised as such, not restated.
   */
  setMeta(userId: string, key: string, change: { tags?: readonly string[]; kind?: FactKind }, scope?: ClaimScope): Fact | undefined {
    return this.db.transaction((): Fact | undefined => {
      const claim = this.get(userId, key, scope);
      if (!claim) return undefined;
      const at = this.now();
      if (change.tags) {
        const clean = cleanTags(change.tags, claim.tags);
        this.db.prepare(`UPDATE memory_claims SET tags = ?, updated_at = ? WHERE id = ?`).run(clean.length ? JSON.stringify(clean) : null, at, claim.id);
        this.revise(claim.id, "tag", null, clean.join(", "), at);
      }
      if (change.kind && change.kind !== claim.kind) {
        this.db.prepare(`UPDATE memory_claims SET kind = ?, updated_at = ? WHERE id = ?`).run(change.kind, at, claim.id);
        this.revise(claim.id, "kind", null, change.kind, at);
      }
      return this.byId(claim.id);
    }).immediate();
  }

  /** Every distinct tag in use, for filters and for telling an agent what exists. */
  tags(userId: string): string[] {
    const seen = new Set<string>();
    for (const fact of this.all(userId)) for (const t of fact.tags) seen.add(t);
    return [...seen].sort();
  }

  /** Every claim ever made under a key, any scope, oldest first. */
  history(userId: string, key: string): Fact[] {
    return this.facts(this.db.prepare(`SELECT * FROM memory_claims WHERE user_id = ? AND key = ? AND forgotten_at IS NULL ORDER BY created_at, id`).all(userId, key) as Row[]);
  }

  /** Where a claim came from and what it replaced. */
  trace(id: number): Trace | undefined {
    const claim = this.byId(id);
    if (!claim) return undefined;
    const evidence = (this.db.prepare(`SELECT event_id FROM memory_evidence WHERE claim_id = ? ORDER BY event_id`).all(id) as { event_id: number }[]).map((r) => r.event_id);
    const before: Fact[] = [];
    let prev = claim.supersedes;
    while (prev !== null && before.length < 50) {
      const p = this.byId(prev);
      if (!p) break;
      before.push(p);
      prev = p.supersedes;
    }
    const revisions = this.db.prepare(`SELECT action, actor, at, detail FROM memory_revisions WHERE claim_id = ? ORDER BY id`).all(id) as Trace["revisions"];
    return { claim, evidence, before, revisions };
  }

  /** Note that claims were put in front of the model, for decay later. */
  markUsed(ids: number[]): void {
    if (ids.length === 0) return;
    const stmt = this.db.prepare(`UPDATE memory_claims SET last_used_at = ?, use_count = use_count + 1 WHERE id = ?`);
    const ts = this.now();
    this.db.transaction(() => { for (const id of ids) stmt.run(ts, id); })();
  }

  /**
   * Keyword search over keys and values of current claims.
   *
   * The query is a whole user message, so it is tokenized rather than matched
   * as one substring. Claims are per-user and small, so scoring in code buys
   * better ranking than SQL can express here. A blank query lists by recency;
   * words that are all scaffolding ("can you do that again") match nothing,
   * where they used to bring the newest claims along unasked.
   *
   * A word counts by how rare it is among the claims searched (see rank.ts):
   * the floor is a match on words that pick a claim out. What clears it is
   * ordered by match, then by how fresh, trusted and sure each claim is.
   */
  search(userId: string, query: string, limit = 20, options: ClaimQuery = {}): Fact[] {
    const wanted = options.tags?.filter(Boolean) ?? [];
    const sources = options.sources;
    const all = this.all(userId, options.scopes) // already ordered by updated_at DESC
      .filter((f) => (!wanted.length || f.tags.some((t) => wanted.includes(t))) && (!sources || (f.source !== null && sources.includes(f.source))));
    if (!query.trim()) return all.slice(0, limit);
    const tokens = tokenize(query);
    if (tokens.length === 0) return [];
    const needle = query.trim().toLowerCase();
    const floor = options.minScore ?? 0;
    // Each token's hit on each claim, then how many claims it hit, for its weight.
    const hits = all.map((fact) => tokens.map((token) => tokenHit(fact, token)));
    const holding = tokens.map((_, t) => hits.filter((h) => h[t]! > 0).length);
    const now = this.now();
    const meanValue = all.reduce((n, f) => n + f.value.length, 0) / Math.max(1, all.length);
    const scored: { fact: Fact; score: number; rank: number }[] = [];
    all.forEach((fact, i) => {
      // A long value holds more words by length alone; its value hits count for less (see rank.ts).
      const norm = lengthNorm(fact.value.length, meanValue);
      // The floor: a key hit is a whole 2 however many keys share the word, so
      // "sister" finds sister and sister_birthday both; a value hit counts by
      // its rarity, which is what keeps page-long notes out. The order: every
      // hit by its rarity, so the claim the word picks out comes first.
      let score = 0;
      let rank = 0;
      hits[i]!.forEach((hit, t) => {
        if (hit === 0) return;
        const weight = rarity(holding[t]!, all.length);
        score += hit === 2 ? 2 : hit * norm * weight;
        rank += (hit === 2 ? 2 : hit * norm) * weight;
      });
      // Whole-phrase containment stays the strongest signal when it happens.
      // A phrase is more than one word; one word already scored above.
      if (tokens.length > 1 && needle && (fact.key.toLowerCase().includes(needle) || fact.value.toLowerCase().includes(needle))) {
        score += 5;
        rank += 5;
      }
      if (score > 0 && score >= floor) scored.push({ fact, score, rank: rank * standingWeight(fact, now) });
    });
    scored.sort((a, b) => b.rank - a.rank || b.fact.updatedAt - a.fact.updatedAt);
    return scored.slice(0, limit).map((s) => s.fact);
  }

  /**
   * What changed in memory, newest first: supersessions, merges and
   * archives, each with what it was. Additions are the claims themselves;
   * this is the diff a tidy or a reader made to what was already believed,
   * so a wrong merge is seen and undone by hand rather than found later.
   */
  changes(userId: string, limit = 50): MemoryChange[] {
    const rows = this.db.prepare(
      `SELECT r.id, r.action, r.actor, r.at, r.detail, c.key, c.scope, c.value FROM memory_revisions r
       JOIN memory_claims c ON c.id = r.claim_id
       WHERE c.user_id = ? AND c.forgotten_at IS NULL AND r.action IN ('supersede', 'merge', 'archive')
       ORDER BY r.id DESC LIMIT ?`,
    ).all(userId, limit) as { id: number; action: MemoryChange["action"]; actor: string | null; at: number; detail: string | null; key: string; scope: string; value: string }[];
    return rows.map((r) => ({
      id: r.id,
      at: r.at,
      action: r.action,
      actor: r.actor,
      key: r.key,
      scope: r.scope,
      value: r.value,
      was: r.action === "supersede" ? (r.detail?.replace(/^was: /, "") ?? null) : r.action === "merge" ? (r.detail?.replace(/^absorbed /, "") ?? null) : null,
      reason: r.action === "archive" ? r.detail : null,
    }));
  }

  /**
   * Put a claim away without forgetting it: closed like a superseded one,
   * with nothing after it. History keeps it; recall stops offering it.
   */
  /**
   * The last time anything happened under a key in a scope: a claim written,
   * restated, closed, revised (archived, merged, pinned), or the key
   * forgotten. Undefined when nothing ever has. A claim read late from
   * before then is older news than what memory holds.
   */
  lastChange(userId: string, key: string, scope: ClaimScope): number | undefined {
    const row = this.db
      .prepare(
        `SELECT max(x) AS at FROM (
           SELECT max(max(updated_at, coalesce(superseded_at, 0))) AS x FROM memory_claims WHERE user_id = ? AND key = ? AND scope = ?
           UNION ALL
           SELECT max(r.at) FROM memory_revisions r JOIN memory_claims c ON c.id = r.claim_id WHERE c.user_id = ? AND c.key = ? AND c.scope = ?
           UNION ALL
           SELECT at FROM memory_forgotten WHERE user_id = ? AND key_hash = ?
         )`,
      )
      .get(userId, key, scope, userId, key, scope, userId, forgottenHash(userId, key, scope)) as { at: number | null };
    return row.at ?? undefined;
  }

  archive(userId: string, key: string, scope: ClaimScope, actor: string | null, reason: string | null = null): Fact | undefined {
    const claim = this.current(userId, key, scope);
    if (!claim) return undefined;
    this.db.prepare(`UPDATE memory_claims SET superseded_at = ? WHERE id = ?`).run(this.now(), claim.id);
    this.revise(claim.id, "archive", actor, reason);
    return this.byId(claim.id);
  }

  /**
   * Two claims that are one thing: the one dropped is closed and points
   * at the one kept, its evidence moves across, and both are revised so
   * the merge can be read back and undone by hand if it was wrong.
   */
  merge(userId: string, keep: { key: string; scope: ClaimScope }, drop: { key: string; scope: ClaimScope }, actor: string | null): Fact | undefined {
    const kept = this.current(userId, keep.key, keep.scope);
    const dropped = this.current(userId, drop.key, drop.scope);
    if (!kept || !dropped || kept.id === dropped.id) return undefined;
    this.db.transaction(() => {
      this.db.prepare(`INSERT OR IGNORE INTO memory_evidence (claim_id, event_id) SELECT ?, event_id FROM memory_evidence WHERE claim_id = ?`).run(kept.id, dropped.id);
      this.db.prepare(`UPDATE memory_claims SET superseded_at = ? WHERE id = ?`).run(this.now(), dropped.id);
      this.revise(dropped.id, "merged_into", actor, `${keep.scope}/${keep.key}`);
      this.revise(kept.id, "merge", actor, `absorbed ${drop.scope}/${drop.key}: ${dropped.value}`);
    })();
    return this.byId(kept.id);
  }

  /** Current claims nobody has used in a while, never pinned ones. */
  stale(userId: string, olderThanMs: number): Fact[] {
    const cutoff = this.now() - olderThanMs;
    return this.all(userId).filter((f) => !f.pinned && (f.lastUsedAt ?? f.createdAt) < cutoff);
  }

  /**
   * Pairs that may be one thing or may disagree: the same key in two
   * scopes, or keys sharing a word whose values differ. Candidates for the
   * dream job to judge, not judgements.
   */
  pairs(userId: string): { a: Fact; b: Fact; why: "same_key" | "shared_word" }[] {
    const all = this.all(userId);
    const out: { a: Fact; b: Fact; why: "same_key" | "shared_word" }[] = [];
    const words = (f: Fact): Set<string> => new Set(f.key.split("_").filter((w) => w.length >= 3 && !GENERIC.has(w)));
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i]!;
        const b = all[j]!;
        if (a.key === b.key && a.scope !== b.scope) {
          out.push({ a, b, why: "same_key" });
          continue;
        }
        if (a.key === b.key) continue;
        const wa = words(a);
        if (wa.size === 0) continue;
        if ([...words(b)].some((w) => wa.has(w))) out.push({ a, b, why: "shared_word" });
      }
    }
    return out.slice(0, 200);
  }

  /**
   * Forget a key for good: every claim ever made under it, in the scope
   * given or all scopes, with its evidence links, leaving only a hashed
   * tombstone of when. Returns the event ids
   * the evidence pointed at, so the caller can redact the log too; a
   * forget the owner asked for must not be findable by meaning afterwards.
   */
  delete(userId: string, key: string, scope?: ClaimScope): { removed: boolean; evidence: number[] } {
    const rows = (scope
      ? this.db.prepare(`SELECT id FROM memory_claims WHERE user_id = ? AND key = ? AND scope = ?`).all(userId, key, scope)
      : this.db.prepare(`SELECT id FROM memory_claims WHERE user_id = ? AND key = ?`).all(userId, key)) as { id: number }[];
    if (rows.length === 0) return { removed: false, evidence: [] };
    return { removed: true, evidence: this.db.transaction(() => this.purge(userId, key, rows.map((r) => r.id), this.now()))() };
  }

  /**
   * Claims gone for good, by id, under one key: their evidence links and
   * revisions with them, a tombstone per scope dated `at`. Returns the log
   * events they cited. The caller's transaction holds it.
   */
  private purge(userId: string, key: string, ids: readonly number[], at: number): number[] {
    const marks = ids.map(() => "?").join(",");
    const evidence = this.evidenceOf(ids);
    const scopes = (this.db.prepare(`SELECT DISTINCT scope FROM memory_claims WHERE id IN (${marks})`).all(...ids) as { scope: string }[]).map((r) => r.scope);
    const tombstone = this.db.prepare(`INSERT OR REPLACE INTO memory_forgotten (user_id, key_hash, at) VALUES (?, ?, ?)`);
    // A tombstone, so nothing read later from before the forget brings the key back.
    for (const s of scopes) tombstone.run(userId, forgottenHash(userId, key, s), at);
    this.db.prepare(`DELETE FROM memory_evidence WHERE claim_id IN (${marks})`).run(...ids);
    this.db.prepare(`DELETE FROM memory_revisions WHERE claim_id IN (${marks})`).run(...ids);
    this.db.prepare(`DELETE FROM memory_claims WHERE id IN (${marks})`).run(...ids);
    return evidence;
  }

  /** The log events claims were drawn from. */
  private evidenceOf(ids: readonly number[]): number[] {
    if (ids.length === 0) return [];
    const marks = ids.map(() => "?").join(",");
    return (this.db.prepare(`SELECT DISTINCT event_id FROM memory_evidence WHERE claim_id IN (${marks})`).all(...ids) as { event_id: number }[]).map((r) => r.event_id);
  }

  /**
   * Forget, held for its Undo: every claim ever made under the key, in the
   * scope given or all of them, is marked at once as one hold, and from that
   * moment no read offers it (recall, standing, pins, tags, trace, callers,
   * devices). `withhold` is told, in the same transaction, the log events
   * they were drawn from and the hold, for the log to keep them out of
   * recall and extraction too. `restore` takes this hold back; `sweep`
   * forgets it for good once the hold is over.
   */
  hold(userId: string, key: string, scope: ClaimScope | undefined, withhold?: (events: number[], hold: number) => void): { held: number; hold: number } {
    return this.db.transaction(() => {
      const rows = (scope
        ? this.db.prepare(`SELECT id FROM memory_claims WHERE user_id = ? AND key = ? AND scope = ? AND forgotten_at IS NULL`).all(userId, key, scope)
        : this.db.prepare(`SELECT id FROM memory_claims WHERE user_id = ? AND key = ? AND forgotten_at IS NULL`).all(userId, key)) as { id: number }[];
      if (rows.length === 0) return { held: 0, hold: 0 };
      const at = this.now();
      const hold = Number(this.db.prepare(`INSERT INTO memory_holds DEFAULT VALUES`).run().lastInsertRowid);
      const ids = rows.map((r) => r.id);
      const mark = this.db.prepare(`UPDATE memory_claims SET forgotten_at = ?, forgotten_hold = ? WHERE id = ?`);
      for (const id of ids) mark.run(at, hold, id);
      withhold?.(this.evidenceOf(ids), hold);
      return { held: ids.length, hold };
    }).immediate();
  }

  /**
   * Take one hold back, its claims exactly. A scope where any newer claim
   * exists under the key, live or in a hold of its own, keeps it: this
   * hold's claims there stay held, for the sweep, with no Undo left, and the
   * scope is named in `kept`; the newer one's own Undo still brings it back.
   * A scope where the key's claim was renamed since keeps it too, and names
   * where it lives now in `moved`. `newerHeld` names the scopes whose newer
   * claim is itself held, for the Undo to say its own Undo brings it back.
   * So two forgets of one key undone in either order end with the newer
   * claim. `release` is told the log events of the claims brought back, in
   * the same transaction.
   */
  restore(userId: string, hold: number, release?: (events: number[], hold: number) => void): { restored: number; kept: ClaimScope[]; moved: { scope: ClaimScope; to: string }[]; newerHeld: ClaimScope[] } {
    return this.db.transaction(() => {
      const held = this.db.prepare(`SELECT * FROM memory_claims WHERE user_id = ? AND forgotten_hold = ? AND forgotten_at IS NOT NULL`).all(userId, hold) as Row[];
      // Newer: a later claim under the key, held in another hold or not, or any live one (a rename keeps its id, so a live one is newer whatever its id).
      const newer = this.db.prepare(
        `SELECT 1 FROM memory_claims WHERE user_id = ? AND key = ? AND scope = ? AND (forgotten_hold IS NULL OR forgotten_hold <> ?)
           AND (id > ? OR (superseded_at IS NULL AND forgotten_at IS NULL)) LIMIT 1`,
      );
      // Renamed since: the key's claim lives on under another name, and the Undo says where rather than make a second one.
      const renamed = this.db.prepare(
        `SELECT r.detail FROM memory_revisions r JOIN memory_claims c ON c.id = r.claim_id
         WHERE c.user_id = ? AND c.scope = ? AND r.action = 'rename' AND r.at >= ? AND substr(r.detail, 1, length(?)) = ? ORDER BY r.id DESC LIMIT 1`,
      );
      const moved: { scope: ClaimScope; to: string }[] = [];
      const keep = new Set<ClaimScope>();
      /** Scopes kept for a newer claim that is itself in a hold: its own Undo brings it back. */
      const newerHeld: ClaimScope[] = [];
      for (const r of held) {
        if (r.superseded_at !== null || keep.has(r.scope)) continue;
        // A claim under the key now comes first: said again since, wherever an older one went.
        if (newer.get(userId, r.key, r.scope, hold, r.id)) {
          keep.add(r.scope);
          if (!this.current(userId, r.key, r.scope)) newerHeld.push(r.scope);
          continue;
        }
        const head = `${r.key} → `;
        const away = renamed.get(userId, r.scope, r.forgotten_at, head, head) as { detail: string } | undefined;
        if (away) {
          keep.add(r.scope);
          moved.push({ scope: r.scope, to: away.detail.slice(head.length) });
        }
      }
      const kept = [...keep];
      const back = held.filter((r) => !keep.has(r.scope));
      const clear = this.db.prepare(`UPDATE memory_claims SET forgotten_at = NULL, forgotten_hold = NULL WHERE id = ?`);
      for (const r of back) clear.run(r.id);
      // What stays held goes on to the sweep with no Undo left to offer: its hold is spent.
      const spent = this.db.prepare(`UPDATE memory_claims SET forgotten_hold = NULL WHERE id = ?`);
      for (const r of held) if (keep.has(r.scope)) spent.run(r.id);
      release?.(this.evidenceOf(back.map((r) => r.id)), hold);
      return { restored: back.length, kept, moved, newerHeld };
    }).immediate();
  }

  /**
   * Held forgets older than `before`, forgotten for good, each key at once:
   * which claims are still held is read again inside its transaction (an
   * Undo may have landed meanwhile), and `redact` is given the log events
   * they cited inside it too, so a crash leaves both the claims and the log
   * as they were, for the next sweep, never the claims gone and their words
   * still in the log.
   */
  sweep(before: number, redact?: (events: number[]) => void): void {
    const keys = this.db.prepare(`SELECT DISTINCT user_id, key FROM memory_claims WHERE forgotten_at IS NOT NULL AND forgotten_at <= ?`).all(before) as { user_id: string; key: string }[];
    const still = this.db.prepare(`SELECT id, forgotten_at FROM memory_claims WHERE user_id = ? AND key = ? AND forgotten_at IS NOT NULL AND forgotten_at <= ?`);
    for (const k of keys) {
      this.db.transaction(() => {
        const rows = still.all(k.user_id, k.key, before) as { id: number; forgotten_at: number }[];
        if (rows.length === 0) return;
        const evidence = this.purge(k.user_id, k.key, rows.map((r) => r.id), Math.max(...rows.map((r) => r.forgotten_at)));
        if (evidence.length) redact?.(evidence);
      })();
    }
  }

  /**
   * A claim under a new name, in place: every claim under the old name in its
   * scope moves to the new key, one row each still, one history, so a later
   * forget of the new name leaves nothing under the old one either. A new
   * name that is the old one is no rename. Its words, kind,
   * source, trust, tags, pin, use and evidence are untouched, so a claim from
   * outside stays from outside. Refused when the new name already holds a
   * claim in that scope, or earlier versions of one. Undo is the rename back.
   */
  rename(userId: string, from: string, to: string, scope?: ClaimScope): Fact {
    return this.db.transaction((): Fact => {
      const was = scope ? this.current(userId, from, scope) : this.get(userId, from);
      if (!was) throw new RenameError(`nothing is remembered as ${from}`, "missing");
      if (to === from) return was;
      if (this.current(userId, to, was.scope)) throw new RenameError(`${to} already holds a claim there; forget or rename that one first`, "taken");
      // Earlier versions there (archived, replaced) would be mixed into this claim's history, and go with a forget of it: refused too.
      if (this.db.prepare(`SELECT 1 FROM memory_claims WHERE user_id = ? AND key = ? AND scope = ? AND forgotten_at IS NULL LIMIT 1`).get(userId, to, was.scope)) {
        throw new RenameError(`${to} has earlier versions; forget them first or pick another name`, "history");
      }
      const at = this.now();
      // Every claim ever made under the name there, archived ones too, moves with it: one row each, one history. One held for a forget stays.
      this.db.prepare(`UPDATE memory_claims SET key = ? WHERE user_id = ? AND key = ? AND scope = ? AND forgotten_at IS NULL`).run(to, userId, from, was.scope);
      // A tombstone under the old name, so a late read of old words does not bring the old name back.
      this.db.prepare(`INSERT OR REPLACE INTO memory_forgotten (user_id, key_hash, at) VALUES (?, ?, ?)`).run(userId, forgottenHash(userId, from, was.scope), at);
      // Its date stays when it was last said: a rename is not news about it, and its revision says when it was renamed.
      this.revise(was.id, "rename", null, `${from} → ${to}`, at);
      return this.byId(was.id)!;
    }).immediate();
  }

  /**
   * The forgets still in their hold, newest first: each hold's key, its
   * place, the words it held and when the hold is over, so a page opened
   * again can offer their Undo.
   */
  holds(userId: string, since: number, length: number): { hold: number; key: string; scope: ClaimScope; value: string; until: number }[] {
    const rows = this.db
      .prepare(
        `SELECT forgotten_hold AS hold, key, scope, value, forgotten_at AS at FROM memory_claims
         WHERE user_id = ? AND forgotten_at > ? AND superseded_at IS NULL AND forgotten_hold IS NOT NULL ORDER BY forgotten_at DESC, id DESC`,
      )
      .all(userId, since) as { hold: number; key: string; scope: string; value: string; at: number }[];
    return rows.map((r) => ({ hold: r.hold, key: r.key, scope: r.scope, value: r.value, until: r.at + length }));
  }

  /**
   * A mark that moves whenever anything a page shows of memory changes: a
   * claim written, restated, pinned, tagged, held, renamed or forgotten. A
   * page asks for it often and reads the claims again only when it moved.
   */
  stamp(userId: string): string {
    const row = this.db
      .prepare(
        `SELECT count(*) AS n, max(max(updated_at, coalesce(superseded_at, 0), coalesce(forgotten_at, 0))) AS at,
           coalesce(max(id), 0) AS last, coalesce(sum(forgotten_hold), 0) AS holds, count(forgotten_at) AS held,
           (SELECT coalesce(max(r.id), 0) FROM memory_revisions r) AS rev,
           (SELECT count(*) FROM memory_forgotten WHERE user_id = ?) AS gone
         FROM memory_claims WHERE user_id = ?`,
      )
      .get(userId, userId) as { n: number; at: number | null; last: number; holds: number; held: number; rev: number; gone: number };
    // Each part moves with one kind of change, so two in the same millisecond still move it.
    return [row.n, row.at ?? 0, row.last, row.holds, row.held, row.rev, row.gone].join(".");
  }

  /** How many current claims there are: the Memory page says so when it reads fewer. */
  count(userId: string): number {
    return (this.db.prepare(`SELECT count(*) AS n FROM memory_claims WHERE user_id = ? AND superseded_at IS NULL AND forgotten_at IS NULL`).get(userId) as { n: number }).n;
  }
}
