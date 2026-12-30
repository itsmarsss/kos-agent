import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { askIsCut, askMustOpen, blocksToText, BROWSE_GRANT_TOOL, fullAccessElsewhere, showInvisible, stepText, timesInWords } from "@kos/shared";

import { barLineOf, viewOf } from "./askview.js";
import { literalText } from "./literal.js";
import { offersAlways } from "./offers.js";
import { ThreadReader, type ThreadMessage } from "./imessagedb.js";
import type {
  ApprovalHandler,
  ApprovalRequest,
  ChannelAdapter,
  MessageHandler,
  OutboundMessage,
  SenderAuthorizer,
} from "./types.js";

/**
 * iMessage, as one thread the owner talks to themselves in.
 *
 * The surface has none of Discord's furniture: no embeds, no buttons, no
 * editing a message once sent, nothing private. So a card becomes text and an
 * approval becomes a sentence with two words that answer it. Rendering down is
 * the adapter's whole job here, and the runtime above it does not change.
 *
 * Reading is confined by ThreadReader to a single handle. See that file for
 * why that matters more here than anywhere else in KOS.
 */

const run = promisify(execFile);

/** How KOS marks its own messages, so it does not read them back as input. */
const ECHO_WINDOW_MS = 5 * 60_000;

export interface IMessageOptions {
  /**
   * The owner's own handle: the note-to-self thread, and the only
   * conversation this adapter reads or writes.
   */
  handle: string;
  /** Path to chat.db. */
  dbPath: string;
  /** How often to look, in ms. */
  pollMs?: number;
  /**
   * How a message is actually sent. Injected so a test never drives
   * Messages.app, and so a host without it can supply its own transport.
   */
  sender?: (handle: string, text: string) => Promise<void>;
  now?: () => number;
  /** The owner's zone, for a time written as `<t:2026-10-19T07:30:R>` to be said in. */
  timezone?: string;
}

/**
 * Hand a message to Messages.app.
 *
 * The text goes in as an argument rather than being pasted into the script,
 * because a message is arbitrary text the owner or the agent wrote and
 * building a script around it is how a quote mark becomes an instruction.
 *
 * Addressed by finding the conversation rather than by naming a service.
 * Modern Messages will not answer `service type of every service` at all, so
 * the documented `buddy X of (1st service whose service type = iMessage)`
 * fails on a real machine; and a chat's id is prefixed by the service that
 * carried it -- "any;-;" here, not "iMessage;-;" -- so that cannot be
 * assembled either. Looking the conversation up by handle works whatever
 * Messages decided to call it.
 */
export async function sendViaMessages(
  handle: string,
  text: string,
): Promise<void> {
  const script = `
on run argv
  set targetHandle to item 1 of argv
  set body to item 2 of argv
  tell application "Messages"
    set matches to (every chat whose id contains targetHandle)
    if (count of matches) is 0 then error "no conversation with that handle"
    send body to item 1 of matches
  end tell
end run`;
  try {
    await run("osascript", ["-e", script, handle, text]);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    /*
     * Automation permission is a thing only the owner can give, so say so
     * rather than reprinting an AppleScript stack at them.
     */
    if (detail.includes("-1743") || detail.includes("Not authorized")) {
      throw new Error(
        "Messages has not granted permission to send. Allow it under " +
          "System Settings > Privacy & Security > Automation.",
      );
    }
    if (detail.includes("no conversation with that handle")) {
      throw new Error(
        `Messages has no conversation with ${handle}. Send yourself one message there first.`,
      );
    }
    throw new Error(`Messages refused the send: ${detail.split("\n")[0]}`);
  }
}

/**
 * What an outbound message looks like with no rich surface to put it on.
 *
 * A card is a title, a body and its fields laid out as lines. A button that
 * opens an address is the address. The rest are listed rather than dropped:
 * the owner cannot press one, but they can see what was on offer and say it
 * back, and a silent omission would make the agent look like it had said
 * less than it did. A blob's message starts
 * with its name, the one tag plain text can carry. A time token is said in
 * words on the owner's clock, a typed block in plain words, and the "-# "
 * that makes a line small on surfaces that can is dropped here, where
 * nothing is small.
 */
export function renderForText(msg: OutboundMessage, timezone?: string): string {
  if (msg.literal) return literalText(msg);
  const said = timesInWords(blocksToText(renderBody(msg)), timezone).replace(/^[ \t]*-#[ \t]+/gm, "");
  // Messages fetches a preview of any link it finds, from this Mac: a tainted chat's words carry none; the owner's own links stay tappable elsewhere.
  const body = msg.noPreviews ? withoutLinks(said) : said;
  return msg.from && body ? `${msg.from.name}: ${body}` : body;
}

/**
 * Addresses written so Messages makes no link of them, and so fetches no
 * preview: a tainted chat's text could carry what it read in one.
 */
export function withoutLinks(text: string): string {
  return text
    .replace(/\b(https?):\/\/([^\s/?#]+)/gi, (_m, scheme: string, host: string) => `${scheme.replace(/t/gi, "x")}://${host.replace(/\./g, "[.]")}`)
    .replace(/\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi, (host) => host.replace(/\./g, "[.]"))
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?=[/:])/gi, (host) => host.replace(/\./g, "[.]"));
}

function renderBody(msg: OutboundMessage): string {
  const parts: string[] = [];
  if (msg.text) parts.push(msg.text);
  const card = msg.card;
  if (card) {
    const block: string[] = [];
    if (card.title) block.push(card.title);
    if (card.body) block.push(card.body);
    for (const field of card.fields ?? []) {
      if (field.name.trim() && field.name !== "​") {
        block.push(`${field.name}: ${field.value}`);
      } else {
        block.push(field.value);
      }
    }
    if (card.url) block.push(card.url);
    if (card.footer) block.push(card.footer);
    if (block.length) parts.push(block.join("\n"));
  }
  const links = (msg.buttons ?? []).filter((b) => b.url);
  const presses = (msg.buttons ?? []).filter((b) => !b.url);
  if (links.length) parts.push(links.map((b) => `${b.label}: ${b.url}`).join("\n"));
  if (presses.length) parts.push(`Reply with: ${presses.map((b) => `"${b.label}"`).join(", ")}`);
  // A text thread carries no file; the names say what was sent.
  if (msg.files?.length) parts.push(`Files: ${msg.files.map((f) => f.name).join(", ")}`);
  return parts.join("\n\n").trim();
}

/** The longest an approval may run in a text before it is too long to approve there. */
export const APPROVAL_TEXT_MAX = 1_500;

/** A value whole, as text: a string as it is, anything else as JSON, every invisible character shown. */
function whole(v: unknown): string {
  return showInvisible(typeof v === "string" ? v : JSON.stringify(v));
}

/**
 * An approval as plain lines, the whole call: who asks and what they said,
 * what the call does, then every step of a run of actions, or every field
 * of any other call, in full. Nothing is cut: a text that would be too long
 * is not offered for a yes at all (approvalText). `mark` leads a line that
 * warns.
 */
export function approvalLines(req: ApprovalRequest, mark = "⚠"): string[] {
  const who = req.asker?.name ?? "KOS";
  const args = req.args ?? {};
  const view = req.tool !== undefined ? viewOf({ ...req, tool: req.tool }) : undefined;
  const fields = typeof args === "string" ? ((): Record<string, unknown> => {
    try {
      return JSON.parse(args) as Record<string, unknown>;
    } catch {
      return { args };
    }
  })() : args;
  // Each block whole, under its name: a text too long for it takes no yes (textAsk).
  // A mark stands before each of its lines, so none reads as a line of KOS's.
  const blocks = view?.blocks?.map((b) => `${b.label}${b.hidden ? ` (${b.hidden})` : ""}:\n${b.text.split("\n").map((l) => `| ${l}`).join("\n")}`);
  const body = view?.steps
    ? [...view.steps.map((line, n) => `${n + 1}. ${stepText(line)}`), ...(blocks ?? [])]
    : blocks ?? Object.entries(fields).map(([k, v]) => `${k}: ${whole(v)}`);
  // An ask is approved from its words: none of them a link Messages would fetch, whatever the chat read.
  const weigh = req.tool !== undefined && view ? barLineOf({ ...req, tool: req.tool }, view) : undefined;
  // What warns is said before what it would run, and marked; the reason it was made from is not said twice.
  const notice = view?.notice && (view.warns || req.tool === BROWSE_GRANT_TOOL) ? `${view.warns ? `${mark} ` : ""}${view.notice}` : undefined;
  const told = !!req.reason && notice?.toLowerCase().includes(req.reason.toLowerCase()) === true;
  const lines = [
    ...(weigh ? [weigh.text] : []),
    ...(req.asker ? [`${who} needs your OK.`] : []),
    req.text,
    ...(view ? [view.title, ...(view.place ? [view.place] : []), ...(notice ? [notice] : []), ...(view.after ? [view.after] : []), ...(view.detached ? [view.detached] : [])] : []),
    ...body,
    ...(view?.said ? [`KOS says: "${view.said}"`] : []),
    ...(req.why?.trim() ? [`${who} said before asking: ${req.why.trim()}`] : []),
    ...(req.reason && !told ? [req.reason] : []),
  ];
  return lines.map(withoutLinks);
}

/** What a text may do with an ask it was sent: approve it only when it was shown whole, keep it only when that was offered. */
export interface TextAsk {
  approvable: boolean;
  /** No yes is taken by text, as it is as good as full access; a no is. */
  elsewhere: boolean;
  remembers: boolean;
}

/** An ask as a text carries it. */
export function textAsk(req: ApprovalRequest): TextAsk {
  return { approvable: !askIsCut(req.args ?? {}) && !(req.tool !== undefined && askMustOpen(req.tool, req.args ?? {})) && approvalLines(req).join("\n").length <= APPROVAL_TEXT_MAX, elsewhere: req.fullAccess === true, remembers: offersAlways(req) };
}

/** What a reply to an ask comes to: the decision to pass on, or why there is none. */
export function textDecision(reply: { id: string; approved: boolean; remember?: boolean }, ask: TextAsk): { id: string; approved: boolean; remember?: true } | "too long" | "elsewhere" {
  if (reply.approved && ask.elsewhere) return "elsewhere";
  if (reply.approved && !ask.approvable) return "too long";
  return { id: reply.id, approved: reply.approved, ...(reply.approved && reply.remember && ask.remembers ? { remember: true as const } : {}) };
}

/** Said back to an approve for an ask too long to have been shown whole. */
const TOO_LONG_REPLY = "That one is too long to approve here. Open the dashboard Inbox to see it whole.";

/** What is said back to a yes that was not taken. */
export function notTaken(why: "too long" | "elsewhere", id: string): string {
  return why === "elsewhere" ? fullAccessElsewhere(id) : TOO_LONG_REPLY;
}

/**
 * The whole approval text, with how to answer it; or, past what a text
 * should carry, the call as far as it fits and no way to approve it here.
 */
export function approvalText(req: ApprovalRequest, mark?: string): string {
  const text = approvalLines(req, mark).join("\n");
  if (req.fullAccess) return `${text.length > APPROVAL_TEXT_MAX ? `${text.slice(0, APPROVAL_TEXT_MAX)}\u2026` : text}\n${fullAccessElsewhere(req.id)}`;
  if (!textAsk(req).approvable) {
    return `${text.length > APPROVAL_TEXT_MAX ? `${text.slice(0, APPROVAL_TEXT_MAX)}…` : text}\nToo long to approve here: open the dashboard Inbox to see it whole. Reply "deny ${req.id}" to refuse it.`;
  }
  const answer = offersAlways(req) ? `Reply "approve ${req.id}", "always ${req.id}" to stop asking for this, or "deny ${req.id}".` : `Reply "approve ${req.id}" or "deny ${req.id}".`;
  return `${text}\n${answer}`;
}

/** An owner's answer to an approval prompt, or nothing. */
export function parseDecision(
  text: string,
): { id: string; approved: boolean; remember?: boolean } | null {
  const match = /^\s*(approve|approved|yes|ok|always|deny|denied|no)\s*#?(\d+)\s*$/i.exec(
    text,
  );
  if (!match) return null;
  const verb = match[1]!.toLowerCase();
  return {
    id: match[2]!,
    approved: verb !== "deny" && verb !== "denied" && verb !== "no",
    // "always": approve, and stop asking for this shape.
    ...(verb === "always" ? { remember: true } : {}),
  };
}

/**
 * Why iMessage could not start, in words that say what to do.
 *
 * The database is Messages' own, and macOS refuses it to any process
 * without Full Disk Access: sqlite reports that as a file it cannot open,
 * which reads like a missing file and sent the owner looking for one. The
 * permission is the owner's to give, so the message names the binary that
 * needs it, which under launchd is node rather than a terminal.
 */
export function describeStartFailure(err: unknown, execPath: string): string {
  const detail = err instanceof Error ? err.message : String(err);
  if (/unable to open database file|SQLITE_CANTOPEN|authorization denied|SQLITE_AUTH|EPERM|operation not permitted/i.test(detail)) {
    return (
      `Full Disk Access is not granted to ${execPath}. System Settings > Privacy & Security > Full Disk Access, ` +
      "add it, then restart KOS."
    );
  }
  if (/database is locked|SQLITE_BUSY/i.test(detail)) return "Messages has its database locked; KOS tries again when it next starts.";
  return detail;
}

export class IMessageAdapter implements ChannelAdapter {
  readonly name = "imessage";

  private readonly handle: string;
  private readonly dbPath: string;
  private readonly pollMs: number;
  private readonly sender: (handle: string, text: string) => Promise<void>;
  private readonly now: () => number;
  private readonly timezone?: string;

  private reader: ThreadReader | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private watermark = 0;
  private messageHandler: MessageHandler | undefined;
  private approvalHandler: ApprovalHandler | undefined;
  private isAuthorized: SenderAuthorizer | undefined;
  /** Ids of prompts still awaiting an answer, so "approve 12" means something. */
  private readonly pending = new Map<string, TextAsk>();
  /**
   * What KOS has just said.
   *
   * A reply is sent into the same thread it is read from, so without this the
   * adapter reads its own words back as the owner's next message and answers
   * them, forever.
   */
  private readonly spoken: { text: string; at: number }[] = [];

  constructor(options: IMessageOptions) {
    this.handle = options.handle;
    this.dbPath = options.dbPath;
    this.pollMs = options.pollMs ?? 2000;
    this.sender = options.sender ?? sendViaMessages;
    this.now = options.now ?? Date.now;
    if (options.timezone) this.timezone = options.timezone;
  }

  async start(): Promise<void> {
    this.reader = new ThreadReader({
      handle: this.handle,
      path: this.dbPath,
    });
    // From here on, not from the beginning of the thread.
    this.watermark = this.reader.watermark();
    this.timer = setInterval(() => {
      void this.poll();
    }, this.pollMs);
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.reader?.close();
    this.reader = undefined;
  }

  onMessage(handler: MessageHandler): void {
    this.messageHandler = handler;
  }

  onApproval(handler: ApprovalHandler): void {
    this.approvalHandler = handler;
  }

  setAuthorizer(isAuthorized: SenderAuthorizer): void {
    this.isAuthorized = isAuthorized;
  }

  async send(_recipientId: string, msg: OutboundMessage): Promise<void> {
    const text = renderForText(msg, this.timezone);
    if (!text) return;
    this.remember(text);
    await this.sender(this.handle, text);
  }

  async requestApproval(
    _recipientId: string,
    req: ApprovalRequest,
  ): Promise<void> {
    this.pending.set(req.id, textAsk(req));
    const text = approvalText(req);
    this.remember(text);
    await this.sender(this.handle, text);
  }

  /** Read whatever is new, and turn it into a message or a decision. */
  async poll(): Promise<void> {
    if (!this.reader) return;
    let fresh: ThreadMessage[];
    try {
      fresh = this.reader.since(this.watermark);
    } catch {
      // A locked or rotated database is a reason to try again shortly, not to
      // bring the surface down.
      return;
    }
    for (const message of fresh) {
      this.watermark = Math.max(this.watermark, message.rowId);
      if (this.wasSpoken(message.text)) continue;
      await this.deliver(message);
    }
  }

  private async deliver(message: ThreadMessage): Promise<void> {
    if (this.isAuthorized && !this.isAuthorized(this.handle)) return;

    const decision = parseDecision(message.text);
    const ask = decision ? this.pending.get(decision.id) : undefined;
    if (decision && ask) {
      const settled = textDecision(decision, ask);
      if (typeof settled === "string") {
        const said = notTaken(settled, decision.id);
        this.remember(said);
        await this.sender(this.handle, said);
        return;
      }
      this.pending.delete(decision.id);
      await this.approvalHandler?.({ ...settled, deciderId: this.handle });
      return;
    }

    await this.messageHandler?.({
      channel: this.name,
      senderId: this.handle,
      // Its row alone may come again in a Messages database made anew.
      id: `row-${message.rowId}-${Math.round(message.at)}`,
      text: message.text,
    });
  }

  /** Note something KOS said, and forget what is too old to still echo. */
  private remember(text: string): void {
    const at = this.now();
    this.spoken.push({ text, at });
    while (this.spoken.length && at - this.spoken[0]!.at > ECHO_WINDOW_MS) {
      this.spoken.shift();
    }
  }

  /**
   * Was this KOS's own message coming back?
   *
   * Tested rather than consumed, because one send lands in the thread twice:
   * the copy Messages recorded as sent, and the copy delivered back to the
   * same account a moment later. Observed on a real self-thread, one send
   * wrote ROWIDs 155091 and 155092. Consuming the first match left the second
   * to be answered as though the owner had typed it.
   *
   * The cost is that an owner who repeats KOS's exact words inside the window
   * is not heard. That is rare, and quieter than KOS replying to itself.
   */
  private wasSpoken(text: string): boolean {
    const at = this.now();
    return this.spoken.some(
      (s) => s.text === text && at - s.at <= ECHO_WINDOW_MS,
    );
  }
}
