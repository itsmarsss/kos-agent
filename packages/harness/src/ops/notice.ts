import { clockWords, momentWords } from "@kos/shared";

import { MESSAGE_LIMITS, type MessageButton, type MessageCard } from "../channels/types.js";
import { reachableUrl } from "../channels/discordtext.js";
import { escapeValue } from "../cron/posttemplate.js";

/**
 * What KOS tells the owner in its own words, in one shape: a title that says
 * what happened, a few facts, and one button to the place on the dashboard.
 *
 * `Caretaker.tell` takes nothing else, and only `notice` makes one, so no
 * notice is a bare sentence. A model's or a blob's words go by
 * `Caretaker.say`, under their speaker's name.
 *
 * A title and a fact may hold text from outside (a schedule's name, an
 * error, a page's words). They are cleaned and cut here, and each surface
 * shows them exactly as they are (channels/literal.ts): nothing in one is
 * markup, a mention or a link. The only link is the button's, made from the
 * dashboard's own address.
 */

/** What a card's colour says: red for a failure, amber for what waits on the owner; none otherwise. */
export type NoticeTone = "failed" | "needs-you";

const COLOURS: Record<NoticeTone, number> = { failed: 0xda373c, "needs-you": 0xf0b232 };

export interface NoticeFact {
  name: string;
  value: string;
  /** A hash, a path or an id: drawn as code. */
  code?: true;
  /** An error or a page's words: a line of its own, longer, its line breaks kept. */
  long?: true;
  /** Words nobody vouches for (a tool's, a page's, a program's): left in a chat, they are quoted there and not said by KOS. */
  outside?: true;
}

/** A place on the dashboard: its address, what the owner calls it, and what a button to it says. */
export interface NoticePlace {
  route: string;
  where: string;
  button: string;
}

const TITLE_MAX = 120;
/** A name inside a title, cut so that what happened to it is still read. */
const NAME_MAX = 60;
const VALUE_MAX = 200;
const LONG_MAX = 500;
const LONG_LINES = 12;
const FACTS_MAX = 10;
/** A name past this makes an address longer than a link button takes: its list is opened instead. */
const SEGMENT_MAX = 300;
/** The longest address a link button takes. */
const LINK_MAX = 512;
/** Accents piled past two on one letter, which draw over the lines around it. */
const PILED = /(\p{M}{2})\p{M}+/gu;

const plain = (text: string, max: number): string => escapeValue(text.replace(PILED, "$1"), "plain", max);

function lines(text: string): string {
  const kept = text.split(/\r\n?|\n/).map((l) => plain(l, LONG_MAX)).filter(Boolean).slice(0, LONG_LINES).join("\n");
  const points = Array.from(kept);
  return points.length <= LONG_MAX ? kept : `${points.slice(0, LONG_MAX - 1).join("")}…`;
}

/** One part of a dashboard address, holding nothing but letters, digits, "-", "_", "." and escapes. */
function segment(id: string): string {
  return encodeURIComponent(id.replace(/\p{Cs}/gu, "")).replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function at(list: string, id: string | number, where: string, button: string): NoticePlace {
  const part = segment(String(id));
  return { route: part && part.length <= SEGMENT_MAX ? `#/${list}/${part}` : `#/${list}`, where, button };
}

/** Every place a notice opens. */
export const places = {
  updates: (button = "Open updates"): NoticePlace => ({ route: "#/settings/system/updates", where: "Settings, System", button }),
  secrets: (button = "Open Secrets"): NoticePlace => ({ route: "#/secrets", where: "Secrets", button }),
  models: (): NoticePlace => ({ route: "#/settings/models", where: "Settings, Models", button: "Open Models" }),
  accounts: (): NoticePlace => ({ route: "#/settings/connections/accounts", where: "Settings, Connections", button: "Open accounts" }),
  modules: (): NoticePlace => ({ route: "#/settings/extensions/modules", where: "Settings, Extensions", button: "Open Modules" }),
  usage: (): NoticePlace => ({ route: "#/usage", where: "Usage", button: "Open Usage" }),
  memory: (): NoticePlace => ({ route: "#/memory", where: "Memory", button: "Open Memory" }),
  calendar: (): NoticePlace => ({ route: "#/calendar", where: "Calendar", button: "Open the calendar" }),
  inbox: (): NoticePlace => ({ route: "#/inbox", where: "Inbox", button: "Open the Inbox" }),
  ask: (id: number | string): NoticePlace => at("inbox", id, "Inbox", "Open the ask"),
  schedule: (name: string): NoticePlace => at("schedule", name, "Schedules", "Open the schedule"),
  build: (id: number): NoticePlace => at("builds", id, "Builds", "Open the build"),
  chat: (id: string): NoticePlace => at("chats", id, "Chats", "Open the chat"),
  project: (slug: string): NoticePlace => at("project", slug, "Projects", "Open the project"),
} as const;

/** A title around a name, which is cut so that what happened to it is still read. */
export interface TitleOf {
  before?: string;
  name: string;
  after: string;
}

export interface NoticeInput {
  title: string | TitleOf;
  tone?: NoticeTone;
  facts?: readonly NoticeFact[];
  open?: NoticePlace;
}

/** A notice, made by `notice` alone: its private field keeps an object of the same shape from passing for one. */
export class KosNotice {
  readonly title: string;
  readonly facts: readonly NoticeFact[];
  readonly tone: NoticeTone | undefined;
  readonly open: NoticePlace | undefined;
  readonly #input: NoticeInput;

  private constructor(input: NoticeInput) {
    this.#input = input;
    this.title = plain(typeof input.title === "string" ? input.title : `${input.title.before ?? ""}${plain(input.title.name, NAME_MAX)}${input.title.after}`, TITLE_MAX);
    this.facts = (input.facts ?? [])
      .map((f) => ({ ...f, value: f.long ? lines(f.value) : plain(f.value, VALUE_MAX) }))
      .filter((f) => f.value)
      .slice(0, FACTS_MAX);
    this.tone = input.tone;
    this.open = input.open;
  }

  static of(input: NoticeInput): KosNotice {
    return new KosNotice(input);
  }

  /** The same notice with every secret in its words masked, before it is cut or a surface escapes it: either would hide a value from the mask. */
  masked(scrub: (text: string) => string): KosNotice {
    const { title, facts, ...rest } = this.#input;
    return new KosNotice({ ...rest, title: typeof title === "string" ? scrub(title) : { ...title, name: scrub(title.name) }, ...(facts ? { facts: facts.map((f) => ({ ...f, value: scrub(f.value) })) } : {}) });
  }

  /** The notice in KOS's own words alone, and the outside ones as lines. */
  apart(): { own: KosNotice; outside: string } {
    const outside = this.facts.filter((f) => f.outside).map((f) => `${f.name}: ${f.value}`);
    return { own: new KosNotice({ ...this.#input, facts: (this.#input.facts ?? []).filter((f) => !f.outside) }), outside: outside.join("\n") };
  }
}

export const notice = (input: NoticeInput): KosNotice => KosNotice.of(input);

/** A notice's clock time on the owner's clock, as the dashboard writes one: "3:10 PM". */
export const noticeClock = (at: number, timezone?: string): string => clockWords(at, "en-US", timezone);

/** A moment, as the dashboard's lists write one: "3:10 PM" today, "Tue 3:10 PM", "Dec 8, 2:00 PM". */
export const noticeMoment = (at: number, now: number, timezone?: string): string => momentWords(at, now, "en-US", timezone);

/** Someone else's words for a time, its clock written as a notice writes one: "Dec 8, 2pm" is "Dec 8, 2:00 PM". */
export const noticeTimeIn = (words: string): string =>
  words.replace(/\b(1[0-2]|0?[1-9])(?::([0-5]\d))? ?([ap])m\b/gi, (_, hour: string, minute: string | undefined, half: string) =>
    noticeClock(Date.UTC(2000, 0, 1, (Number(hour) % 12) + (half.toLowerCase() === "p" ? 12 : 0), Number(minute ?? 0)), "UTC"),
  );

/** The first few of a list, and how many more. */
export function few(items: readonly string[], max = 3): string {
  const more = items.length - max;
  return more > 0 ? `${items.slice(0, max).join(", ")} and ${more} more` : items.join(", ");
}

/** A notice as a message: `literal`, so the surface shows its words as they are. */
export interface NoticeMessage {
  text: string;
  literal: true;
  card?: MessageCard;
  buttons?: MessageButton[];
}

/**
 * A notice as any surface takes it. The button goes only to the dashboard's
 * own address; with none a phone could open, the facts name the place.
 */
export function noticeMessage(n: KosNotice, dashboardUrl: string | undefined): NoticeMessage {
  const link = n.open && reachableUrl(dashboardUrl, n.open.route);
  const url = link && link.length <= LINK_MAX ? link : undefined;
  const facts: NoticeFact[] = [...n.facts, ...(n.open && !url ? [{ name: "Where", value: n.open.where }] : [])];
  const fields = facts.slice(0, MESSAGE_LIMITS.cardFields).map((f) => ({ name: f.name, value: f.value, ...(f.code ? { code: true } : {}), ...(f.long ? {} : { inline: true }) }));
  return {
    text: n.title,
    literal: true,
    ...(fields.length ? { card: { fields, ...(n.tone ? { color: COLOURS[n.tone] } : {}) } } : {}),
    ...(n.open && url ? { buttons: [{ label: n.open.button, url }] } : {}),
  };
}
