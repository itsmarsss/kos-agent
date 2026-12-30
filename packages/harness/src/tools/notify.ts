import { createHash, randomUUID } from "node:crypto";

import { messageKeysIn, quietWords } from "@kos/shared";

import { MESSAGE_LIMITS } from "../channels/types.js";
import type {
  MessageButton,
  MessageCard,
  MessageTarget,
  ModalSpec,
  Sender,
} from "../channels/types.js";
import { approvedAs, caller, guestOrigin, isOwnerTurn, scheduledJob, turnTaint } from "../kernel/caller.js";
import type { KosModule } from "../modules/loader.js";
import { requireServices } from "../modules/loader.js";

/**
 * The `notify` tool module: say something on the surface the owner is on.
 *
 * This used to be one string to one person. KOS is a bot, and a bot that can
 * only DM its owner in plain text cannot do the ordinary things a bot does:
 * post to the channel a question came from, put a card up that reads as
 * something rather than a wall of text, or offer a button instead of asking
 * the reader to type a reply.
 *
 * Three things are new and each is separately optional, so the plain call is
 * still the plain call:
 *
 * - `to` picks where. Default is the owner, which is the only destination
 *   that needs no permission; anywhere else is a message somewhere the owner
 *   may not be watching, so it escalates to an approval.
 * - `card` is a title, a body and labelled fields, rendered as an embed where
 *   the surface has them and as text where it does not.
 * - `buttons` come back. A press is delivered to a conversation as a message,
 *   so the whole turn machinery answers it, and `replyTo` says which
 *   conversation that is.
 *
 * Every call sends a message. There is no held-for-later shape: a card is a
 * message with a card in it, which is the only reading that survived contact
 * with anyone using it.
 */

/** What a press is delivered to, when the caller does not say. */
export type PressRouter = (
  button: { id: string; label: string },
  replyTo?: string,
) => string;

export interface NotifyPayload {
  text: string;
  target: MessageTarget;
  card?: MessageCard;
  buttons?: MessageButton[];
  /** Sent from a turn that read text the owner did not write: no link previews and no remote pictures, which a surface fetches and so could carry data out. */
  noPreviews?: boolean;
  /** The blob speaking, when it is one; the kernel fills this in, not the tool. */
  from?: Sender;
  /**
   * The conversation whose place on the server this goes to, in place of
   * the owner's inbox: a scheduled run's own, when it named nowhere. A
   * surface with no such place sends it to the owner as before.
   */
  place?: string;
  /** Mention the owner where it lands in a place, as news they must not miss; a DM notifies them already. */
  ping?: boolean;
  /** Posted without a notification and never with a ping: news the owner reads when they next look. */
  silent?: boolean;
  /** The scheduled job whose run sent it, with its place: a blob's job speaks in the blob's channel, not a thread of its own. */
  job?: number;
  /** A standing notice this is news of, by key: a silent one edits the last one posted under the key where the surface can. */
  notice?: string;
  /** A job's fixed post, its values already escaped for the surface: sent as it is, read for no markup of KOS's own, pinging nobody. */
  fixed?: boolean;
  /** A notice of KOS's own (ops/notice.ts), shown character for character. */
  literal?: boolean;
}

/** What a surface says it did with a message: the id of a post, and where it went when that was not where asked. */
export interface NotifySent {
  id?: string;
  delivered?: string;
}

/** Whether a call named where to send: "owner" said outright is an address, leaving it out is not. */
function addressed(raw: unknown): boolean {
  return raw !== undefined && raw !== null && raw !== "";
}

/** Whether a call ends its run quietly instead of sending: it names `quiet` at all, even wrongly. */
function endsQuietly(input: Record<string, unknown>): boolean {
  return input.quiet !== undefined && input.quiet !== null;
}

/**
 * A scheduled run's "nothing for the owner this time", said rather than
 * implied, whatever the job was written to do.
 *
 * A job written to post with notify that ends having posted nothing is
 * judged as having failed: that is how a message written as the reply, or
 * a forgotten notify, is caught. A job that posts only when there is news
 * ends most runs with nothing to say, and its reply cannot tell that from
 * forgetting, so the run says so here, with why. It posts nothing, and the
 * run's closing words are not shown either: a run that ends any other way
 * with nothing sent has its reply shown to the owner as what it had to say.
 *
 * Refused outside a scheduled run, where nothing judges what was posted and
 * not calling notify already says it; and refused beside anything a message
 * is made of, since a call that both posts and does not is a guess either way.
 */
function quietEnding(input: Record<string, unknown>): string {
  if (scheduledJob() === undefined) {
    throw new Error("quiet is for a scheduled run with nothing to post this time; here, just do not call notify");
  }
  const reason = quietWords(input);
  if (!reason) throw new Error("quiet takes why nothing is posted, in a few words");
  const sent = messageKeysIn(input);
  if (sent.length) {
    throw new Error(`quiet posts nothing, so it takes no ${sent.join(", ")}: send the message without quiet, or call quiet alone`);
  }
  return `Posted nothing: ${reason}. The run is recorded as choosing not to post.`;
}

/** What a scheduled turn is told about the quiet ending, on either engine. */
/** What a run of a job with a fixed post is told of it, on either engine: where it goes, and that it is the way to post there. */
export function fixedPostNote(to: string): string {
  return `This job has a fixed post the owner set, to ${to}. Post there with notify({template: true}) and nothing else in the call: KOS fills it from the job's own rows and sends it without asking, even after this run reads outside text. Words of your own to that place ask the owner first.`;
}

export const QUIET_ENDING_NOTE =
  "A scheduled run with nothing for the owner this time ends with notify({quiet: why}) and nothing else, instead of a message or a reply saying so; this holds even when its instructions say to send nothing or end with no output.";

export interface NotifyToolDeps {
  /** Mint the token a press comes back on, and record where it belongs. */
  routePress?: (
    button: {
      id: string;
      label: string;
      modal?: ModalSpec;
      ephemeral?: boolean;
    },
    replyTo?: string,
  ) => string;
  /** The project a chat belongs to, if any: a press may go to another chat of the caller's own project. */
  projectOf?: (conversationId: string) => string | undefined;
  /** Whether only the owner reads where this goes, as the server's permissions say now; unknown is no. */
  ownerAlone?: (target: MessageTarget) => boolean;
  /** Scheduled jobs' fixed posts, by job id: absent where nothing stores them. */
  jobPosts?: JobPosts;
}

/** The row a fixed post is filled from. */
export interface PostRow {
  table: string;
  rowid: number;
}

/** A scheduled job's fixed post (cron/posttemplate.ts), as notify({template: true}) sends it. */
export interface JobPosts {
  /** Where the job's post template is stored to go, or undefined when it has none. */
  destination(job: number): string | undefined;
  /** The job's template filled from its query's first row, escaped for `to`, and that row; throws saying why it cannot be. */
  fill(job: number, to: string): Promise<{ text: string; row: PostRow }>;
  /** Why this row is the owner's to decide (a cell the post reads was written by a run that read outside text), or false; false too when the owner set the job to trust its rows. */
  heldRow(job: number, row: PostRow): string | false;
  /** Why this row would have been held, when the owner set the job to post it without asking all the same (PostTemplate.trustRows), or false. */
  trustedRow(job: number, row: PostRow): string | false;
  /** A post of a row held but for trustRows went out: kept in the audit log. */
  postedTrusted(job: number, row: PostRow, why: string, to: string): void;
  /** The owner said yes to posting this row: its marks the template reads are cleared. */
  vouch(job: number, row: PostRow): void;
}

/** What a template call is stamped with when judged, so the owner's yes is to that post of that row in that run: never the model's to set. */
const STAMPED = ["heldRow", "post", "run"] as const;
/** Each run's key, by the run's own taint (one object a run's calls share). */
const runKeys = new WeakMap<object, string>();
/** The runs that have sent their job's fixed post, by key: one each, the oldest let go past a few hundred. */
const postedRuns = new Set<string>();
const POSTED_RUNS_MAX = 500;

function runKey(): string | undefined {
  const run = turnTaint();
  if (!run) return undefined;
  let key = runKeys.get(run);
  if (!key) runKeys.set(run, (key = randomUUID()));
  return key;
}

function notePosted(key: string): void {
  postedRuns.add(key);
  if (postedRuns.size > POSTED_RUNS_MAX) postedRuns.delete(postedRuns.values().next().value!);
}

/** A held template call's stamp: the row, why, and the hash of the exact post the owner is shown. */
interface HeldStamp extends PostRow {
  why: string;
  hash: string;
}

/** The held row a template call was stamped with, when it was. */
function stampedRow(input: Record<string, unknown>): HeldStamp | undefined {
  const held = input.heldRow as Partial<HeldStamp> | undefined;
  return held && typeof held.table === "string" && typeof held.rowid === "number" && typeof held.why === "string" && typeof held.hash === "string" ? (held as HeldStamp) : undefined;
}

/** The hash a post's exact words are bound by: what the owner saw is what is sent. */
function postHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * A template call as judged: what the model set in the stamped keys
 * dropped, this run's key set, and, when the row it would post is held,
 * that row, the exact post (shown whole on the ask) and its hash.
 */
async function stampTemplate(input: Record<string, unknown>, deps: NotifyToolDeps): Promise<Record<string, unknown>> {
  if (!templated(input)) return input;
  const out = { ...input };
  for (const key of STAMPED) delete out[key];
  const run = runKey();
  if (run) out.run = run;
  const job = scheduledJob();
  const stored = job === undefined ? undefined : deps.jobPosts?.destination(job);
  if (job === undefined || !deps.jobPosts || !stored) return out;
  let filled: { text: string; row: PostRow };
  try {
    filled = await deps.jobPosts.fill(job, addressed(input.to) ? String(input.to) : stored);
  } catch {
    // What cannot be filled is refused, with why, when the call runs.
    return out;
  }
  // A trusted row goes unasked to its stored place alone: sent elsewhere it asks, and the yes is bound to the post as any held one's.
  const elsewhere = addressed(input.to) && !sameDestination(String(input.to), stored);
  const why = deps.jobPosts.heldRow(job, filled.row) || (elsewhere && deps.jobPosts.trustedRow(job, filled.row));
  if (why) {
    out.post = filled.text;
    out.heldRow = { ...filled.row, why: `${why}; the post, exactly as it would go, is this call's post`, hash: postHash(filled.text) };
  }
  return out;
}

/** Whether a call posts its job's fixed template rather than words of its own. */
function templated(input: Record<string, unknown>): boolean {
  return input.template === true;
}

/**
 * Why a template post asks, or false.
 *
 * The model never writes a template post's words and its values arrive
 * escaped, so a post of the job's own template to the job's own destination
 * asks nothing, however tainted the run or public the channel. Sent anywhere
 * else it is a deviation, and asks like any message the owner did not set up.
 */
function templateDeviation(input: Record<string, unknown>, deps: NotifyToolDeps): string | false {
  if (!addressed(input.to)) return false;
  const job = scheduledJob();
  const stored = job === undefined ? undefined : deps.jobPosts?.destination(job);
  if (!stored) return false;
  return sameDestination(String(input.to), stored) ? false : "posts this job's template somewhere other than where it is stored to go";
}

/** Why the job's own template, sent where it is stored to go, is still the owner's to decide each time: the row it was stamped with. */
function templateHeld(input: Record<string, unknown>): string | false {
  return (templated(input) && stampedRow(input)?.why) || false;
}

/**
 * A message to a place only the owner reads is a message to the owner: it
 * asks nothing, unless a guest's words are behind it.
 */
function toOwnerAlone(input: Record<string, unknown>, deps: NotifyToolDeps): boolean {
  if (guestOrigin() !== undefined || !deps.ownerAlone) return false;
  try {
    return deps.ownerAlone(parseTarget(input.to));
  } catch {
    return false;
  }
}

/** Whether a press may go to `to` from the calling chat: the chat itself, or another of the same project. */
function sameProject(to: string, from: string | undefined, projectOf: NotifyToolDeps["projectOf"]): boolean {
  if (!from) return false;
  if (to === from) return true;
  const mine = projectOf?.(from);
  return mine !== undefined && projectOf?.(to) === mine;
}

/** Keys a card is made of. Anything else the caller invented is reported. */
const CARD_KEYS = new Set([
  "title", "body", "url", "color", "footer", "imageUrl", "thumbnailUrl", "fields",
]);

/**
 * Keys on a card that mean nothing here.
 *
 * A card's shape used to be described only in prose, so an agent would write
 * its fields as top-level keys -- {title, Status, Timezone, ...} -- and get
 * back a card with only a title and no sign that the rest had been dropped.
 * Reported rather than silently reshaped: guessing which invented key was
 * meant to be a field is how a typo becomes content.
 */
function strayCardKeys(raw: unknown): string[] {
  if (typeof raw !== "object" || raw === null) return [];
  return Object.keys(raw as Record<string, unknown>).filter(
    (key) => !CARD_KEYS.has(key),
  );
}

function asCard(raw: unknown): MessageCard | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const input = raw as Record<string, unknown>;
  const str = (key: string): string | undefined =>
    typeof input[key] === "string" && input[key] !== "" ? (input[key] as string) : undefined;
  const fields = Array.isArray(input.fields)
    ? input.fields.flatMap((f) => {
        if (typeof f !== "object" || f === null) return [];
        const field = f as Record<string, unknown>;
        if (typeof field.name !== "string" || typeof field.value !== "string") return [];
        return [
          {
            name: field.name,
            value: field.value,
            ...(field.inline === true ? { inline: true } : {}),
          },
        ];
      })
    : [];
  const card: MessageCard = {
    ...(str("title") ? { title: str("title")! } : {}),
    ...(str("body") ? { body: str("body")! } : {}),
    ...(str("url") ? { url: str("url")! } : {}),
    ...(typeof input.color === "number" ? { color: input.color } : {}),
    ...(str("footer") ? { footer: str("footer")! } : {}),
    ...(str("imageUrl") ? { imageUrl: str("imageUrl")! } : {}),
    ...(str("thumbnailUrl") ? { thumbnailUrl: str("thumbnailUrl")! } : {}),
    ...(fields.length ? { fields } : {}),
  };
  return Object.keys(card).length ? card : undefined;
}

/** A card with nothing a surface fetches on its own: its link, its picture and its thumbnail. */
export function withoutFetches(card: MessageCard): MessageCard | undefined {
  const { url: _url, imageUrl: _image, thumbnailUrl: _thumb, ...kept } = card;
  return Object.keys(kept).length ? kept : undefined;
}

function asModal(raw: unknown): ModalSpec | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const input = raw as Record<string, unknown>;
  const title = typeof input.title === "string" ? input.title : "";
  const fields = Array.isArray(input.fields)
    ? input.fields.flatMap((f) => {
        if (typeof f !== "object" || f === null) return [];
        const field = f as Record<string, unknown>;
        const id = typeof field.id === "string" ? field.id : "";
        const label = typeof field.label === "string" ? field.label : "";
        if (!id || !label) return [];
        return [
          {
            id,
            label,
            ...(field.style === "paragraph" ? { style: "paragraph" as const } : {}),
            ...(typeof field.placeholder === "string"
              ? { placeholder: field.placeholder }
              : {}),
            ...(field.required === false ? { required: false } : {}),
            ...(typeof field.value === "string" ? { value: field.value } : {}),
            ...(typeof field.maxLength === "number"
              ? { maxLength: field.maxLength }
              : {}),
          },
        ];
      })
    : [];
  if (!fields.length) return undefined;
  return { title: title || "Details", fields };
}

function asButtons(raw: unknown): MessageButton[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((b) => {
    // A bare string is a label and nothing else, which is what an agent
    // writes when it is thinking about the reader rather than the schema.
    // Dropping it left a message whose text promised buttons that were not
    // there.
    if (typeof b === "string") {
      return b.trim() ? [{ label: b.trim() }] : [];
    }
    if (typeof b !== "object" || b === null) return [];
    const button = b as Record<string, unknown>;
    if (typeof button.label !== "string" || !button.label.trim()) return [];
    const style = button.style;
    return [
      {
        label: button.label,
        ...(typeof button.id === "string" && button.id ? { id: button.id } : {}),
        ...(typeof button.url === "string" && button.url ? { url: button.url } : {}),
        ...(style === "primary" || style === "secondary" || style === "success" || style === "danger"
          ? { style }
          : {}),
        ...(asModal(button.modal) ? { modal: asModal(button.modal)! } : {}),
        ...(button.ephemeral === true ? { ephemeral: true } : {}),
      },
    ];
  });
}

/**
 * A surface that is wired here but not connected right now: Discord before
 * its login has finished, or after the gateway dropped it.
 *
 * Its own kind of error so the kernel can tell it from "no such surface". The
 * first is the owner's channel being briefly out of reach, which a notice on
 * the dashboard covers; the second is an address that does not exist here,
 * which nothing covers. Before they were told apart, a job caught up at boot
 * hit the first, the caretaker read it as a failure of the job, and a fix
 * chat spent a turn finding there was nothing to fix.
 */
export class SurfaceDownError extends Error {
  constructor(
    readonly surface: string,
    connected: string[],
  ) {
    super(`the ${surface} surface is not connected right now. Connected: ${connected.join(", ") || "none"}.`);
    this.name = "SurfaceDownError";
  }
}

/** Whether a surface answered that it did not take a message (Discord's and Twilio's own 4xx): it was surely not sent. */
export function refusedSend(err: unknown): err is Error & { status: number } {
  const status = err instanceof Error ? (err as { status?: unknown }).status : undefined;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 408;
}

/**
 * Where a message is addressed: which surface, and where on it.
 *
 * The first segment names the surface, which is a channel adapter: "discord",
 * and whatever is connected alongside it later. What follows says where on
 * that surface. Both are optional and the common case is neither:
 *
 *   (omitted) | owner        the owner, wherever they already are
 *   discord                  the owner, on Discord specifically
 *   discord:channel:123      that channel on Discord
 *   channel:123              that channel, on whichever surface is wired
 *   user:456                 that person
 *
 * A bare number is refused rather than guessed at: a user id and a channel id
 * look identical, and delivering to the wrong one is a message in public that
 * was meant to be private.
 */
export function parseTarget(raw: unknown): MessageTarget {
  if (raw === undefined || raw === null || raw === "" || raw === "owner") {
    return { kind: "owner" };
  }
  if (typeof raw !== "string") throw new Error("to must be a string");

  const parts = raw.split(":").filter((p) => p !== "");
  const head = parts[0]!;

  /*
   * Not a destination, and one that gets invented anyway.
   *
   * "reply" reads as a place to send to, so it gets tried, and it used to
   * name a real thing here. Falling through to the surface check answered
   * "no reply surface here", which reads as a broken bridge rather than a
   * word that does not mean anything. Answering a press already goes back to
   * whoever pressed, so there is nothing to ask for.
   */
  if (head === "reply" || head === "interaction") {
    throw new Error(
      `${head} is not a destination. Leave "to" out: while you are answering a press, that already goes back to whoever pressed, privately if the button asked for it.`,
    );
  }

  // A destination with no surface: whichever one is wired.
  if (head === "channel" || head === "user") {
    const id = parts[1];
    if (!id) throw new Error(`${head} needs an id, as "${head}:<id>"`);
    return { kind: head, id };
  }

  /*
   * Otherwise the head names a surface. It has to look like a name: a bare
   * number is an id someone forgot to say the kind of, and reading it as a
   * surface would turn "send this to 123456789" into a message addressed to
   * nowhere, reported as a success.
   */
  if (!/^[a-z][a-z0-9_-]*$/i.test(head)) {
    throw new Error(
      `unrecognised destination: ${raw}. Use "owner", a surface like "discord", or "channel:<id>" / "user:<id>".`,
    );
  }
  const surface = head;
  if (parts.length === 1 || parts[1] === "owner") return { surface, kind: "owner" };
  const kind = parts[1];
  if (kind !== "channel" && kind !== "user") {
    throw new Error(
      `unrecognised destination: ${raw}. Use "${surface}", "${surface}:channel:<id>" or "${surface}:user:<id>".`,
    );
  }
  const id = parts[2];
  if (!id) throw new Error(`${kind} needs an id, as "${surface}:${kind}:<id>"`);
  return { surface, kind, id };
}

/** Whether two destinations are the same place: compared as parsed, so two spellings of one place agree. */
export function sameDestination(a: string, b: string): boolean {
  try {
    const x = parseTarget(a.trim());
    const y = parseTarget(b.trim());
    return x.kind === y.kind && x.id === y.id && (x.surface ?? "") === (y.surface ?? "");
  } catch {
    return false;
  }
}

/**
 * True when this call speaks somewhere the owner did not choose.
 *
 * Keyed on whom, never on which surface: a message to the owner asks nothing
 * whether it goes to Discord or anywhere else, and a message to a channel is
 * KOS speaking in public on any surface at all.
 */
export function sendsElsewhere(input: Record<string, unknown>): boolean {
  try {
    return parseTarget(input.to).kind !== "owner";
  } catch {
    // A destination that does not parse fails in the tool with a message
    // saying so. Treating it as risky here would ask for approval first.
    return false;
  }
}

/**
 * What a message reads as where there is no card: the title, then the body,
 * then the text. Used by any surface that has only prose, including the
 * dashboard notice a message falls back to when no channel is wired.
 */
/**
 * Something the owner is told, as a notification on their devices shows it
 * (a browser's web push): the words, who says them, and the chat they belong
 * to. Raised beside the surface's own message, whichever surface that is.
 */
export interface OwnerNotice {
  text: string;
  /** The blob or schedule speaking, by name. */
  from?: string;
  /** The conversation it is about, for the notification to open. */
  place?: string;
  /** The dashboard address its button opens ("#/usage"), opened before the conversation. */
  open?: string;
  kind: "notice" | "reminder";
  /** Written by a turn that read text the owner did not write: said as its speaker's, never as KOS's own. */
  outside?: boolean;
}

export function noticeText(payload: NotifyPayload): string {
  const parts = [payload.text];
  const card = payload.card;
  if (card) {
    if (card.title) parts.push(`**${card.title}**`);
    if (card.body) parts.push(card.body);
    for (const field of card.fields ?? []) parts.push(`${field.name}: ${field.value}`);
    if (card.footer) parts.push(card.footer);
  }
  const text = parts.filter(Boolean).join("\n\n");
  return payload.from ? `${payload.from.name}: ${text}` : text;
}

/**
 * What the call did, in the words the agent will act on.
 *
 * "sent" was the whole result, which says nothing about where it went, what
 * it carried, or what comes back. An agent that cannot tell a delivered
 * message from a held one, or a button that answers from a link that does
 * not, guesses -- and it guessed wrong the first time anyone watched.
 */
export function describeSend(args: {
  target: MessageTarget;
  /** What the surface said about delivery, when it knows better than we do. */
  delivered?: string;
  text: string;
  card?: MessageCard;
  buttons: MessageButton[];
  landsIn?: string;
  stray: string[];
}): string {
  const { target, card, buttons } = args;

  const where =
    args.delivered ??
    `Sent to ${
      target.kind === "owner" ? "the owner" : `${target.kind} ${target.id}`
    }${target.surface ? ` on ${target.surface}` : ""}.`;

  const carried: string[] = [];
  if (args.text) carried.push("text");
  if (card) {
    const fields = card.fields?.length ?? 0;
    carried.push(
      fields ? `a card with ${fields} field${fields === 1 ? "" : "s"}` : "a card",
    );
  }
  if (buttons.length) {
    carried.push(`${buttons.length} button${buttons.length === 1 ? "" : "s"}`);
  }

  const notes: string[] = [];
  const pressable = buttons.filter((b) => !b.url);
  if (pressable.length) {
    notes.push(
      `Presses arrive as a message${args.landsIn ? ` in ${args.landsIn}` : ""}; your answer goes back to whoever pressed.`,
    );
    const forms = pressable.filter((b) => b.modal);
    if (forms.length) {
      notes.push(
        `Opens a form: ${forms.map((b) => `"${b.label}"`).join(", ")}.`,
      );
    }
    const priv = pressable.filter((b) => b.ephemeral);
    if (priv.length) {
      notes.push(
        `Answers privately: ${priv.map((b) => `"${b.label}"`).join(", ")}.`,
      );
    }
  }
  if (buttons.some((b) => b.url)) {
    notes.push("Link buttons send nothing back.");
  }

  // What will not survive the surface, said here rather than discovered by
  // the reader seeing a form with its last box missing.
  if (buttons.length > MESSAGE_LIMITS.buttons) {
    notes.push(
      `Only the first ${MESSAGE_LIMITS.buttons} buttons are shown; the rest were dropped.`,
    );
  }
  for (const button of buttons) {
    const fields = button.modal?.fields.length ?? 0;
    if (fields > MESSAGE_LIMITS.modalFields) {
      notes.push(
        `The form on "${button.label}" has ${fields} boxes and only the first ${MESSAGE_LIMITS.modalFields} are shown.`,
      );
    }
  }
  if (args.stray.length) {
    notes.push(
      `Ignored on the card: ${args.stray.join(", ")}. Named values go in fields: [{name, value}].`,
    );
  }

  return [where, carried.length ? `Carrying ${carried.join(", ")}.` : "", ...notes]
    .filter(Boolean)
    .join(" ");
}

/**
 * The job's fixed post: its stored template, filled by KOS from its stored
 * query and sent to its stored destination, or to `to` once the owner has
 * said yes to that. Nothing of the call's own goes into it.
 */
async function templatePost(input: Record<string, unknown>, send: (payload: NotifyPayload) => Promise<string | undefined>, deps: NotifyToolDeps): Promise<string> {
  const job = scheduledJob();
  if (job === undefined) throw new Error("template sends a scheduled job's fixed post, from that job's own run");
  const own = [...messageKeysIn(input).filter((key) => key !== "to"), ...(endsQuietly(input) ? ["quiet"] : [])];
  if (own.length) throw new Error(`template posts the job's stored words alone, so it takes no ${own.join(", ")}: call it with template alone, or send words of your own without it`);
  const stored = deps.jobPosts?.destination(job);
  if (!deps.jobPosts || !stored) throw new Error("this job has no post template; the owner sets one on its schedule (dashboard or kos cron template)");
  // One a run: a run that posts its board twice is not doing what the owner set up, and a repeat could spell out what it read.
  // The key it was stamped with when judged, so a post the owner approved later counts as its run's.
  const run = typeof input.run === "string" ? input.run : runKey();
  // Taken before anything is awaited, so two sends of one run (an approved call, and its waiting turn) cannot both pass.
  if (run && postedRuns.has(run)) throw new Error("this run has sent its fixed post already; a job's fixed post goes out once a run");
  if (run) notePosted(run);
  try {
    const to = addressed(input.to) ? String(input.to) : stored;
    const target = parseTarget(to);
    const filled = await deps.jobPosts.fill(job, to);
    const text = filled.text;
    // Judged again on the row filled: it may not be the row judged before, or a run may have written it since.
    const held = deps.jobPosts.heldRow(job, filled.row);
    const asked = stampedRow(input);
    const approved = approvedAs.getStore() !== undefined && asked !== undefined;
    if (approved && (asked.table !== filled.row.table || asked.rowid !== filled.row.rowid || asked.hash !== postHash(text))) {
      throw new Error("nothing was sent: the post is not the one you approved any more (its row was rewritten, or another row comes first); the next run asks again");
    }
    const vouched = approved;
    if (held && !vouched) throw new Error(`nothing was sent: ${held}, since this call was judged`);
    // Judged before a yes clears the row's marks: an approved post sent elsewhere is the owner's yes, not their trust.
    const trusted = held || vouched ? false : deps.jobPosts.trustedRow(job, filled.row);
    // Trust is for the stored place alone: a yes to send elsewhere given while the row was clean saw no post, so this one is not sent.
    if (trusted && !sameDestination(to, stored)) throw new Error(`nothing was sent: ${trusted}, and this post goes somewhere other than where it is stored to go; the next run asks again`);
    if (vouched) deps.jobPosts.vouch(job, filled.row);
    // A marked row, approved or trusted, still came from outside text: its addresses draw no preview, whatever this run read.
    const quiet = turnTaint()?.tainted === true || held !== false || vouched || trusted !== false;
    const delivered = await send({ text, target, fixed: true, ...(quiet ? { noPreviews: true } : {}) });
    if (trusted) deps.jobPosts.postedTrusted(job, filled.row, trusted, to);
    const said = describeSend({ target, ...(delivered ? { delivered } : {}), text, buttons: [], stray: [] });
    return `${said} It was this job's fixed template, filled from its rows.${trusted ? " Its row came from outside text; it went without asking because the owner set this job to trust its rows." : ""}`;
  } catch (err) {
    // Nothing went out: the run may still send its post.
    if (run) postedRuns.delete(run);
    throw err;
  }
}

export function createNotifyModule(deps: NotifyToolDeps = {}): KosModule {
  return {
    manifest: {
      name: "notify",
      version: "2.0.0",
      provides: [{ kind: "tool", name: "notify", version: "2.0.0" }],
      riskTier: "safe",
    },
    activate(ctx) {
      const services = requireServices(ctx);
      ctx.registerTool(
        {
          name: "notify",
          description:
            "Send a message on the owner's messaging surface. Plain text by default. " +
            "Add `card` for a titled block with fields, and `buttons` for something to " +
            "press. Say a thing once: the text introduces and the card holds the named values, never both " +
            "with the same words. Times in the owner's timezone, in words, as tool results give them. " +
            "`to` picks the surface and where on it: omit for the owner wherever " +
            "they already are, or, from a scheduled run, for the job's own place (its thread, " +
            'or the blob\'s channel); "owner" for the owner directly, "discord" for the owner on Discord, "discord:channel:<id>" ' +
            "to post in a channel, which needs approval. A press comes back as a message " +
            "in the conversation named by `replyTo`, so say what a button means in its " +
            "label. A scheduled run with nothing for the owner this time calls notify " +
            "with `quiet` and the reason alone, instead of a message.",
          inputSchema: {
            type: "object",
            properties: {
              text: { type: "string" },
              to: {
                type: "string",
                description:
                  "omit for the default (the owner; from a scheduled run, its own place), owner to reach the owner directly, reply (make this the shape of the answer you are about to give, rather than a second message), channel:<id>, or user:<id>",
              },
              card: {
                type: "object",
                description:
                  "A titled block. Named values go in fields, not as keys of their own.",
                properties: {
                  title: { type: "string" },
                  body: { type: "string" },
                  url: { type: "string" },
                  color: { type: "number", description: "0xRRGGBB" },
                  footer: { type: "string" },
                  imageUrl: { type: "string" },
                  thumbnailUrl: { type: "string" },
                  fields: {
                    type: "array",
                    description: "the named values, in order",
                    items: {
                      type: "object",
                      properties: {
                        name: { type: "string" },
                        value: { type: "string" },
                        inline: { type: "boolean" },
                      },
                      required: ["name", "value"],
                    },
                  },
                },
              },
              buttons: {
                type: "array",
                description:
                  "Something to press. A label alone is enough; a url makes it a link, which nothing comes back from. A modal opens a form first and sends what was typed. The press, and anything typed, comes back to you as a message and your answer goes to whoever pressed it.",
                items: {
                  type: "object",
                  properties: {
                    label: { type: "string" },
                    id: { type: "string" },
                    url: { type: "string" },
                    style: {
                      type: "string",
                      enum: ["primary", "secondary", "success", "danger"],
                    },
                    ephemeral: {
                      type: "boolean",
                      description:
                        "the answer to this press is shown only to whoever pressed it",
                    },
                    modal: {
                      type: "object",
                      description:
                        "open a form on press and send what was typed, for an answer that is not one of a fixed few",
                      properties: {
                        title: { type: "string" },
                        fields: {
                          type: "array",
                          description: "at most five",
                          items: {
                            type: "object",
                            properties: {
                              id: {
                                type: "string",
                                description: "name the answer comes back under",
                              },
                              label: { type: "string" },
                              style: {
                                type: "string",
                                enum: ["short", "paragraph"],
                              },
                              placeholder: { type: "string" },
                              required: { type: "boolean" },
                              value: { type: "string", description: "prefilled" },
                              maxLength: { type: "number" },
                            },
                            required: ["id", "label"],
                          },
                        },
                      },
                      required: ["title", "fields"],
                    },
                  },
                  required: ["label"],
                },
              },
              replyTo: {
                type: "string",
                description:
                  "conversation a press is delivered to; defaults to this one",
              },
              template: {
                type: "boolean",
                description:
                  "only in a scheduled run of a job with a post template: true posts the job's fixed post, filled by KOS from its rows, to its stored destination, with nothing else in the call. It asks nothing, even after reading outside text",
              },
              quiet: {
                type: "string",
                description:
                  "only in a scheduled run with nothing to post this time: why, in a few words, and nothing else in the call. Posts nothing; the run records that it chose not to post",
              },
            },
          },
        },
        async (input) => {
          if (templated(input)) {
            const send = services.notify;
            if (!send) throw new Error("no notify channel is wired");
            return templatePost(input, send, deps);
          }
          if (endsQuietly(input)) return quietEnding(input);
          const text = typeof input.text === "string" ? input.text : "";
          // After outside text, a picture or a link the surface would fetch is an address that could carry what the turn read.
          const tainted = turnTaint()?.tainted === true;
          const given = asCard(input.card);
          const card = tainted && given ? withoutFetches(given) : given;
          if (!text && !card) throw new Error("notify requires text or a card");
          if (!services.notify) throw new Error("no notify channel is wired");

          const target = parseTarget(input.to);
          const replyTo = typeof input.replyTo === "string" ? input.replyTo : undefined;
          // A turn not the owner's (a guest's, a schedule's) sends a press to
          // its own chat or another of its project, never further: a button
          // planted elsewhere would run its press in a chat the turn cannot
          // reach, the owner's private one.
          if (replyTo && !isOwnerTurn() && !sameProject(replyTo, caller.getStore(), deps.projectOf)) {
            throw new Error("a press can go to this chat or another in its project; only the owner's own turn sends one elsewhere, so leave replyTo out and it comes back here");
          }
          const buttons = asButtons(input.buttons).map((button) => {
            if (button.url) return button;
            if (!deps.routePress) {
              throw new Error(
                "this surface cannot take a button back, so send a link or ask in the text",
              );
            }
            return {
              ...button,
              token: deps.routePress(
                {
                  id: button.id ?? button.label,
                  label: button.label,
                  ...(button.modal ? { modal: button.modal } : {}),
                  ...(button.ephemeral ? { ephemeral: true } : {}),
                },
                replyTo,
              ),
            };
          });

          // A schedule's run that names nowhere speaks in its own place (the
          // job's thread, the blob's channel), not the owner's inbox; "owner"
          // or a surface said outright still reaches the owner directly.
          const from = caller.getStore();
          const job = scheduledJob();
          const place = !addressed(input.to) && job !== undefined && from ? from : undefined;
          const delivered = await services.notify({
            text,
            target,
            ...(place ? { place, job } : {}),
            ...(card ? { card } : {}),
            ...(buttons.length ? { buttons } : {}),
            ...(tainted ? { noPreviews: true } : {}),
          });

          return describeSend({
            target,
            ...(delivered ? { delivered } : {}),
            text,
            ...(card ? { card } : {}),
            buttons,
            ...(replyTo ? { landsIn: replyTo } : {}),
            stray: strayCardKeys(input.card),
          });
        },
        {
          floor: "safe",
          // Messaging the owner is the whole point and asks nothing. Posting
          // anywhere else is KOS speaking in a place the owner did not choose,
          // which is a decision for the owner rather than for the agent.
          // A quiet ending sends nothing, so it asks nothing; one that names a destination is refused in the tool.
          // A job's fixed post to its stored destination is the owner's own words and the job's own rows: it asks only when sent elsewhere.
          escalate: (input) => (templated(input) ? templateDeviation(input, deps) || templateHeld(input) : !endsQuietly(input) && sendsElsewhere(input) && !toOwnerAlone(input, deps) ? "a message to somewhere other than you" : false),
          // The same line holds a chat's Auto: a message anywhere but to the owner asks.
          // Its rows written by a run that read outside text: the owner decides each one, nothing saved covers it.
          held: (input) => templateHeld(input),
          // Judged on the row it would post, and in this run: see stampTemplate.
          stamp: (input) => stampTemplate(input, deps),
          beyondAuto: (input) => (templated(input) ? templateDeviation(input, deps) || templateHeld(input) : !endsQuietly(input) && sendsElsewhere(input) ? "messages someone besides you" : false),
          // The message is the point: once its chat has stopped, a yes still sends it, its card warning so.
          detached: "runs",
        },
      );
    },
  };
}

/** The plain module, for a host that wires no press routing. */
export const notifyModule: KosModule = createNotifyModule();
