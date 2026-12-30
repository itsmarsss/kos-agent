import { outcomeOf, summarizeAction, type ActionHome, type CallOutcome } from "@kos/shared";

import { heardWith } from "../models/heard.js";
import { type MessageOrigin, type ModelMessage, type Quote } from "../models/types.js";
import { RESUME_HEAD } from "./decisions.js";
import { parseQueuedApproval } from "./guarded.js";
import type { PendingAction } from "../ops/approvals.js";
import type { EarlierHistory } from "./session.js";

/**
 * A conversation rendered for a reader rather than for the model.
 *
 * The stored transcript keeps tool_use and tool_result blocks so a follow-up
 * turn has its context, but a chat view that hides them shows an agent
 * asserting things with no visible reason. These events keep the work in the
 * open: what it called, with what, and what came back.
 */

/** An attachment as a reader needs it: a name, and either an image or text. */
export interface Attachment {
  /** Where the file is kept in the workspace, when it is, so the reader can open it as itself. */
  path?: string;
  name: string;
  /** Data URI, for an image. */
  src?: string;
  /** File contents, for a text file. */
  text?: string;
}

export type ChatEvent =
  | {
      /** What the model worked out before answering, kept so it can be reread. */
      kind: "reasoning";
      text: string;
    }
  | {
      kind: "message";
      role: "you" | "kos" | "system";
      text: string;
      /**
       * What was attached to this turn. Kept as things with names rather than
       * flattened into the message, so the reader sees what they sent and can
       * open it.
       */
      attachments?: Attachment[];
      /** Where it came from, when not typed here by the owner: the surface and room, a guest, a schedule, the chat that sent it. */
      origin?: MessageOrigin;
      /** What the owner quoted with it (text selected on a page), or the outside words of a notice KOS left, and where from: shown with the words, never as them. */
      quote?: Quote;
      /** When it was written to the chat, epoch milliseconds; absent when it was kept before messages kept their time. */
      at?: number;
      /** The id it was sent with, under who sent it. */
      mid?: string;
      /** Said while a turn ran, and heard by it. */
      heard?: true;
    }
  | {
      kind: "tool";
      /** Tool name, e.g. "sql". */
      name: string;
      /** One-line human summary of the call. */
      summary: string;
      args: Record<string, unknown>;
      /** Result text, present once the matching tool_result arrives. */
      result?: string;
      isError?: boolean;
      /**
       * Set when the call was held for approval instead of running. Without
       * this a queued call reads as a successful one that did nothing.
       */
      pendingId?: string;
      /**
       * How a call ended, as the guard knew it (from its result's words for
       * one kept before that was), or the decision that followed for a queued
       * one; absent while a queued call is not known to have run, and for a
       * call that ran unasked.
       */
      outcome?: CallOutcome;
      /** The model's id for the call, so a picture taken after it can find its card. */
      toolUseId?: string;
      /** A picture of the browser after this step, at /api/frames/:id. */
      frameId?: number;
      /** How long it ran, ms, not counting a wait for the owner's yes; absent for a call kept before calls were timed. */
      ms?: number;
      /** How long it waited on the owner's yes, ms, when it asked. */
      waitedMs?: number;
    }
  | {
      /** A line across the chat where it was cleared or compacted: what is above is kept for the reader, not for the model. */
      kind: "divider";
      text: string;
      at: number;
    };

const MAX_RESULT = 2000;

/** One decided action in a resume, as a note: today's words, or the outcome lines that came before them. */
function decidedNote(line: string): string | null {
  const now = /^- @approval:(\d+) (.+?): the owner (approved it, and it ran and failed|approved it, and it ran|denied this)\./.exec(line);
  if (now) {
    const [, id, what, how] = now;
    if (how === "denied this") return `Denied #${id} · ${what}`;
    return `Approved #${id} · ${what}${how!.endsWith("failed") ? " · failed" : ""}`;
  }
  const before = /^- #(\d+) (\S+): (?:approved and run, (SUCCEEDED|FAILED)|denied by the owner)/.exec(line);
  if (!before) return null;
  const [, id, tool, ran] = before;
  return ran ? `Approved #${id} · ${tool} ${ran === "FAILED" ? "failed" : "ran"}` : `Denied #${id} · ${tool}`;
}

/**
 * The harness resumes a held call by sending itself a user turn. That is the
 * right shape for the model and the wrong one for a reader, who sees a wall of
 * plumbing attributed to them. Recognised here and reduced to a one-line note,
 * in each of the shapes a stored chat may hold.
 */
function approvalNote(text: string): string | null {
  if (text.startsWith(RESUME_HEAD)) {
    const notes = text.split("\n").flatMap((line) => decidedNote(line) ?? []);
    // Always the harness's line, never the owner's, even in a shape not read here: Retry must never send it again.
    return notes.length ? notes.join("; ") : "Carried on after a decision";
  }
  // The oldest shape: one action per resume.
  const approved = /^System: the owner approved pending action #(\d+)\./.exec(text);
  if (approved) {
    const tool = /\btool=(\S+)/.exec(text)?.[1] ?? "action";
    return `Approved #${approved[1]} · ${tool} ${/\boutcome=FAILED\b/.test(text) ? "failed" : "ran"}`;
  }
  const denied = /^System: the owner denied pending action #(\d+)\./.exec(text);
  return denied ? `Denied #${denied[1]}` : null;
}

/**
 * The decisions a line reports, by approval id, and whether an approved call then failed: a resume after the owner
 * decided queued calls, in each of its shapes, and the note a lapse leaves.
 */
function decisionsIn(text: string): Array<[string, CallOutcome, boolean]> {
  const found: Array<[string, CallOutcome, boolean]> = [];
  for (const m of text.matchAll(/^- @approval:(\d+) .+?: the owner (approved it, and it ran and failed|approved|denied)/gm)) found.push([m[1]!, m[2] === "denied" ? "denied" : "approved", m[2]!.endsWith("failed")]);
  for (const m of text.matchAll(/^- #(\d+) \S+: (approved and run, FAILED|approved and run|denied by the owner)/gm)) found.push([m[1]!, m[2]!.startsWith("approved") ? "approved" : "denied", m[2]!.endsWith("FAILED")]);
  for (const m of text.matchAll(/^System: the owner (approved|denied) pending action #(\d+)\./gm)) found.push([m[2]!, m[1] === "denied" ? "denied" : "approved", /\boutcome=FAILED\b/.test(text)]);
  const lapse = /^@approval:(\d+) \(.*\) lapsed: /s.exec(text);
  if (lapse) found.push([lapse[1]!, "lapsed", false]);
  return found;
}

/** A model message that calls a tool: its words narrate the step, and are not a reply. */
function isStep(message: ModelMessage): boolean {
  return message.role === "assistant" && message.content.some((b) => b.type === "tool_use");
}

/**
 * How many of the owner's lines a stored message is on the page: what a
 * Retry or an Edit counts by, so its index means the line the owner pressed
 * and never an approval's resume, room talk or a tool's result.
 */
export function ownerLinesIn(message: ModelMessage): number {
  if (message.role !== "user") return 0;
  return conversationEvents([message]).filter((e) => e.kind === "message" && e.role === "you").length;
}

/**
 * Walk a stored transcript into ordered events, pairing each tool call with
 * the result that came back for it. With the chat's home, a file step names
 * where its path really lands and says when that is outside the home.
 */
export function conversationEvents(messages: ModelMessage[], where?: ActionHome): ChatEvent[] {
  const events: ChatEvent[] = [];
  // tool_use id -> the event waiting for its result.
  const pending = new Map<string, Extract<ChatEvent, { kind: "tool" }>>();
  // approval id -> the queued call it holds, told its outcome when a decision on it comes later.
  const held = new Map<string, Extract<ChatEvent, { kind: "tool" }>>();

  for (const message of messages) {
    const at = message.at ? { at: message.at } : {};
    const step = isStep(message);
    for (const block of message.content) {
      // Words beside a call narrate that step: shown with it, folded like a thought, never as a reply.
      if (step && block.type === "text" && block.text.trim()) {
        events.push({ kind: "reasoning", text: block.text.trim() });
        continue;
      }
      if (block.type === "reasoning") {
        const text = block.text.trim();
        if (text) events.push({ kind: "reasoning", text });
        continue;
      }

      if (block.type === "image" || block.type === "file") {
        // Attached to the turn it belongs to: a transcript that drops these
        // leaves a question about something no longer on screen.
        const attachment: Attachment =
          block.type === "image"
            ? {
                name: block.name ?? "image",
                src: `data:${block.mediaType};base64,${block.data}`,
                ...(block.path ? { path: block.path } : {}),
              }
            : { name: block.name, text: block.text, ...(block.path ? { path: block.path } : {}) };
        const last = events.at(-1);
        if (last?.kind === "message" && last.role === "you") {
          last.attachments = [...(last.attachments ?? []), attachment];
        } else {
          events.push({
            kind: "message",
            role: "you",
            text: "",
            attachments: [attachment],
            ...(message.origin ? { origin: message.origin } : {}),
            ...(message.mid ? { mid: message.mid } : {}),
            ...at,
          });
        }
        continue;
      }

      if (block.type === "text") {
        // Room talk kept beside a guest-room message is the model's context, not a line anyone typed here.
        if (block.guestContext || block.overheard) continue;
        // A quote goes with the words it came with: the owner's, or a notice KOS left.
        if (block.quote) {
          const last = events.at(-1);
          if (last?.kind === "message" && last.role === (message.role === "user" ? "you" : "kos")) last.quote = { text: block.quote.text, from: block.quote.from };
          continue;
        }
        const text = block.text.trim();
        if (text) {
          const note = message.role === "user" ? approvalNote(text) : null;
          // Only the harness's own lines decide: a resume, or the note a lapse leaves.
          if (note || (message.role === "assistant" && text.startsWith("@approval:"))) {
            for (const [id, outcome, failed] of decisionsIn(text)) {
              const call = held.get(id);
              if (!call) continue;
              call.outcome = outcome;
              // Approved and run, and it failed: a failure, not a plain yes.
              if (failed) call.isError = true;
            }
          }
          // KOS's own words to itself (a repair it asked for) are a note too, never a line the owner typed.
          const fromKos = message.role === "user" && message.origin?.from?.kind === "kos";
          events.push(
            note || fromKos
              ? { kind: "message", role: "system", text: note ?? text, ...(fromKos && message.origin ? { origin: message.origin } : {}), ...at }
              : {
                  kind: "message",
                  role: message.role === "user" ? "you" : "kos",
                  text,
                  ...(message.role === "user" && message.origin ? { origin: message.origin } : {}),
                  ...(message.role === "user" && message.mid ? { mid: message.mid } : {}),
                  ...(message.heard ? { heard: true as const } : {}),
                  ...at,
                },
          );
        }
        continue;
      }

      if (block.type === "tool_use") {
        const event: Extract<ChatEvent, { kind: "tool" }> = {
          kind: "tool",
          name: block.name,
          summary: summarizeAction(block.name, block.input, undefined, where),
          args: block.input,
          toolUseId: block.id,
        };
        pending.set(block.id, event);
        events.push(event);
        continue;
      }

      if (block.type === "tool_result") {
        // Attach to the call it answers; an unmatched result is a fragment
        // from an older truncation and has nothing to attach to.
        const target = pending.get(block.toolUseId);
        const { content, said } = heardWith(block);
        if (target) {
          target.result = content.slice(0, MAX_RESULT);
          if (block.isError) target.isError = true;
          if (block.ms !== undefined) target.ms = block.ms;
          if (block.waitedMs !== undefined) target.waitedMs = block.waitedMs;
          // Known since calls kept their fate; before, only their words say it.
          const queued = block.fate === undefined ? parseQueuedApproval(content) : block.pendingId !== undefined ? String(block.pendingId) : null;
          if (queued) {
            target.pendingId = queued;
            held.set(queued, target);
          }
          const outcome = block.fate === undefined ? outcomeOf(content) : block.fate === "ran" || block.fate === "asked" ? undefined : block.fate;
          if (outcome) target.outcome = outcome;
          pending.delete(block.toolUseId);
        }
        // What the owner said while the turn ran, where the turn heard it, and when: the step that took it in.
        for (const w of said) events.push({ kind: "message", role: "you", text: w.text, ...(w.via ? { origin: { via: w.via } } : {}), ...(w.mid ? { mid: w.mid } : {}), ...at });
      }
    }
  }

  return events;
}

/** What an ask's own record says became of the call it holds. */
export interface AskBecame {
  outcome: CallOutcome;
  /** What it answered, once it ran, and whether it failed. */
  run?: { result: string; isError: boolean };
  /** Only that KOS went down before the run was on record: what the chat itself says of it is surer. */
  lost?: true;
}

/** Looks an ask up by its id and tool: "unknown" for one undecided or not known to have run, nothing for one not on record as this chat's. */
export type AskRecords = (id: number, tool: string) => AskBecame | "unknown" | undefined;

/** Said of a call the owner approved whose run KOS went down in. */
export const LOST_RUN = "KOS stopped as this was to run, and how it ended is not known: it may have run. Look before asking for it again.";

/** An ask, by its record and the audit of its run, which is read only where it says something: one said yes to that was not refused. */
export function askBecame(ask: Pick<PendingAction, "status" | "unrun" | "decidedAt" | "decidedVia">, runOf: () => AskBecame["run"], bootedAt: number): AskBecame | "unknown" {
  if (ask.status === "pending") return "unknown";
  if (ask.status !== "approved") return { outcome: ask.status === "denied" ? "denied" : "lapsed" };
  if (ask.unrun) return { outcome: "not run" };
  const run = runOf();
  if (run) return { outcome: "approved", run };
  // Said yes to since KOS started: it runs now. One kept before a decision said where it was made is from before a run named its ask: it may be on record, unnamed.
  return ask.decidedVia === null || (ask.decidedAt ?? 0) >= bootedAt ? "unknown" : { outcome: "approved", run: { result: LOST_RUN, isError: true }, lost: true };
}

/**
 * Each call left as an ask, told by that ask's record: the chat's own words
 * say it only once its last ask is decided, and never after a clear. An ask no
 * longer on record is what the chat says of it. A yes runs one call, so where
 * two were left as one ask ("Already queued"), the first alone ran.
 */
export function withAsks(events: ChatEvent[], recordOf: AskRecords): ChatEvent[] {
  const ran = new Set<string>();
  return events.map((e) => {
    if (e.kind !== "tool" || e.pendingId === undefined) return e;
    const { outcome: said, isError: _failed, ...asked } = e;
    const found = recordOf(Number(e.pendingId), e.name);
    // Where the record knows no more, the decision told in the chat stands.
    const became = found === "unknown" || (found?.lost && said) ? undefined : found;
    const outcome = became ? became.outcome : said;
    if (outcome === "approved") {
      if (ran.has(e.pendingId)) return asked;
      ran.add(e.pendingId);
    }
    if (!became) return e;
    const { run } = became;
    return { ...asked, outcome: became.outcome, ...(run ? { result: run.result.slice(0, MAX_RESULT), ...(run.isError ? { isError: true } : {}) } : {}) };
  });
}

/** What a copied call left as an ask says in place of "Queued for approval", once decided. */
const COPIED = {
  ran: "The owner approved this, and it ran. What it answered is not kept here.",
  failed: "The owner approved this; it ran and failed. What it answered is not kept here.",
  denied: "The owner denied this. It was not done.",
  lapsed: "Nobody decided in time. It was not done.",
  "not run": "The owner approved this, but it was refused before it ran. It was not done.",
} as const;

/**
 * Messages whose calls left as asks say themselves what became of each, for a
 * copy of the chat, whose asks they are not. A run's own answer is not brought
 * along: it may be text from outside that the chat has not read. One whose
 * end is not known stays as it was.
 */
export function withEnds(messages: ModelMessage[], recordOf: AskRecords): ModelMessage[] {
  const tools = new Map<string, string>();
  const ran = new Set<number>();
  return messages.map((m) => ({
    ...m,
    content: m.content.map((b) => {
      if (b.type === "tool_use") tools.set(b.id, b.name);
      if (b.type !== "tool_result") return b;
      const id = b.pendingId ?? (b.fate === undefined ? Number(parseQueuedApproval(typeof b.content === "string" ? b.content : "") ?? NaN) : NaN);
      const became = Number.isNaN(id) ? undefined : recordOf(id, tools.get(b.toolUseId) ?? "");
      if (!became || became === "unknown" || became.lost) return b;
      const { pendingId: _theirs, isError: _asked, ...kept } = b;
      if (became.outcome !== "approved") return { ...kept, content: COPIED[became.outcome], fate: became.outcome };
      if (ran.has(id)) return b;
      ran.add(id);
      return { ...kept, content: became.run?.isError ? COPIED.failed : COPIED.ran, fate: "ran" as const, ...(became.run?.isError ? { isError: true } : {}) };
    }),
  }));
}

/**
 * The whole chat as a reader sees it: every stretch set aside by a clear or
 * a compaction, each under a line saying so, then the chat as the model has
 * it now.
 */
/** The line under each stretch set aside, saying what became of it. */
const EARLIER_LINES: Record<EarlierHistory["why"], string> = {
  compacted: "Compacted here: what is above was folded into the summary below",
  cleared: "Cleared here: what is above is kept for you, not for KOS",
  trimmed: "Past chat memory: what is above is kept for you, not for KOS",
  run: "An earlier run: each run of a job starts fresh, so what is above is kept for you, not for KOS",
};

export function historyEvents(earlier: readonly EarlierHistory[], current: ModelMessage[], where?: ActionHome): ChatEvent[] {
  const out: ChatEvent[] = [];
  for (const stretch of earlier) {
    out.push(...conversationEvents(stretch.messages, where));
    out.push({
      kind: "divider",
      at: stretch.at,
      text: EARLIER_LINES[stretch.why],
    });
  }
  out.push(...conversationEvents(current, where));
  return out;
}
