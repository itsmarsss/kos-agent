import { escapeValue, type PostDialect } from "../cron/posttemplate.js";
import { withoutQueries } from "../secrets/scrub.js";
import type { Db } from "../store/db.js";
import type { Calendar } from "./feed.js";
import { REMINDER_LEAD_MAX } from "./local.js";
import { type CalendarItem, fromAccount } from "./types.js";
import { dateAt, daysBetween, wallAt } from "./zone.js";
import { asNobody } from "../kernel/caller.js";
import { outsideName } from "../kernel/appvoice.js";

/**
 * Reminders before events, posted to the owner and nowhere else.
 *
 * Each post is a fixed template KOS fills itself: no model writes it, and
 * nothing but the reminder is posted (no receipt, no "reminder set"). A
 * title is someone else's words whenever the item is (an account's invite, an
 * event written after reading outside text), so every title is put on one
 * line, cut, stripped of control characters and escaped as a job's fixed
 * post is (cron/posttemplate.ts): it cannot ping, link, format or pass for
 * KOS's own words. Reminders due at the same moment go out as one post.
 *
 * A reminder goes out at its time or within a few minutes after; one missed
 * by more (KOS was off) is dropped, never sent late, and none is sent for
 * an event already under way. Nothing is sent while the kill switch is on.
 * Each is sent once, kept by item, start and lead.
 */

/** How late a reminder may still go out. */
export const GRACE_MS = 5 * 60_000;
const TICK_MS = 30_000;
const TITLE_MAX = 120;
/** Lines one post holds at most; the rest are counted. */
export const POST_LINES_MAX = 10;
/** How long a sent reminder is remembered. */
const KEEP_MS = 40 * 86_400_000;

/**
 * One post of reminders, two ways: `text` for the owner's messaging surface,
 * and `dashboard`, for when there is none, with no outside text in it (a
 * line left on the dashboard is kept in the owner's main chat as KOS's own
 * words, so an invite's title must not be one).
 */
export interface ReminderPost {
  text: string;
  dashboard: string;
  /** It carries outside text: the surface draws no previews. */
  external: boolean;
}

/** Thrown by `send` when the post surely did not go (the surface is down): the reminders are tried again within the grace. */
export class ReminderNotSent extends Error {}

export interface ReminderDeps {
  calendar: Calendar;
  db: Db;
  /**
   * Post to the owner alone, through a path that never asks who is calling:
   * a reminder fires on a timer, beside whatever turn or press is running.
   */
  send: (post: ReminderPost) => Promise<void>;
  halted: () => boolean;
  dialect?: PostDialect;
  now?: () => number;
  report?: (message: string) => void;
}

export interface DueReminder {
  key: string;
  item: CalendarItem;
  minutes: number;
}

function clock(at: number, zone: string): string {
  const w = wallAt(at, zone);
  return `${String(w.hour).padStart(2, "0")}:${String(w.minute).padStart(2, "0")}`;
}

/** When, in the owner's words: "at 15:00", "tomorrow at 09:00", "today, all day". */
function whenWords(item: CalendarItem, now: number, zone: string): string {
  const start = Date.parse(item.start);
  const days = daysBetween(dateAt(now, zone), dateAt(start, zone));
  const dayWord = days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
  if (item.allDay) return `${dayWord}, all day`;
  return days === 0 ? `at ${clock(start, zone)}` : `${dayWord} at ${clock(start, zone)}`;
}

/** Where an outside text's item came from, said by KOS. */
function provenance(item: CalendarItem): string {
  if (fromAccount(item)) return item.source === "google" ? " (Google Calendar)" : " (Outlook calendar)";
  if (item.by !== undefined) return ` (made by ${outsideName(item.by)})`;
  return item.trust === "external" ? " (written after reading outside text)" : "";
}

/** One reminder's line: KOS's fixed words, the title quoted and escaped. */
export function reminderLine(item: CalendarItem, now: number, zone: string, dialect: PostDialect = "discord"): string {
  const title = escapeValue(item.title.replace(/[“”"]/g, "'"), dialect, TITLE_MAX) || "(no title)";
  const what = item.kind === "deadline" ? "Deadline" : "Reminder";
  return `${what}: “${title}” ${whenWords(item, now, zone)}${provenance(item)}`;
}

/** The post for reminders due together. */
export function reminderPost(due: readonly DueReminder[], now: number, zone: string, dialect: PostDialect = "discord"): ReminderPost {
  const shown = due.slice(0, POST_LINES_MAX);
  const more = due.length - shown.length;
  const join = (lines: string[]): string => {
    const all = more > 0 ? [...lines, `and ${more} more`] : lines;
    return all.length === 1 ? all[0]! : all.map((l) => `- ${l}`).join("\n");
  };
  return {
    text: join(shown.map((d) => reminderLine(d.item, now, zone, dialect))),
    dashboard: join(shown.map((d) => (d.item.trust === "owner" ? reminderLine(d.item, now, zone, "plain") : withheldLine(d.item, now, zone)))),
    external: due.some((d) => d.item.trust === "external"),
  };
}

/** A reminder line with no outside text: where the item is from, and when. */
function withheldLine(item: CalendarItem, now: number, zone: string): string {
  const what = item.kind === "deadline" ? "Deadline" : "Reminder";
  const from = fromAccount(item) ? (item.source === "google" ? "an event on Google Calendar" : "an event on an Outlook calendar") : item.by === undefined ? "an event written after reading outside text" : `an event made by ${outsideName(item.by)}`;
  return `${what}: ${from} ${whenWords(item, now, zone)} (its title is shown in the calendar)`;
}

/** The reminders due at `now` among items, by each item's own leads (an account's from the settings). */
export function dueReminders(items: readonly CalendarItem[], now: number, accountLeads: readonly number[]): DueReminder[] {
  const due: DueReminder[] = [];
  for (const item of items) {
    if (item.cancelled || item.done) continue;
    const leads = fromAccount(item) ? accountLeads : (item.reminders ?? []);
    const start = Date.parse(item.start);
    for (const minutes of leads) {
      const at = start - minutes * 60_000;
      if (at > now || now - at > GRACE_MS) continue;
      // Never once it has begun, save the reminder at its very start.
      if (minutes > 0 && start <= now) continue;
      due.push({ key: `${item.id}|${item.start}|${minutes}`, item, minutes });
    }
  }
  return due;
}

export class Reminders {
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private readonly now: () => number;

  constructor(private readonly deps: ReminderDeps) {
    this.now = deps.now ?? Date.now;
  }

  start(): void {
    this.stop();
    this.timer = asNobody(() => setInterval(() => void this.tick(), TICK_MS));
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Send what is due now. Returns the keys sent. */
  async tick(): Promise<string[]> {
    const { calendar, db } = this.deps;
    if (this.running || !calendar.active || this.deps.halted()) return [];
    this.running = true;
    try {
      const now = this.now();
      const feed = await calendar.read({ range: { from: now - GRACE_MS, to: now + REMINDER_LEAD_MAX * 60_000 + GRACE_MS }, sources: ["local", "google", "microsoft"], cachedOnly: true, accounts: true });
      const sent = db.prepare(`SELECT 1 FROM calendar_reminders_sent WHERE key = ?`);
      const due = dueReminders(feed.items, now, calendar.settings().google.reminders).filter((d) => !sent.get(d.key));
      if (!due.length) return [];
      // Claimed before sending: a reminder goes out at most once, even if KOS stops mid-send.
      const claim = db.prepare(`INSERT OR IGNORE INTO calendar_reminders_sent (key, sent_at) VALUES (?, ?)`);
      db.transaction(() => {
        for (const d of due) claim.run(d.key, now);
        db.prepare(`DELETE FROM calendar_reminders_sent WHERE sent_at < ?`).run(now - KEEP_MS);
      })();
      try {
        await this.deps.send(reminderPost(due, now, calendar.timezone(), this.deps.dialect));
      } catch (err) {
        // Surely not sent (the surface is down): given back, to be tried again within the grace.
        if (err instanceof ReminderNotSent) {
          const unclaim = db.prepare(`DELETE FROM calendar_reminders_sent WHERE key = ?`);
          db.transaction(() => {
            for (const d of due) unclaim.run(d.key);
          })();
        }
        throw err;
      }
      return due.map((d) => d.key);
    } catch (err) {
      this.deps.report?.(`calendar reminders: ${withoutQueries(err instanceof Error ? err.message : String(err))}`);
      return [];
    } finally {
      this.running = false;
    }
  }
}
