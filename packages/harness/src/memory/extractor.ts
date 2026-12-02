import type { Inference } from "../agent/loop.js";
import { textOf } from "../models/types.js";
import type { EventLog, HeldEvent, MemoryEvent } from "./events.js";
import { GLOBAL_SCOPE, projectScope, type Fact, type FactsStore } from "./facts.js";
import type { FactKind } from "./salience.js";

/**
 * The extractor: a cheap model reads what was said and proposes claims.
 *
 * The heuristics catch "my X is". Everything else that is worth keeping,
 * a decision, a preference stated sideways, a correction of something
 * remembered, needs a reader. This is it: in the background, a batch of
 * new events at a time, with the claims that might be related alongside
 * so it can say "supersede" rather than "add" a near-duplicate.
 *
 * It is not trusted. A proposal must cite the events it came from, the
 * cited events must be in the batch it was shown, and its scope and trust
 * are computed from those events, not taken from the model. What it did
 * is in the revisions and the run log, and the owner's forget still wins.
 */

export const EXTRACTOR_KEY = "memory.extractor";
export const BATCH_CHARS = 6000;
const MIN_CONFIDENCE = 0.5;
const MAX_OPS = 12;
const MAX_VALUE = 300;

export interface ExtractorState {
  /** The last event id the extractor has read. */
  lastEventId: number;
  /** The one event no reply could be read for, how many runs have tried it, and when the last did. */
  stuck?: { id: number; tries: number; at: number };
}

/** Runs on one unreadable event before it is passed over: past this, one bad event would stop memory for good. */
export const STUCK_TRIES = 3;
/** How long the trigger waits after the first failed try on a stuck event; doubled for each one after. */
const STUCK_WAIT_MS = 10 * 60_000;

export interface ExtractorDeps {
  ownerId: string;
  events: EventLog;
  facts: FactsStore;
  inference: Inference;
  settings: { get: <T>(key: string) => T | undefined; set: (key: string, value: unknown) => unknown };
  batchChars?: number;
  now?: () => number;
  /** Told of events passed over unread after STUCK_TRIES runs, so the owner hears of it. */
  onSkipped?: (ids: number[]) => void;
}

export interface ExtractionReport {
  batches: number;
  events: number;
  proposed: number;
  added: number;
  superseded: number;
  rejected: number;
  /** Events passed over unread: no reply on them could be read in STUCK_TRIES runs. */
  skipped: number[];
  claims: Fact[];
}

export interface Proposal {
  op: "add" | "supersede" | "noop";
  key: string;
  value: string;
  kind: FactKind;
  scope: "global" | "project";
  evidence: number[];
  confidence: number;
}

const SYSTEM = [
  "You maintain an assistant's long-term memory about its owner. You are shown new conversation",
  "events, each with an id, and the claims already remembered that might relate. Propose what",
  "to remember so it stays useful months from now.",
  "",
  "Keep: identities, relationships, preferences, decisions, constraints, recurring arrangements,",
  "tools and services used, facts about the owner's projects. Drop: questions, one-off requests,",
  "small talk, transient state, anything the assistant guessed rather than the owner said, a",
  "one-off event once it is done (an email sent, a booking made), test messages, and how the",
  "assistant's own tools or jobs behaved: that is the assistant's working note, not the owner.",
  "",
  "Each proposal must cite the event ids it is drawn from, and only ids you were shown. When the",
  'new information is about something a shown claim already covers, use "supersede" with that',
  "claim's exact key, even if you would have named it differently: one thing, one key, so a",
  'change replaces rather than duplicates. Use "add" only for something no shown claim covers,',
  'with a short generic snake_case key (city, employer, timezone, sister, coffee_order). Use "noop"',
  'to say a shown claim is still right. Scope is "project" when the thing is about the project',
  'the events belong to, "global" when it is about the owner anywhere.',
  "",
  'Reply with JSON only: {"ops":[{"op":"add"|"supersede"|"noop","key":"snake_case","value":"self-contained",',
  '"kind":"fact"|"preference","scope":"global"|"project","evidence":[ids],"confidence":0-1}]}',
  'Return {"ops":[]} when nothing is worth keeping. Prefer nothing over a guess. Never store',
  "secrets, passwords, card numbers or API keys, and never restate a claim already shown unchanged.",
].join("\n");

function normalizeKey(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const key = raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  return key || undefined;
}

/** A reply in prose that there is nothing to keep: "No new facts.", "Nothing worth remembering." */
const NOTHING_TO_KEEP = /\b(no (new )?(facts?|claims?|memor(y|ies)|information)|nothing (new|worth|to (keep|remember|add|store)))\b/i;

/** What the model said, read strictly. Anything malformed is simply not a proposal. */
export function parseProposals(text: string): Proposal[] {
  return readProposals(text) ?? [];
}

/**
 * The proposals in a reply, or undefined when there is a reply but no
 * reading it: no JSON, broken JSON, or no list of ops. An empty reply says
 * nothing is worth keeping. A malformed op in a readable list is dropped.
 */
function readProposals(text: string): Proposal[] | undefined {
  if (!text.trim() || (!text.includes("{") && NOTHING_TO_KEEP.test(text))) return [];
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
  const ops = (parsed as { ops?: unknown } | null)?.ops;
  if (!Array.isArray(ops)) return undefined;
  const out: Proposal[] = [];
  for (const entry of ops) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const op = e["op"] === "supersede" ? "supersede" : e["op"] === "noop" ? "noop" : e["op"] === "add" ? "add" : undefined;
    const key = normalizeKey(e["key"]);
    if (!op || !key) continue;
    const value = typeof e["value"] === "string" ? e["value"].trim().slice(0, MAX_VALUE) : "";
    const evidence = Array.isArray(e["evidence"]) ? e["evidence"].filter((x): x is number => typeof x === "number" && Number.isInteger(x)) : [];
    const confidence = typeof e["confidence"] === "number" && Number.isFinite(e["confidence"]) ? Math.min(1, Math.max(0, e["confidence"])) : 0.7;
    out.push({
      op,
      key,
      value,
      kind: e["kind"] === "preference" ? "preference" : "fact",
      scope: e["scope"] === "project" ? "project" : "global",
      evidence,
      confidence,
    });
    if (out.length >= MAX_OPS) break;
  }
  return out;
}

/** A shown claim whose key is the proposal's key with words taken away, if there is one. */
export function sameThing(proposed: string, shown: Fact[]): string | undefined {
  const mine = new Set(proposed.split("_").filter(Boolean));
  for (const f of shown) {
    const theirs = f.key.split("_").filter(Boolean);
    if (theirs.length && theirs.every((t) => mine.has(t))) return f.key;
  }
  return undefined;
}

/**
 * The claims a batch might be talking about: current, in its scopes,
 * sharing any word with it. Shown to the reader so it supersedes instead
 * of inventing a second key; a loose match costs a few tokens, a missed
 * one costs a duplicate, so the floor here is lower than for a turn.
 */
export function relatedClaims(facts: FactsStore, ownerId: string, batch: MemoryEvent[]): Fact[] {
  const projects = [...new Set(batch.map((e) => e.projectSlug).filter((p): p is string => p !== null))];
  const scopes = [GLOBAL_SCOPE, ...projects.map(projectScope)];
  const text = batch.map((e) => e.text).join("\n");
  return facts.search(ownerId, text, 40, { scopes, minScore: 1 });
}

/** A batch of unread events, as many as fit the budget, never none when there is one. */
export function takeBatch<E extends MemoryEvent>(fresh: E[], batchChars: number): E[] {
  const batch: E[] = [];
  let chars = 0;
  for (const e of fresh) {
    if (batch.length > 0 && chars + e.text.length > batchChars) break;
    batch.push(e);
    chars += e.text.length;
  }
  return batch;
}

/**
 * What a claim drawn from these events may be trusted as: the owner's own
 * word only when every cited event is the owner's; the outside world's if
 * any came through a caller; the agent's otherwise.
 */
export function trustOf(cited: MemoryEvent[]): "owner" | "agent" | "external" {
  if (cited.some((e) => e.trust === "external")) return "external";
  return cited.length > 0 && cited.every((e) => e.role === "owner") ? "owner" : "agent";
}

/** An event's line before its text, about: `[#1234] (owner, project slug, 2026-11-05): `. */
const DESCRIBE_HEAD = 48;
const DESCRIBE_MAX = 1500;

/** Characters of a read's prompt for events of these lengths, before related claims: what a dry run counts. */
export function promptChars(lengths: number[]): number {
  return SYSTEM.length + lengths.reduce((n, len) => n + DESCRIBE_HEAD + Math.min(len, DESCRIBE_MAX), 0);
}

/**
 * Whether a claim read late, from events said at `at`, may be written over
 * what memory holds under its key and scope: not when anything happened
 * there since (a write, an archive, a merge, a forget), which is newer
 * news; not over a pin (the owner chose it) or the owner's own word with
 * anyone else's; and, when an event's time was only placed, not over
 * anything that key ever held, since the order is not known.
 */
export function lateMayWrite(
  held: { before: Fact | undefined; lastChange: number | undefined },
  claim: { trust: Fact["trust"]; at: number; estimated: boolean },
): boolean {
  const { before, lastChange } = held;
  if (lastChange !== undefined && (claim.estimated || lastChange > claim.at)) return false;
  if (before?.pinned) return false;
  return !(before?.trust === "owner" && claim.trust !== "owner");
}

function describe(e: MemoryEvent): string {
  const when = new Date(e.ts).toISOString().slice(0, 10);
  const where = e.projectSlug ? `, project ${e.projectSlug}` : "";
  const via = e.trust === "external" ? `, via ${e.caller}` : "";
  return `[#${e.id}] (${e.role}${where}${via}, ${when}): ${e.text.slice(0, DESCRIBE_MAX)}`;
}

export class MemoryExtractor {
  private running = false;

  constructor(private readonly deps: ExtractorDeps) {}

  state(): ExtractorState {
    const raw = this.deps.settings.get<Partial<ExtractorState>>(EXTRACTOR_KEY);
    const lastEventId = typeof raw?.lastEventId === "number" ? raw.lastEventId : 0;
    const stuck = raw?.stuck;
    // A stuck event the watermark has since passed (the memory job read it) is stuck no more.
    const valid = stuck && typeof stuck.id === "number" && typeof stuck.tries === "number" && typeof stuck.at === "number" && stuck.id > lastEventId;
    return { lastEventId, ...(valid ? { stuck: { id: stuck.id, tries: stuck.tries, at: stuck.at } } : {}) };
  }

  /** Stuck on an event and not yet due to try it again: the trigger leaves it alone meanwhile. */
  waiting(): boolean {
    const stuck = this.state().stuck;
    return stuck !== undefined && this.now() < stuck.at + STUCK_WAIT_MS * 2 ** (stuck.tries - 1);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private save(state: ExtractorState): void {
    this.deps.settings.set(EXTRACTOR_KEY, state);
  }

  /** What has been said since the extractor last read: how many events, how much text. */
  pending(): { count: number; chars: number } {
    const events = this.deps.events.since(this.deps.ownerId, this.state().lastEventId, 2000);
    return { count: events.length, chars: events.reduce((n, e) => n + e.text.length, 0) };
  }

  get busy(): boolean {
    return this.running;
  }

  /** Read what is new, a batch at a time, and apply what survives the checks. */
  async run(options: { maxBatches?: number } = {}): Promise<ExtractionReport> {
    if (this.running) throw new Error("the extractor is already running");
    this.running = true;
    const report: ExtractionReport = { batches: 0, events: 0, proposed: 0, added: 0, superseded: 0, rejected: 0, skipped: [], claims: [] };
    try {
      const batchChars = this.deps.batchChars ?? BATCH_CHARS;
      const maxBatches = options.maxBatches ?? 20;
      try {
        while (report.batches < maxBatches) {
          const batch = this.nextBatch(batchChars);
          if (batch.length === 0) break;
          await this.read(batch, report);
        }
      } finally {
        if (report.skipped.length) this.deps.onSkipped?.(report.skipped);
      }
      return report;
    } finally {
      this.running = false;
    }
  }

  private nextBatch(batchChars: number): MemoryEvent[] {
    return takeBatch(this.deps.events.since(this.deps.ownerId, this.state().lastEventId, 200), batchChars);
  }

  private related(batch: MemoryEvent[]): Fact[] {
    return relatedClaims(this.deps.facts, this.deps.ownerId, batch);
  }

  /**
   * Read a batch, and move the watermark past it only once it is read. A
   * reply cut off at its token limit, or one with no reading it, is never
   * taken as "nothing to keep": the batch is read again in halves, down to
   * one event, and one that still cannot be read ends the run where it is,
   * to be read again on the next. After STUCK_TRIES runs on the same one it
   * is passed over and told, so one bad event does not stop memory for good.
   */
  private async read(batch: MemoryEvent[], report: ExtractionReport): Promise<void> {
    const last = batch[batch.length - 1]!.id;
    if (await this.extract(batch, report)) {
      report.batches++;
      report.events += batch.length;
      this.save({ lastEventId: last });
      return;
    }
    if (batch.length === 1) {
      const before = this.state().stuck;
      const tries = before?.id === last ? before.tries + 1 : 1;
      if (tries >= STUCK_TRIES) {
        report.skipped.push(last);
        this.save({ lastEventId: last });
        return;
      }
      this.save({ lastEventId: this.state().lastEventId, stuck: { id: last, tries, at: this.now() } });
      throw new Error(`the memory reader's answer was cut off or unreadable, so it reads those messages (up to #${last}) again next time`);
    }
    const half = Math.ceil(batch.length / 2);
    await this.read(batch.slice(0, half), report);
    await this.read(batch.slice(half), report);
  }

  /**
   * Read what is held for a reader of its own (`EventLog.hold`), a batch at
   * a time, marking each batch read once it is. Read late: a claim is dated
   * by the newest event it cites, and never replaces a claim the owner
   * pinned, one that is the owner's own word when this is not, or one
   * changed since those events were said. An error (the model, or a batch
   * no reply can be read for down to one event) ends the run, said in the
   * report, with what it had read kept and the rest still held.
   */
  async readHeld(reader: string, options: { maxBatches?: number } = {}): Promise<ExtractionReport & { error?: string }> {
    const report: ExtractionReport & { error?: string } = { batches: 0, events: 0, proposed: 0, added: 0, superseded: 0, rejected: 0, skipped: [], claims: [] };
    if (this.running) return { ...report, error: "the extractor is already running" };
    this.running = true;
    try {
      const batchChars = this.deps.batchChars ?? BATCH_CHARS;
      const maxBatches = options.maxBatches ?? 20;
      while (report.batches < maxBatches) {
        const batch = takeBatch(this.deps.events.held(this.deps.ownerId, reader, 200), batchChars);
        if (batch.length === 0) break;
        await this.readLate(batch, report);
      }
    } catch (err) {
      report.error = err instanceof Error ? err.message : String(err);
    } finally {
      this.running = false;
    }
    return report;
  }

  /**
   * As `read`, for held events: a batch no reply can be read for is read
   * again in halves, and one event that still cannot be ends the run, to be
   * tried again; after STUCK_TRIES runs on it, it is marked read, passed
   * over and reported, so one bad event does not hold the rest for good.
   */
  private async readLate(batch: HeldEvent[], report: ExtractionReport): Promise<void> {
    if (await this.extract(batch, report, new Set(batch.filter((e) => e.estimated).map((e) => e.id)))) {
      report.batches++;
      report.events += batch.length;
      this.deps.events.markRead(batch.map((e) => e.id));
      return;
    }
    if (batch.length === 1) {
      const id = batch[0]!.id;
      if (this.deps.events.heldTried(id) >= STUCK_TRIES) {
        this.deps.events.markRead([id]);
        report.skipped.push(id);
        return;
      }
      throw new Error(`the memory reader's answer on #${id} was cut off or unreadable; it is read again next time`);
    }
    const half = Math.ceil(batch.length / 2);
    await this.readLate(batch.slice(0, half), report);
    await this.readLate(batch.slice(half), report);
  }

  /** Propose and apply what a batch holds; false, with nothing applied, when the reply was cut off or could not be read. */
  /** `late`: the events were logged after the fact, these of them at placed times (see `lateMayWrite`). */
  private async extract(batch: MemoryEvent[], report: ExtractionReport, late?: Set<number>): Promise<boolean> {
    const related = this.related(batch);
    const shown = related.length
      ? ["Claims already remembered that may relate:", ...related.map((f) => `- ${f.key} (${f.scope}, ${f.kind}): ${f.value}`), ""]
      : [];
    const response = await this.deps.inference.generate("cheap", {
      system: SYSTEM,
      messages: [{ role: "user", content: [{ type: "text", text: [...shown, "New events:", ...batch.map(describe)].join("\n") }] }],
      maxTokens: 1200,
    });
    const proposals = response.stopReason === "max_tokens" ? undefined : readProposals(textOf(response.content));
    if (!proposals) return false;
    report.proposed += proposals.length;
    const ids = new Map(batch.map((e) => [e.id, e]));
    const relatedKeys = new Map(related.map((f) => [`${f.scope}:${f.key}`, f]));
    for (const p of proposals) {
      if (p.op === "noop") continue;
      // Evidence is the whole contract: cited, from this batch, and enough of it.
      const cited = p.evidence.map((id) => ids.get(id)).filter((e): e is MemoryEvent => e !== undefined);
      if (cited.length === 0 || cited.length !== p.evidence.length || !p.value || p.confidence < MIN_CONFIDENCE) {
        report.rejected++;
        continue;
      }
      // Scope and trust come from the evidence, not the model's say-so.
      const project = cited[0]!.projectSlug;
      const scope = p.scope === "project" && project && cited.every((e) => e.projectSlug === project) ? projectScope(project) : GLOBAL_SCOPE;
      const trust = trustOf(cited);
      // A new key that merely elaborates a shown one (home_city for city) is
      // the same claim: write it under the key the owner already has.
      const key = relatedKeys.has(`${scope}:${p.key}`) ? p.key : (sameThing(p.key, related.filter((f) => f.scope === scope)) ?? p.key);
      const before = relatedKeys.get(`${scope}:${key}`) ?? this.deps.facts.get(this.deps.ownerId, key, scope);
      if (before && before.value === p.value) continue;
      const at = late ? Math.max(...cited.map((e) => e.ts)) : undefined;
      if (late && at !== undefined) {
        const held = { before, lastChange: this.deps.facts.lastChange(this.deps.ownerId, key, scope) };
        if (!lateMayWrite(held, { trust, at, estimated: cited.some((e) => late.has(e.id)) })) {
          report.rejected++;
          continue;
        }
      }
      const written = this.deps.facts.upsert(
        this.deps.ownerId,
        { key, value: p.value, kind: p.kind, scope, trust, confidence: p.confidence, evidence: cited.map((e) => e.id), ...(at !== undefined ? { at } : {}) },
        "extractor",
      );
      if (written.supersedes) report.superseded++;
      else report.added++;
      report.claims.push(written);
    }
    return true;
  }
}
