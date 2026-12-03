import { escapeValue, type PostDialect } from "../cron/posttemplate.js";
import type { Db } from "../store/db.js";
import type { Calendar } from "./feed.js";
import { REMINDER_LEAD_MAX } from "./local.js";
import type { CalendarItem } from "./types.js";
import { dateAt, daysBetween, wallAt } from "./zone.js";

/**
 * Reminders before events, posted to the owner and nowhere else.
 *
 * Each post is a fixed template KOS fills itself: no model writes it, and
 * nothing but the reminder is posted (no receipt, no "reminder set"). A
 * title is someone else's words whenever the item is (a Google invite, an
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
/** How long a sent reminder is remembered. */
const KEEP_MS = 40 * 86_400_000;

export interface ReminderDeps {
  calendar: Calendar;
  db: Db;
  /** Post to the owner alone. `external`: the post carries outside text, so the surface draws no previews. */
  send: (text: string, external: boolean) => Promise<void>;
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
  if (item.source === "google") return " (Google Calendar)";
  return item.trust === "external" ? " (written after reading outside text)" : "";
}

/** One reminder's line: KOS's fixed words, the title quoted and escaped. */
export function reminderLine(item: CalendarItem, now: number, zone: string, dialect: PostDialect = "discord"): string {
  const title = escapeValue(item.title.replace(/[“”"]/g, "'"), dialect, TITLE_MAX) || "(no title)";
  const what = item.kind === "deadline" ? "Deadline" : "Reminder";
  return `${what}: “${title}” ${whenWords(item, now, zone)}${provenance(item)}`;
}

/** The post for reminders due together. */
export function reminderPost(due: readonly DueReminder[], now: number, zone: string, dialect: PostDialect = "discord"): string {
  const lines = due.map((d) => reminderLine(d.item, now, zone, dialect));
  return lines.length === 1 ? lines[0]! : lines.map((l) => `- ${l}`).join("\n");
}

/** The reminders due at `now` among items, by each item's own leads (Google's from the settings). */
export function dueReminders(items: readonly CalendarItem[], now: number, googleLeads: readonly number[]): DueReminder[] {
  const due: DueReminder[] = [];
  for (const item of items) {
    if (item.cancelled || item.done) continue;
    const leads = item.source === "google" ? googleLeads : (item.reminders ?? []);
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
    this.timer = setInterval(() => void this.tick(), TICK_MS);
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
      const feed = await calendar.read({ range: { from: now - GRACE_MS, to: now + REMINDER_LEAD_MAX * 60_000 + GRACE_MS }, sources: ["local", "google"], cachedOnly: true, google: true });
      const sent = db.prepare(`SELECT 1 FROM calendar_reminders_sent WHERE key = ?`);
      const due = dueReminders(feed.items, now, calendar.settings().google.reminders).filter((d) => !sent.get(d.key));
      if (!due.length) return [];
      await this.deps.send(reminderPost(due, now, calendar.timezone(), this.deps.dialect), due.some((d) => d.item.trust === "external"));
      const mark = db.prepare(`INSERT OR IGNORE INTO calendar_reminders_sent (key, sent_at) VALUES (?, ?)`);
      db.transaction(() => {
        for (const d of due) mark.run(d.key, now);
        db.prepare(`DELETE FROM calendar_reminders_sent WHERE sent_at < ?`).run(now - KEEP_MS);
      })();
      return due.map((d) => d.key);
    } catch (err) {
      this.deps.report?.(`calendar reminders: ${err instanceof Error ? err.message : String(err)}`);
      return [];
    } finally {
      this.running = false;
    }
  }
}
