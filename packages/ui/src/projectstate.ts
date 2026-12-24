import { useEffect, useState } from "react";
import type { StatusTone } from "@kos/kit";
import { isState, slugWords, STATE_WORDS } from "@kos/shared";

import { api, type Conversation, type CronJob, type Project } from "./api.js";
import { jobTitle } from "./schedulewords.js";

/**
 * What the Projects list, a project's page and its panel all read of a
 * project: which threads are its own, what it wants of the owner now, and
 * how its tables and statuses are said. One reading, so the three agree.
 */

/** A thread doing a piece of a project's work, as the owner counts them: a chat of its own, not archived, not a schedule's. */
export const isProjectAgent = (c: Pick<Conversation, "kind" | "archived">): boolean => c.kind === "chat" && !c.archived;

/** A project's live threads. A blob's work for it is the blob's, listed apart (`blobsFor`). */
export const threadsOf = (conversations: readonly Conversation[], slug: string): Conversation[] => conversations.filter((c) => c.projectSlug === slug && !c.blob && !c.archived);

/** The blobs' threads working for a project that asked, newest first. */
export const blobsFor = (conversations: readonly Conversation[], slug: string): Conversation[] =>
  conversations.filter((c) => c.projectSlug === slug && Boolean(c.blob) && !c.archived).sort((a, b) => b.updatedAt - a.updatedAt);

/** A project's chats as its page lists them: newest first, its orchestrator not among them. */
export const chatsOf = (conversations: readonly Conversation[], slug: string): Conversation[] =>
  threadsOf(conversations, slug)
    .filter(isProjectAgent)
    .sort((a, b) => b.updatedAt - a.updatedAt);

/** The one thing a project wants of the owner, as a chip says it. */
export interface Attention {
  tone: StatusTone;
  word: string;
  /** Why, when the word alone does not say: the schedule and what went wrong. */
  why?: string;
}

/** A thread's state as a chip, or nothing while it is quiet. */
export function threadChip(c: Pick<Conversation, "activity">): Attention | null {
  if (c.activity === "needs-you") return { tone: "needs", word: "Needs you" };
  if (c.activity === "error") return { tone: "failed", word: "Failed" };
  if (c.activity === "working") return { tone: "working", word: "Working" };
  return null;
}

/**
 * What a project says first: a schedule failing, then a chat waiting on the
 * owner, a chat that failed, one at work; nothing while all is quiet.
 */
export function attentionOf(slug: string, conversations: readonly Conversation[], crons: readonly CronJob[], failing: ReadonlyMap<number, string>): Attention | null {
  const broken = crons.find((c) => c.projectSlug === slug && failing.has(c.id));
  if (broken) return { tone: "failed", word: "Schedule failing", why: `${jobTitle(broken.name)}: ${failing.get(broken.id)}` };
  const threads = threadsOf(conversations, slug);
  if (threads.some((c) => c.activity === "needs-you")) return { tone: "needs", word: "Needs you" };
  if (threads.some((c) => c.activity === "error")) return { tone: "failed", word: "Chat failed" };
  if (threads.some((c) => c.activity === "working")) return { tone: "working", word: "Working" };
  return null;
}

/** A schedule's state at its row's trail: failing, running now, off; nothing while it only waits for its time. */
export function jobChip(job: Pick<CronJob, "id" | "enabled" | "running">, failing: ReadonlyMap<number, string>): Attention | null {
  if (failing.has(job.id)) return { tone: "failed", word: "Failed" };
  if (job.running) return { tone: "working", word: "Running" };
  if (!job.enabled) return { tone: "off", word: "Off" };
  return null;
}

/** A status other than active, as a quiet chip; an active project says nothing. */
export function statusChip(status: string): Attention | null {
  if (status === "active") return null;
  return { tone: "off", word: isState(status) ? STATE_WORDS[status].word : slugWords(status) };
}

/** When anything in a project last moved: the project itself, or any of its threads. */
export const lastMoved = (p: Pick<Project, "slug" | "lastTouchedAt">, conversations: readonly Conversation[]): number => Math.max(p.lastTouchedAt, ...threadsOf(conversations, p.slug).map((c) => c.updatedAt));

/** A table by its name in words, its project's prefix left off ("bakery_orders" is Orders). */
export const tableWords = (name: string, slug: string): string => {
  const prefix = `${slug.replace(/-/g, "_")}_`;
  return slugWords(name.startsWith(prefix) ? name.slice(prefix.length) : name.startsWith(`${slug}_`) ? name.slice(slug.length + 1) : name);
};

/** How many rows a table holds, in words. */
export const rowsWords = (rows: number): string => (rows < 0 ? "Can't be read" : `${rows.toLocaleString("en-US")} ${rows === 1 ? "row" : "rows"}`);

/** Active first: dormant and archived are things looked up, not scanned; KOS's own last. */
const ORDER = ["active", "born", "dormant", "done", "archived"];

/** The group a project is listed under: its status, or KOS's own. */
export const groupOf = (p: Pick<Project, "type" | "status">): string => (p.type === "system" ? "system" : p.status);

/** A group's head: the status in its word, KOS's own as its upkeep. */
export const groupWords = (group: string): string => (group === "system" ? "KOS's upkeep" : isState(group) ? STATE_WORDS[group].word : slugWords(group));

/** The projects a search leaves, by name, grouped by status in the list's order. */
export function projectGroups(projects: readonly Project[], query: string): [string, Project[]][] {
  const q = query.trim().toLowerCase();
  const matched = q ? projects.filter((p) => [p.name, p.slug, p.type, p.description ?? ""].some((w) => w.toLowerCase().includes(q))) : projects;
  const groups = new Map<string, Project[]>();
  for (const p of [...matched].sort((a, b) => a.name.localeCompare(b.name))) groups.set(groupOf(p), [...(groups.get(groupOf(p)) ?? []), p]);
  const rank = (group: string): number => (group === "system" ? 100 : ORDER.indexOf(group) + 1 || 99);
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
}

/** The jobs failing now, by id, with what went wrong: a job's health is kept under "cron:<id>". */
export function failingJobs(failing: readonly { key: string; label: string; error?: string | null }[]): Map<number, string> {
  return new Map(failing.flatMap((f): [number, string][] => (/^cron:\d+$/.test(f.key) ? [[Number(f.key.slice(5)), f.error ?? f.label]] : [])));
}

/** `failingJobs`, read once as the page opens. */
export function useFailingJobs(): Map<number, string> {
  const [failing, setFailing] = useState(new Map<number, string>());
  useEffect(() => {
    let stale = false;
    void api
      .health()
      .then((h) => !stale && setFailing(failingJobs(h.failing ?? [])))
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, []);
  return failing;
}
