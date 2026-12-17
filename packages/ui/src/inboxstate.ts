import { useLayoutEffect, useRef, type RefObject } from "react";

import { ASK_SETTLE_MS, type StatusTone } from "@kos/kit";
import { askLabel, errorWords, unseenOut, kindWord, usesSecret, type AskBarCategory } from "@kos/shared";

import type { FailingJob, InboxData, PendingAction, ReviewItem, Suggestion } from "./api.js";
import { capWords } from "./blobstate.js";
import { pendingView } from "./PendingAsk.js";
import { jobTitle } from "./schedulewords.js";

/**
 * What waits on the owner, read one way for every place that says it: the
 * row, the pane, the page's counts and the keys. One list of every kind,
 * the soonest to lapse first, then the longest waiting; and the rule for
 * which asks a key may decide.
 */

/** The Inbox's two sub-pages. */
export type InboxSub = "waiting" | "decided";

export type WaitKind = "ask" | "memory" | "failure" | "idea";

export type Waiting =
  | { kind: "ask"; key: string; at: number; ask: PendingAction }
  | { kind: "memory"; key: string; at: number; item: ReviewItem }
  | { kind: "failure"; key: string; at: number; failure: FailingJob }
  | { kind: "idea"; key: string; at: number; suggestion: Suggestion };

export const askKey = (id: number): string => `ask:${id}`;

/** The ask a row's key names, or null for a row of another kind. */
export function askIdOf(key: string | null): number | null {
  const m = key === null ? null : /^ask:(\d+)$/.exec(key);
  return m ? Number(m[1]) : null;
}

/** Everything waiting, as one list: what lapses first, by when, then the rest by how long it has waited. */
export function waitingOf(data: InboxData | null): Waiting[] {
  if (!data) return [];
  const all: Waiting[] = [
    ...data.approvals.map((ask): Waiting => ({ kind: "ask", key: askKey(ask.id), at: ask.requestedAt, ask })),
    ...data.decisions.map((item): Waiting => ({ kind: "memory", key: `memory:${item.id}`, at: item.createdAt, item })),
    ...data.failures.map((failure): Waiting => ({ kind: "failure", key: `failure:${failure.key}`, at: failure.since, failure })),
    ...data.suggestions.map((suggestion): Waiting => ({ kind: "idea", key: `idea:${suggestion.id}`, at: suggestion.createdAt, suggestion })),
  ];
  const lapses = (w: Waiting): number => (w.kind === "ask" && w.ask.expiresAt !== undefined ? w.ask.expiresAt : Number.POSITIVE_INFINITY);
  return all.sort((a, b) => lapses(a) - lapses(b) || a.at - b.at || a.key.localeCompare(b.key));
}

/** What a claim is about, from its key: bakery.hours.weekend reads "Weekend hours". */
function topicOf(key: string | undefined): string | undefined {
  const name = key?.slice(key.lastIndexOf("/") + 1);
  if (!name) return undefined;
  const parts = name.split(".");
  const words = (parts.length > 1 ? parts.slice(1) : parts).reverse().join(" ").replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : undefined;
}

/** What a memory question asks, after what it is about. */
const MEMORY_ASKS: Record<ReviewItem["kind"], string> = { contradiction: "two answers", promotion: "true everywhere?", other: "unsettled" };

/** What KOS leans to on a memory question, in a few words, or nothing when it said none. */
function leanWords(item: ReviewItem): string | undefined {
  const lean = item.lean?.trim().toLowerCase();
  if (!lean) return undefined;
  if (lean === "both") return "KOS leans to leaving them both";
  if (lean.startsWith("keep ")) return "KOS leans to keeping one";
  if (lean === "promote") return "KOS leans to making it true everywhere";
  if (lean === "dismiss") return "KOS leans to keeping it to the project";
  return undefined;
}

/**
 * A row's and its pane's title. An ask's is its name in KOS's words (the
 * host's label, else the same rule read here), never the model's purpose;
 * the rest are cut to a line's worth and drawn as text, never as markup.
 */
export function waitTitle(w: Waiting): string {
  // Cut to a toast's line too: the name is said in toasts as well as rows.
  if (w.kind === "ask") return capWords(unseenOut(w.ask.label) || askLabel({ tool: w.ask.tool, args: w.ask.args, rule: w.ask.rule ?? null, secret: w.ask.secret ?? null, barred: w.ask.barred ?? null }), 80);
  if (w.kind === "memory") {
    const topic = topicOf(w.item.claims?.[0]?.key ?? w.item.keys[0]);
    return topic ? `${topic}: ${MEMORY_ASKS[w.item.kind]}` : `Memory: ${MEMORY_ASKS[w.item.kind]}`;
  }
  if (w.kind === "failure") return capWords(`${w.failure.key.startsWith("cron:") ? jobTitle(w.failure.label) : w.failure.label} failed${w.failure.streak > 1 ? ` ${w.failure.streak} times` : ""}`);
  return capWords(w.suggestion.title);
}

/**
 * What the model said an ask is for, as KOS's words beside its name: its
 * unseen characters out and cut to a line. A row draws it as an element of
 * its own, so it cannot pass for another of the row's facts.
 */
export function waitSaid(w: Waiting): string | undefined {
  if (w.kind !== "ask") return undefined;
  const said = unseenOut(pendingView(w.ask).said);
  return said ? capWords(said, 80) : undefined;
}

/** The faint line under a row's title. */
export function waitMeta(w: Waiting): string[] {
  if (w.kind === "ask") return [`${capWords(unseenOut(w.ask.asker) || "KOS", 60)} asks`, `#${w.ask.id}`];
  if (w.kind === "memory") return ["Memory", ...[leanWords(w.item)].filter((x): x is string => Boolean(x))];
  if (w.kind === "failure") return [w.failure.key.startsWith("cron:") ? "Schedule" : "Job", capWords(w.failure.error ? errorWords(w.failure.error) : "Failed", 120)];
  return ["Suggestion", kindWord(w.suggestion.kind)];
}

export type WaitFilter = "all" | WaitKind;

/** The words a search reads a row by. */
function wordsOf(w: Waiting): string {
  if (w.kind === "ask") return `${waitTitle(w)} ${w.ask.summary ?? ""} ${w.ask.asker ?? ""} ${w.ask.tool} #${w.ask.id}`;
  if (w.kind === "memory") return `${waitTitle(w)} ${w.item.note} ${w.item.keys.join(" ")}`;
  if (w.kind === "failure") return `${waitTitle(w)} ${w.failure.error ?? ""}`;
  return `${waitTitle(w)} ${w.suggestion.detail}`;
}

export function waitShown(w: Waiting, filter: WaitFilter, query: string): boolean {
  if (filter !== "all" && w.kind !== filter) return false;
  const q = query.trim().toLowerCase();
  return !q || wordsOf(w).toLowerCase().includes(q);
}

/** Under this long left, an ask's row says how long. */
export const LAPSE_SOON_MS = 60 * 60_000;

/** How long an ask has left, in the list's own short words ("5m ago"): "49m left", "under 1m left". */
export function leftWords(ms: number): string {
  if (ms < 60_000) return "under 1m left";
  return `${Math.floor(ms / 60_000)}m left`;
}

/**
 * The one state a row, its pane and the page say: an ask being decided, an
 * ask about to lapse, a failure KOS is looking into or not. A quiet row (a
 * memory question, an idea, an ask with time) draws none.
 */
export function waitChip(w: Waiting, busy: ReadonlySet<number>, now: number): { tone: StatusTone; word: string } | null {
  if (w.kind === "ask") {
    if (busy.has(w.ask.id)) return { tone: "working", word: "Deciding" };
    const left = w.ask.expiresAt !== undefined ? w.ask.expiresAt - now : Number.POSITIVE_INFINITY;
    // Past its time it has lapsed, before the sweep says so.
    if (left <= 0) return { tone: "off", word: "Lapsed" };
    return left < LAPSE_SOON_MS ? { tone: "needs", word: leftWords(Math.max(0, left)) } : null;
  }
  if (w.kind === "failure") return w.failure.fixing ? { tone: "working", word: "KOS is on it" } : { tone: "failed", word: "Failed" };
  return null;
}

/** A tool whose name says it pays, as the host's Auto rule reads a name it did not write. */
const PAYS_BY_NAME = /(^|[^a-z])(pay|payment|purchase|checkout|charge|buy|order|transfer|send_money|refund|donate|subscribe)(?![a-z])/;
/** Words of paying anywhere in what the ask would do or why it asks: a checkout, a card, an amount. */
const PAYS_IN_WORDS = /\b(check ?out|place (?:your |the )?order|buy(?: now)?|purchase|pay(?:s|ing|ment|ments)?|billing|subscribe|donate|refund|spends? money|card (?:field|number))\b|[$€£¥]\s?\d|\b\d+(?:[.,]\d+)?\s?(?:usd|eur|gbp|cad|aud)\b/i;

/** What the pane says of an ask the host bars, by its kind. */
const BAR_WORDS: Record<AskBarCategory, string> = {
  secret: "It places a secret or shows your private data",
  money: "It may spend money",
  deletes: "It deletes or cancels something",
  sends: "It sends or publishes something others see",
  permanent: "It changes something for good",
  access: "It changes who may see something",
  other: "KOS never lets it run on its own",
  unknown: "KOS cannot say what it touches",
};

/** An ask's arguments as JSON, or the text as it came when it is not. */
function argsOf(args: string): unknown {
  try {
    return JSON.parse(args) as unknown;
  } catch {
    return args;
  }
}

/** What an ask the host bars, or one placing a secret, does that a yes must weigh: the line its pane leads with. */
export function barLine(a: PendingAction): string | null {
  if (a.barred) return `${BAR_WORDS[a.barred.category]}: ${capWords(a.barred.reason, 160)}.`;
  if (a.secret || a.asksAlways || usesSecret(a.tool, argsOf(a.args))) return "It places a secret or shows your private data.";
  return null;
}

/**
 * Why a key may not decide an ask, in a sentence the pane says; null for one
 * it may. A key decides only an ask the host has judged and found nothing
 * barring (`barred: null`): one from a host that does not say is the
 * button's. Words of paying, a secret and a handoff are a second net.
 */
export function buttonOnly(a: PendingAction): string | null {
  if (a.secret || a.asksAlways || usesSecret(a.tool, argsOf(a.args))) return "It places a secret or shows your private data, so only its button approves it.";
  if (a.barred === undefined) return "This host does not say what the ask touches, so only its button approves it.";
  if (a.barred) return `${BAR_WORDS[a.barred.category]}, so only its button approves it.`;
  const name = a.tool.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  const words = [a.args, a.title, a.summary, a.reason, a.notice, a.detail, a.always].filter(Boolean).join("\n");
  if (PAYS_BY_NAME.test(name) || PAYS_IN_WORDS.test(words)) return `${BAR_WORDS.money}, so only its button approves it.`;
  if (a.beyondAuto) return `${BAR_WORDS.other}, so only its button approves it.`;
  if (a.tool === "browser.handoff") return "Say it is done with its button, once you have done it.";
  return null;
}

/** What a or d does, given where the keys are and what the pane shows. */
export type AskKeyVerdict =
  /** Decide the ask open in the pane. */
  | { act: "decide"; id: number; approved: boolean }
  /** The row under the keys is an ask the pane does not show: show it, decide nothing. */
  | { act: "open"; key: string }
  /** The open ask is one only its button decides. */
  | { act: "button"; why: string }
  /** The open ask has only just been shown, or is being decided: nothing, yet. */
  | { act: "wait" }
  /** The open ask is past its time: nothing decides it. */
  | { act: "lapsed" }
  | { act: "none" };

export interface AskKeyState {
  /** The row the keys are on. */
  current: string | null;
  /** The row shown in the pane. */
  open: string | null;
  /** The ask the pane shows, when what it shows is an ask still waiting. */
  openAsk: PendingAction | undefined;
  /** When the pane came to show what it shows now. */
  shownAt: number;
  busy: boolean;
  now: number;
}

/**
 * The key model's one rule: a and d decide only the ask the pane shows,
 * only once it has been there a moment; d may deny any ask, a approves only
 * one the host judged safe for a key. On a row the pane does not show, they
 * show it.
 */
export function askKeyVerdict(approved: boolean, s: AskKeyState): AskKeyVerdict {
  if (s.current !== null && s.current !== s.open) return askIdOf(s.current) !== null ? { act: "open", key: s.current } : { act: "none" };
  if (s.open === null || !s.openAsk || askKey(s.openAsk.id) !== s.open) return { act: "none" };
  if (s.openAsk.expiresAt !== undefined && s.now >= s.openAsk.expiresAt) return { act: "lapsed" };
  // A no is the safe direction: d decides any ask the pane shows. A yes only what the host judged safe for a key.
  const why = approved ? buttonOnly(s.openAsk) : null;
  if (why) return { act: "button", why };
  if (s.busy || s.now - s.shownAt < ASK_SETTLE_MS) return { act: "wait" };
  return { act: "decide", id: s.openAsk.id, approved };
}

/**
 * When the pane came to show what `says` names, stamped as it commits: a key
 * that lands before the page's passive effects have run still finds the new
 * ask just shown, never the time the one before it was.
 */
export function useShownSince(says: string): RefObject<number> {
  const since = useRef(Date.now());
  useLayoutEffect(() => {
    since.current = Date.now();
  }, [says]);
  return since;
}
