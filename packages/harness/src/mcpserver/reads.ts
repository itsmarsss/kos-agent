import { relative, sep } from "node:path";

import { inFolder, summarizeAction, taintLine } from "@kos/shared";

import { accountSources } from "../kernel/accounttext.js";
import type { Conversation } from "../kernel/conversations.js";
import { listDirectory, readForText, shutToApps } from "../kernel/files.js";
import type { Kernel } from "../kernel/kernel.js";
import { callerRecall } from "../memory/callermemory.js";
import type { Caller } from "../memory/callers.js";
import { textOf, type ModelMessage } from "../models/types.js";
import { parseRates, RATES_KEY } from "../ops/spend.js";
import { spendWindow } from "../ops/spendwindow.js";
import { runSteps } from "../ops/timeline.js";
import { asksOf, budgetOf, Refused } from "./actions.js";
import { ownFolder } from "./ceiling.js";

/**
 * What a caller reads of KOS through the MCP endpoint. Each read is built on
 * the stores, never on a dashboard route: reading a chat here does not mark
 * it read, and listing nothing makes anything. Results are short: a list is
 * a page with a `more` cursor to ask for the next, and long text comes a
 * part at a time.
 *
 * Out of reach by design: connected accounts' content (the calendar here is
 * KOS's own, and a chat that read an account is given by title alone unless
 * the grant names the accounts), secrets, settings, and every ask waiting on
 * the owner but the caller's own.
 */

const PAGE = 20;
const LINE = 160;
const TEXT_PART = 6000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** One page of a list; `more`, passed back, asks for the next, and is absent on the last. */
type Page<T> = { items: T[]; more?: string };

function cursor(more: string | undefined): number {
  if (more === undefined || more === "") return 0;
  const at = Number(more);
  if (!Number.isInteger(at) || at < 0) throw new Refused("more is a cursor an earlier answer gave");
  return at;
}

function page<T>(all: readonly T[], more: string | undefined, size = PAGE): Page<T> {
  const from = cursor(more);
  const items = all.slice(from, from + size);
  return { items, ...(from + size < all.length ? { more: String(from + size) } : {}) };
}

/** Long text a part at a time. */
function part(text: string, more: string | undefined): { text: string; more?: string } {
  const from = cursor(more);
  return { text: text.slice(from, from + TEXT_PART), ...(from + TEXT_PART < text.length ? { more: String(from + TEXT_PART) } : {}) };
}

function line(text: string, max = LINE): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** A message's own words: no tool call, tool result or file. */
function wordsOf(m: ModelMessage): string {
  return typeof m.content === "string" ? m.content : textOf(m.content.filter((b) => b.type === "text"));
}

function lastSaid(messages: readonly ModelMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const said = messages[i]!.role === "assistant" ? line(wordsOf(messages[i]!)) : "";
    if (said) return said;
  }
  return null;
}

type Activity = "working" | "needs-owner" | "error" | "idle";

/** What each chat is doing now, read once for a whole list. */
function activityOf(kernel: Kernel): (id: string) => Activity {
  const busy = new Set(kernel.busyConversations());
  const waiting = new Set(kernel.approvals.pending().map((a) => a.conversationId));
  const failed = kernel.failedConversations();
  return (id) => (busy.has(id) ? "working" : waiting.has(id) ? "needs-owner" : failed.has(id) ? "error" : "idle");
}

export function health(kernel: Kernel): Record<string, unknown> {
  const report = kernel.health.report();
  return {
    ok: !kernel.killSwitch.halted && report.ok,
    halted: kernel.killSwitch.halted,
    working_chats: kernel.busyConversations().length,
    waiting_on_owner: kernel.approvals.pending().length,
    failing_jobs: report.failing.length,
  };
}

/** Whether a connections.* tool ran in a chat, a send or a draft included: what it was given is in that chat. */
function usedAccount(kernel: Kernel, chat: string): boolean {
  return kernel.workspace.db.prepare(`SELECT 1 FROM audit_log WHERE conversation_id = ? AND tool >= 'connections.' AND tool < 'connections/' AND is_error = 0 LIMIT 1`).get(chat) !== undefined;
}

/** Whether a grant leaves out any connected account there is (one since disconnected is not granted). */
function shutOut(kernel: Kernel, caller: Caller): boolean {
  const granted = caller.grant?.accounts ?? [];
  const accounts = kernel.connections.list();
  return accounts.length === 0 || !accounts.every((account) => granted.includes(account.id));
}

/**
 * Whether a chat's words are kept from this caller: a turn there used a
 * connected account, or a notice or an answer from one that did was left
 * there, so what KOS said may quote it, and the grant does not name every
 * account. Its own chats are its own to read: what was read there, the
 * owner let that app's turn read.
 */
function keptFrom(kernel: Kernel, caller: Caller, chat: string): boolean {
  if (!accountSources(kernel.chatTaint(chat)).length && !kernel.accountText.holds("chat", chat) && !usedAccount(kernel, chat)) return false;
  return kernel.originOf(chat)?.id !== caller.id && shutOut(kernel, caller);
}

/** The chat a run ran in: a schedule's thread or its blob's, else the chat the run names. */
function runChat(kernel: Kernel, kind: string, ref: string): string {
  if (kind !== "cron") return ref;
  const job = kernel.crons.get(Number(ref));
  return job ? kernel.jobPlace(job) : `cron:${ref}`;
}

/** Whether a file or an artifact is kept from this caller, as a chat is: it was written with an account's text in front of the turn. */
const keptFile = (kernel: Kernel, caller: Caller, path: string): boolean => kernel.accountText.inFile(path) && !inFolder(path, ownFolder(caller)) && shutOut(kernel, caller);
const keptArtifact = (kernel: Kernel, caller: Caller, id: string): boolean =>
  kernel.accountText.holds("artifact", id) && kernel.callerLedger.artifactMaker(id)?.id !== caller.id && shutOut(kernel, caller);

/** A chat's title as this caller is given it: one KOS wrote from the words of a chat kept from it says those words, so it is not given. */
const titleFor = (chat: Conversation, kept: boolean): string => (kept && chat.titledBy === "kos" ? "(a title KOS wrote after reading a connected account)" : chat.title);

/** Chats by title and last line, or one chat's words in full: the one read that returns a whole conversation, and only one at a time. */
export function chats(kernel: Kernel, caller: Caller, input: { id?: string; query?: string; more?: string }): Record<string, unknown> {
  if (input.id !== undefined) {
    const chat = kernel.conversations.get(input.id);
    if (!chat) throw new Refused(`no chat ${input.id}`);
    if (keptFrom(kernel, caller, chat.id)) throw new Refused("that chat used a connected account this key was not granted, or holds words from one, so its words are not given here: its title only");
    const said = kernel.sessions
      .get(chat.id)
      .map((m) => ({ from: m.role === "assistant" ? "kos" : (m.origin?.from?.name ?? "owner"), text: wordsOf(m).trim() }))
      .filter((m) => m.text !== "");
    const outside = taintLine(kernel.chatTaint(chat.id));
    return { id: chat.id, title: chat.title, ...(outside ? { holds_outside_text: outside } : {}), messages: page(said, input.more) };
  }
  const activity = activityOf(kernel);
  const wanted = input.query?.trim().toLowerCase();
  const listed = kernel.conversations
    .list(kernel.profile.ownerId)
    .map((c) => ({ ...c, kept: keptFrom(kernel, caller, c.id) }))
    .map((c) => ({ ...c, title: titleFor(c, c.kept) }))
    .filter((c) => !wanted || c.title.toLowerCase().includes(wanted))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const shown = page(listed, input.more);
  return {
    ...shown,
    items: shown.items.map((c) => ({
      id: c.id,
      title: c.title,
      ...(c.projectSlug ? { project: c.projectSlug } : {}),
      activity: activity(c.id),
      updated_at: c.updatedAt,
      summary: c.kept ? null : lastSaid(kernel.sessions.get(c.id)),
      ...(c.kept ? { read_account: true } : {}),
    })),
  };
}

/** What waits on the owner: how many asks, this caller's own in words, failing jobs, and how much else. Another's ask is a count and nothing more. */
export function inbox(kernel: Kernel, caller: Caller): Record<string, unknown> {
  return {
    waiting_on_owner: kernel.approvals.pending().length,
    approvals: asksOf(kernel, caller).map((a) => ({
      id: a.id,
      summary: line(summarizeAction(a.tool, a.args)),
      ...(a.conversationId ? { job: a.conversationId } : {}),
      asked_at: a.requestedAt,
    })),
    failures: kernel.health.report().failing.map((f) => ({ job: f.label, error: f.error && !keptFrom(kernel, caller, runChat(kernel, "cron", f.key.replace(/^cron:/, ""))) ? line(f.error) : null, since: f.since })),
    memory_questions: kernel.review.pending().length,
    suggestions: kernel.suggestions.pending().length,
  };
}

export function projects(kernel: Kernel, caller: Caller, input: { project?: string; more?: string }): Record<string, unknown> {
  if (input.project === undefined) {
    return page(kernel.manifest.list().map((p) => ({ slug: p.slug, name: p.name, status: p.status, ...(p.description ? { description: line(p.description) } : {}) })), input.more);
  }
  const project = kernel.manifest.get(input.project);
  if (!project) throw new Refused(`no project ${input.project}`);
  return {
    slug: project.slug,
    name: project.name,
    status: project.status,
    type: project.type,
    description: project.description,
    artifacts: kernel.pages.list().filter((p) => p.projectSlug === project.slug).map((p) => ({ id: p.id, title: p.title, kind: p.artifactKind })),
    schedules: kernel.crons.list().filter((j) => j.projectSlug === project.slug).map((j) => ({ id: j.id, name: j.name, enabled: j.enabled })),
    chats: kernel.conversations.list(kernel.profile.ownerId).filter((c) => c.projectSlug === project.slug).map((c) => ({ id: c.id, title: titleFor(c, keptFrom(kernel, caller, c.id)) })),
  };
}

/** A document's words: scripts, styles and markup out, a sheet's own data (kept as JSON in the page) left in. */
function plainText(html: string): string {
  return html
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b(?![^>]*application\/json)[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Artifacts by title, or one artifact's words (its source with `detail`), a part at a time. */
export function artifacts(kernel: Kernel, caller: Caller, input: { id?: string; project?: string; detail?: boolean; more?: string }): Record<string, unknown> {
  if (input.id === undefined) {
    const listed = kernel.pages
      .list()
      .filter((p) => input.project === undefined || p.projectSlug === input.project)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const shown = page(listed, input.more);
    return {
      ...shown,
      items: shown.items.map((p) => ({ id: p.id, title: p.title, kind: p.artifactKind, ...(p.projectSlug ? { project: p.projectSlug } : {}), ...(p.blob ? { blob: p.blob } : {}), ...(keptArtifact(kernel, caller, p.id) ? { read_account: true } : p.description ? { description: line(p.description) } : {}), updated_at: p.updatedAt })),
    };
  }
  const record = kernel.pages.list().find((p) => p.id === input.id);
  const view = record ? kernel.pages.view(record.id) : undefined;
  if (!record || !view) throw new Refused(`no artifact ${input.id}`);
  if (keptArtifact(kernel, caller, record.id)) throw new Refused("that artifact was written after reading a connected account this key was not granted, so its words are not given here: its title only");
  const source = Object.entries(view.files)
    .filter(([name]) => name.endsWith(".html"))
    .map(([, content]) => content)
    .join("\n");
  return { id: record.id, title: record.title, kind: view.kind, version: view.version, ...part(input.detail ? source : plainText(source), input.more) };
}

/**
 * A workspace folder's entries, or a file's words, through the jail every
 * file read goes through. The workspace's own files (its database, its
 * state, mcp.json with other servers' keys) are neither listed nor read,
 * as KOS's own file tools refuse them to a chat.
 */
export async function files(kernel: Kernel, caller: Caller, input: { path?: string; more?: string }): Promise<Record<string, unknown>> {
  // Named as the jail resolves it, so "a/../mcp.json" is tested as what it is.
  const path = relative(kernel.workspace.root, kernel.workspace.resolve(input.path?.trim() || ".")).split(sep).join("/") || ".";
  const own = (p: string): boolean => shutToApps(kernel.workspace.root, p);
  if (path !== "." && own(path)) throw new Refused("that is KOS's own file, not read from outside");
  let entries;
  try {
    entries = listDirectory(kernel.workspace, path).filter((e) => !own(e.path));
  } catch (err) {
    // Not a folder: read as a file, whose own error is the one worth telling.
    if (path === ".") throw err;
    if (keptFile(kernel, caller, path)) throw new Refused("that file was written after reading a connected account this key was not granted, so its words are not given here: its name only");
    const file = await readForText(kernel.workspace, path);
    return { path: file.path, ...(file.extracted ? { read_as: file.extracted } : {}), ...part(file.text, input.more) };
  }
  const shown = page(entries, input.more, 50);
  return { path, ...shown, items: shown.items.map((e) => ({ name: e.name, path: e.path, kind: e.kind, size: e.size, modified_at: e.modifiedAt })) };
}

/** The claims this caller may see: its own, and the owner's under the tags it was granted. */
export function memory(kernel: Kernel, caller: Caller, input: { query?: string; more?: string }): Record<string, unknown> {
  const claims = callerRecall({ facts: kernel.facts, ownerId: kernel.profile.ownerId }, caller, input.query?.trim() ?? "", 500);
  const shown = page(claims, input.more);
  return { ...shown, items: shown.items.map((f) => ({ key: f.key, value: f.value, kind: f.kind, scope: f.scope === "global" ? "global" : "yours", tags: f.tags, updated_at: f.updatedAt })) };
}

/** Schedules with when each runs next, and, when days are asked for, KOS's own calendar over them. */
export async function schedules(kernel: Kernel, caller: Caller, input: { calendar_days?: number; more?: string }): Promise<Record<string, unknown>> {
  const mine = new Set(kernel.schedulesOf(caller.id).map((j) => j.id));
  const shown = page(kernel.crons.list(), input.more);
  const listed = {
    ...shown,
    items: shown.items.map((j) => ({
      id: j.id,
      name: j.name,
      schedule: j.schedule,
      kind: j.type === "self_prompt" ? "prompt" : "steps",
      enabled: j.enabled,
      ...(j.projectSlug ? { project: j.projectSlug } : {}),
      ...(mine.has(j.id) ? { made_by_you: true } : {}),
      next_run_at: j.enabled ? (kernel.cronNextRuns(j.id, 1)[0] ?? null) : null,
      last_run_at: j.lastRunAt,
    })),
  };
  if (input.calendar_days === undefined || !kernel.calendar) return listed;
  const now = Date.now();
  // The owner's connected accounts are never read here: KOS's own events, schedules' runs and due tasks.
  const feed = await kernel.calendar.read({ range: { from: now, to: now + input.calendar_days * DAY_MS }, accounts: false, cachedOnly: true });
  return { ...listed, calendar: feed.items.slice(0, 100).map((i) => ({ title: i.title, start: i.start, end: i.end, all_day: i.allDay, source: i.source })) };
}

/** Recent runs, newest first, or one run with its steps in words. */
export function runs(kernel: Kernel, caller: Caller, input: { id?: number; more?: string }): Record<string, unknown> {
  const shape = (r: { id: number; kind: string; ref: string | null; status: string; error: string | null; startedAt: number; durationMs: number | null }): Record<string, unknown> => ({
    id: r.id,
    kind: r.kind,
    ...(r.ref ? { of: r.ref } : {}),
    status: r.status,
    // What failed may quote what it read: a chat's own run, or a schedule's, whose chat is kept from this caller.
    ...(r.error && !keptFrom(kernel, caller, runChat(kernel, r.kind, r.ref ?? "")) ? { error: line(r.error) } : {}),
    started_at: r.startedAt,
    duration_ms: r.durationMs,
  });
  if (input.id === undefined) {
    const shown = page(kernel.runs.recent(200), input.more);
    return { ...shown, items: shown.items.map(shape) };
  }
  const run = runSteps(kernel.workspace.db, input.id, { limit: 50 });
  if (!run) throw new Refused(`no run ${input.id}`);
  // A step's object is its arguments in words: in a chat kept from this caller only the step's own name is given.
  const kept = new Map<string, boolean>();
  const hidden = (chat: string | undefined): boolean => {
    if (chat === undefined) return false;
    if (!kept.has(chat)) kept.set(chat, keptFrom(kernel, caller, chat));
    return kept.get(chat)!;
  };
  return {
    ...shape(run.run),
    steps: run.steps.map((s) => ({ step: s.title, ...(hidden(s.conversationId) ? {} : { ...(s.detail ? { on: line(s.detail) } : {}), ...(s.error ? { error: line(s.error) } : {}) }), failed: s.isError })),
    steps_in_all: run.total,
  };
}

/** What KOS spent over the last days, by day's tokens and by model, and what this caller's own budget stands at. */
export function usage(kernel: Kernel, caller: Caller, input: { days?: number }): Record<string, unknown> {
  const window = spendWindow(kernel.spend, parseRates(kernel.settings.get(RATES_KEY)), kernel.profile.timezone, input.days ?? 7);
  return {
    days: window.dates.length,
    spent_usd: Math.round(window.spent * 100) / 100,
    by_model: window.models.map((m) => ({ model: m.model, calls: m.calls, ...(m.cost !== undefined ? { usd: Math.round(m.cost * 100) / 100 } : {}), ...(m.unpricedCalls ? { unpriced_calls: m.unpricedCalls } : {}) })),
    by_day: window.byDay.map((d) => ({ day: d.day, input_tokens: d.inputTokens, output_tokens: d.outputTokens })),
    your_budget_today: budgetOf(kernel, caller),
  };
}
