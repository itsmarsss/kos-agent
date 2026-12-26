import { createHash, randomBytes } from "node:crypto";

import { foldName, isReservedName, KOS_FOLDERS } from "../kernel/files.js";
import type { Db } from "../store/db.js";
import { TAG_LONGEST, tagOk } from "./facts.js";

/**
 * Callers: other programs that share KOS's memory, within a grant.
 *
 * A caller is a name and a token. It owns a scope of its own, by its id,
 * which it may read and write freely. Of the owner's global memory it may
 * read only the tags it was granted, and write global only if the grant
 * says so. The grant is the owner's, managed like a permission; the token
 * is shown once and kept hashed. Nothing here lets a caller see another
 * caller's scope or any project's.
 *
 * A caller may also hold a grant to use KOS through its MCP endpoint
 * (mcpserver/): to read, or to read and act, within a daily budget. None
 * (null) is a memory-only caller, as every caller was before grants.
 */

/** What a caller may do through KOS's MCP endpoint. */
export interface Grant {
  /** read: the read tools alone. act: actions and jobs too. */
  mode: "read" | "act";
  /** Connected accounts, by id, a job of this caller may read without the owner being asked. */
  accounts: string[];
  /** Folders of the owner's own at the workspace's root it may open as files, by name; projects/ and uploads/ are open to every grant, KOS's own to none. */
  folders: string[];
  /** Jobs a day that start without the owner being asked. */
  dailyJobs: number;
  /** Dollars a day its jobs may spend without the owner being asked. */
  dailyUsd: number;
  /** Schedules of its own it may have at once. */
  maxSchedules: number;
  /** Asks of its own that may wait on the owner at once; past it, nothing more is asked until some are decided. */
  maxAsks: number;
  /** Calls a minute its key may make. */
  perMinute: number;
  /** The name KOS knows this caller's own MCP server by, when not the caller's name: never called while one of its jobs runs. */
  self?: string;
}

export const GRANT_DEFAULTS = { dailyJobs: 20, dailyUsd: 5, maxSchedules: 5, maxAsks: 5, perMinute: 120 } as const;
/** One name at the root: no path, and none of the hidden ones. */
const FOLDER_NAME = /^[^./\\][^/\\]{0,127}$/;
const GRANT_ACCOUNTS_MAX = 32;
const GRANT_FOLDERS_MAX = 32;
const GRANT_DAILY_MAX = 1000;

/**
 * A grant as the owner gave it, checked: a mode, the accounts named (none
 * by default), and the daily budget (20 jobs and 5 dollars by default).
 * Anything else is refused, with why.
 */
export function grantOf(raw: unknown): Grant {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("a grant is an object with a mode");
  const g = raw as Record<string, unknown>;
  if (g.mode !== "read" && g.mode !== "act") throw new Error('a grant\'s mode is "read" or "act"');
  const accounts = g.accounts === undefined ? [] : g.accounts;
  if (!Array.isArray(accounts) || accounts.length > GRANT_ACCOUNTS_MAX || accounts.some((a) => typeof a !== "string" || !a.trim() || a.length > 128)) throw new Error("a grant's accounts are a list of account ids");
  const folders = g.folders === undefined ? [] : g.folders;
  if (!Array.isArray(folders) || folders.length > GRANT_FOLDERS_MAX || folders.some((f) => typeof f !== "string" || !FOLDER_NAME.test(f.trim()))) throw new Error("a grant's folders are names of folders at the workspace's root, such as notes");
  const kept = (folders as string[]).find((f) => KOS_FOLDERS.get(foldName(f.trim())) === "shut" || isReservedName(f.trim()));
  if (kept !== undefined) throw new Error(`${kept.trim()} is KOS's own folder, which no grant opens`);
  const daily = (value: unknown, fallback: number, whole: boolean, what: string): number => {
    if (value === undefined) return fallback;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > GRANT_DAILY_MAX || (whole && !Number.isInteger(value))) throw new Error(`a grant's ${what} is ${whole ? "a whole number" : "a number"} from 0 to ${GRANT_DAILY_MAX}`);
    return value;
  };
  if (g.self !== undefined && (typeof g.self !== "string" || !SERVER_NAME.test(g.self))) throw new Error("a grant's self is the name of an MCP server");
  return {
    mode: g.mode,
    accounts: [...new Set((accounts as string[]).map((a) => a.trim()))],
    folders: [...new Set((folders as string[]).map((f) => f.trim()))],
    dailyJobs: daily(g.dailyJobs, GRANT_DEFAULTS.dailyJobs, true, "daily jobs"),
    dailyUsd: daily(g.dailyUsd, GRANT_DEFAULTS.dailyUsd, false, "daily dollars"),
    maxSchedules: daily(g.maxSchedules, GRANT_DEFAULTS.maxSchedules, true, "schedules at once"),
    maxAsks: daily(g.maxAsks, GRANT_DEFAULTS.maxAsks, true, "asks waiting at once"),
    perMinute: daily(g.perMinute, GRANT_DEFAULTS.perMinute, true, "calls a minute"),
    ...(typeof g.self === "string" ? { self: g.self } : {}),
  };
}

/** A stored grant read back: null when there is none, or when what is stored no longer reads as one (it then grants nothing). */
function storedGrant(raw: string | null): Grant | null {
  if (raw === null) return null;
  try {
    return grantOf(JSON.parse(raw));
  } catch {
    return null;
  }
}

export interface Caller {
  id: number;
  name: string;
  /** Global tags it may read; "*" for all. */
  readTags: string[];
  writeGlobal: boolean;
  /** What it may do through the MCP endpoint; null for a memory-only caller. */
  grant: Grant | null;
  createdAt: number;
  lastSeenAt: number | null;
}

/**
 * An id is a caller's for good: AUTOINCREMENT never hands one out twice,
 * and a revoked caller's row stays (revoked_at), so nothing keyed to an id
 * (its jobs, its asks, its schedules, its memory) is ever a later caller's.
 * A name is free again once its caller is revoked, and says which it is:
 * the second "helper" is "helper (2)" wherever it is named, so an ask, a
 * claim or a log row of one is never taken for the other's.
 */
const TABLE = (name: string): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  read_tags TEXT NOT NULL,
  write_global INTEGER NOT NULL DEFAULT 0,
  grants TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  revoked_at INTEGER
);
`;
const LIVE_NAMES = `CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_callers_live_name ON memory_callers (name) WHERE revoked_at IS NULL;`;

export const CALLER_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** The name the owner gave a caller, without the number that tells it from an earlier one's. */
export const givenName = (name: string): string => name.replace(/ \(\d+\)$/, "");
/** How every caller's key begins, so one is known for what it is wherever it is sent. */
export const CALLER_KEY_PREFIX = "kosc_";
/** A name an MCP server can go by in mcp.json. */
const SERVER_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** What the owner sets on a caller: its memory tags, whether it may add to global memory, and its MCP grant (null takes it away). */
export interface CallerSettings {
  readTags?: string[];
  writeGlobal?: boolean;
  grant?: Grant | null;
}

interface Row {
  id: number;
  name: string;
  token_hash: string;
  read_tags: string;
  write_global: number;
  grants: string | null;
  created_at: number;
  last_seen_at: number | null;
}

function hash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function toCaller(r: Row): Caller {
  return { id: r.id, name: r.name, readTags: JSON.parse(r.read_tags) as string[], writeGlobal: r.write_global === 1, grant: storedGrant(r.grants), createdAt: r.created_at, lastSeenAt: r.last_seen_at };
}

export class CallerStore {
  constructor(private readonly db: Db, private readonly now: () => number = Date.now) {
    this.db.exec(TABLE("memory_callers"));
    this.migrate();
    this.db.exec(LIVE_NAMES);
  }

  /**
   * A table made before grants, or before ids were kept for good, is made
   * again as it is now with every row as it was: same id, name, token and
   * tags, no grant (memory-only, as they were), none revoked.
   */
  private migrate(): void {
    const made = (this.db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'memory_callers'`).get() as { sql: string }).sql;
    if (/AUTOINCREMENT/i.test(made)) return;
    const had = (this.db.prepare(`PRAGMA table_info(memory_callers)`).all() as { name: string }[]).some((c) => c.name === "grants");
    this.db.exec("BEGIN");
    try {
      this.db.exec(TABLE("memory_callers_kept"));
      this.db.exec(`INSERT INTO memory_callers_kept (id, name, token_hash, read_tags, write_global, grants, created_at, last_seen_at)
        SELECT id, name, token_hash, read_tags, write_global, ${had ? "grants" : "NULL"}, created_at, last_seen_at FROM memory_callers`);
      this.db.exec(`DROP TABLE memory_callers`);
      this.db.exec(`ALTER TABLE memory_callers_kept RENAME TO memory_callers`);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  /** Make a caller. The token comes back once; only its hash is kept. A grant names tags a claim can carry, or "*". */
  create(name: string, grant: CallerSettings = {}): { caller: Caller; token: string } {
    if (!CALLER_NAME.test(name)) throw new Error(`not a caller name: ${name}`);
    if (this.list().some((c) => givenName(c.name) === name)) throw new Error(`a caller named ${name} already exists`);
    const token = `${CALLER_KEY_PREFIX}${randomBytes(24).toString("base64url")}`;
    const tags = grantTags(grant.readTags ?? []);
    const info = this.db
      .prepare(`INSERT INTO memory_callers (name, token_hash, read_tags, write_global, grants, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(this.told(name), hash(token), JSON.stringify(tags), grant.writeGlobal ? 1 : 0, grant.grant ? JSON.stringify(grant.grant) : null, this.now());
    return { caller: this.get(Number(info.lastInsertRowid))!, token };
  }

  /** What a new caller of this name goes by: the name, numbered when an earlier one had it. A caller revoked before rows were kept left its claims alone. */
  private told(name: string): string {
    const had = (this.db.prepare(`SELECT name FROM memory_callers`).pluck().all() as string[]).filter((n) => givenName(n) === name).map((n) => Number(/ \((\d+)\)$/.exec(n)?.[1] ?? 1));
    const claims = this.db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'memory_claims'`).get() !== undefined;
    const left = claims && this.db.prepare(`SELECT 1 FROM memory_claims WHERE scope = @was OR source = @was LIMIT 1`).get({ was: `caller:${name}` }) !== undefined;
    // One past the highest there was, not their count: the first may have left only its claims.
    const earlier = Math.max(0, ...had, left ? 1 : 0);
    return earlier ? `${name} (${earlier + 1})` : name;
  }

  get(id: number): Caller | undefined {
    const r = this.db.prepare(`SELECT * FROM memory_callers WHERE id = ? AND revoked_at IS NULL`).get(id) as Row | undefined;
    return r ? toCaller(r) : undefined;
  }

  byName(name: string): Caller | undefined {
    const r = this.db.prepare(`SELECT * FROM memory_callers WHERE name = ? AND revoked_at IS NULL`).get(name) as Row | undefined;
    return r ? toCaller(r) : undefined;
  }

  list(): Caller[] {
    return (this.db.prepare(`SELECT * FROM memory_callers WHERE revoked_at IS NULL ORDER BY name`).all() as Row[]).map(toCaller);
  }

  /** The caller a token belongs to, noting the visit; undefined for a token nobody holds. */
  authenticate(token: string): Caller | undefined {
    if (!token) return undefined;
    const r = this.db.prepare(`SELECT * FROM memory_callers WHERE token_hash = ? AND revoked_at IS NULL`).get(hash(token)) as Row | undefined;
    if (!r) return undefined;
    this.db.prepare(`UPDATE memory_callers SET last_seen_at = ? WHERE id = ?`).run(this.now(), r.id);
    return toCaller(r);
  }

  update(id: number, grant: CallerSettings): Caller | undefined {
    const current = this.get(id);
    if (!current) return undefined;
    const tags = grant.readTags ? grantTags(grant.readTags) : current.readTags;
    const mcp = grant.grant === undefined ? current.grant : grant.grant;
    this.db.prepare(`UPDATE memory_callers SET read_tags = ?, write_global = ?, grants = ? WHERE id = ?`)
      .run(JSON.stringify(tags), (grant.writeGlobal ?? current.writeGlobal) ? 1 : 0, mcp ? JSON.stringify(mcp) : null, id);
    return this.get(id);
  }

  /**
   * Take the caller away: its key and its grant are gone, and its row stays
   * as a mark that the id was its own. Its scope's claims stay for the
   * owner to see and forget; no later caller reads them.
   */
  revoke(id: number): boolean {
    return this.db.prepare(`UPDATE memory_callers SET revoked_at = ?, token_hash = ?, grants = NULL WHERE id = ? AND revoked_at IS NULL`).run(this.now(), `revoked:${id}`, id).changes > 0;
  }
}

/** Whether a global claim with these tags is inside the caller's grant. */
export function mayRead(caller: Caller, tags: string[]): boolean {
  if (caller.readTags.includes("*")) return true;
  return tags.some((t) => caller.readTags.includes(t));
}

/**
 * The tags a grant names, each once: "*" for every tag, else tags a claim
 * can carry (tagOk), so a grant never names a tag no writer can give a
 * claim. One that cannot is refused, with the reason.
 */
export function grantTags(raw: readonly string[]): string[] {
  const tags = [...new Set(raw.map((t) => t.trim()).filter(Boolean))];
  const bad = tags.find((t) => t !== "*" && !tagOk(t));
  if (bad !== undefined) throw new Error(`"${bad}" is not a tag a claim can carry: letters, numbers, spaces, dots, dashes and underscores, at most ${TAG_LONGEST} long`);
  return tags;
}

/** The tags of a grant made before the rule that no claim can carry now: the grant still reads by them, and Settings says so. */
export function oddGrantTags(caller: Pick<Caller, "readTags">): string[] {
  return caller.readTags.filter((t) => t !== "*" && !tagOk(t));
}
