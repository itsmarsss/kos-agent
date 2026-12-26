import type { TaintSource } from "@kos/shared";

import { namesIn } from "../risk/untrusted.js";
import { projectTable } from "../systems/identifiers.js";
import type { Db } from "../store/db.js";
import type { FollowedCall } from "./aftercall.js";

/**
 * Where text read from the owner's connected accounts has gone: the chats,
 * files and artifacts that may hold it, and which account's it is, so an
 * outside app whose key was not granted that account neither reads it nor
 * has a job of its read it (Kernel.keptFrom).
 *
 * Taint says a turn read outside text and bars what it may do; it is the
 * owner's to clear, by trusting a chat. This says only what an app may
 * read, changes nothing for the owner's own turns, and is not cleared by
 * trust: a chat's goes when its history does, an artifact's when it does,
 * and a file's or a table's stays with its name. It follows what KOS writes
 * and copies with its own tools, and what a program changes by looking
 * before and after it (aftercall.ts); words the owner retypes leave no mark.
 *
 * What the owner let an app's work read by a yes is lent to that app: the
 * chat the read answered in, and what that chat goes on to write. Nothing
 * else is, the thing itself least of all, and text put there since by
 * anyone else ends it.
 */

export type HolderKind = "chat" | "file" | "artifact" | "table" | "project";

/** A chat by its id, an artifact by its id, a project's description by its slug, a file by its path from the workspace's root, a project's table by its name. */
export interface Holder {
  kind: HolderKind;
  ref: string;
}

/** Text known to be an account's, not which one's: only a grant of every account covers it. */
export const ANY_ACCOUNT = "*";

/** What a read of a connected account leaves on a turn: mail, or an account's files and calendar (connections/module.ts, calendar/module.ts). */
const ACCOUNT_KINDS: ReadonlySet<TaintSource["kind"]> = new Set(["mail", "doc"]);

/** Of what a turn read, whether any came from a connected account. */
export const readAccount = (sources: readonly TaintSource[]): boolean => sources.some((source) => ACCOUNT_KINDS.has(source.kind));

/** A file's own name and each folder it is in, without what follows the last dot: an artifact is kept under its id, whole or as a folder. */
const partsOf = (path: string): string[] => path.split("/").flatMap((part) => [part, part.replace(/\.[^.]+$/, "")]);

/** An account not known yet: whatever a chat turns out to have held once the old log is read. */
const AS_CHAT = "chat:";

/** `kind` of the row that says how much of the audit log was written before anything was marked: those chats are looked up there once. */
const UNREAD_LOG = "log";

const SCHEMA = `
CREATE TABLE account_text (kind TEXT NOT NULL, ref TEXT NOT NULL, account TEXT NOT NULL, PRIMARY KEY (kind, ref, account)) WITHOUT ROWID;
CREATE TABLE account_text_lent (kind TEXT NOT NULL, ref TEXT NOT NULL, account TEXT NOT NULL, caller_id INTEGER NOT NULL, PRIMARY KEY (kind, ref, account, caller_id)) WITHOUT ROWID;
`;

const keyOf = ({ kind, ref }: Holder): string => `${kind}:${ref}`;

interface Mark extends Holder {
  account: string;
}

export class AccountText {
  /**
   * `asOnDisk` names a file as the disk does, so no other spelling of its
   * path, or link to it, is another file. `apps` says whether there is an app
   * to keep anything from: with none, the old log is not read.
   */
  /** What may hold an account's text and could not be marked: held here, as any account's, until a mark can be written again. */
  private readonly unkept = new Map<string, Holder>();

  constructor(
    private readonly db: Db,
    private readonly asOnDisk: (path: string) => string = (path) => path,
    private readonly apps: () => boolean = () => true,
  ) {
    const there = (table: string): boolean => this.db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table) !== undefined;
    if (there("account_text")) return;
    this.db.transaction(() => {
      this.db.exec(SCHEMA);
      const last = there("audit_log") ? (this.db.prepare(`SELECT MAX(id) FROM audit_log`).pluck().get() as number | null) : null;
      if (last !== null) this.db.prepare(`INSERT INTO account_text (kind, ref, account) VALUES (?, ?, ?)`).run(UNREAD_LOG, String(last), ANY_ACCOUNT);
    })();
  }

  /** These accounts' text is here now, and lent to these apps: the words of one a holder had already are lent only where they were. */
  mark(to: Holder, accounts: readonly string[], lentTo: readonly number[] = []): void {
    const { kind, ref } = this.named(to);
    this.db.transaction(() => {
      for (const held of this.unkept.values()) this.db.prepare(`INSERT OR IGNORE INTO account_text (kind, ref, account) VALUES (?, ?, ?)`).run(held.kind, held.ref, ANY_ACCOUNT);
      for (const account of accounts) {
        const fresh = this.db.prepare(`INSERT OR IGNORE INTO account_text (kind, ref, account) VALUES (?, ?, ?)`).run(kind, ref, account).changes > 0;
        if (fresh) for (const app of lentTo) this.db.prepare(`INSERT INTO account_text_lent (kind, ref, account, caller_id) VALUES (?, ?, ?, ?)`).run(kind, ref, account, app);
        else for (const app of this.lent({ kind, ref, account })) if (!lentTo.includes(app)) this.db.prepare(`DELETE FROM account_text_lent WHERE kind = ? AND ref = ? AND account = ? AND caller_id = ?`).run(kind, ref, account, app);
      }
    })();
    this.unkept.clear();
  }

  /** Following a call failed, so what these hold now is unknown: kept from every app without a grant of every account, rather than from none. */
  doubt(holders: readonly Holder[]): void {
    for (const holder of holders) {
      const at = this.named(holder);
      this.unkept.set(keyOf(at), at);
    }
  }

  /** What one holds, the other does now: a copy, a file a chat wrote, a chat that read a file. `lentTo` are the apps the owner let have it just now. */
  carry(from: Holder, to: Holder, lentTo: readonly number[] = []): void {
    if (from.kind === "chat" && this.unreadLog() !== undefined) {
      if (this.apps()) this.readLog();
      // No app to keep it from yet, so the log is left alone and what it may say of this chat is settled when it is read.
      else if (!this.holds(from)) return this.mark(to, [`${AS_CHAT}${from.ref}`]);
    }
    for (const mark of this.marks(from)) this.mark(to, [mark.account], [...new Set([...this.lent(mark), ...lentTo])]);
  }

  /** A copied or moved folder's files hold what they did under its new name. */
  carryFolder(from: string, to: string): void {
    const base = `${this.asOnDisk(from)}/`;
    for (const ref of this.filesIn(from)) this.carry({ kind: "file", ref }, { kind: "file", ref: `${to}/${ref.slice(base.length)}` });
  }

  clear(at: Holder): void {
    const { kind, ref } = this.named(at);
    this.unkept.delete(keyOf({ kind, ref }));
    for (const table of ["account_text", "account_text_lent"]) this.db.prepare(`DELETE FROM ${table} WHERE kind = ? AND ref = ?`).run(kind, ref);
  }

  holds(at: Holder): boolean {
    return this.marks(at).length > 0;
  }

  /** Whose text it may hold, by account. */
  accountsOf(at: Holder): string[] {
    return [...new Set(this.marks(at).map((mark) => mark.account))].sort();
  }

  /** Whether a thing is kept from an app: it may hold text of an account the app's grant does not cover, and which was not lent to it. */
  keptFrom(at: Holder, app: { id: number; covers: (account: string) => boolean }): boolean {
    this.readLog();
    return this.marks(at).some((mark) => !app.covers(mark.account) && !this.lent(mark).includes(app.id));
  }

  /** Marked files in a folder, or all of them, named as the disk names them. */
  filesIn(folder: string): string[] {
    const base = folder === "" ? "" : `${this.asOnDisk(folder)}/`;
    return this.refs("file", base);
  }

  markedTables(): string[] {
    return this.refs("table", "");
  }

  private refs(kind: HolderKind, prefix: string): string[] {
    const kept = this.db.prepare(`SELECT DISTINCT ref FROM account_text WHERE kind = ? AND substr(ref, 1, ?) = ?`).pluck().all(kind, prefix.length, prefix) as string[];
    return [...new Set([...kept, ...[...this.unkept.values()].filter((at) => at.kind === kind && at.ref.startsWith(prefix)).map((at) => at.ref)])];
  }

  private named(at: Holder): Holder {
    if (at.kind === "table") return { kind: "table", ref: at.ref.toLowerCase() };
    return at.kind === "file" ? { kind: "file", ref: this.asOnDisk(at.ref) } : at;
  }

  /** Each account's text a thing may hold; a file's by its own path, or as part of an artifact. */
  private marks(at: Holder): Mark[] {
    const { kind, ref } = this.named(at);
    const own = this.db.prepare(`SELECT kind, ref, account FROM account_text WHERE kind = ? AND ref = ?`).all(kind, ref) as Mark[];
    if (this.unkept.has(keyOf({ kind, ref }))) own.push({ kind, ref, account: ANY_ACCOUNT });
    if (kind !== "file") return own;
    const names = [...new Set(partsOf(ref))];
    return [...own, ...(this.db.prepare(`SELECT kind, ref, account FROM account_text WHERE kind = 'artifact' AND lower(ref) IN (${names.map(() => "?").join(", ")})`).all(...names.map((name) => name.toLowerCase())) as Mark[])];
  }

  private lent({ kind, ref, account }: Mark): number[] {
    return this.db.prepare(`SELECT caller_id FROM account_text_lent WHERE kind = ? AND ref = ? AND account = ?`).pluck().all(kind, ref, account) as number[];
  }

  /**
   * The chats that used an account before anything was marked, marked from
   * the audit log and their taint: once, when an app first asks for
   * something after the upgrade, and never at start. It reads the whole
   * log, which can take some seconds when that is long.
   */
  private readLog(): void {
    const until = this.unreadLog();
    if (until === undefined) return;
    this.db.transaction(() => {
      const used = this.db.prepare(`SELECT DISTINCT conversation_id FROM audit_log WHERE id <= ? AND tool >= 'connections.' AND tool < 'connections/' AND is_error = 0 AND conversation_id IS NOT NULL`).pluck().all(Number(until)) as string[];
      const kinds = [...ACCOUNT_KINDS].map((kind) => `'${kind}'`).join(", ");
      const tainted = this.db.prepare(`SELECT conversation_id FROM chat_taint, json_each(CASE WHEN json_valid(sources) THEN sources ELSE '[]' END) AS source WHERE json_extract(source.value, '$.kind') IN (${kinds})`).pluck().all() as string[];
      for (const ref of used) this.mark({ kind: "chat", ref }, [ANY_ACCOUNT]);
      for (const ref of tainted) if (!this.holds({ kind: "chat", ref })) this.mark({ kind: "chat", ref }, [ANY_ACCOUNT]);
      this.db.prepare(`DELETE FROM account_text WHERE kind = ?`).run(UNREAD_LOG);
      this.settle();
    })();
  }

  /** What was written or copied from a chat before the log was read, marked as that chat now is; one may have come by way of another. */
  private settle(): void {
    const waiting = this.db.prepare(`SELECT kind, ref, account FROM account_text WHERE substr(account, 1, ?) = ?`).all(AS_CHAT.length, AS_CHAT) as Mark[];
    this.db.prepare(`DELETE FROM account_text WHERE substr(account, 1, ?) = ?`).run(AS_CHAT.length, AS_CHAT);
    let left = waiting;
    for (let before = left.length + 1; left.length < before; ) {
      before = left.length;
      left = left.filter(({ kind, ref, account }) => {
        const from: Holder = { kind: "chat", ref: account.slice(AS_CHAT.length) };
        if (!this.holds(from)) return true;
        this.carry(from, { kind, ref });
        return false;
      });
    }
  }

  /** How far the audit log goes that nothing here was marked from yet; undefined once it was read. */
  private unreadLog(): string | undefined {
    return this.db.prepare(`SELECT ref FROM account_text WHERE kind = ?`).pluck().get(UNREAD_LOG) as string | undefined;
  }
}

/** Programs, which read whatever is where they run. */
const PROGRAMS = new Set(["shell.run", "python.run"]);

/**
 * What marked things a call reads besides the one it names: the tables a
 * statement or a list of tasks does, the files a search answers with or a
 * program can open. Told from the call alone, before it runs, when it has no
 * answer yet. A program's own reading is not seen, so of an app's every
 * marked file where it runs counts; of the owner's at the workspace's root,
 * where that is every file, only those its words name.
 */
export function holdersRead(text: AccountText, call: Pick<FollowedCall, "tool" | "input" | "folder" | "place"> & { result?: string }, forApp: boolean): Holder[] {
  const { tool, input, folder } = call;
  const said = (key: string): string => (typeof input[key] === "string" ? input[key] : "");
  const held = (at: Holder): boolean => text.holds(at);
  const names = (words: string, refs: readonly string[]): string[] => {
    const lower = words.toLowerCase();
    return refs.filter((ref) => lower.includes(ref) || (folder !== "" && ref.startsWith(`${folder.toLowerCase()}/`) && lower.includes(ref.slice(folder.length + 1))));
  };
  const files = (refs: readonly string[]): Holder[] => refs.map((ref): Holder => ({ kind: "file", ref })).filter(held);
  const tables = (refs: readonly string[]): Holder[] => [...new Set(refs)].map((ref): Holder => ({ kind: "table", ref })).filter(held);
  if (tool === "sql" || tool === "export.query") return tables(namesIn(said("sql") || said("query")));
  if (tool === "tasks.list") return tables(/^[a-z][a-z0-9_]*$/.test(said("instance")) ? [projectTable(said("instance"), "items")] : []);
  if (tool === "search.grep") return files(call.result === undefined ? text.filesIn(said("path") ? call.place(said("path")) : folder) : names(call.result, text.filesIn("")));
  if (!PROGRAMS.has(tool)) return [];
  const around = forApp || folder !== "" ? text.filesIn(folder) : [];
  return files([...new Set([...around, ...names(`${said("command")}\n${said("code")}`, text.filesIn(""))])]);
}
