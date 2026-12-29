import { createHash } from "node:crypto";

import type { CronJob } from "../cron/types.js";
import { COMPACTED_PREFIX } from "../kernel/compact.js";
import { historySize, toExchanges } from "../kernel/session.js";
import type { ModelMessage } from "../models/types.js";
import type { Workspace } from "../store/workspace.js";
import type { EventLog } from "./events.js";
import type { Fact, FactsStore } from "./facts.js";
import { DREAM_JOB, DREAM_JOB_PROMPT, MEMORY_JOB, MEMORY_JOB_PROMPT, OBSERVE_JOB, OBSERVE_JOB_PROMPT } from "./job.js";
import type { ObservationStore } from "./observations.js";
import { listPages, readPage, type PageLog } from "./pages.js";

/**
 * What each memory job would find to do, read from the store with no model:
 * the same lists its first tool gives it. A scheduled run whose whole list
 * was already in front of the job's last good run is not started
 * (kernel/cronservice.ts), so an idle hour costs nothing.
 */

/** The most recent exchanges of a conversation, which an observation leaves as they are. */
export const KEEP_EXCHANGES = 4;
/** Days without use before a claim counts as stale. */
export const STALE_DAYS = 60;
/** How much of what is stale one review shows. */
const STALE_SHOWN = 50;
const DAY_MS = 86_400_000;
/** The transcript budget long is measured by when the owner set none. */
const DEFAULT_BUDGET = 60_000;

/** The conversations an observation is made of, and who is busy. */
export interface UpkeepThreads {
  sessions: { get: (id: string) => ModelMessage[]; retention: () => { maxChars: number } };
  conversations: { list: (userId: string) => { id: string; title: string; projectSlug: string | null }[] };
  observations: ObservationStore;
  busy: () => string[];
}

export interface LongThread {
  id: string;
  title: string;
  project?: string;
  messages: number;
  chars: number;
  observations: number;
}

/** Whether what an observation would cover is only the note already standing there: noted again, it says nothing new. */
function onlyNoted(covered: ModelMessage[][]): boolean {
  return covered.flat().every((m) => m.content.every((b) => b.type === "text" && b.text.startsWith(COMPACTED_PREFIX)));
}

/** Conversations past 40% of the history budget and not busy, the longest first. `sees`: which of them the caller may know of. */
export function longThreads(t: UpkeepThreads, ownerId: string, sees: (projectSlug: string | null) => boolean = () => true): { threads: LongThread[]; minChars: number } {
  const budget = t.sessions.retention().maxChars;
  const minChars = Math.round((budget > 0 ? budget : DEFAULT_BUDGET) * 0.4);
  const busy = new Set(t.busy());
  const threads: LongThread[] = [];
  for (const c of t.conversations.list(ownerId)) {
    if (busy.has(c.id) || !sees(c.projectSlug)) continue;
    const history = t.sessions.get(c.id);
    const chars = historySize(history);
    if (chars < minChars || onlyNoted(toExchanges(history).slice(0, -KEEP_EXCHANGES))) continue;
    threads.push({ id: c.id, title: c.title, ...(c.projectSlug ? { project: c.projectSlug } : {}), messages: history.length, chars, observations: t.observations.count(c.id) });
  }
  return { threads: threads.sort((a, b) => b.chars - a.chars).slice(0, 10), minChars };
}

/** Claims nobody has used for a long time, as one review shows them. */
export function staleClaims(facts: FactsStore, ownerId: string, days = STALE_DAYS): Fact[] {
  return facts.stale(ownerId, days * DAY_MS).slice(0, STALE_SHOWN);
}

export interface UpkeepStores {
  ownerId: string;
  facts: FactsStore;
  events: EventLog;
  watermark: { get: () => number };
  pages: PageLog;
  threads: UpkeepThreads;
  workspace: Workspace;
}

/**
 * What there is to do, one key an item. A key is the item as it stands, so
 * one that changed is a new item, and one left as it was is the same.
 */
type Work = (s: UpkeepStores) => string[];

const digest = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 12);

const JOBS: Record<string, { brief: string; earlier: string[]; work: Work }> = {
  [OBSERVE_JOB]: {
    brief: OBSERVE_JOB_PROMPT,
    earlier: [],
    work: (s) => longThreads(s.threads, s.ownerId).threads.map((t) => `thread:${t.id}:${t.messages}:${t.chars}`),
  },
  [MEMORY_JOB]: {
    brief: MEMORY_JOB_PROMPT,
    earlier: ["878fb8a1e619", "8021bf9861ab", "0c77567ef604", "89604397e79e"],
    // From where it reads to the last thing said: a run that got only part way leaves the rest to do.
    work: (s) => {
      const from = s.watermark.get();
      const last = s.events.since(s.ownerId, from).at(-1);
      return last ? [`unread:${from}:${last.id}`] : [];
    },
  },
  [DREAM_JOB]: {
    brief: DREAM_JOB_PROMPT,
    earlier: ["17854efbb658", "9d18b8ec9950", "91524bdcb6af", "a098a9c0720c", "4be1632dbbce"],
    work: (s) => [
      ...s.facts.pairs(s.ownerId).map((p) => `pair:${p.a.id}:${p.b.id}`),
      ...staleClaims(s.facts, s.ownerId).map((f) => `stale:${f.id}`),
      ...s.pages.edited(s.workspace).map((name) => `page:${name}:${digest(readPage(s.workspace, name) ?? "")}`),
      ...pagesOwed(s),
    ],
  },
};

/** The scopes with a page to write, each as its claims stand: one whose claims changed, or whose page is gone, is a page to write again. */
function pagesOwed(s: UpkeepStores): string[] {
  const there = new Set(listPages(s.workspace).map((p) => p.name));
  const scopes = new Map<string, number[]>();
  for (const f of s.facts.all(s.ownerId)) {
    const page = f.scope === "global" ? "profile" : f.scope.startsWith("project:") ? f.scope.slice("project:".length) : undefined;
    if (page) scopes.set(page, [...(scopes.get(page) ?? []), f.id]);
  }
  return [...scopes].map(([page, ids]) => `claims:${page}:${there.has(page) ? "" : "none:"}${digest(ids.sort((a, b) => a - b).join(","))}`);
}

/** Whether a job still runs a brief KOS wrote, this one or an earlier. One the owner changed may do anything, so nothing is assumed of it. */
function asShipped(job: Pick<CronJob, "name" | "type" | "prompt">): boolean {
  const known = JOBS[job.name];
  const brief = job.prompt?.trim();
  return known !== undefined && job.type === "self_prompt" && brief !== undefined && (brief === known.brief || known.earlier.includes(digest(brief)));
}

/** What a job would find to do now; undefined for a job KOS cannot answer for, which always runs. */
export function upkeepWork(stores: UpkeepStores, job: Pick<CronJob, "name" | "type" | "prompt">): string[] | undefined {
  return asShipped(job) ? JOBS[job.name]!.work(stores) : undefined;
}
