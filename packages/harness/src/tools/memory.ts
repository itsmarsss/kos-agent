import { Look } from "../cron/look.js";
import type { EmbeddingProvider } from "../memory/embeddings.js";
import type { EventLog, MemoryEvent } from "../memory/events.js";
import { BATCH_CHARS, relatedClaims, takeBatch, trustOf } from "../memory/extractor.js";
import { GLOBAL_SCOPE, normalizeKey, projectScope, RECALL_MIN_SCORE, tokenize, type Fact, type FactsStore } from "../memory/facts.js";
import { groundedIn } from "../memory/grounded.js";
import { importPage, listPages, pageGaps, pageScope, pastOn, readPage, saysMore, writePage, type PageLog } from "../memory/pages.js";
import { applyResolution, parseLean } from "../memory/resolve.js";
import type { ReviewQueue } from "../memory/review.js";
import { clipped, fit, inParts, KEEP_EXCHANGES, LOOK_CHARS, onlyNoted, readThrough, threadParts, threadsToNote, tidyList, unreadKey, type ThreadPart, type UpkeepThreads } from "../memory/upkeep.js";
import { heardWith, ownerLines } from "../models/heard.js";
import type { ModelMessage } from "../models/types.js";
import { isAnswer, quoteAnswer } from "../kernel/answers.js";
import { COMPACTED_PREFIX } from "../kernel/compact.js";
import { toExchanges } from "../kernel/session.js";
import type { KosModule, ModuleContext } from "../modules/loader.js";
import { requireServices } from "../modules/loader.js";
import { isOwnerTurn, isUpkeepRun, scheduledJob, turnTaint } from "../kernel/caller.js";
import { maintains } from "./fence.js";
import { reachOf } from "./sql.js";

/** A scope already qualified by its kind: a project's, a caller's, an agent's own. */
const QUALIFIED = /^(project|caller|agent):./;

/** The first of these, and how many more. */
const listed = (items: string[], by = ", "): string => `${items.slice(0, 60).join(by)}${items.length > 60 ? `${by}and ${items.length - 60} more` : ""}`;

/** The most of one event an answer holds, as JSON; more than anything a person types. */
const EVENT_MAX = 20_000;

/** The most a claim may say; what needs more is a page. */
const CLAIM_MAX = 600;

/**
 * The `memory` tool module: deliberate, shared, persistent knowledge.
 *
 * Until now memory was written only by a salience heuristic watching the
 * owner's messages, so an agent could not record anything it worked out. A
 * conversation would establish something, end, and lose it.
 *
 * The store is shared: every conversation reads and writes the same knowledge,
 * so what one agent learns is available to the next. Keys are stable
 * identifiers, not sentences, because a second write to the same key updates
 * rather than duplicates.
 */

export const MEMORY_TOOLS = [
  "memory.remember",
  "memory.recall",
  "memory.forget",
  "memory.tags",
  "memory.trace",
  "memory.unread",
  "memory.mark_read",
  "memory.review",
  "memory.merge",
  "memory.archive",
  "memory.flag",
  "memory.page",
  "memory.pages",
  "memory.threads",
  "memory.thread",
  "memory.observe",
  "memory.import_page",
] as const;

export interface MemoryToolDeps {
  facts: FactsStore;
  /** The log, for recall with history. Optional so the tools work without it. */
  events?: EventLog;
  embedder?: EmbeddingProvider;
  ownerId: string;
  /** Which conversation is writing, recorded as the entry's source. */
  currentSource?: () => string;
  /** The project the writing conversation is in, the default scope of a claim made there. */
  currentProject?: () => string | undefined;
  /**
   * The scope in play when it is not the project's: a blob with
   * memory of its own writes to agent:<name>. Wins over currentProject for
   * the default; "project" still names the project.
   */
  currentScope?: () => string | undefined;
  /**
   * What the owner said to start the running turn, when the turn is theirs:
   * not a guest's, a schedule's, the harness's or another chat's. `cite`
   * logs those words as an event, once per turn, and gives its id.
   */
  ownerTurn?: () => { text: string; cite: () => Promise<number> } | undefined;
  /** How far the log has been read for memory, shared with the fixed extractor. */
  watermark?: { get: () => number; set: (lastEventId: number) => void };
  /** Where the dream job leaves what it could not settle. */
  review?: ReviewQueue;
  /**
   * Percent sure the job must be for its lean to be carried out rather than
   * raised. Read on every call, so the setting takes effect at once. Absent,
   * everything is raised.
   */
  decideAbove?: () => number;
  /** What the pages looked like when last written, so an owner's edit can be told apart and read back. */
  pages?: PageLog;
  /** Days without use before a claim counts as stale. */
  staleDays?: number;
  /** In a job's run, what it is handed: its lists give what is due and are kept whole. A chat has none, and is given everything. */
  look?: () => Look | undefined;
  /** Threads, for observations: the transcripts, the conversations, where notes go, and who is busy. */
  threads?: UpkeepThreads & { sessions: { fold: (id: string, part: ModelMessage[], summary: ModelMessage[]) => boolean } };
}

function str(input: Record<string, unknown>, key: string): string {
  const v = input[key];
  if (typeof v !== "string" || v === "") throw new Error(`missing arg: ${key}`);
  return v;
}

function stringList(input: Record<string, unknown>, key: string): string[] {
  const v = input[key];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** Keys are identifiers so a restatement updates instead of accumulating: the one normaliser every writer uses. */
function keyOf(raw: string): string {
  const key = normalizeKey(raw);
  if (!key) throw new Error("key must contain letters or numbers");
  return key;
}

const KINDS = ["fact", "preference"] as const;

function defineMemoryTools(deps: MemoryToolDeps, ctx: ModuleContext): void {
  const { facts, ownerId } = deps;
  const source = (): string => deps.currentSource?.() ?? "agent";
  /*
   * Event ids each conversation has been shown, by memory.unread or recall
   * with history. Evidence on a remember must come from here: a claim may
   * only cite what its writer actually read, which is what makes "where
   * did this come from" an answer rather than a guess.
   */
  const shown = new Map<string, Set<number>>();
  const show = (ids: number[]): void => {
    const set = shown.get(source()) ?? new Set<number>();
    for (const id of ids) set.add(id);
    shown.set(source(), set);
  };
  /*
   * What was handed over to act on: a job's within its run, a chat's within
   * the chat. The log is marked read, and a conversation folded, only as far
   * as that goes, whatever the caller asks: what was not handed over was not
   * read.
   */
  const byChat = new Map<string, Look>();
  const handed = (): Look => {
    const run = deps.look?.();
    if (run) return run;
    const chat = byChat.get(source()) ?? new Look({}, 0, false);
    byChat.set(source(), chat);
    return chat;
  };
  /** The current claims a page is a view of. */
  const claimsOf = (page: string): Fact[] => {
    const claims = facts.all(ownerId, [pageScope(page)]);
    return deps.pages?.wanted(page, claims) ?? claims;
  };

  /**
   * "global", "project" (this one), or a project slug; otherwise the scope in
   * play: a blob's own, the project the chat is in, or global.
   */
  const scopeOf = (raw: unknown): string => {
    const project = deps.currentProject?.();
    const here = deps.currentScope?.() ?? (project ? projectScope(project) : undefined);
    if (raw === "global") return GLOBAL_SCOPE;
    if (raw === "project") return project ? projectScope(project) : here ?? GLOBAL_SCOPE;
    if (typeof raw === "string" && raw.trim()) return projectScope(raw.trim());
    return here ?? GLOBAL_SCOPE;
  };

  /**
   * Who is calling, for the fence. Maintenance and the root (no project, no
   * blob, no guest's words), where the memory jobs run, reach every scope and
   * conversation; a project's or a blob's chat reaches its own scope, global
   * and its own project's conversations; a guest's work only its own scope.
   */
  const caller = (): { project?: string; here: string; guest: boolean; maintenance: boolean; everywhere: boolean } => {
    const reach = reachOf(ctx);
    const project = deps.currentProject?.() ?? reach.project;
    const scope = deps.currentScope?.();
    const maintenance = maintains({ ...reach, project });
    const root = !project && !scope && !reach.blob && !reach.guest;
    return {
      ...(project ? { project } : {}),
      here: scope ?? (project ? projectScope(project) : GLOBAL_SCOPE),
      guest: reach.guest !== undefined,
      maintenance,
      everywhere: maintenance || root,
    };
  };
  /** A scope this chat may change, or why not. */
  const fenced = (scope: string): string => {
    const who = caller();
    if (who.everywhere || scope === who.here || (scope === GLOBAL_SCOPE && !who.guest)) return scope;
    throw new Error(`${scope} is not this chat's to change: it changes ${who.guest ? who.here : `${who.here} and global`}. Hand the rest to that project's own chat with chats.handoff`);
  };
  /** A conversation this chat may read or rewrite: any at the root and in Maintenance, else only its own project's. */
  const reachesThread = (id: string, list: () => { id: string; projectSlug: string | null }[]): boolean => {
    const who = caller();
    if (who.everywhere) return true;
    return !who.guest && who.project !== undefined && list().some((c) => c.id === id && c.projectSlug === who.project);
  };
  /** The memory jobs' own reading of the whole log: the root's and Maintenance's, never a project's or a guest's. */
  const readsTheLog = (tool: string): void => {
    if (!caller().everywhere) throw new Error(`${tool} reads every conversation, which is the memory job's work at the root, not this chat's`);
  };

  ctx.registerTool(
    {
      name: "memory.remember",
      description:
        "Record something worth knowing later, for yourself and for every other conversation. Use it for durable things: decisions made, constraints, how the owner wants something done, where something lives. Not for what is already in this conversation, a one-off event once it is done, or a test. Re-using a key updates that entry rather than adding a second one; when a thing changes, update its key rather than writing a new key that says the old one is wrong.",
      inputSchema: {
        type: "object",
        properties: {
          key: {
            type: "string",
            description: "stable identifier, e.g. deploy_target or coffee_order",
          },
          value: { type: "string", description: "the thing to remember, self-contained, in a sentence or two (under 600 characters); detail belongs in a page or a file, not in a claim. Something the owner just told you about themselves goes in their words, with nothing added: then it counts as theirs" },
          kind: { type: "string", enum: [...KINDS] },
          tags: {
            type: "array",
            items: { type: "string" },
            description: "labels for grouping, e.g. [\"budget\"] or [\"infra\"]",
          },
          pinned: {
            type: "boolean",
            description:
              "put it in every conversation's context in its scope without needing a match. Reserve for the few things that always apply; never an event, a deadline or a detail a message can name when it needs it.",
          },
          scope: {
            type: "string",
            description:
              'where it is true: "global" for something about the owner everywhere; "project" (the default inside a project chat) or a project slug for something about that project only',
          },
          evidence: {
            type: "array",
            items: { type: "number" },
            description: "ids of the events this came from, as memory.unread or memory.recall with history gave them to you",
          },
        },
        required: ["key", "value"],
      },
    },
    async (input) => {
      const key = keyOf(str(input, "key"));
      const value = str(input, "value").trim();
      // A claim read as a report filled the owner's Inbox with walls of
      // text when two of them disagreed; the conclusion is the claim, the
      // rest has a page.
      if (value.length > CLAIM_MAX) {
        throw new Error(
          `a claim is a line, not a report (${value.length} characters, ${CLAIM_MAX} at most): keep the conclusion here and put the detail in a page with memory.page, or in the project's files`,
        );
      }
      const tags = stringList(input, "tags");
      /*
       * Written after reading outside text, a claim is that text's word, not
       * the owner's: kept as external, never pinned, citing nothing, so it
       * can neither pass for the owner by citing what they said nor stand
       * in every chat on a pin.
       */
      const tainted = turnTaint()?.tainted === true;
      if (tainted && input.pinned === true) throw new Error("this turn read text the owner did not write, so a claim from it cannot be pinned; remember it unpinned, or tell the owner");
      const evidence = tainted ? [] : Array.isArray(input.evidence) ? input.evidence.filter((x): x is number => typeof x === "number") : [];
      const seen = shown.get(source());
      const unseen = evidence.filter((id) => !seen?.has(id));
      if (unseen.length) {
        throw new Error(`evidence must be event ids you were shown by memory.unread or memory.recall; not shown: ${unseen.join(", ")}`);
      }
      /*
       * A claim in the owner's own words, said this turn, cites them. Told
       * "I'm vegetarian", the model wrote it down with no evidence, so the
       * owner's own preference counted as the agent's and never stood.
       * Only the message the owner typed is matched: never a tool result,
       * a page or a file, which is where an injection would come from.
       */
      const turn = tainted ? undefined : deps.ownerTurn?.();
      if (turn && deps.events && groundedIn(value, turn.text)) {
        const said = await turn.cite();
        if (!evidence.includes(said)) evidence.push(said);
      }
      const cited = evidence.map((id) => deps.events?.get(id)).filter((e): e is NonNullable<typeof e> => e !== undefined);
      // The owner's own words, cited, make an owner-trust claim; a caller's
      // words make an external one; anything else is the agent's belief.
      // The owner's word only where what they said holds the claim's own words: citing an event is not saying this.
      const cites = trustOf(cited);
      const trust = tainted ? "external" : cites === "owner" && !cited.some((e) => groundedIn(value, e.text)) ? "agent" : cites;
      const scope = fenced(scopeOf(input.scope));
      // Outside text's word never replaces the owner's or a clean claim of KOS's under the same key.
      const existing = tainted ? facts.get(ownerId, key, scope) : undefined;
      if (existing && existing.trust !== "external") throw new Error(`this turn read text the owner did not write, so it cannot replace ${scope}/${key}, which is the owner's or KOS's own; use another key, or tell the owner`);
      const written = facts.upsert(
        ownerId,
        {
          key,
          value,
          kind: input.kind === "preference" ? "preference" : "fact",
          scope,
          trust,
          ...(evidence.length ? { evidence } : {}),
          ...(tags.length ? { tags } : {}),
          ...(typeof input.pinned === "boolean" ? { pinned: input.pinned } : {}),
        },
        source(),
      );
      // Told why, the model can restate it; the check is the same on the retry.
      const unheard = turn && trust !== "owner" && written.kind === "preference";
      return JSON.stringify({
        remembered: key,
        scope: written.scope,
        trust,
        ...(written.supersedes ? { replaced: true } : {}),
        ...(unheard
          ? { hint: "kept as your belief, not the owner's: a preference is theirs, and stands in every chat, only when its telling words are ones they used this turn. If they said it, remember it again under this key in their words, adding nothing." }
          : {}),
      });
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.recall",
      description:
        "Look through what is known. Salient entries are already in your context; use this to go deeper, to check before assuming, or to list everything under a tag.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "omit to list by recency" },
          tags: { type: "array", items: { type: "string" } },
          limit: { type: "number" },
          history: { type: "boolean", description: "also search everything that was said, by words and meaning, with when and where" },
          page: { type: "string", description: "alone: all the current claims of this page (profile, or a project's slug), to write it from" },
          part: { type: "number", description: "with page: the part, as next gives it" },
        },
      },
    },
    async (input) => {
      if (typeof input.page === "string" && input.page.trim()) {
        const page = input.page.trim();
        const parts = inParts(
          claimsOf(page).map((f) => ({ key: f.key, value: f.value, ...(f.trust === "external" ? { trust: "external" } : {}) })),
          LOOK_CHARS - 300,
        );
        const at = typeof input.part === "number" ? Math.floor(input.part) : 1;
        if (at !== 1 && !parts[at - 1]) throw new Error(`${page} has ${parts.length} part${parts.length === 1 ? "" : "s"}`);
        const wanted = new Set(claimsOf(page).map((f) => f.key));
        const off = facts.all(ownerId, [pageScope(page)]).filter((f) => !wanted.has(f.key)).map((f) => f.key);
        return JSON.stringify({ page, claims: parts[at - 1] ?? [], ...(off.length ? { off: listed(off) } : {}), ...(at < parts.length ? { part: at, of: parts.length, next: at + 1 } : {}) });
      }
      const limit =
        typeof input.limit === "number" && input.limit > 0
          ? Math.min(100, Math.floor(input.limit))
          : 20;
      const tags = stringList(input, "tags");
      const query = typeof input.query === "string" ? input.query : "";
      // A query of several words is held to what per-turn recall is held to: one key hit, the phrase, or two words of a value.
      // One common word ("list") brought seventeen claims into a book search, two of them kept from outside text.
      const run = deps.look?.()?.sized === true;
      const all = facts.search(ownerId, query, run ? Infinity : limit, {
        ...(tags.length ? { tags } : {}),
        ...(tokenize(query).length > 1 ? { minScore: RECALL_MIN_SCORE } : {}),
      });
      const hits = all.slice(0, limit);
      const found = hits.map((f) => ({
        key: f.key,
        ...(run ? { scope: f.scope } : {}),
        value: f.value,
        kind: f.kind,
        tags: f.tags,
        pinned: f.pinned,
        source: f.source,
        ...(f.trust === "external" ? { trust: "external" } : {}),
      }));
      if (input.history === true && deps.events && query) {
        const [embedding] = deps.embedder ? await deps.embedder.embed([query], "query") : [undefined];
        const who = caller();
        // Outside the root and Maintenance, only what was said in this chat's own project.
        const hits = deps.events
          .search({ userId: ownerId, query, ...(embedding ? { embedding } : {}), k: who.everywhere ? limit : limit * 4, ...(who.project ? { projectSlug: who.project } : {}) })
          .filter((e) => who.everywhere || (!who.guest && who.project !== undefined && e.projectSlug === who.project))
          .slice(0, limit);
        show(hits.map((e) => e.id));
        const history = hits
          .map((e) => ({
            id: e.id,
            when: new Date(e.ts).toISOString(),
            who: e.role,
            ...(e.projectSlug ? { project: e.projectSlug } : {}),
            ...(e.conversationId ? { conversation: e.conversationId } : {}),
            ...(e.trust === "external" ? { trust: "external" } : {}),
            text: e.text.slice(0, 500),
          }));
        return JSON.stringify({ found, history });
      }
      /*
       * An empty array reads as "nothing is known", and the reply that
       * follows says so. Usually the words were wrong rather than the store
       * being empty, so a miss reports what there is to aim at instead: the
       * tags in use and how much is stored under them.
       */
      if (found.length === 0) {
        const known = facts.tags(ownerId);
        return JSON.stringify({
          found,
          searched: query || "(everything, by recency)",
          stored: facts.all(ownerId).length,
          tags: known,
          hint:
            "Nothing matched those words. Search again with a single plain noun, or list a tag.",
        });
      }
      // In a job's run, what is found is handed over whole too.
      if (run) {
        const whole = fit(found, LOOK_CHARS - 300).items;
        if (whole.length < all.length) return JSON.stringify({ found: whole, more: all.length - whole.length, hint: "Not all: search by a word of a key or by tag, or give page for all of a page's claims." });
      }
      return JSON.stringify(found);
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.tags",
      description:
        "List the tags in use, to see how knowledge is organised before adding to it.",
      inputSchema: { type: "object", properties: {} },
    },
    () => JSON.stringify(facts.tags(ownerId)),
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.forget",
      description:
        "Remove one entry by key, when it is wrong or no longer true, in this chat's own scope unless scope says \"global\". Correcting a wrong entry with memory.remember is usually better than forgetting it.",
      inputSchema: {
        type: "object",
        properties: { key: { type: "string" }, scope: { type: "string", description: '"global", "project" (this one) or a project slug; this chat\'s own scope by default' } },
        required: ["key"],
      },
    },
    async (input) => {
      const key = keyOf(str(input, "key"));
      const who = caller();
      // The root and Maintenance forget a key in every scope at once; anyone else, in a scope it may change.
      const scope = input.scope !== undefined ? fenced(scopeOf(input.scope)) : who.everywhere ? undefined : who.here;
      if (heldUpkeep()) onlyOutsideClaims(scope === undefined ? facts.all(ownerId).filter((f) => f.key === key) : [facts.get(ownerId, key, scope)], "forget");
      const gone = facts.delete(ownerId, key, scope);
      // Forgotten means gone: the words it was drawn from leave the log too,
      // or a search by meaning would hand it straight back.
      if (gone.evidence.length) deps.events?.redact(gone.evidence);
      return JSON.stringify({ key, removed: gone.removed, ...(gone.evidence.length ? { redactedEvents: gone.evidence.length } : {}) });
    },
    // One key at a time, no bulk delete, and the nightly git snapshot covers
    // undo. Making this risky would put an approval in front of routine
    // correction, which is how memory goes stale.
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.unread",
      description:
        "What has been said since memory was last read: new events with ids, and the claims already remembered that might relate. Read it, keep what matters with memory.remember and evidence, then memory.mark_read with the cursor.",
      inputSchema: {
        type: "object",
        properties: { chars: { type: "number", description: "how much to read at once, in characters (default 6000)" } },
      },
    },
    (input) => {
      if (!deps.events || !deps.watermark) throw new Error("memory.unread needs the events log");
      readsTheLog("memory.unread");
      const chars = typeof input.chars === "number" && input.chars > 500 ? Math.min(input.chars, LOOK_CHARS) : BATCH_CHARS;
      const fresh = deps.events.since(ownerId, deps.watermark.get(), 500);
      // All of it, but for one no answer could hold: that says how much of it is not here.
      const whole = (text: string): string => {
        const shown = clipped(text, EVENT_MAX);
        return shown.length < text.length ? `${shown}\n[${text.length - shown.length} more characters are not shown]` : text;
      };
      const told = (e: MemoryEvent): Record<string, unknown> => ({
        id: e.id,
        when: new Date(e.ts).toISOString(),
        who: e.role,
        ...(e.projectSlug ? { project: e.projectSlug } : {}),
        ...(e.trust === "external" ? { via: e.caller, trust: "external" } : {}),
        text: whole(e.text),
      });
      const room = LOOK_CHARS - 500;
      const batch = fit(takeBatch(fresh, chars), room, told).items;
      show(batch.map((e) => e.id));
      const events = batch.map(told);
      const related = fit(
        relatedClaims(facts, ownerId, batch).map((f) => ({ key: f.key, scope: f.scope, kind: f.kind, value: f.value })),
        Math.max(0, room - JSON.stringify(events).length),
      ).items;
      const look = handed();
      look.lastEvent = Math.max(look.lastEvent, batch.at(-1)?.id ?? 0);
      const unread = unreadKey(deps.events, ownerId, deps.watermark.get());
      if (unread) look.hand([unread]);
      return JSON.stringify({
        events,
        related,
        cursor: batch.length ? batch[batch.length - 1]!.id : deps.watermark.get(),
        remaining: Math.max(0, fresh.length - batch.length),
      });
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.mark_read",
      description: "Say memory has been read through a cursor from memory.unread, so the next read starts after it.",
      inputSchema: { type: "object", properties: { cursor: { type: "number" } }, required: ["cursor"] },
    },
    (input) => {
      if (!deps.watermark) throw new Error("memory.mark_read needs the events log");
      readsTheLog("memory.mark_read");
      const cursor = typeof input.cursor === "number" ? Math.floor(input.cursor) : NaN;
      if (!Number.isFinite(cursor)) throw new Error("cursor must be an event id from memory.unread");
      const current = deps.watermark.get();
      // Outside text in a batch could ask for a mark past everything, and nothing after would ever be read.
      const { lastEvent } = handed();
      if (cursor > current && cursor > lastEvent) throw new Error(lastEvent > current ? `memory.unread gave you events up to ${lastEvent}: mark no further than that` : "nothing was given to you to mark: call memory.unread first");
      if (cursor > current) deps.watermark.set(cursor);
      return JSON.stringify({ readThrough: Math.max(cursor, current) });
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  /**
   * A scope as memory.review gave it, or a bare project slug. Review lists
   * an agent's own claims as agent:<name>, which this read as a project
   * slug, so a pair it listed could never be merged or archived.
   */
  const scopeArg = (raw: unknown): string => {
    const scope = typeof raw === "string" ? raw.trim() : "";
    if (!scope || scope === GLOBAL_SCOPE) return GLOBAL_SCOPE;
    return QUALIFIED.test(scope) ? scope : projectScope(scope);
  };
  const brief = (f: { key: string; scope: string; kind: string; value: string; trust: string; createdAt: number; lastUsedAt: number | null; useCount: number }) => ({
    key: f.key, scope: f.scope, kind: f.kind, value: f.value, trust: f.trust,
    since: new Date(f.createdAt).toISOString().slice(0, 10),
    lastUsed: f.lastUsedAt ? new Date(f.lastUsedAt).toISOString().slice(0, 10) : null,
    used: f.useCount,
  });

  ctx.registerTool(
    {
      name: "memory.review",
      description:
        "What memory tidying has to look at: pairs of claims that may be one thing or may disagree, claims nobody has used for a long time, and the pages that exist. A scheduled run is given what is due, with pagesToWrite naming the pages that are missing or whose claims changed since they were written; when it says more, that many did not fit: decide on these, then call it with the part next gives. For the dream job; decide with memory.merge, memory.archive, memory.flag and memory.page.",
      inputSchema: { type: "object", properties: { part: { type: "number", description: "as next gives it, for what did not fit before" } } },
    },
    (input) => {
      const ws = requireServices(ctx).workspace;
      const pair = (p: { why: string; a: Fact; b: Fact }) => ({ why: p.why, a: brief(p.a), b: brief(p.b) });
      const rest = {
        pages: listPages(ws).map((p) => ({ name: p.name, updated: new Date(p.updatedAt).toISOString().slice(0, 10) })),
        projects: [...new Set(facts.all(ownerId).map((f) => f.scope).filter((s) => s.startsWith("project:")))],
        pending: deps.review?.pending().length ?? 0,
      };
      const { pairs, stale, edited, toWrite, more } = tidyList({ ownerId, facts, workspace: ws, pages: deps.pages, staleDays: deps.staleDays }, deps.look?.(), { pair, claim: brief }, LOOK_CHARS - JSON.stringify(rest).length - 300);
      return JSON.stringify({
        pairs: pairs.map(pair),
        stale: stale.map(brief),
        // The owner edited these since they were written: read them back first.
        editedPages: edited,
        ...(toWrite ? { pagesToWrite: toWrite } : {}),
        ...(more ? { more, next: (typeof input.part === "number" ? Math.floor(input.part) : 1) + 1 } : {}),
        ...rest,
      });
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.merge",
      description:
        "Two claims are one thing: keep one, fold the other into it. The dropped claim is closed, its evidence moves across, both are on the record. Keys are scope-qualified by the scope arguments.",
      inputSchema: {
        type: "object",
        properties: {
          keep: { type: "string" }, keepScope: { type: "string", description: "global, or a project slug" },
          drop: { type: "string" }, dropScope: { type: "string" },
          value: { type: "string", description: "optionally the better wording for the kept claim" },
        },
        required: ["keep", "drop"],
      },
    },
    (input) => {
      const keep = { key: keyOf(str(input, "keep")), scope: fenced(scopeArg(input.keepScope)) };
      const drop = { key: keyOf(str(input, "drop")), scope: fenced(scopeArg(input.dropScope)) };
      const held = heldUpkeep();
      if (held) onlyOutsideClaims([facts.get(ownerId, keep.key, keep.scope), facts.get(ownerId, drop.key, drop.scope)], "merge");
      const kept = facts.merge(ownerId, keep, drop, source());
      if (!kept) throw new Error("one of those claims is not current, or they are the same claim");
      if (typeof input.value === "string" && input.value.trim() && input.value.trim() !== kept.value) {
        facts.upsert(ownerId, { key: kept.key, value: input.value.trim(), kind: kept.kind, scope: kept.scope, ...(held ? { trust: "external" as const } : {}) }, source());
      }
      return JSON.stringify({ kept: `${keep.scope}/${keep.key}`, dropped: `${drop.scope}/${drop.key}` });
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.archive",
      description: "Put a stale claim away without forgetting it: out of recall, kept in history with the reason.",
      inputSchema: { type: "object", properties: { key: { type: "string" }, scope: { type: "string" }, reason: { type: "string" } }, required: ["key", "reason"] },
    },
    async (input) => {
      const key = keyOf(str(input, "key"));
      const scope = fenced(scopeArg(input.scope));
      if (heldUpkeep()) onlyOutsideClaims([facts.get(ownerId, key, scope)], "archive");
      const archived = facts.archive(ownerId, key, scope, source(), str(input, "reason"));
      if (!archived) throw new Error(`no current claim ${scope}/${key}`);
      return JSON.stringify({ archived: `${scope}/${key}` });
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.flag",
      description:
        "A memory question with what you would do about it: a contradiction you cannot settle from the values alone, or a project claim that should become global. " +
        "Say which claims, why in one line, what you lean to, and how sure you are. KOS carries out a lean it is sure enough of, and any lean to leave things as they are, " +
        "and raises the rest to the owner, so be honest: a guess is 0.5, a strong hunch 0.7, and 0.9 means you would bet on it.",
      inputSchema: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["contradiction", "promotion", "other"] },
          keys: { type: "array", items: { type: "string" }, description: "scope-qualified keys, e.g. global/city, project:pantry/city" },
          note: { type: "string" },
          lean: { type: "string", description: '"keep <one of keys>" for the claim to keep, "both" to leave them all, "promote" to make the project claim global, "dismiss" to leave it to the project' },
          sure: { type: "number", description: "0 to 1: how sure you are the lean is right" },
        },
        required: ["kind", "keys", "note", "lean", "sure"],
      },
    },
    (input) => {
      if (!deps.review) throw new Error("no review queue");
      const kind = input.kind === "contradiction" || input.kind === "promotion" ? input.kind : "other";
      const keys = stringList(input, "keys");
      if (keys.length === 0) throw new Error("keys is required");
      const lean = str(input, "lean").trim();
      const resolution = parseLean(lean, keys);
      if (!resolution) throw new Error(`lean must be "keep <one of ${keys.join(", ")}>", "both", "promote" or "dismiss"`);
      const sure = typeof input.sure === "number" && Number.isFinite(input.sure) ? Math.min(1, Math.max(0, input.sure)) : undefined;
      if (sure === undefined) throw new Error("sure must be a number from 0 to 1");
      const item = deps.review.add(kind, keys, str(input, "note"), { lean, sure });
      // Sure enough, and the lean is carried out here and now, on the
      // record as KOS's doing with how sure it was; the owner reads it
      // under Memory rather than deciding it in the Inbox.
      const threshold = deps.decideAbove?.();
      // A lean to leave things as they are changes nothing, so nobody needs
      // to decide it: closed as KOS's, however unsure. The owner was being
      // asked to adjudicate contradictions KOS itself would have left alone.
      const leaves = resolution.action === "both" || resolution.action === "dismiss";
      // A held upkeep run changes nothing on its own say: its sure leans wait for the owner under Memory, not in the Inbox.
      if (leaves || (!heldUpkeep() && threshold !== undefined && sure * 100 >= threshold)) {
        const report = applyResolution(facts, deps.review, ownerId, item.id, resolution, { by: "KOS", source: source(), sure });
        if (report) return JSON.stringify({ decided: item.id, kind: item.kind, keys: item.keys, lean, archived: report.archived, promoted: report.promoted });
      }
      return JSON.stringify({ flagged: item.id, kind: item.kind, keys: item.keys, lean, sure, raised: "for the owner" });
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.page",
      description: "Write a page the owner can read: memory/<name>.md, rendered from current claims. profile for the owner everywhere, a project slug for that project. Read all its claims first with memory.recall's page, and an existing page with memory.pages: each claim is a line \"- key: value\", and what the page says that is no claim stays, word for word. The answer names what came off it, the claims still missing from it and those gone whose line is still there.",
      inputSchema: {
        type: "object",
        properties: { name: { type: "string" }, markdown: { type: "string" }, off: { type: "array", items: { type: "string" }, description: "only what the owner asked in this chat to have off the page: the claims' keys, or a line that is no claim word for word" } },
        required: ["name", "markdown"],
      },
    },
    (input) => {
      if (heldUpkeep()) throw new Error(PAGES_WAIT);
      const ws = requireServices(ctx).workspace;
      // Empty is a page with nothing left to say.
      const markdown = input.markdown === "" ? "" : str(input, "markdown");
      const name = str(input, "name");
      const now = readPage(ws, name);
      const claims = claimsOf(name);
      const notOurs = deps.pages?.notOurs(ws, name) ?? [];
      const off = stringList(input, "off");
      if (off.length && !(isOwnerTurn() && scheduledJob() === undefined)) throw new Error("only the owner, asking in a chat, has something taken off a page");
      const gaps = pageGaps(claims, now ?? "", markdown, notOurs);
      const named = (item: string): boolean => off.includes(item);
      const dropped = gaps.dropped.filter((key) => !named(key));
      const lines = gaps.lines.filter((line) => !named(line));
      // A page is never made smaller than it was by a writer that was not given all of it.
      if (now !== undefined && deps.pages?.edited(ws).includes(name)) throw new Error(`${name} was edited since it was written: read it back with memory.import_page first`);
      if (dropped.length) throw new Error(`not written: these are on the page and still stand, so each keeps its line: ${listed(dropped)}`);
      if (lines.length) throw new Error(`not written: these lines of the page are no claim's, so they stay as they are:\n${listed(lines, "\n")}`);
      const all = facts.all(ownerId, [pageScope(name)]);
      if (markdown.trim() === "" && !off.length && saysMore(now ?? "", deps.pages?.saidOn(name, now ?? "", all, pastOn(facts, ownerId, name, now ?? "")) ?? [])) throw new Error(`not written: ${name} says more than its claims; take only the lines of the gone ones off`);
      const taken = gaps.missing.filter(named);
      const gone = [...taken, ...gaps.lines];
      const missing = gaps.missing.filter((key) => !named(key));
      const page = writePage(ws, name, markdown);
      const stale = (deps.pages?.wrote(name, markdown, all, pastOn(facts, ownerId, name, markdown), taken, notOurs.filter((line) => !gaps.lines.includes(line))) ?? []).filter((key) => !missing.includes(key));
      return JSON.stringify({ wrote: page.path, bytes: page.bytes, ...(gone.length ? { off: gone } : {}), ...(missing.length ? { missing: listed(missing), note: "each needs its line \"- key: value\", the value as it stands; the page is not up to date until then" } : {}), ...(stale.length ? { gone: listed(stale), take: "no claim says these lines any more: write the page without them" } : {}) });
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.import_page",
      description:
        "Read an edited page back into memory: each line of the form \"- key: value\" becomes a claim in the page's scope (profile is global, any other name is that project), as KOS's belief: a page is a file any chat can write, so its lines are never taken as the owner's word. Call it for every page memory.review lists as edited, before tidying.",
      inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    },
    (input) => {
      if (!deps.pages) throw new Error("no page log");
      if (heldUpkeep()) throw new Error(PAGES_WAIT);
      const ws = requireServices(ctx).workspace;
      const name = str(input, "name");
      fenced(pageScope(name));
      return JSON.stringify(importPage(ws, facts, deps.pages, ownerId, name, "agent"));
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.pages",
      description: "The pages memory has written, or one page's text when a name is given.",
      inputSchema: { type: "object", properties: { name: { type: "string" } } },
    },
    (input) => {
      const ws = requireServices(ctx).workspace;
      if (typeof input.name === "string" && input.name.trim()) {
        const text = readPage(ws, input.name.trim());
        return text ?? JSON.stringify({ name: input.name, exists: false });
      }
      return JSON.stringify(listPages(ws).map((p) => ({ name: p.name, path: p.path, updated: new Date(p.updatedAt).toISOString() })));
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);
  const turnText = (m: ModelMessage): string =>
    m.content
      .map((b) =>
        b.type === "text"
          ? b.guestContext || b.quote || b.ownerOnly
            ? ""
            : b.text
          : b.type === "tool_use"
            ? `[called ${b.name} ${clip(JSON.stringify(b.input), 200)}]`
            : b.type === "tool_result"
              ? // The owner's words heard with a result are theirs, whole after the cut: what they corrected is worth observing.
                [`[result${b.isError ? " (error)" : ""}: ${clip(heardWith(b).content, 300)}]`, ...ownerLines(b)].join("\n")
              : "",
      )
      .filter(Boolean)
      .join("\n");

  /** A conversation's older exchanges, the ones that stay, and the parts the older are handed over in. */
  const older = (id: string): { covered: ModelMessage[][]; kept: ModelMessage[][]; parts: ThreadPart[] } => {
    const exchanges = toExchanges(deps.threads!.sessions.get(id));
    const covered = exchanges.slice(0, Math.max(0, exchanges.length - KEEP_EXCHANGES));
    // Another chat's answer is quoted as that chat's, so a note standing in for it keeps it apart from KOS's own words.
    const told = (m: ModelMessage) => (isAnswer(m) ? { who: "another chat", text: quoteAnswer(turnText(m)) } : { who: m.role === "user" ? "owner" : "kos", text: turnText(m) });
    return { covered, kept: exchanges.slice(covered.length), parts: threadParts(covered.map((x) => x.map(told).filter((turn) => turn.text))) };
  };

  ctx.registerTool(
    {
      name: "memory.threads",
      description:
        "Conversations whose transcript has grown past the budget and are not busy right now: candidates for an observation. For the observe job.",
      // No knobs: a reader that could pass a number could talk itself out of the work.
      inputSchema: { type: "object", properties: {} },
    },
    () => {
      const t = deps.threads;
      if (!t) throw new Error("memory.threads needs the conversations");
      const who = caller();
      return JSON.stringify(threadsToNote(t, ownerId, (project) => who.everywhere || (!who.guest && project === (who.project ?? null)), deps.look?.()));
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.thread",
      description: "The older part of a conversation, the exchanges an observation would stand in for; the most recent few are left out because they stay. A long one comes in parts: when it says next, call it for each next part before memory.observe, which stands in only for what you were given.",
      inputSchema: { type: "object", properties: { id: { type: "string" }, part: { type: "number", description: "the part, as next gives it" } }, required: ["id"] },
    },
    (input) => {
      const t = deps.threads;
      if (!t) throw new Error("memory.thread needs the conversations");
      const id = str(input, "id");
      if (!reachesThread(id, () => t.conversations.list(ownerId))) throw new Error(`${id} is not a conversation of this chat's project`);
      const { covered, kept, parts } = older(id);
      const look = handed();
      const given = look.parts.get(id) ?? new Set<string>();
      look.parts.set(id, given);
      // The one asked for, else the first not given yet; all given, from the start again.
      const at = typeof input.part === "number" ? Math.floor(input.part) : Math.max(0, parts.findIndex((p) => !given.has(p.key))) + 1;
      const part = parts[at - 1];
      if (!part) throw new Error(`${id} has ${parts.length} part${parts.length === 1 ? "" : "s"}`);
      given.add(part.key);
      return JSON.stringify({
        id,
        covering: covered.length,
        keeping: kept.length,
        ...(parts.length > 1 ? { part: at, of: parts.length, ...(at < parts.length ? { next: at + 1 } : {}) } : {}),
        turns: part.turns,
      });
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.observe",
      description:
        "Stand a dated note in for the older part of a conversation. The recent exchanges stay; the covered events are shadowed in the log, not deleted.",
      inputSchema: { type: "object", properties: { id: { type: "string" }, note: { type: "string" } }, required: ["id", "note"] },
    },
    (input) => {
      const t = deps.threads;
      if (!t) throw new Error("memory.observe needs the conversations");
      const id = str(input, "id");
      if (!reachesThread(id, () => t.conversations.list(ownerId))) throw new Error(`${id} is not a conversation of this chat's project`);
      // Rewritten mid-turn, a transcript would lose what the turn is adding to it.
      if (t.busy().includes(id)) throw new Error(`${id} is busy: observe it when its turn has ended`);
      const note = str(input, "note");
      const { covered: all, kept: recent, parts } = older(id);
      if (all.length === 0) throw new Error("nothing to cover: the conversation is short enough as it is");
      const look = handed();
      const read = readThrough(parts, look.parts.get(id));
      if (read === 0) throw new Error(`the older part of ${id} was not given to you, or not a whole exchange of it: read it with memory.thread first`);
      const covered = all.slice(0, read);
      // Noted again alone, a note only grows, and the chat is long as it was.
      if (onlyNoted(covered)) throw new Error(read < all.length ? "what you were given is only the note already standing: read the next part first" : "nothing to cover but the note already standing");
      const kept = [...all.slice(read), ...recent].flat();
      const when = new Date().toISOString().slice(0, 10);
      const earlier = t.observations.list(id);
      const stood = earlier.map((o) => `${new Date(o.createdAt).toISOString().slice(0, 10)}: ${o.text}`).concat(`${when}: ${note}`).join("\n\n");
      // What it covers stays above a line for the owner, as after /compact.
      t.sessions.fold(id, covered.flat(), [{ role: "user", content: [{ type: "text", text: `${COMPACTED_PREFIX}\n\n${stood}` }] }]);
      look.parts.delete(id);
      const observation = t.observations.add(id, note, covered.flat().length);
      // The log keeps the words; they leave the model's context, not the record.
      if (deps.events) {
        const recent = deps.events.recent(id, 2000);
        const keepEvents = kept.length;
        const toShadow = recent.slice(0, Math.max(0, recent.length - keepEvents)).filter((e) => !e.shadowed).map((e) => e.id);
        deps.events.shadow(toShadow);
      }
      return JSON.stringify({ observed: id, seq: observation.seq, covered: observation.covered, kept: kept.length, ...(read < all.length ? { left: all.length - read } : {}) });
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );

  ctx.registerTool(
    {
      name: "memory.trace",
      description:
        "Where a belief came from: the current claim under a key, what it replaced and when, who wrote each, and the moments in the log it was drawn from. Use it before contradicting the owner about something remembered.",
      inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] },
    },
    async (input) => {
      const key = keyOf(str(input, "key"));
      const claim = facts.get(ownerId, key);
      if (!claim) return JSON.stringify({ key, known: false, history: facts.history(ownerId, key).length });
      const trace = facts.trace(claim.id)!;
      const evidence = trace.evidence
        .map((id) => deps.events?.get(id))
        .filter((e): e is NonNullable<typeof e> => e !== undefined)
        .map((e) => ({ when: new Date(e.ts).toISOString(), who: e.role, ...(e.projectSlug ? { project: e.projectSlug } : {}), text: e.text.slice(0, 300) }));
      return JSON.stringify({
        key,
        value: claim.value,
        scope: claim.scope,
        trust: claim.trust,
        source: claim.source,
        since: new Date(claim.createdAt).toISOString(),
        before: trace.before.map((b) => ({ value: b.value, from: new Date(b.createdAt).toISOString(), until: b.supersededAt ? new Date(b.supersededAt).toISOString() : null, source: b.source })),
        evidence,
      });
    },
    { floor: "safe" },
    { tags: ["memory"] },
  );
}

/**
 * Whether the current call is an upkeep run (kos.memory, kos.dream) that
 * has read outside text. Nobody is there to ask, so instead of asking it
 * is held: it changes only claims already kept as outside text's, never
 * the owner's or a clean claim of KOS's, and what it writes stays external.
 */
function heldUpkeep(): boolean {
  return isUpkeepRun() && turnTaint()?.tainted === true;
}

/** Why a held upkeep run leaves pages alone: a page the owner reads, or one read back into claims of every trust. */
const PAGES_WAIT = "this run read text the owner did not write, so pages wait for a run that read nothing from outside; carry on with the rest";

/** Refused, not asked: a held upkeep run reaching a claim that is not outside text's. */
function onlyOutsideClaims(claims: readonly ({ key: string; scope: string; trust: string } | undefined)[], verb: string): void {
  const kept = claims.filter((c): c is { key: string; scope: string; trust: string } => c !== undefined && c.trust !== "external");
  if (kept.length) {
    throw new Error(`this run read text the owner did not write, so it may ${verb} only claims kept from outside text; ${kept.map((c) => `${c.scope}/${c.key}`).join(", ")} ${kept.length === 1 ? "is" : "are"} the owner's or KOS's own. Leave ${kept.length === 1 ? "it" : "them"} for a run that read nothing from outside, or flag it.`);
  }
}

export function createMemoryModule(deps: MemoryToolDeps): KosModule {
  return {
    manifest: {
      name: "memory",
      version: "1.0.0",
      provides: MEMORY_TOOLS.map((name) => ({
        kind: "tool" as const,
        name,
        version: "1.0.0",
      })),
      riskTier: "safe",
    },
    activate(ctx) {
      requireServices(ctx);
      defineMemoryTools(deps, ctx);
    },
  };
}
