import { createHash } from "node:crypto";

import { keptSources, type TaintSource } from "@kos/shared";

import { deadline } from "../context/shelf.js";
import { EMBED_MS } from "../kernel/afterturn.js";
import { HEARTBEAT_SESSION } from "../kernel/heartbeat.js";
import type { ModelMessage } from "../models/types.js";
import { costOf, type ModelRate } from "../ops/spend.js";
import type { Db } from "../store/db.js";
import type { EventLog } from "./events.js";
import { BATCH_CHARS, promptChars, type ExtractionReport, type MemoryExtractor } from "./extractor.js";
import { turnsOf, type Speaker, type Turn } from "./transcript.js";

/**
 * Memory backfill: turns the live path never logged, logged now.
 *
 * From 2 to 22 November 2026 the SDK engine, which runs the owner's chats
 * and jobs, settled its turns without logging them or reading them for
 * memory. The transcripts kept every word. This reads them back, logs each
 * owner turn with no event yet exactly as the live path would today (the
 * owner's words as theirs, the answer as KOS's, or as outside text's in a
 * chat that had read some), and has the extractor read them late: each
 * claim dated by its turn, never over a pin, the owner's own word, or
 * anything newer. A marker per turn makes a rerun log nothing twice; the
 * events are held for this reader alone, so the shared unread feed never
 * reads them on its own clock, and a run cut short goes on where it ended.
 */

export const BACKFILL_READER = "backfill";

/** Read-only access to the store: better-sqlite3, or node:sqlite opened with mode=ro, both fit. */
export interface ReadDb {
  prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown };
}

export interface BackfillWindow {
  /** Epoch ms, inclusive. */
  from: number;
  /** Epoch ms, exclusive. */
  to: number;
  /** One chat only. */
  chat?: string;
}

/** Why a turn in the window is not logged. */
export type SkipReason = Exclude<Speaker, "owner"> | "logged" | "backfilled" | "empty";

export interface PlannedTurn {
  /** Stable across runs: the marker's key. */
  key: string;
  conversationId: string;
  projectSlug: string | null;
  at: number;
  /** The turn's message kept no time: `at` is placed between the times around it. */
  estimated: boolean;
  words: string;
  reply: string;
  /** The answer is logged as outside text's: the chat had read some by the turn's end. */
  outside: boolean;
  /** What the chat had read that the owner did not write, by the turn's end. */
  sources: TaintSource[];
}

export interface ChatPlan {
  conversationId: string;
  title: string | null;
  turns: PlannedTurn[];
  skipped: Partial<Record<SkipReason, number>>;
}

const MARKERS = `
CREATE TABLE IF NOT EXISTS memory_backfill (
  turn TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  estimated INTEGER NOT NULL,
  owner_event INTEGER NOT NULL,
  agent_event INTEGER,
  sources TEXT,
  logged_at INTEGER NOT NULL
);
`;

/** A day as the owner writes it, YYYY-MM-DD, in this machine's time zone: its first millisecond. */
function dayStart(day: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw new Error(`${day} is not a date; write it as YYYY-MM-DD`);
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (at.getDate() !== Number(m[3])) throw new Error(`${day} is not a date`);
  return at.getTime();
}

/** From the first day's start to the last day's end, both days included. */
export function backfillWindow(from: string, to: string, chat?: string): BackfillWindow {
  const start = dayStart(from);
  const last = dayStart(to);
  if (last < start) throw new Error(`--to ${to} is before --from ${from}`);
  const end = new Date(last);
  end.setDate(end.getDate() + 1);
  return { from: start, to: end.getTime(), ...(chat ? { chat } : {}) };
}

function hasTable(db: ReadDb, name: string): boolean {
  return db.prepare(`SELECT 1 AS one FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) !== undefined;
}

function parseMessages(json: string): ModelMessage[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? (parsed as ModelMessage[]) : [];
  } catch {
    return [];
  }
}

interface StoredTurn extends Turn {
  /** No message in the row it came from is newer than this: when it was set aside, or the chat last written. */
  bound: number;
}

/** Every stored row of messages: what chats set aside first (by when), then what they keep. */
function storedRows(db: ReadDb): { id: string; messages_json: string; bound: number }[] {
  const earlier = hasTable(db, "chat_session_earlier")
    ? (db.prepare(`SELECT id, messages_json, at AS bound FROM chat_session_earlier ORDER BY id, at, rowid`).all() as { id: string; messages_json: string; bound: number }[])
    : [];
  const live = db.prepare(`SELECT id, messages_json, updated_at AS bound FROM chat_sessions ORDER BY id`).all() as { id: string; messages_json: string; bound: number }[];
  return [...earlier, ...live];
}

/** A chat's turns in the order they were said, each with the bound of the row it came from. */
function storedTurns(rows: { messages_json: string; bound: number }[]): StoredTurn[] {
  return rows.flatMap((r) => turnsOf(parseMessages(r.messages_json)).map((t) => ({ ...t, bound: r.bound })));
}

/** When messages began keeping their time: the earliest any stored message has. */
function firstStamp(rows: { messages_json: string }[]): number {
  let first = Infinity;
  for (const r of rows) for (const m of parseMessages(r.messages_json)) if (m.at && m.at < first) first = m.at;
  return first;
}

function digest(...parts: (string | number)[]): string {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 32);
}

/** The owner's words already in the log, by chat, oldest first: a turn the live path logged is not logged again. */
function loggedWords(db: ReadDb, ownerId: string): Map<string, { text: string; ts: number; used: boolean }[]> {
  const rows = db
    .prepare(`SELECT conversation_id AS c, text, ts FROM memory_log WHERE user_id = ? AND role = 'owner' AND conversation_id IS NOT NULL ORDER BY ts, id`)
    .all(ownerId) as { c: string; text: string; ts: number }[];
  const by = new Map<string, { text: string; ts: number; used: boolean }[]>();
  for (const r of rows) {
    const list = by.get(r.c) ?? [];
    list.push({ text: r.text, ts: r.ts, used: false });
    by.set(r.c, list);
  }
  return by;
}

/** How far a logged event may follow its turn's opening and still be that turn's: the turn ran, then it was logged. */
const LOGGED_AFTER_MS = 12 * 3_600_000;
const LOGGED_BEFORE_MS = 5 * 60_000;

/** Model calls within this of each other are one turn's: a turn on the SDK engine records a row per model at its end. */
const TURN_CLUSTER_MS = 10_000;

/** When a chat's turns ended, as its spending recorded them: every turn that asked a model left a row. */
function activityOf(db: ReadDb, id: string): number[] {
  if (!hasTable(db, "token_usage")) return [];
  const ats = (db.prepare(`SELECT at FROM token_usage WHERE conversation_id = ? ORDER BY at`).all(id) as { at: number }[]).map((r) => r.at);
  return ats.filter((at, i) => i === 0 || at - ats[i - 1]! > TURN_CLUSTER_MS);
}

/**
 * Times for turns whose message kept none. Between the nearest known times
 * around a run of them (the chat's creation, stamped turns, the log's own
 * record of a turn; after, also the row's bound and the first stamp
 * anywhere, since every message since stamping began has its own), each is
 * placed along the chat's recorded activity there, in order, or evenly when
 * none was recorded.
 */
function placeTimes(
  turns: StoredTurn[],
  known: (number | undefined)[],
  ctx: { createdAt: number | undefined; firstStamp: number; activity: number[] },
): { at: number; estimated: boolean }[] {
  const out: { at: number; estimated: boolean }[] = [];
  let i = 0;
  while (i < turns.length) {
    const own = known[i];
    if (own !== undefined) {
      out.push({ at: own, estimated: false });
      i++;
      continue;
    }
    // A run of unknown times, from i to n - 1, between known p and n.
    const p = i - 1;
    let n = i;
    while (n < turns.length && known[n] === undefined) n++;
    const run = turns.slice(i, n);
    const hi = Math.min(n < turns.length ? known[n]! : Infinity, ...run.map((t) => t.bound), ctx.firstStamp);
    const lo = Math.min(p >= 0 ? known[p]! : (ctx.createdAt ?? hi), hi);
    const ends = ctx.activity.filter((at) => at > lo && at <= hi);
    run.forEach((_, j) => {
      const at = ends.length ? ends[Math.floor((j * ends.length) / run.length)]! : lo + ((hi - lo) * (j + 1)) / (run.length + 1);
      out.push({ at: Math.round(at), estimated: true });
    });
    i = n;
  }
  return out;
}

/**
 * What a backfill over the window would log, chat by chat: the owner's
 * turns with no event yet and no marker, and why the others are not.
 * Reads only; safe on a store opened read-only.
 */
export function planBackfill(db: ReadDb, ownerId: string, window: BackfillWindow): ChatPlan[] {
  const marked = hasTable(db, "memory_backfill")
    ? new Set((db.prepare(`SELECT turn FROM memory_backfill`).all() as { turn: string }[]).map((r) => r.turn))
    : new Set<string>();
  const logged = loggedWords(db, ownerId);
  const rows = storedRows(db);
  const stamped = firstStamp(rows);
  const byChat = new Map<string, typeof rows>();
  for (const r of rows) {
    if (r.id === HEARTBEAT_SESSION || (window.chat !== undefined && r.id !== window.chat)) continue;
    byChat.set(r.id, [...(byChat.get(r.id) ?? []), r]);
  }
  const plans: ChatPlan[] = [];
  for (const [id, chatRows] of [...byChat].sort(([a], [b]) => a.localeCompare(b))) {
    const plan = planChat(db, id, storedTurns(chatRows), logged.get(id) ?? [], { window, marked, stamped });
    if (plan.turns.length || Object.keys(plan.skipped).length) plans.push(plan);
  }
  return plans;
}

function planChat(
  db: ReadDb,
  id: string,
  stored: StoredTurn[],
  events: { text: string; ts: number; used: boolean }[],
  ctx: { window: BackfillWindow; marked: Set<string>; stamped: number },
): ChatPlan {
  const conversation = db.prepare(`SELECT title, project_slug, created_at FROM conversations WHERE id = ?`).get(id) as
    | { title: string; project_slug: string | null; created_at: number }
    | undefined;
  // A turn kept twice (in a row set aside and in the chat) is one turn: by its time and words.
  const seen = new Set<string>();
  const turns = stored.filter((t) => {
    if (t.at === undefined) return true;
    const once = `${t.at}\u0000${t.words}`;
    if (seen.has(once)) return false;
    seen.add(once);
    return true;
  });
  // A turn the log already has: by its words, near its time when it kept one.
  const matched = turns.map((t) => {
    if (t.speaker !== "owner" || !t.words) return undefined;
    const hit = events.find((e) => !e.used && e.text === t.words && (t.at === undefined || (e.ts >= t.at - LOGGED_BEFORE_MS && e.ts <= t.at + LOGGED_AFTER_MS)));
    if (hit) hit.used = true;
    return hit;
  });
  const times = placeTimes(turns, turns.map((t, i) => t.at ?? matched[i]?.ts), { createdAt: conversation?.created_at, firstStamp: ctx.stamped, activity: activityOf(db, id) });
  const plan: ChatPlan = { conversationId: id, title: conversation?.title ?? null, turns: [], skipped: {} };
  const skip = (why: SkipReason): void => void (plan.skipped[why] = (plan.skipped[why] ?? 0) + 1);
  // The chat's taint runs through all of it, before the window too: what it read once stays in its history.
  let read: TaintSource[] = [];
  const nth = new Map<string, number>();
  turns.forEach((t, i) => {
    read = keptSources([...read, ...t.read]);
    // Stable across runs: a stamped turn by its time and words, an unstamped one by its words and which time they were said.
    const base = digest(id, t.at ?? "", t.words);
    const count = (nth.get(base) ?? 0) + 1;
    nth.set(base, count);
    const { at, estimated } = times[i]!;
    if (at < ctx.window.from || at >= ctx.window.to) return;
    if (t.speaker !== "owner") return skip(t.speaker);
    if (!t.words) return skip("empty");
    const key = t.at === undefined ? digest(base, count) : base;
    if (ctx.marked.has(key)) return skip("backfilled");
    if (matched[i]) return skip("logged");
    plan.turns.push({
      key,
      conversationId: id,
      projectSlug: conversation?.project_slug ?? null,
      at,
      estimated,
      words: t.words,
      reply: t.reply.slice(0, 2000),
      outside: read.length > 0,
      sources: read,
    });
  });
  return plan;
}

export interface BackfillEstimate {
  turns: number;
  /** Turns whose time was placed, not kept. */
  estimated: number;
  events: number;
  /** Answers logged as outside text's. */
  outside: number;
  /** Extractor calls: batches of at most BATCH_CHARS, as it reads them. */
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Undefined when there is no rate for the route's model (Settings, Spend). */
  costUSD: number | undefined;
}

/** What a reply to one read costs in tokens, on average: a short JSON list of ops. A guess, said as one. */
export const OUTPUT_TOKENS_PER_CALL = 250;
/** Related claims shown beside a batch, in characters: up to 40 claims, most much shorter than their cap. */
const RELATED_CHARS = 2000;
const CHARS_PER_TOKEN = 4;

/** Calls, tokens and money a plan's reading would take, on the route that reads it. */
export function estimateBackfill(plans: ChatPlan[], route?: { provider: string; model: string; rate?: ModelRate }, batchChars = BATCH_CHARS): BackfillEstimate {
  const turns = plans.flatMap((p) => p.turns).sort((a, b) => a.at - b.at);
  const lengths = turns.flatMap((t) => (t.reply ? [t.words.length, t.reply.length] : [t.words.length]));
  let calls = 0;
  let input = 0;
  for (let i = 0; i < lengths.length; ) {
    let chars = 0;
    const batch: number[] = [];
    while (i < lengths.length && (batch.length === 0 || chars + lengths[i]! <= batchChars)) {
      chars += lengths[i]!;
      batch.push(lengths[i]!);
      i++;
    }
    calls++;
    input += Math.ceil((promptChars(batch) + RELATED_CHARS) / CHARS_PER_TOKEN);
  }
  const output = calls * OUTPUT_TOKENS_PER_CALL;
  const costUSD = route?.rate
    ? costOf(
        { provider: route.provider, model: route.model, inputTokens: input, outputTokens: output, cacheReadTokens: 0, cacheCreationTokens: 0, reportedCostUSD: 0 },
        { [`${route.provider}:${route.model}`]: route.rate },
      )
    : undefined;
  return {
    turns: turns.length,
    estimated: turns.filter((t) => t.estimated).length,
    events: lengths.length,
    outside: turns.filter((t) => t.outside && t.reply).length,
    calls,
    inputTokens: input,
    outputTokens: output,
    costUSD,
  };
}

export interface BackfillDeps {
  ownerId: string;
  db: Db;
  events: EventLog;
  embedder: { embed(texts: string[]): Promise<number[][]> };
  extractor: MemoryExtractor;
  now?: () => number;
}

/** Vectors for these texts, as the live path makes them: bounded, and none rather than a held run. */
async function embedAll(embedder: BackfillDeps["embedder"], texts: string[]): Promise<(number[] | undefined)[]> {
  const out: (number[] | undefined)[] = [];
  for (let i = 0; i < texts.length; i += 32) {
    const chunk = texts.slice(i, i + 32);
    const vecs = await Promise.race([embedder.embed(chunk).catch(() => undefined), deadline(EMBED_MS)]);
    out.push(...chunk.map((_, j) => vecs?.[j]));
  }
  return out;
}

/**
 * Log the plan's turns: each chat in one transaction, its events with
 * their turn's time, held for the backfill's reader, and a marker per turn.
 */
export async function logPlan(deps: BackfillDeps, plans: ChatPlan[]): Promise<{ turns: number; events: number }> {
  deps.db.exec(MARKERS);
  const mark = deps.db.prepare(
    `INSERT INTO memory_backfill (turn, conversation_id, at, estimated, owner_event, agent_event, sources, logged_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const now = deps.now ?? Date.now;
  let turns = 0;
  let events = 0;
  for (const plan of plans) {
    if (plan.turns.length === 0) continue;
    const vectors = await embedAll(deps.embedder, plan.turns.flatMap((t) => [t.words, t.reply]));
    deps.db.transaction(() => {
      plan.turns.forEach((t, i) => {
        const place = { userId: deps.ownerId, conversationId: t.conversationId, projectSlug: t.projectSlug, ts: t.at };
        const said = deps.events.append({ ...place, role: "owner", text: t.words }, vectors[2 * i]);
        const answered = t.reply
          ? deps.events.append({ ...place, role: "agent", text: t.reply, ...(t.outside ? { trust: "external" as const, caller: "outside text" } : {}) }, vectors[2 * i + 1])
          : null;
        const ids = answered === null ? [said] : [said, answered];
        deps.events.hold(ids, BACKFILL_READER);
        mark.run(t.key, t.conversationId, t.at, t.estimated ? 1 : 0, said, answered, t.sources.length ? JSON.stringify(t.sources) : null, now());
        turns++;
        events += ids.length;
      });
    })();
  }
  return { turns, events };
}

export interface BackfillReport {
  logged: { turns: number; events: number };
  /** What the extractor read this run; `error` when it stopped short, to go on from there next run. */
  read: ExtractionReport & { error?: string };
  /** Events a backfill logged and has not read yet: zero when it is done. */
  unread: number;
}

/** Log what the window holds, then read what is held, a bounded number of batches per run. */
export async function runBackfill(deps: BackfillDeps, window: BackfillWindow, options: { maxBatches?: number } = {}): Promise<BackfillReport> {
  const logged = await logPlan(deps, planBackfill(deps.db, deps.ownerId, window));
  const read = await deps.extractor.readHeld(BACKFILL_READER, options);
  return { logged, read, unread: deps.events.heldUnread(deps.ownerId, BACKFILL_READER) };
}
