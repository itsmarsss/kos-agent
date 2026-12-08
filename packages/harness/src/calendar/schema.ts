import type { Db } from "../store/db.js";

/**
 * The calendar's own tables, in KOS's database and out of sql's reach
 * (tools/fence.ts names them). Versioned: each migration runs once, in
 * order, in one transaction with the version it brings the tables to, so a
 * workspace copied from an older KOS is brought forward on open and one
 * from a newer KOS is refused rather than misread.
 */

export interface CalendarMigration {
  version: number;
  sql: string;
}

/** The tables the calendar owns, by name: a project table of one of these names is a clash, not ours. */
export const CALENDAR_TABLES = ["calendar_schema", "calendar_events", "calendar_google_events", "calendar_google_spans", "calendar_reminders_sent", "calendar_account_events", "calendar_account_spans"] as const;

export const CALENDAR_MIGRATIONS: readonly CalendarMigration[] = [
  {
    version: 1,
    sql: `
CREATE TABLE calendar_events (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('event', 'deadline', 'reminder')),
  title TEXT NOT NULL,
  notes TEXT,
  location TEXT,
  all_day INTEGER NOT NULL,
  start_local TEXT NOT NULL,
  end_local TEXT,
  tz TEXT NOT NULL,
  rrule TEXT,
  exdates TEXT NOT NULL DEFAULT '[]',
  reminders TEXT NOT NULL DEFAULT '[]',
  trust TEXT NOT NULL CHECK (trust IN ('owner', 'external')),
  made_by TEXT NOT NULL,
  series_of TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX calendar_events_start ON calendar_events (start_local);
CREATE TABLE calendar_google_events (
  calendar_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  title TEXT NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  all_day INTEGER NOT NULL,
  start_date TEXT,
  end_date TEXT,
  cancelled INTEGER NOT NULL DEFAULT 0,
  meeting TEXT,
  link TEXT,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (calendar_id, event_id)
);
CREATE INDEX calendar_google_events_start ON calendar_google_events (start_ms);
CREATE TABLE calendar_google_spans (
  calendar_id TEXT NOT NULL,
  from_ms INTEGER NOT NULL,
  to_ms INTEGER NOT NULL,
  fetched_at INTEGER NOT NULL
);
CREATE TABLE calendar_reminders_sent (
  key TEXT PRIMARY KEY,
  sent_at INTEGER NOT NULL
);`,
  },
  {
    // One cache per connected account: Google's single account's rows are kept under '' until the account it became adopts them (accounts.ts).
    version: 2,
    sql: `
CREATE TABLE calendar_account_events (
  account_id TEXT NOT NULL,
  calendar_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  title TEXT NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  all_day INTEGER NOT NULL,
  start_date TEXT,
  end_date TEXT,
  cancelled INTEGER NOT NULL DEFAULT 0,
  meeting TEXT,
  link TEXT,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, calendar_id, event_id)
);
CREATE INDEX calendar_account_events_start ON calendar_account_events (account_id, start_ms);
CREATE TABLE calendar_account_spans (
  account_id TEXT NOT NULL,
  calendar_id TEXT NOT NULL,
  from_ms INTEGER NOT NULL,
  to_ms INTEGER NOT NULL,
  fetched_at INTEGER NOT NULL
);
INSERT INTO calendar_account_events (account_id, calendar_id, event_id, title, start_ms, end_ms, all_day, start_date, end_date, cancelled, meeting, link, fetched_at)
  SELECT '', calendar_id, event_id, title, start_ms, end_ms, all_day, start_date, end_date, cancelled, meeting, link, fetched_at FROM calendar_google_events;
INSERT INTO calendar_account_spans (account_id, calendar_id, from_ms, to_ms, fetched_at)
  SELECT '', calendar_id, from_ms, to_ms, fetched_at FROM calendar_google_spans;
DROP TABLE calendar_google_events;
DROP TABLE calendar_google_spans;`,
  },
];

function tables(db: Db): Set<string> {
  return new Set((db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((r) => r.name));
}

/** The calendar's schema version in this database; 0 when it has none yet. */
export function calendarVersion(db: Db): number {
  if (!tables(db).has("calendar_schema")) return 0;
  const row = db.prepare(`SELECT version FROM calendar_schema`).get() as { version: number } | undefined;
  return row?.version ?? 0;
}

/**
 * Bring the calendar's tables to the latest version. Throws, changing
 * nothing, when a table of the calendar's names already exists without the
 * calendar's version row (a project's table that took the name first), or
 * when the database is from a newer KOS.
 */
export function migrateCalendar(db: Db, migrations: readonly CalendarMigration[] = CALENDAR_MIGRATIONS): number {
  const latest = migrations.at(-1)?.version ?? 0;
  const present = tables(db);
  const current = calendarVersion(db);
  if (current === 0) {
    const clash = CALENDAR_TABLES.filter((t) => present.has(t));
    if (clash.length) throw new Error(`the calendar cannot start: ${clash.join(", ")} already exist and are not the calendar's (a project's tables may have taken the names); rename them, then turn the calendar on again`);
  }
  if (current > latest) throw new Error(`the calendar's tables are version ${current}, newer than this KOS knows (${latest}); update KOS`);
  if (current === latest) return current;
  db.transaction(() => {
    if (current === 0) {
      db.exec(`CREATE TABLE calendar_schema (version INTEGER NOT NULL)`);
      db.prepare(`INSERT INTO calendar_schema (version) VALUES (0)`).run();
    }
    for (const step of migrations) {
      if (step.version <= current) continue;
      db.exec(step.sql);
      db.prepare(`UPDATE calendar_schema SET version = ?`).run(step.version);
    }
  })();
  return latest;
}
