import type { CallFate } from "@kos/shared";

import type { GuestOrigin } from "../kernel/caller.js";
import type { HeardWords } from "./heard.js";

/**
 * Internal, provider-neutral model types. Every provider adapter normalizes to
 * and from these shapes so the rest of KOS speaks one tool-call protocol
 * regardless of which provider (Anthropic, OpenAI, local) served the request.
 */

export type Role = "user" | "assistant";

export interface TextBlock {
  type: "text";
  text: string;
  /**
   * What guests said in the room beside the message, not the message's own
   * words: kept with it so later turns still have it, sent to the model as
   * untrusted room talk, and never read as what the owner said.
   */
  guestContext?: true;
  /**
   * How the words beside it came, on a message a microphone heard while KOS
   * worked a device: kept with the message for as long as the chat keeps
   * it, so every reading of the history by a model (either engine, a
   * summary, another chat) says they were heard and not typed. Never read
   * as what the owner said, and not a line of the chat.
   */
  overheard?: true;
  /**
   * KOS's own line for the owner to read in the chat, holding words KOS did
   * not run: kept and shown, and left out of everything a model reads.
   */
  ownerOnly?: true;
  /**
   * What the owner quoted with the message (text they selected on a page,
   * and where): kept with it and shown with it, sent to the model as the
   * page's words, and never read as what the owner said.
   */
  quote?: Quote;
}

/** Words the owner quoted with a message, and where they came from (a page's address, an app). */
export interface Quote {
  text: string;
  from: string;
  /** A recorded error from KOS's own log (a fix chat's): set only by KOS, never carried in from a surface. */
  log?: true;
  /** What a schedule's check found before the turn: set only by KOS, never carried in from a surface. */
  check?: true;
}

export interface ToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** A picture a tool hands back beside its words: a screenshot, a chart. */
export interface ToolImage {
  /** "image/jpeg" or "image/png". */
  mediaType: string;
  /** Base64, without the data: prefix. */
  data: string;
}

export interface ToolResultBlock {
  type: "tool_result";
  toolUseId: string;
  content: string;
  isError?: boolean;
  /** Pictures that came with the result, for a model that can look. */
  images?: ToolImage[];
  /** What the owner said while the turn ran, heard with this result; joined to its text only for a model. */
  heard?: HeardWords;
  /** How long the call ran, ms, not counting a wait for the owner's yes; absent from calls kept before it was timed. */
  ms?: number;
  /** How long it waited on the owner's yes, ms, when it asked. */
  waitedMs?: number;
  /** What the guard knew became of the call; absent from calls kept before it was, whose words say it. */
  fate?: CallFate;
  /** The ask it left in the Inbox, when that is its fate. */
  pendingId?: number;
}

/**
 * An opaque provider-native reasoning block (Anthropic thinking /
 * redacted_thinking). Stored verbatim in `raw` so it can be echoed back to the
 * same model unchanged on the next turn, as the provider requires. Providers
 * that do not understand thinking blocks ignore them in both directions.
 */
export interface ThinkingBlock {
  type: "thinking";
  raw: unknown;
}

/**
 * An image the owner attached, carried as a data URI rather than a link.
 *
 * The workspace is not reachable from a provider, and a path in a transcript
 * is only meaningful to the process that wrote it. Bytes travel with the
 * message, so a turn replayed later still has the picture it was about.
 */
export interface ImageBlock {
  type: "image";
  /** Where the picture is kept in the workspace, when it is. */
  path?: string;
  /** The filename it was attached under, so a reader sees what they sent. */
  name?: string;
  /** Image media type, e.g. "image/png". */
  mediaType: string;
  /** Base64 payload, without the data: prefix. */
  data: string;
}

/**
 * The model's own account of what it worked out, in plain text.
 *
 * Distinct from ThinkingBlock, which is a provider-native payload echoed back
 * verbatim. This one is for the reader: it is kept in the transcript so a turn
 * can be understood after the fact, and never sent back to any provider.
 */
export interface ReasoningBlock {
  type: "reasoning";
  text: string;
}

/**
 * A text file the owner attached, kept as a file rather than flattened.
 *
 * Providers see its contents as text, because that is all a model can read.
 * The transcript keeps the name and the bytes, so the reader gets a thing they
 * attached and can open, not an anonymous wall of text in their own message.
 */
export interface FileBlock {
  type: "file";
  name: string;
  text: string;
  /** Where the file itself is kept in the workspace, when it is: the reader can open that rather than the words. */
  path?: string;
}

export type ContentBlock =
  | TextBlock
  | FileBlock
  | ToolUseBlock
  | ToolResultBlock
  | ThinkingBlock
  | ReasoningBlock
  | ImageBlock;

export interface ModelMessage {
  role: Role;
  content: ContentBlock[];
  /**
   * Where the message came in from, kept with it so the transcript can say
   * so. Never sent to the model: every provider copies role and content and
   * nothing else, and what the model needs to know (a guest's name, a
   * handoff's brief) is already in the words.
   */
  origin?: MessageOrigin;
  /** The id it was sent with, under who sent it (`messageKey`). Never sent to the model, as origin. */
  mid?: string;
  /** The mark of the turn that heard these words while it ran, kept in a message of their own. */
  heard?: string;
  /**
   * When it was written to the chat, epoch milliseconds, stamped by the
   * session store; 0 for a message kept before messages kept their time,
   * which no reader is shown a time for. Never sent to the model, as origin.
   */
  at?: number;
}

/** A room on a surface that has rooms: a Discord channel, thread or DM. */
export interface MessageRoom {
  kind: "channel" | "thread" | "dm";
  id?: string;
  name?: string;
}

/** Who a message came from, when not the owner at the keyboard; "kos" is KOS's own, a repair it asked of itself. */
export interface MessageFrom {
  kind: "guest" | "chat" | "schedule" | "kos";
  name: string;
  id?: string;
  /** A chat's words passed on by the owner's own turn or hand: theirs again when sent again. */
  owner?: true;
}

/**
 * Where a message came from. `via` is the surface (discord, imessage, sms)
 * or, with no surface, how it arrived (schedule, dispatch). A message the
 * owner typed on the dashboard has none: that is the default, not a label.
 */
export interface MessageOrigin {
  via: string;
  /** The words were heard by a device's microphone, not typed: kept with the message, and never read as a command. */
  spoken?: true;
  room?: MessageRoom;
  from?: MessageFrom;
  /** The guest's room behind work a guest's turn passed on: a retry runs under it again. */
  guested?: GuestOrigin;
}

/**
 * A piece of the answer as it is produced.
 *
 * "reasoning" is the model's own summary of what it is working out, where the
 * provider offers one; "text" is the reply itself. Both exist so a reader
 * watching a turn sees it happening rather than a static word for the whole
 * of it.
 */
export interface GenerateDelta {
  kind: "reasoning" | "text";
  text: string;
}

export interface ToolDef {
  name: string;
  description: string;
  /** JSON Schema object for the tool input. */
  inputSchema: Record<string, unknown>;
}

export type StopReason = "end_turn" | "tool_use" | "max_tokens" | "refusal" | "other";

export interface Usage {
  /** Everything the model was sent, cached parts included. */
  inputTokens: number;
  outputTokens: number;
  /**
   * The cached share of inputTokens, where the provider reports one.
   *
   * Both providers reuse a repeated prefix and charge a fraction for it, and
   * both say how much they reused. Counted as ordinary input it made a long
   * conversation look several times more expensive than it was.
   */
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

/** Whose a model message is: said with the call, since what runs beside it may be another chat's. */
export interface SpentOn {
  conversationId: string;
  /** Its run's id. */
  turn: string;
}

export interface GenerateRequest {
  /** The chat and the turn this is a model message of, which what it used is filed under; no provider is sent it. */
  spentOn?: SpentOn;
  system?: string;
  messages: ModelMessage[];
  tools?: ToolDef[];
  maxTokens?: number;
  /**
   * Called as the answer is produced. Providers that cannot stream ignore it
   * and return the whole reply at the end, so a caller may always pass one.
   */
  onDelta?: (delta: GenerateDelta) => void;
  /**
   * Abandon the call.
   *
   * Stopping used to be checked between round trips only, so asking a turn
   * to stop while it was waiting on the model did nothing until the model
   * had finished answering -- and for a turn that was one call, nothing at
   * all. The request itself is dropped now.
   */
  signal?: AbortSignal;
}

export interface ModelResponse {
  content: ContentBlock[];
  stopReason: StopReason;
  usage: Usage;
  model: string;
}

/** Convenience: pull the concatenated text out of a content block list. */
export function textOf(content: ContentBlock[]): string {
  return content
    .filter((b): b is TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}

/** Whether a block is guests' room talk riding beside a message rather than its own words. */
export function isGuestContext(block: ContentBlock): boolean {
  return block.type === "text" && block.guestContext === true;
}

/** Whether a message's words were heard by a microphone while KOS worked a device: never the owner's typed instruction. */
export function isOverheard(message: { content: ContentBlock[] }): boolean {
  return message.content.some((b) => b.type === "text" && b.overheard === true);
}

/** A history as a model may read it: without the lines kept for the owner alone, and the messages that were nothing else. */
export function forModel<M extends { content: ContentBlock[] }>(history: M[]): M[] {
  if (!history.some((m) => m.content.some((b) => b.type === "text" && b.ownerOnly))) return history;
  return history.map((m) => ({ ...m, content: m.content.filter((b) => !(b.type === "text" && b.ownerOnly)) })).filter((m) => m.content.length > 0);
}

/** A message's own words: its text, without any room talk riding beside it. */
export function saidText(content: ContentBlock[], separator = ""): string {
  return content
    .filter((b): b is TextBlock => b.type === "text" && !b.guestContext && !b.quote && !b.overheard && !b.ownerOnly)
    .map((b) => b.text)
    .join(separator);
}

/** Convenience: all tool-use blocks in a content block list. */
export function toolUsesOf(content: ContentBlock[]): ToolUseBlock[] {
  return content.filter((b): b is ToolUseBlock => b.type === "tool_use");
}
