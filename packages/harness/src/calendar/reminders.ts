import { type KosNotice, notice, type NoticeFact, places } from "../ops/notice.js";
import { withoutQueries } from "../secrets/scrub.js";
import type { Db } from "../store/db.js";
import type { Calendar } from "./feed.js";
import { REMINDER_LEAD_MAX } from "./local.js";
import { type CalendarItem, fromAccount } from "./types.js";
import { dateAt, daysBetween, wallAt } from "./zone.js";

/**
 * Reminders before events, posted to the owner and nowhere else.
 *
 * Each post is a notice KOS fills itself (ops/notice.ts): no model writes
 * it, and nothing but the reminder is posted (no receipt, no "reminder
 * set"). A title is someone else's words whenever the item is (an account's
 * invite, an event written after reading outside text), so every title is
 * quoted, and shown as any outside text in a notice is: it cannot ping,
 * link, format or pass for KOS's own words. Reminders due at the same
 * moment go out as one post.
 *
 * A reminder goes out at its time or within a few minutes after; one missed
 * by more (KOS was off) is dropped, never sent late, and none is sent for
 * an event already under way. Nothing is sent while the kill switch is on.
 * Each is sent once, kept by item, start and lead.
 */

/** How late a reminder may still go out. */
export const GRACE_MS = 5 * 60_000;
const TICK_MS = 30_000;
/** How long a sent reminder is remembered. */
const KEEP_MS = 40 * 86_400_000;

/**
 * One post of reminders, two ways: `said` for the owner's messaging surface,
 * and `kept`, for when there is none, with no outside text in it (a line
 * left on the dashboard is kept in the owner's main chat as KOS's own
 * words, so an invite's title must not be one).
 */
export interface ReminderPost {
  said: KosNotice;
  kept: KosNotice;
  /** It carries outside text. */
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
   * `again` when every one in it was in a post that did not go.
   */
  send: (post: ReminderPost, again: boolean) => Promise<void>;
  halted: () => boolean;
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
function provenance(item: CalendarItem): string | undefined {
  if (fromAccount(item)) return item.source === "google" ? "Google Calendar" : "Outlook calendar";
  return item.trust === "external" ? "Outside text" : undefined;
}

/** Facts one card holds. */
const LISTED_MAX = 10;

const kindOf = (item: CalendarItem): string => (item.kind === "deadline" ? "Deadline" : "Reminder");

/** A title that is someone else's words, withheld: where the item is from instead. */
const withheld = (item: CalendarItem): string => (fromAccount(item) ? (item.source === "google" ? "An event on Google Calendar" : "An event on an Outlook calendar") : "An event written after reading outside text");

/** The post for reminders due together: one is its title, more are listed under how many there are. */
export function reminderPost(due: readonly DueReminder[], now: number, zone: string): ReminderPost {
  const titled = (item: CalendarItem): string => item.title.trim() || "(no title)";
  const post = (words: (item: CalendarItem) => string): KosNotice => {
    const [only] = due;
    if (only && due.length === 1) {
      const from = provenance(only.item);
      return notice({ title: { before: `${kindOf(only.item)}: “`, name: words(only.item).replace(/[“”"]/g, "'"), after: `” ${whenWords(only.item, now, zone)}` }, facts: from ? [{ name: "From", value: from }] : [], open: places.calendar() });
    }
    const listed = due.length > LISTED_MAX ? due.slice(0, LISTED_MAX - 1) : due;
    const facts: NoticeFact[] = listed.map(({ item }) => {
      const from = provenance(item);
      const when = item.kind === "deadline" ? `Deadline ${whenWords(item, now, zone)}` : sentence(whenWords(item, now, zone));
      return { name: `${when}${from ? `, ${from}` : ""}`, value: words(item), long: true };
    });
    if (listed.length < due.length) facts.push({ name: "And", value: `${due.length - listed.length} more` });
    return notice({ title: `${due.length} reminders`, facts, open: places.calendar() });
  };
  return { said: post(titled), kept: post((item) => (item.trust === "owner" ? titled(item) : withheld(item))), external: due.some((d) => d.item.trust === "external") };
}

const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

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
  /** Those a surface did not take, being tried again. */
  private readonly refused = new Set<string>();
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
      const feed = await calendar.read({ range: { from: now - GRACE_MS, to: now + REMINDER_LEAD_MAX * 60_000 + GRACE_MS }, sources: ["local", "google", "microsoft"], cachedOnly: true, accounts: true });
      const sent = db.prepare(`SELECT 1 FROM calendar_reminders_sent WHERE key = ?`);
      const due = dueReminders(feed.items, now, calendar.settings().google.reminders).filter((d) => !sent.get(d.key));
      if (!due.length) {
        this.refused.clear();
        return [];
      }
      // Claimed before sending: a reminder goes out at most once, even if KOS stops mid-send.
      const claim = db.prepare(`INSERT OR IGNORE INTO calendar_reminders_sent (key, sent_at) VALUES (?, ?)`);
      db.transaction(() => {
        for (const d of due) claim.run(d.key, now);
        db.prepare(`DELETE FROM calendar_reminders_sent WHERE sent_at < ?`).run(now - KEEP_MS);
      })();
      try {
        await this.deps.send(reminderPost(due, now, calendar.timezone()), due.every((d) => this.refused.has(d.key)));
      } catch (err) {
        // Surely not sent (the surface is down, or refused it): given back, to be tried again within the grace.
        if (err instanceof ReminderNotSent) {
          const unclaim = db.prepare(`DELETE FROM calendar_reminders_sent WHERE key = ?`);
          db.transaction(() => {
            for (const d of due) unclaim.run(d.key);
          })();
          for (const d of due) this.refused.add(d.key);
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
