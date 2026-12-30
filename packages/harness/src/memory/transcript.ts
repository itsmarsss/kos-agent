import { keptSources, type TaintSource } from "@kos/shared";

import { OLD_FIX_OPENING } from "../kernel/caretaker.js";
import { COMPACTED_PREFIX } from "../kernel/compact.js";
import { RESUME_HEAD } from "../kernel/decisions.js";
import { CHECK_QUOTE_HEAD, GO_AHEAD, LOG_QUOTE_HEAD, OWNER_IN_ROOM, QUOTE_HEAD, SCHEDULE_FIRED } from "../kernel/origin.js";
import { OWNER_PRESS } from "../kernel/press.js";
import type { ContentBlock, ModelMessage } from "../models/types.js";
import { hostOf } from "../risk/rules.js";
import { readFrom, type ReadContext } from "../risk/untrusted.js";

/**
 * A stored chat read back as turns, the way the live path saw each one as
 * it ended: who opened it, the words, the answer, and what it read that the
 * owner did not write. For logging turns after the fact (the backfill).
 */

/**
 * Who opened a turn. Only the owner's own words are remembered as theirs
 * (`remembersTurn`); the rest are a guest's, a hop another chat or a
 * schedule passed on, KOS's own repair, or the harness's plumbing.
 */
export type Speaker = "owner" | "guest" | "chat" | "schedule" | "kos" | "harness";

export interface Turn {
  /** When the opening message was stored; undefined for one kept before messages kept their time. */
  at: number | undefined;
  speaker: Speaker;
  /** The opener's own words: no room talk, and not what they quoted, which rides beside them. */
  words: string;
  /** What the turn answered at its end. */
  reply: string;
  /** What this turn read that the owner did not write. */
  read: TaintSource[];
}

/** A turn opens on a message from the user side that is not a tool's answer. */
function opens(m: ModelMessage): boolean {
  return m.role === "user" && !m.content.some((b) => b.type === "tool_result");
}

/**
 * The owner's own words: not room talk, and not what they quoted. A quote
 * rides in a block of its own; a block that carried the owner's words with
 * the quote on it (an older shape) keeps the words, the quoted text taken out.
 */
function ownWords(content: readonly ContentBlock[]): string {
  return content
    .flatMap((b) => {
      if (b.type !== "text" || b.guestContext || b.overheard || b.ownerOnly) return [];
      if (!b.quote) return [b.text];
      return [QUOTE_HEAD, LOG_QUOTE_HEAD, CHECK_QUOTE_HEAD].some((head) => b.text.startsWith(head)) ? [] : [b.text.replace(b.quote.text, "")];
    })
    .join("\n")
    .trim();
}

const HARNESS_HEADS = [COMPACTED_PREFIX, RESUME_HEAD, GO_AHEAD, OWNER_IN_ROOM];

/** Who opened a turn, from where its message came from and, for the harness's own, its words. */
export function speakerOf(m: ModelMessage, words: string): Speaker {
  const from = m.origin?.from;
  if (from?.kind === "guest" || m.origin?.guested) return "guest";
  if (from) return from.kind;
  if (m.origin?.via === "fix" || OLD_FIX_OPENING.test(words)) return "kos";
  if (words === SCHEDULE_FIRED || OWNER_PRESS.test(words) || HARNESS_HEADS.some((h) => words.startsWith(h))) return "harness";
  return "owner";
}

/** What a message carried that its speaker did not write, marked as the live turn marks it (`turnTaint`): a guest's words, room talk, a quoted page, a file. */
function carried(m: ModelMessage, speaker: Speaker): TaintSource[] {
  const out: TaintSource[] = [];
  if (speaker === "guest") out.push({ kind: "guest", ...(m.origin?.from?.name ? { where: m.origin.from.name } : {}) });
  for (const b of m.content) {
    if (b.type === "file" || b.type === "image") out.push({ kind: "file", ...(b.name ? { where: b.name } : {}) });
    if (b.type !== "text") continue;
    if (b.guestContext) out.push({ kind: "guest", where: "people in the room" });
    if (b.overheard) out.push({ kind: "speech" });
    if (b.quote?.check) out.push({ kind: "program", where: `skill ${b.quote.from}` });
    else if (b.quote) out.push({ kind: "page", where: hostOf(b.quote.from) ?? b.quote.from });
  }
  return out;
}

/** What the turn's tool calls read, judged as the live guard judges them (`readFrom`), by name, arguments and answer. */
function readBy(messages: readonly ModelMessage[], context: ReadContext): TaintSource[] {
  const calls = new Map<string, { name: string; input: Record<string, unknown> }>();
  const out: TaintSource[] = [];
  for (const m of messages) {
    for (const b of m.content) {
      if (b.type === "tool_use") calls.set(b.id, { name: b.name, input: b.input ?? {} });
      if (b.type !== "tool_result") continue;
      const call = calls.get(b.toolUseId);
      if (!call) continue;
      const source = readFrom(call.name, call.input, typeof b.content === "string" ? b.content : "", context);
      if (source) out.push(source);
    }
  }
  return out;
}

/** What a turn's answers say, without what is quoted in one: a notice KOS left holds an error's words or a page's so. */
function replyOf(messages: readonly ModelMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== "assistant") continue;
    const text = m.content.filter((b) => b.type === "text" && !b.quote).map((b) => (b as { text: string }).text).join("\n").trim();
    if (text) return text;
  }
  return "";
}

/**
 * A chat's messages, oldest first, as its turns. Anything before the first
 * opener belongs to no turn. `context` is what the guard knows beside a
 * call (tables guests write, files from outside, tainted chats).
 */
export function turnsOf(messages: readonly ModelMessage[], context: ReadContext = {}): Turn[] {
  const turns: Turn[] = [];
  let i = messages.findIndex(opens);
  while (i >= 0 && i < messages.length) {
    const opener = messages[i]!;
    let end = i + 1;
    while (end < messages.length && !opens(messages[end]!)) end++;
    const body = messages.slice(i + 1, end);
    const words = ownWords(opener.content);
    const speaker = speakerOf(opener, words);
    turns.push({
      at: opener.at ? opener.at : undefined,
      speaker,
      words,
      reply: replyOf(body),
      read: keptSources([...carried(opener, speaker), ...body.filter((m) => m.role === "assistant").flatMap((m) => carried(m, "kos")), ...readBy([opener, ...body], context)]),
    });
    i = end;
  }
  return turns;
}
