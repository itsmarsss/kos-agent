import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

import { CALENDAR_MIGRATIONS, CALENDAR_TABLES, calendarVersion, migrateCalendar } from "./schema.js";
import { KERNEL_TABLES } from "../tools/fence.js";

const tables = (db: Database.Database) => (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((r) => r.name);

describe("the calendar's tables", () => {
  it("are made on a fresh database at the latest version, and opening again changes nothing", () => {
    const db = new Database(":memory:");
    expect(migrateCalendar(db)).toBe(CALENDAR_MIGRATIONS.at(-1)!.version);
    // Google's single cache of version 1 is gone, its rows moved to the accounts' (accounts.test.ts).
    for (const t of CALENDAR_TABLES.filter((t) => !t.startsWith("calendar_google_"))) expect(tables(db)).toContain(t);
    expect(tables(db)).not.toContain("calendar_google_events");
    db.prepare(`INSERT INTO calendar_reminders_sent (key, sent_at) VALUES ('k', 1)`).run();
    expect(migrateCalendar(db)).toBe(CALENDAR_MIGRATIONS.at(-1)!.version);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM calendar_reminders_sent`).get()).toEqual({ n: 1 });
  });

  it("bring an older version forward in order, keeping its rows", () => {
    const db = new Database(":memory:");
    migrateCalendar(db, CALENDAR_MIGRATIONS.slice(0, 1));
    db.prepare(`INSERT INTO calendar_reminders_sent (key, sent_at) VALUES ('kept', 7)`).run();
    const later = [...CALENDAR_MIGRATIONS, { version: 99, sql: `ALTER TABLE calendar_reminders_sent ADD COLUMN note TEXT; UPDATE calendar_reminders_sent SET note = 'moved';` }];
    expect(migrateCalendar(db, later)).toBe(99);
    expect(calendarVersion(db)).toBe(99);
    expect(db.prepare(`SELECT key, sent_at, note FROM calendar_reminders_sent`).get()).toEqual({ key: "kept", sent_at: 7, note: "moved" });
  });

  it("leave the database as it was when a step fails", () => {
    const db = new Database(":memory:");
    migrateCalendar(db);
    const latest = CALENDAR_MIGRATIONS.at(-1)!.version;
    const broken = [...CALENDAR_MIGRATIONS, { version: latest + 1, sql: `CREATE TABLE calendar_extra (x); SELECT nope FROM nowhere;` }];
    expect(() => migrateCalendar(db, broken)).toThrow();
    expect(calendarVersion(db)).toBe(latest);
    expect(tables(db)).not.toContain("calendar_extra");
  });

  it("refuse a database from a newer KOS, and a project's table that took one of their names", () => {
    const newer = new Database(":memory:");
    migrateCalendar(newer);
    newer.prepare(`UPDATE calendar_schema SET version = 7`).run();
    expect(() => migrateCalendar(newer)).toThrow(/newer than this KOS/);

    const clash = new Database(":memory:");
    clash.exec(`CREATE TABLE calendar_events (id INTEGER PRIMARY KEY, what TEXT)`);
    expect(() => migrateCalendar(clash)).toThrow(/calendar_events already exist/);
    expect(tables(clash)).not.toContain("calendar_schema");
  });

  it("are KOS's own, out of sql's reach", () => {
    for (const t of CALENDAR_TABLES) expect(KERNEL_TABLES.has(t)).toBe(true);
  });
});
