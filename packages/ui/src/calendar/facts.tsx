import { useEffect, useState, type ReactElement } from "react";
import { Mention, Tooltip, type TooltipAnchorProps } from "@kos/kit";
import { formatDuration, stateOfRun, STATE_WORDS } from "@kos/shared";

import { api, type CalendarItem, type CalendarItemDetail, type LocalEvent } from "../api.js";
import { scheduleWords } from "../schedule.js";
import { itemWork, kindWords, PROVIDER_CALENDAR, sourceWords, titleWords, whenWords, type Work, type WorkKind } from "./items.js";
import { repeatSummary } from "./repeat.js";
import { foldWords, isFold } from "./runs.js";
import { clockOf, dayWords, reminderWords, wallOf } from "./time.js";

/**
 * What the calendar knows of one item beyond its line, said the same in its
 * sheet and its hover card: a run's schedule (what it does, how often, how
 * its last runs went, when next), a KOS event's repeat, reminders and who
 * made it, a task's list. Every word is plain text: an invite's are its
 * author's, and a job's prompt is shown, never followed.
 */

export interface Fact {
  label: string;
  /** In words; with `work`, what leads the mentions ("KOS, in"), or nothing. */
  value: string;
  tone?: "danger" | "muted";
  /** Whose work it is, drawn as their mentions after the words. */
  work?: Work[];
}

/** What is read for an item beyond the feed: its schedule and run, or its KOS event whole. */
export interface ItemMore {
  detail?: CalendarItemDetail;
  event?: LocalEvent;
}

/** Read once a minute at most per item, so a pointer passing over a busy week does not ask again each time. */
const KEEP_MS = 60_000;
/** The most items whose detail is kept at once; the oldest goes first. */
const KEEP_MOST = 200;
const kept = new Map<string, { at: number; more: Promise<ItemMore> }>();

function readMore(item: CalendarItem): Promise<ItemMore> {
  const hit = kept.get(item.id);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.more;
  kept.delete(item.id);
  // A Map keeps its order of setting: the first keys are the oldest.
  for (const [id, entry] of kept) if (kept.size >= KEEP_MOST || Date.now() - entry.at >= KEEP_MS) kept.delete(id);
  const more: Promise<ItemMore> =
    item.source === "local"
      ? api.calendarEvent(item.eventId ?? item.id).then((r) => ({ event: r.event }))
      : item.source === "cron" || item.source === "task"
        ? api.calendarDetail(item.id).then((r) => ({ detail: r.detail }))
        : Promise.resolve({});
  const safe = more.catch(() => ({}));
  kept.set(item.id, { at: Date.now(), more: safe });
  return safe;
}

/** An item's detail, read when it is shown; nothing until it answers, and nothing for one with none. */
export function useItemMore(item: CalendarItem | null): ItemMore {
  const [more, setMore] = useState<{ id: string; more: ItemMore } | null>(null);
  useEffect(() => {
    if (!item) return undefined;
    let live = true;
    void readMore(item).then((m) => {
      if (live) setMore({ id: item.id, more: m });
    });
    return () => {
      live = false;
    };
  }, [item?.id]);
  return more && item && more.id === item.id ? more.more : {};
}

/** A run's outcome in a word, or that it is still to come. */
export function outcomeWords(state: CalendarItem["state"]): string {
  return !state || state === "scheduled" ? "To come" : STATE_WORDS[stateOfRun(state)].word;
}

const at = (iso: string, zone: string, now: number): string => {
  const ms = Date.parse(iso);
  const day = wallOf(ms, zone).day;
  return `${day === wallOf(now, zone).day ? "Today" : dayWords(day)}, ${clockOf(ms, zone)}`;
};

/** The facts an item's sheet lists, in order; its hover card shows the first few. */
export function itemFacts(item: CalendarItem, zone: string, more: ItemMore, now: number): Fact[] {
  const facts: Fact[] = [{ label: "When", value: whenWords(item, zone, true) }];
  const add = (label: string, value: string | null | undefined, tone?: Fact["tone"]): void => {
    if (value) facts.push({ label, value, ...(tone ? { tone } : {}) });
  };
  const mention = (label: string, kind: WorkKind, id: string | null | undefined): void => {
    if (id) facts.push({ label, value: "", work: [{ kind, id }] });
  };
  const { detail, event } = more;
  switch (item.source) {
    case "local": {
      add("Kind", kindWords(item));
      add("Repeats", item.recurrence ? repeatSummary(item.recurrence, item.occurrence ?? wallOf(Date.parse(item.start), zone).day) : undefined);
      add("Reminds", item.reminders?.length ? item.reminders.map(reminderWords).join(", ") : item.reminders ? "No reminder" : undefined);
      add("Where", item.location);
      // The thread that wrote it, from the feed; the owner or KOS outside any thread once the event is read.
      const work = itemWork(item);
      if (work.length) facts.push({ label: "Last changed by", value: "KOS, in", work });
      else if (event) add("Last changed by", event.madeBy === "owner" ? "You" : "KOS");
      if (event) add("Changed", at(event.updatedAt, zone, now));
      break;
    }
    case "google":
    case "microsoft":
      add("Account", item.accountLabel ? `${item.accountLabel}, ${PROVIDER_CALENDAR[item.source]}` : PROVIDER_CALENDAR[item.source]);
      add("Calendar", item.calendarId === "primary" || item.calendarId === "default" ? "Your own" : item.calendarId);
      add("Where", item.location);
      add("Status", item.cancelled ? "Cancelled" : undefined, "muted");
      break;
    case "cron": {
      if (isFold(item)) {
        add("Runs", foldWords(item));
        add("Next", item.nextRun ? at(item.nextRun, zone, now) : undefined);
      } else {
        add("Outcome", outcomeWords(item.state), item.state === "error" || item.state === "interrupted" ? "danger" : undefined);
        const took = detail?.run?.durationMs ?? (item.end ? Date.parse(item.end) - Date.parse(item.start) : null);
        add("Took", took && took > 0 ? formatDuration(took) : undefined);
      }
      const s = detail?.schedule;
      mention("Blob", "blob", item.blob ?? s?.blob);
      mention("Project", "project", item.project ?? s?.project);
      if (s) {
        add("Schedule", `${scheduleWords(s.schedule)}${s.enabled ? "" : ", paused"}`);
        add("Does", s.about);
        if (!isFold(item)) add("Next run", s.nextRun ? at(s.nextRun, zone, now) : s.enabled ? undefined : "None while paused");
      }
      break;
    }
    case "task": {
      const t = detail?.task;
      add("List", t?.listName ?? item.list);
      add("Status", item.done ? "Done" : "Open");
      add("Added", t?.createdAt ? at(t.createdAt, zone, now) : undefined);
      break;
    }
  }
  return facts;
}

/** What an item is and where from, in a line: "Event · KOS", "Event · School, Outlook calendar", "Scheduled run"; a run says its source already. */
export function kindLine(item: CalendarItem): string {
  return item.source === "cron" ? kindWords(item) : `${kindWords(item)} · ${sourceWords(item)}`;
}

/**
 * Why an item's words may not be the owner's, short for its card and whole
 * for its sheet, as KOS for Mac says it: any account's event may be an invite
 * (the owner's own entries are marked the same), a task's list had a guest
 * write to it, and a KOS event a turn wrote after reading outside text (a
 * page, a mail) may carry that text's words. Undefined for the owner's own.
 */
export function trustWords(item: CalendarItem): { short: string; long: string } | undefined {
  if (item.trust !== "external") return undefined;
  switch (item.source) {
    case "google":
    case "microsoft":
      return { short: `from ${PROVIDER_CALENDAR[item.source]}, may be someone else's invite`, long: `From ${PROVIDER_CALENDAR[item.source]}. Text here may come from whoever sent an invite, so KOS treats it as outside text.` };
    case "task":
      return { short: "written by a guest", long: "A guest wrote to this list, so KOS treats its text as outside text." };
    default:
      return { short: "written after reading outside text", long: "Written after KOS read something from outside: read it with care." };
  }
}

/** Why an item cannot be dragged, for its card: where it is changed instead. */
export function fixedWords(item: CalendarItem): string | undefined {
  if (item.source === "google") return "Read only here: change it in Google Calendar.";
  if (item.source === "microsoft") return "Read only here: change it in Outlook.";
  if (item.source === "cron") return "Change the schedule to move this.";
  return undefined;
}

/** A schedule's last runs as small marks, newest last, each its outcome's colour and words. */
export function RecentRuns({ recent, zone }: { recent: NonNullable<CalendarItemDetail["schedule"]>["recent"]; zone: string }): ReactElement | null {
  if (!recent.length) return null;
  const words = recent.map((r) => `${dayWords(wallOf(Date.parse(r.start), zone).day)} ${clockOf(Date.parse(r.start), zone)}: ${outcomeWords(r.state)}`);
  return (
    <span className="cal-recent" role="img" aria-label={`Last ${recent.length} runs: ${[...words].reverse().join("; ")}`}>
      {[...recent].reverse().map((r, i) => (
        <span key={r.runId} className={`cal-recent-mark cal-recent-mark--${stateOfRun(r.state)}`} title={[...words].reverse()[i]} />
      ))}
    </span>
  );
}

/** A fact's value: its words, then the mentions of whose work it is, links in a sheet, `plain` in a hover card, which is no place to press. */
export function FactValue({ fact, plain = false }: { fact: Fact; plain?: boolean }): ReactElement {
  if (!fact.work) return <>{fact.value}</>;
  return (
    <span className="cal-work">
      {fact.value && <span>{fact.value}</span>}
      {fact.work.map((w) => (
        <Mention key={`${w.kind}:${w.id}`} kind={w.kind} id={w.id} plain={plain} />
      ))}
    </span>
  );
}

/** What a hover card says of an item: its title, where it is from, the first facts, and why it cannot be dragged. */
export function ItemCard({ item, zone }: { item: CalendarItem; zone: string }): ReactElement {
  const more = useItemMore(item);
  const facts = itemFacts(item, zone, more, Date.now()).slice(0, 6);
  const fixed = fixedWords(item);
  const error = more.detail?.run?.error ?? item.error;
  const trust = trustWords(item);
  return (
    <span className="cal-card">
      <span className="cal-card-title">{titleWords(item)}</span>
      <span className="cal-card-kind">
        {item.source === "google" || item.source === "microsoft" ? `${kindWords(item)} · ${item.accountLabel ?? PROVIDER_CALENDAR[item.source]}` : kindLine(item)}
        {trust ? ` · ${trust.short}` : ""}
      </span>
      <span className="cal-card-facts">
        {facts.map((f) => (
          <span key={f.label} className="cal-card-fact">
            <span className="cal-card-label">{f.label}</span>
            <span className={`cal-card-value${f.tone ? ` is-${f.tone}` : ""}`}>
              <FactValue fact={f} plain />
            </span>
          </span>
        ))}
      </span>
      {more.detail?.schedule && more.detail.schedule.recent.length > 0 && (
        <span className="cal-card-fact">
          <span className="cal-card-label">Lately</span>
          <RecentRuns recent={more.detail.schedule.recent} zone={zone} />
        </span>
      )}
      {error && <span className="cal-card-error">{error.split("\n")[0]}</span>}
      {fixed && <span className="cal-card-hint">{fixed}</span>}
    </span>
  );
}

/** How long the pointer rests on an item before its card opens. */
const HOVER_MS = 450;

/**
 * An item's hover card on what draws it (a block, a chip, a row): opens
 * after the pointer rests or when the keys land on it, never on a touch;
 * a press still opens the item's sheet; beside it, never over it or its
 * neighbours above. The kit's `Tooltip`, as a card.
 */
export function ItemHover({
  item,
  zone,
  clear,
  children,
}: {
  item: CalendarItem;
  zone: string;
  /** A band around it the card keeps clear of too: the week's all-day lane, so the card goes into the hours, off the days' heads. */
  clear?: string;
  children: ReactElement<TooltipAnchorProps>;
}): ReactElement {
  return (
    <Tooltip card control beside delay={HOVER_MS} tip={<ItemCard item={item} zone={zone} />} {...(clear ? { clear } : {})}>
      {children}
    </Tooltip>
  );
}
