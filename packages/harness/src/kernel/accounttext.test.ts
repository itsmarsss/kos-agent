import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";

import { ensureAuditSchema } from "../ops/audit.js";
import type { Db } from "../store/db.js";
import { AccountText, ANY_ACCOUNT, type Holder } from "./accounttext.js";

const chat = (ref: string): Holder => ({ kind: "chat", ref });
const file = (ref: string): Holder => ({ kind: "file", ref });
const app = (id: number, ...accounts: string[]): { id: number; covers: (account: string) => boolean } => ({ id, covers: (account) => accounts.includes(account) });

describe("where an account's text has gone", () => {
  let db: Db;
  let text: AccountText;

  beforeEach(() => {
    db = new Database(":memory:") as Db;
    text = new AccountText(db);
  });

  it("keeps a thing from an app whose grant leaves out any account in it", () => {
    text.mark(chat("a"), ["work", "home"]);
    expect(text.keptFrom(chat("a"), app(1, "work"))).toBe(true);
    expect(text.keptFrom(chat("a"), app(1, "work", "home"))).toBe(false);
    expect(text.keptFrom(chat("b"), app(1))).toBe(false);
  });

  it("lends what the owner let an app read to that app, on into what it writes, and never the thing itself", () => {
    text.mark(file("mail.md"), ["work"]);
    text.carry(file("mail.md"), chat("job"), [1]);
    text.carry(chat("job"), file("copy.md"));
    for (const at of [chat("job"), file("copy.md")]) {
      expect(text.keptFrom(at, app(1))).toBe(false);
      expect(text.keptFrom(at, app(2))).toBe(true);
    }
    expect(text.keptFrom(file("mail.md"), app(1))).toBe(true);
  });

  it("ends a loan once that account's text comes in by any other way", () => {
    text.mark(chat("job"), ["work"], [1]);
    text.mark(chat("job"), ["work"]);
    expect(text.keptFrom(chat("job"), app(1))).toBe(true);
    // And one had before the yes is not lent by it.
    text.mark(chat("other"), ["work"]);
    text.mark(chat("other"), ["work"], [1]);
    expect(text.keptFrom(chat("other"), app(1))).toBe(true);
  });

  it("follows a folder, and knows an artifact's files", () => {
    text.mark(file("notes/a.md"), ["work"]);
    text.carryFolder("notes", "kept");
    expect(text.holds(file("kept/a.md"))).toBe(true);
    text.mark({ kind: "artifact", ref: "digest" }, ["work"]);
    expect(text.holds(file("sites/digest.html"))).toBe(true);
    text.clear({ kind: "artifact", ref: "digest" });
    expect(text.holds(file("sites/digest.html"))).toBe(false);
  });

  it("reads the log of before the upgrade once, when a chat is first asked for, and not at start", () => {
    const old = new Database(":memory:") as Db;
    ensureAuditSchema(old);
    old.exec(`CREATE TABLE chat_taint (conversation_id TEXT PRIMARY KEY, sources TEXT)`);
    old.prepare(`INSERT INTO chat_taint VALUES ('tainted', '[{"kind":"mail"}]')`).run();
    const row = old.prepare(`INSERT INTO audit_log (tool, args, result, is_error, conversation_id, created_at) VALUES (?, '{}', '', 0, ?, 1)`);
    row.run("connections.mail_read", "used");
    row.run("files.read", "plain");
    const upgraded = new AccountText(old);
    row.run("connections.mail_read", "after");
    expect(old.prepare(`SELECT COUNT(*) FROM account_text WHERE kind = 'chat'`).pluck().get()).toBe(0);
    expect(["used", "tainted", "plain", "after"].filter((id) => upgraded.keptFrom(chat(id), app(1)))).toEqual(["used", "tainted"]);
    expect(old.prepare(`SELECT DISTINCT account FROM account_text`).pluck().all()).toEqual([ANY_ACCOUNT]);
    expect(old.prepare(`SELECT COUNT(*) FROM account_text WHERE kind = 'log'`).pluck().get()).toBe(0);
  });

  it("keeps what was copied from such a chat before the first key, by way of another too, and nothing of a plain one", () => {
    const old = new Database(":memory:") as Db;
    ensureAuditSchema(old);
    old.exec(`CREATE TABLE chat_taint (conversation_id TEXT PRIMARY KEY, sources TEXT)`);
    const row = old.prepare(`INSERT INTO audit_log (tool, args, result, is_error, conversation_id, created_at) VALUES (?, '{}', '', 0, ?, 1)`);
    row.run("connections.mail_read", "used");
    row.run("files.read", "plain");
    let apps = false;
    const upgraded = new AccountText(old, (path) => path, () => apps);
    upgraded.carry(chat("used"), chat("fork"));
    upgraded.carry(chat("fork"), file("notes/said.md"));
    upgraded.carry(chat("plain"), file("notes/plain.md"));
    apps = true;
    expect([chat("fork"), file("notes/said.md"), file("notes/plain.md")].map((at) => upgraded.keptFrom(at, app(1)))).toEqual([true, true, false]);
  });
});
