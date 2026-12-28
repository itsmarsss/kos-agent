import { CHAT_HEAD_WORDS } from "@kos/shared";

import type { Db } from "../store/db.js";
import { withoutPrivate } from "./private.js";

/**
 * Named, parallel conversations.
 *
 * A conversation id doubles as the transcript's session id, so this table is
 * metadata over the existing chat_sessions rows rather than a second copy of
 * the messages. Every surface reads the same list: a conversation started in
 * Discord is the same object the dashboard shows, because the concept lives in
 * the kernel and channels only point at it.
 */

export interface Conversation {
  /** Stable id, and the session id its transcript is stored under. */
  id: string;
  userId: string;
  title: string;
  /** Where it was started, for display only. */
  channel: string | null;
  createdAt: number;
  updatedAt: number;
  archived: boolean;
  /**
   * Extra instructions for this conversation only, appended to the system
   * prompt. This is what makes one conversation a different agent from
   * another rather than the same assistant under a different title.
   */
  brief: string | null;
  /**
   * Hard allow-list of tool name prefixes.
   *
   * null means unrestricted: the full toolkit. An array is an exact scope, and
   * an empty array really does mean no tools at all. Collapsing those two onto
   * "empty" made "give this conversation nothing" impossible to express.
   */
  toolAllow: string[] | null;
  /**
   * The project this conversation belongs to, when it belongs to one.
   *
   * A project orchestrator carries its own slug; an agent it starts inherits
   * it. The slug scopes the chats tools and, later, keys remembered
   * permissions. Null is the root: KOS itself and plain chats.
   */
  projectSlug: string | null;
  /**
   * The role this conversation runs as, when it is a blob or an
   * instance of one in a project: the name of `blobs/<name>/blob.md`. Its brief
   * and tool scope are read from that file on every turn, so the file is
   * the source and these columns are a copy of it.
   */
  role: string | null;
  /**
   * When the owner last looked at this thread, on any surface. Null until
   * they have. Newer activity than this is unread, which is what the chat
   * list's green dot means.
   */
  readAt: number | null;
  /**
   * Who chose the title: the owner, by renaming it, or KOS, by naming it
   * after its first message. Null while it is a placeholder or the opening
   * words themselves, which is the only time KOS may name it.
   */
  titledBy: TitledBy | null;
  /**
   * How many times what the owner sets about this chat has been written:
   * its title, brief and tool scope here, its mode and its model through
   * `bumpSettings`. A change made over an older count is refused as stale,
   * so a sheet left open never writes over what another surface set since.
   */
  settingsVersion: number;
  /**
   * Made by KOS itself for a quick question, and taken up by nobody since:
   * archived a day after its last answer (quickchats.ts), and brought back
   * when KOS asks it more. Whatever the owner does to it makes it theirs.
   */
  quick: boolean;
}

export type TitledBy = "owner" | "kos";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  channel TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS conversations_user ON conversations (user_id, updated_at DESC);

-- Which conversation a given surface is currently pointed at. A surface with
-- native threads never needs this; a plain DM does, because there is only one
-- stream of messages and the user switches with a command.
CREATE TABLE IF NOT EXISTS conversation_active (
  channel TEXT NOT NULL,
  user_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  PRIMARY KEY (channel, user_id)
);
`;

interface Row {
  id: string;
  user_id: string;
  title: string;
  channel: string | null;
  created_at: number;
  updated_at: number;
  archived: number;
  brief: string | null;
  tool_allow: string | null;
  project_slug?: string | null;
  role?: string | null;
  read_at?: number | null;
  titled_by?: string | null;
  settings_version?: number | null;
  quick?: number | null;
  /** A copy made for words not in it yet: the mark of its history as it was made. */
  bare?: string | null;
}

function toConversation(row: Row): Conversation {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    channel: row.channel,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archived: row.archived === 1,
    brief: row.brief ?? null,
    toolAllow: parseAllow(row.tool_allow),
    projectSlug: row.project_slug ?? null,
    role: row.role ?? null,
    readAt: row.read_at ?? null,
    titledBy: row.titled_by === "owner" || row.titled_by === "kos" ? row.titled_by : null,
    settingsVersion: row.settings_version ?? 0,
    quick: row.quick === 1,
  };
}

/**
 * Stored as JSON, or SQL NULL for unrestricted. Malformed JSON reads as
 * unrestricted rather than as "no tools": failing open on a display bug is
 * recoverable, silently muting a conversation is not.
 */
function parseAllow(raw: string | null): string[] | null {
  if (raw === null || raw === undefined) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((x): x is string => typeof x === "string");
  } catch {
    return null;
  }
}

const MAX_TITLE = 60;

/** What a chat is called until its first words name it, on every surface. */
export const UNNAMED = CHAT_HEAD_WORDS.newChat;

/**
 * A title from the opening message, shown until KOS names the chat
 * (naming.ts) a moment later. Deterministic and free, and without any key or
 * address the message held: a title goes everywhere the chat is shown.
 */
export function titleFromText(text: string): string {
  const line = withoutPrivate(text).replace(/\s+/g, " ").trim();
  if (line === "") return UNNAMED;
  if (line.length <= MAX_TITLE) return line;
  const cut = line.slice(0, MAX_TITLE);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 24 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export interface CreateConversationInput {
  userId: string;
  brief?: string;
  toolAllow?: string[] | null;
  projectSlug?: string | null;
  /** The role it runs as; see Conversation.role. */
  role?: string;
  /** Omit to use a placeholder until the first message names it. */
  title?: string;
  channel?: string;
  /** Explicit id; otherwise one is derived from the clock and a counter. */
  id?: string;
  /** Made by KOS for a quick question; see Conversation.quick. */
  quick?: boolean;
}

/**
 * What sort of thread this is.
 *
 * Three of the four are not conversations the owner started, and none of
 * those three is theirs to rename, archive or delete: the router is what KOS
 * is, a surface's stream is where a channel talks and would simply be remade
 * on the next message, and a job's thread is the record of its runs. They
 * were protected by not being shown, which is not the same as protected --
 * the endpoints took any id at all.
 */
export type ConversationKind = "orchestrator" | "project" | "surface" | "schedule" | "agent" | "chat";

/** The id of a project's own orchestrator: one per project, like `cron:<id>`. */
export function projectConversationId(slug: string): string {
  return `project:${slug}`;
}

export function conversationKind(
  conversation: Pick<Conversation, "id" | "channel">,
  ownerId: string,
): ConversationKind {
  if (conversation.id === `orchestrator:${ownerId}`) return "orchestrator";
  if (conversation.id.startsWith("project:")) return "project";
  if (conversation.id.startsWith("cron:")) return "schedule";
  // A role's standing thread: one per role, as a project has one. A role
  // dispatched into a project is an ordinary chat there.
  if (conversation.id.startsWith("agent:")) return "agent";
  // A surface's own stream is the channel's name and the owner's. A thread
  // on a surface that has them is `channel:threadId`, which is not this.
  if (conversation.channel && conversation.id === `${conversation.channel}:${ownerId}`) {
    return "surface";
  }
  return "chat";
}

/** Whether what a fixed thread stands for is still there: its project, its blob, its schedule. */
export interface Standing {
  project(slug: string): boolean;
  blob(name: string): boolean;
  schedule(id: number): boolean;
}

/**
 * The kind a thread is now. A project's, a blob's or a schedule's thread is
 * fixed only while that thing exists; once it is gone, the thread is an
 * ordinary chat, the owner's to keep, archive or delete. Read by id alone,
 * a deleted schedule's thread stayed a schedule's for good: refused by
 * archive and delete, listed among the schedules, and answering on Discord
 * under a name nothing carried any more.
 */
export function standingKind(
  conversation: Pick<Conversation, "id" | "channel">,
  ownerId: string,
  standing: Standing,
): ConversationKind {
  const kind = conversationKind(conversation, ownerId);
  const rest = conversation.id.slice(conversation.id.indexOf(":") + 1);
  const gone =
    (kind === "project" && !standing.project(rest)) ||
    (kind === "agent" && !standing.blob(rest)) ||
    (kind === "schedule" && !standing.schedule(Number(rest)));
  return gone ? "chat" : kind;
}

/**
 * The blob whose work a thread is, when the blob still exists.
 *
 * A blob a project asked for help works in a thread stamped with the
 * project's slug, because the slug is what lets it read the project's tables
 * and files for that job. The thread is still the blob's: listed under the
 * blob, the project only as who asked. Once the blob is removed nothing
 * stands for it, and the thread is an ordinary chat of wherever its slug
 * puts it, as a removed blob's own thread is.
 */
export function blobOf(conversation: Pick<Conversation, "role">, standing: Pick<Standing, "blob">): string | null {
  return conversation.role !== null && standing.blob(conversation.role) ? conversation.role : null;
}

/** Whether a chat is one of a project's own, listed among its chats: stamped with its slug and no blob's work. */
export function isProjectChat(conversation: Pick<Conversation, "projectSlug" | "role">, slug: string, standing: Pick<Standing, "blob">): boolean {
  return conversation.projectSlug === slug && blobOf(conversation, standing) === null;
}

/** Threads the owner cannot rename, archive or delete. */
export function isFixed(
  conversation: Pick<Conversation, "id" | "channel">,
  ownerId: string,
): boolean {
  return conversationKind(conversation, ownerId) !== "chat";
}

export class ConversationStore {
  private counter = 0;
  /** Told after a chat is gone, so what stood for it elsewhere (a Discord thread) can go too. */
  private readonly removedListeners: ((id: string) => void)[] = [];

  onRemoved(listener: (id: string) => void): void {
    this.removedListeners.push(listener);
  }

  /** Told when a chat is made: a project's or a blob's is a channel to lay out at once. */
  private readonly createdListeners: ((id: string) => void)[] = [];

  onCreated(listener: (id: string) => void): void {
    this.createdListeners.push(listener);
  }

  /** Told when a chat's title changes, however it changed, so what stands for it elsewhere is named the same. */
  private readonly renamedListeners: ((id: string, title: string) => void)[] = [];

  onRenamed(listener: (id: string, title: string) => void): void {
    this.renamedListeners.push(listener);
  }

  /** Inside `atomically`: what to tell once its writes are kept, so nothing hears of a rename that is then rolled back. */
  private afterCommit: (() => void)[] | null = null;

  private renamed(id: string, was: string | undefined, now: string | undefined): void {
    if (now === undefined || was === now) return;
    // The title is kept by now: a listener that throws is said, and neither undoes the rename nor fails whoever made it.
    const tell = (): void => {
      for (const listener of this.renamedListeners) {
        try {
          listener(id, now);
        } catch (err) {
          this.report(`chat ${id}: a listener was not told of its new title: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    };
    if (this.afterCommit) this.afterCommit.push(tell);
    else tell();
  }

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
    /** Told what went wrong where a kept write goes on regardless. */
    private readonly report: (message: string) => void = (message) => console.error(`[chats] ${message}`),
  ) {
    this.db.exec(SCHEMA);
    // Workspaces created before agent briefs existed get the columns added in
    // place rather than a migration step the owner has to run.
    const columns = this.db
      .prepare(`PRAGMA table_info(conversations)`)
      .all() as { name: string }[];
    const has = (n: string): boolean => columns.some((c) => c.name === n);
    if (!has("brief")) this.db.exec(`ALTER TABLE conversations ADD COLUMN brief TEXT`);
    if (!has("tool_allow")) {
      this.db.exec(`ALTER TABLE conversations ADD COLUMN tool_allow TEXT`);
    }
    if (!has("project_slug")) {
      this.db.exec(`ALTER TABLE conversations ADD COLUMN project_slug TEXT`);
    }
    if (!has("read_at")) {
      // Backfilled as read: what was there before the column counts as
      // seen, so the upgrade does not light every thread green at once.
      this.db.exec(`ALTER TABLE conversations ADD COLUMN read_at INTEGER`);
      this.db.exec(`UPDATE conversations SET read_at = updated_at WHERE read_at IS NULL`);
    }
    if (!has("role")) this.db.exec(`ALTER TABLE conversations ADD COLUMN role TEXT`);
    if (!has("titled_by")) this.db.exec(`ALTER TABLE conversations ADD COLUMN titled_by TEXT`);
    // What an unnamed chat was called before; a chat the owner called that keeps it.
    this.db.prepare(`UPDATE conversations SET title = ? WHERE title = 'New conversation' AND titled_by IS NOT 'owner'`).run(UNNAMED);
    // Every chat starts at 0: nothing was written over a count before there was one.
    if (!has("settings_version")) this.db.exec(`ALTER TABLE conversations ADD COLUMN settings_version INTEGER NOT NULL DEFAULT 0`);
    // A chat from before the mark is never taken for one of KOS's own quick ones.
    if (!has("quick")) this.db.exec(`ALTER TABLE conversations ADD COLUMN quick INTEGER NOT NULL DEFAULT 0`);
    if (!has("bare")) this.db.exec(`ALTER TABLE conversations ADD COLUMN bare TEXT`);
  }

  /** A setting of the chat kept outside its row (its mode, its model) was written: the count moves as for one kept here. */
  bumpSettings(id: string): void {
    this.db.prepare(`UPDATE conversations SET settings_version = settings_version + 1, quick = 0 WHERE id = ?`).run(id);
  }

  /** Several writes as one: all of them, or on a throw none. */
  atomically<T>(writes: () => T): T {
    const outer = this.afterCommit;
    const told: (() => void)[] = [];
    this.afterCommit = told;
    let done: T;
    try {
      done = this.db.transaction(writes)();
    } finally {
      this.afterCommit = outer;
    }
    for (const tell of told) tell();
    return done;
  }

  /** Ids are readable and sortable; uniqueness is enforced by the primary key. */
  private nextId(userId: string): string {
    for (;;) {
      this.counter += 1;
      const id = `c${this.now().toString(36)}${this.counter.toString(36)}:${userId}`;
      if (!this.get(id)) return id;
    }
  }

  create(input: CreateConversationInput): Conversation {
    const ts = this.now();
    const id = input.id ?? this.nextId(input.userId);
    const given = input.title?.trim();
    const row: Conversation = {
      id,
      userId: input.userId,
      title: given || UNNAMED,
      channel: input.channel ?? null,
      createdAt: ts,
      updatedAt: ts,
      archived: false,
      brief: input.brief?.trim() || null,
      toolAllow: input.toolAllow ?? null,
      projectSlug: input.projectSlug ?? null,
      role: input.role ?? null,
      readAt: null,
      // Called that on purpose, it is a name like any other.
      titledBy: given === UNNAMED ? "owner" : null,
      settingsVersion: 0,
      quick: input.quick ?? false,
    };
    const { readAt: _unread, settingsVersion: _unwritten, ...columns } = row;
    const inserted = this.db
      .prepare(
        `INSERT INTO conversations (id, user_id, title, channel, created_at, updated_at, archived, brief, tool_allow, project_slug, role, quick, titled_by)
         VALUES (@id, @userId, @title, @channel, @createdAt, @updatedAt, 0, @brief, @toolAllow, @projectSlug, @role, @quick, @titledBy)
         ON CONFLICT(id) DO NOTHING`,
      )
      .run({
        ...columns,
        quick: row.quick ? 1 : 0,
        toolAllow: row.toolAllow === null ? null : JSON.stringify(row.toolAllow),
      });
    if (inserted.changes > 0) for (const listener of this.createdListeners) listener(id);
    return this.get(id) ?? row;
  }

  get(id: string): Conversation | undefined {
    const row = this.db
      .prepare(`SELECT * FROM conversations WHERE id = ?`)
      .get(id) as Row | undefined;
    return row ? toConversation(row) : undefined;
  }

  list(userId: string, options: { includeArchived?: boolean } = {}): Conversation[] {
    // rowid breaks ties: two conversations started in the same millisecond
    // would otherwise come back in whatever order SQLite felt like, and the
    // positions people type into /switch have to be stable.
    const sql = options.includeArchived
      ? `SELECT * FROM conversations WHERE user_id = ? AND bare IS NULL
         ORDER BY updated_at DESC, rowid DESC`
      : `SELECT * FROM conversations WHERE user_id = ? AND archived = 0 AND bare IS NULL
         ORDER BY updated_at DESC, rowid DESC`;
    return (this.db.prepare(sql).all(userId) as Row[]).map(toConversation);
  }

  /** Give a conversation (or replace) its standing brief. */
  setBrief(id: string, brief: string): Conversation | undefined {
    this.db.prepare(`UPDATE conversations SET brief = ?, updated_at = ?, settings_version = settings_version + 1, quick = 0 WHERE id = ?`).run(brief.trim() || null, this.now(), id);
    return this.get(id);
  }

  /** A title someone chose: the owner's unless KOS says it named the chat itself. */
  rename(id: string, title: string, by: TitledBy = "owner"): Conversation | undefined {
    const clean = title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
    if (clean === "") return this.get(id);
    const was = this.get(id)?.title;
    this.db
      .prepare(`UPDATE conversations SET title = ?, titled_by = ?, updated_at = ?, settings_version = settings_version + 1, quick = quick AND ? WHERE id = ?`)
      .run(clean, by, this.now(), by === "kos" ? 1 : 0, id);
    const now = this.get(id);
    this.renamed(id, was, now?.title);
    return now;
  }

  /** Bump ordering, and adopt a title if the conversation is still unnamed. */
  /** The owner has seen this thread as it is now. */
  markRead(id: string): void {
    this.db.prepare(`UPDATE conversations SET read_at = ? WHERE id = ?`).run(this.now(), id);
  }

  touch(id: string, firstText?: string): void {
    const current = this.get(id);
    if (!current) return;
    const title =
      current.title === UNNAMED && current.titledBy !== "owner" && firstText
        ? titleFromText(firstText)
        : current.title;
    // A title adopted from the first message is a write to it, as a rename is.
    this.db
      .prepare(`UPDATE conversations SET updated_at = ?, title = ?, settings_version = settings_version + ? WHERE id = ?`)
      .run(this.now(), title, title === current.title ? 0 : 1, id);
    this.renamed(id, current.title, title);
  }

  /** Change what this conversation is for, or what it may reach. */
  configure(
    id: string,
    config: { brief?: string | null; toolAllow?: string[] | null },
  ): Conversation | undefined {
    const current = this.get(id);
    if (!current) return undefined;
    const brief =
      config.brief === undefined ? current.brief : config.brief?.trim() || null;
    // undefined leaves it alone; null clears the scope; an array sets it.
    const allow =
      config.toolAllow === undefined ? current.toolAllow : config.toolAllow;
    this.db
      .prepare(
        `UPDATE conversations SET brief = ?, tool_allow = ?, updated_at = ?, settings_version = settings_version + 1, quick = 0 WHERE id = ?`,
      )
      .run(brief, allow === null ? null : JSON.stringify(allow), this.now(), id);
    return this.get(id);
  }

  /** Put a conversation under a project, or take it out of one. */
  moveToProject(id: string, projectSlug: string | null): Conversation | undefined {
    this.db
      .prepare(`UPDATE conversations SET project_slug = ?, updated_at = ?, quick = 0 WHERE id = ?`)
      .run(projectSlug, this.now(), id);
    return this.get(id);
  }

  /** Archived, or taken out of the archive, by someone's choice: it stays so. */
  setArchived(id: string, archived: boolean): Conversation | undefined {
    this.db
      .prepare(`UPDATE conversations SET archived = ?, updated_at = ?, quick = 0 WHERE id = ?`)
      .run(archived ? 1 : 0, this.now(), id);
    return this.get(id);
  }

  /** KOS's own quick chats still in the list and last active by then, oldest first. */
  quickSince(userId: string, by: number): Conversation[] {
    const rows = this.db.prepare(`SELECT * FROM conversations WHERE user_id = ? AND quick = 1 AND archived = 0 AND updated_at <= ? ORDER BY updated_at`).all(userId, by) as Row[];
    return rows.map(toConversation);
  }

  /** Put one of KOS's quick chats away; when it was last active stays as it was. */
  archiveQuick(id: string): boolean {
    return this.db.prepare(`UPDATE conversations SET archived = 1 WHERE id = ? AND quick = 1 AND archived = 0`).run(id).changes > 0;
  }

  /** One of KOS's quick chats is asked more, by KOS or a guest: in the list again, its day started over. */
  askQuick(id: string): void {
    this.db.prepare(`UPDATE conversations SET archived = 0, updated_at = ? WHERE id = ? AND quick = 1`).run(this.now(), id);
  }

  /** A copy made for words that are not in it yet, by the mark of its history: listed once that is null. */
  bare(id: string, mark: string | null): void {
    this.db.prepare(`UPDATE conversations SET bare = ? WHERE id = ?`).run(mark, id);
  }

  bareOnes(): { id: string; mark: string }[] {
    return this.db.prepare(`SELECT id, bare AS mark FROM conversations WHERE bare IS NOT NULL`).all() as { id: string; mark: string }[];
  }

  /** A chat to be kept: no longer one KOS puts away. */
  keep(id: string): void {
    this.db.prepare(`UPDATE conversations SET quick = 0 WHERE id = ?`).run(id);
  }

  /**
   * Remove the conversation and its transcript together, so deleting a
   * conversation cannot leave its messages behind as an orphan.
   *
   * The transcript table belongs to SessionStore, which may not have been
   * constructed on this connection yet, so its absence is a no-op rather than
   * an error.
   */
  remove(id: string): boolean {
    const removed = this.removeRows(id);
    if (removed) for (const listener of this.removedListeners) listener(id);
    return removed;
  }

  private removeRows(id: string): boolean {
    if (this.hasTable("chat_sessions")) {
      this.db.prepare(`DELETE FROM chat_sessions WHERE id = ?`).run(id);
    }
    // What a clear or a compaction set aside goes with the chat.
    if (this.hasTable("chat_session_earlier")) {
      this.db.prepare(`DELETE FROM chat_session_earlier WHERE id = ?`).run(id);
    }
    this.db.prepare(`DELETE FROM conversation_active WHERE conversation_id = ?`).run(id);
    const info = this.db.prepare(`DELETE FROM conversations WHERE id = ?`).run(id);
    return info.changes > 0;
  }

  private hasTable(name: string): boolean {
    const row = this.db
      .prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`)
      .get(name) as { ok: number } | undefined;
    return row !== undefined;
  }

  /** The conversation a surface is pointed at, if it has been set. */
  activeFor(channel: string, userId: string): string | undefined {
    const row = this.db
      .prepare(
        `SELECT conversation_id FROM conversation_active WHERE channel = ? AND user_id = ?`,
      )
      .get(channel, userId) as { conversation_id: string } | undefined;
    if (!row) return undefined;
    // A pointer at a deleted conversation is stale, not an answer.
    return this.get(row.conversation_id) ? row.conversation_id : undefined;
  }

  /** The surfaces pointed at a conversation now, by name. */
  pointersAt(conversationId: string): string[] {
    const rows = this.db.prepare(`SELECT channel FROM conversation_active WHERE conversation_id = ?`).all(conversationId) as { channel: string }[];
    return rows.map((r) => r.channel);
  }

  /**
   * Forget where a surface was pointed.
   *
   * Used once, to retire pointers set when a surface had no thread of its
   * own: they name whatever the old fallback happened to pick, and left in
   * place they keep winning over the surface's own stream forever.
   */
  clearActive(channel?: string): number {
    const result = channel
      ? this.db
          .prepare(`DELETE FROM conversation_active WHERE channel = ?`)
          .run(channel)
      : this.db.prepare(`DELETE FROM conversation_active`).run();
    return Number(result.changes ?? 0);
  }

  setActive(channel: string, userId: string, conversationId: string): void {
    this.db
      .prepare(
        `INSERT INTO conversation_active (channel, user_id, conversation_id)
         VALUES (?, ?, ?)
         ON CONFLICT(channel, user_id) DO UPDATE SET conversation_id = excluded.conversation_id`,
      )
      .run(channel, userId, conversationId);
    // A surface pointed at it is somewhere the owner talks.
    this.keep(conversationId);
  }
}
