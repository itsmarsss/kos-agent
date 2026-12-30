import type { ActionHome, AskBar, AskDetached, AskSecret, AskTargets, HadMessage, OffCard, OwnerLine, TaintSource } from "@kos/shared";

import type { Attachment } from "../kernel/attachments.js";
import type { MessageRoom, Quote } from "../models/types.js";

/**
 * Channel adapters connect KOS to messaging surfaces (Discord first, SMS later,
 * voice eventually). The agent loop is channel-agnostic: it speaks these
 * modality-neutral message shapes, and an adapter translates them to and from a
 * concrete surface.
 */

/** What a conversation made for a surface's thread starts as. */
export interface ConversationSeed {
  projectSlug?: string;
  title?: string;
  /** The surface's thread the owner started, which the chat stands for from then on: bound, so none is made beside it. */
  threadId?: string;
  /** A guest-visible place's own room, made the first time a guest speaks there. */
  room?: RoomSeed;
}

/**
 * Where a room stands, as the surface knows it: the chat the place is bound
 * to (its home, whose project and brief the room takes), the binding key of
 * the channel that says who may read it (a thread's parent's), and the
 * place's name, for the room's title.
 */
export interface RoomSeed {
  home: string;
  key: string;
  name: string;
}

/**
 * A room bound to a chat, project or blob that no longer exists. Its
 * message is said to whoever spoke there, since it is the answer: "this
 * channel is bound to one that is gone", not "something went wrong".
 */
export class BindingGoneError extends Error {
  override name = "BindingGoneError";
  /** `words`: the message as it stood when its chat was deleted under it, where it waited there. */
  constructor(
    message: string,
    readonly words?: string,
  ) {
    super(message);
  }
}

/**
 * Words still waiting behind a turn when the owner pressed Stop: not run, and
 * its message is said to whoever sent them, since it is the answer, and each
 * surface gives the words back for it.
 */
export class StoppedUnreadError extends Error {
  override name = "StoppedUnreadError";
  /** `words` are the message as it stood when the Stop landed. `shut` when the kill switch was the Stop. `back`: what the kernel is told once they are in a box again (`tookBack`). */
  constructor(
    readonly words: string,
    shut = false,
    readonly back?: string,
  ) {
    super(shut ? "Not sent: KOS was shut off before it read this." : "Not sent: Stop was pressed before KOS read this.");
  }
}

/** What was asked cannot be done now, and none of it was: its message says why to the owner who asked, as it stands. */
export class RefusedError extends Error {
  override name = "RefusedError";
}

/** One of the owner's messages sent again from a surface: the message's `text` in its place, or, with `retry`, its own words. */
export interface SentAgain {
  line: OwnerLine;
  retry?: true;
  /** Into a copy of the chat, which stays as it is. */
  copy?: true;
}

/** A channel's name for a title, the way the layout names one: "My Garden" is my-garden. */
export function channelName(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 90) || "channel";
}

/** Said on a turn's story, and in its chat, when a restart cut the turn short. */
export const INTERRUPTED_LINE = "-# interrupted by a restart";

/** A chat made from a thread the owner started on Discord is this and the thread's id. */
export const OWNER_THREAD_PREFIX = "discord:thread:";

/**
 * A guest-visible channel or thread's own chat is this and the place's id:
 * a room apart from the owner's working chat the place is bound to, so a
 * guest's turn reads only what was said there.
 */
export const ROOM_PREFIX = "discord:room:";

/** The room chat of a place on the surface, by the place's id. */
export function roomConversationId(placeId: string): string {
  return `${ROOM_PREFIX}${placeId}`;
}

/** The place a room chat stands for, or nothing for any other chat. */
export function roomPlaceOf(conversationId: string): string | undefined {
  return conversationId.startsWith(ROOM_PREFIX) ? conversationId.slice(ROOM_PREFIX.length) || undefined : undefined;
}
/**
 * How old a message read on KOS's return may be and still run. Older, it is
 * not run: what was asked an hour ago may no longer be wanted, and it would
 * run with the owner's full reach on nobody's say-so now. Its room and its
 * chat are told, to send again.
 */
export const LATE_RUN_MS = 10 * 60_000;

export interface InboundMessage {
  /** Adapter name that received the message, e.g. "discord". */
  channel: string;
  /** Channel-native sender id (mapped to a KOS user by the identity layer). */
  senderId: string;
  text: string;
  /**
   * Native thread identifier, when the surface has threads. Each key maps to
   * its own conversation, so a threaded surface needs no switch command. Leave
   * unset on a single-stream surface like a DM, where the user switches with
   * `/switch` instead.
   */
  conversationKey?: string;
  /**
   * The conversation this message belongs to, when the surface knows it
   * exactly: a channel KOS bound to a project, a blob or itself. Where
   * `conversationKey` says "a stream of this surface's own", this says
   * "that one", and the turn runs there.
   */
  conversationId?: string;
  /** How to make that conversation when it is not there yet: a thread no chat has been made for. */
  newIn?: ConversationSeed;
  /**
   * Images and text files sent with the message. A photo of a receipt is a
   * perfectly ordinary way to tell KOS something, so a surface that drops them
   * is a surface where half of what you send goes unseen.
   */
  attachments?: Attachment[];
  /**
   * Not the owner: a member of a channel the owner opened to guests. The
   * turn runs in the owner's chat, told whose words these are and to treat
   * them as a guest's.
   */
  guest?: Guest;
  /** Where on the surface it was said, when the surface has rooms, so the transcript can say so. */
  room?: MessageRoom;
  /** Members named in the words, each as the words now name them and by id, so the turn knows who @name is. */
  members?: { id: string; name: string }[];
  /**
   * What the surface knows of where this was said that the words do not:
   * the Chrome side panel, the tab beside it. Told to this turn and not
   * kept, since it is true of the moment rather than of the conversation.
   */
  context?: string;
  /**
   * The context says only where the words were said (the tab or app beside
   * a device's chat), so it rides with them when they are taken into a turn
   * already running, rather than holding them until that turn ends.
   */
  contextRides?: true;
  /** The words were heard by a device's microphone, not typed: never a command, and marked so on the message kept. */
  spoken?: true;
  /**
   * Heard while KOS worked the device that heard them. They steer the work as the owner's words, and the turn that
   * takes them is tainted with them as with text off the screen: a microphone cannot tell the owner from the room.
   */
  duringSession?: true;
  /** The context quotes text the owner did not write (a tab's title, a reply to someone else): the turn it starts is tainted with it. */
  contextTaint?: TaintSource;
  /** What the owner quoted with the words (text selected on a page) and where from: kept with the message, never as their words. */
  quote?: Quote;
  /**
   * What others said in the room since the chat last heard it: kept beside
   * the words as untrusted room talk, so a later turn still knows it, and
   * never read as the words themselves.
   */
  roomTalk?: string;
  /** Sent while KOS was away and read on its return: the answer says so. */
  late?: boolean;
  /** The surface's own id for it, one for each message (`messageIdOf`): KOS runs it once, however often it comes. */
  id?: string;
  /** Its words and files as a hash, where the surface has its own; else KOS makes one. */
  print?: string;
  /** The owner sent it again themselves: it runs if KOS has it as not run. */
  again?: boolean;
  /** Not a new message but one of the chat's sent again: its words are words, never a command. */
  rewind?: SentAgain;
  /** When it was sent, in ms: a late message older than LATE_RUN_MS is not run. */
  sentAt?: number;
  /** Read on return and too old to run: what each said, for one note to list. The rest of the message is the newest of them. */
  missed?: string[];
  /**
   * Adapter-private handle (e.g. Discord Message) for reactions/edits.
   * Runtime must not inspect this; only the adapter's acknowledge() may.
   */
  native?: unknown;
}

/**
 * A card attached to a message: a title, a body, and labelled fields.
 *
 * Modality-neutral on purpose. Discord renders it as an embed; a surface with
 * no notion of one renders the same content as text, so an agent that decides
 * to use a card does not have to know where the message is going.
 */
export interface MessageCard {
  title?: string;
  body?: string;
  url?: string;
  /** Accent colour as 0xRRGGBB, where the surface has one. */
  color?: number;
  /** `code` draws a literal message's value (a path, a hash) as code. */
  fields?: { name: string; value: string; inline?: boolean; code?: boolean }[];
  footer?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
}

/**
 * Something to press. `id` comes back on the press, and is the agent's own
 * name for what it means; `url` makes it a link instead, which nothing comes
 * back from.
 */
/**
 * What a message may carry, as a contract rather than one surface's rule.
 *
 * These are Discord's numbers, and they are here rather than in the adapter
 * so the tool can tell the agent what will not fit before the adapter quietly
 * drops it. A surface with tighter limits trims further; none may promise
 * more.
 */
export const MESSAGE_LIMITS = {
  /** Buttons on one message. */
  buttons: 25,
  /** Boxes in one form. */
  modalFields: 5,
  /** Labelled values on a card. */
  cardFields: 25,
} as const;

/** One box in a form. */
export interface ModalField {
  /** Name the answer comes back under. */
  id: string;
  label: string;
  /** A line or a box. Default is a line. */
  style?: "short" | "paragraph";
  placeholder?: string;
  required?: boolean;
  /** Prefilled, for an edit rather than a blank form. */
  value?: string;
  maxLength?: number;
}

/**
 * A form the reader fills in before anything is sent.
 *
 * Buttons ask a question with a fixed set of answers. A form is for the
 * answers that are not fixed: a note, an amount, a name. Without one the only
 * way to collect that is to ask in prose and hope the reply is parseable.
 */
export interface ModalSpec {
  title: string;
  /** At most five, which is what the surface allows. */
  fields: ModalField[];
}

export interface MessageButton {
  label: string;
  id?: string;
  url?: string;
  /** Runs a scheduled job by its id when pressed, the same as Run now on the dashboard. Owner only. */
  cron?: number;
  style?: "primary" | "secondary" | "success" | "danger";
  /**
   * Open a form on press, and send what was typed rather than only the fact
   * of the press.
   */
  modal?: ModalSpec;
  /**
   * The answer to this press is for whoever pressed it and nobody else.
   *
   * Decided when the button is sent rather than when it is pressed: the
   * surface has to be told before the work starts, and by the time there is
   * an answer it is too late to make it private.
   */
  ephemeral?: boolean;
  /**
   * What the press comes back on, assigned by the harness rather than by
   * whoever asked for the button.
   *
   * Part of the button rather than an intersection bolted on at one call
   * site: a button travels through the reply as well as through notify, and
   * a shape the type does not admit to is one that gets dropped on the way.
   */
  token?: string;
}

/**
 * Who is speaking, when it is not KOS itself: a blob, by its name and its
 * colour. The surface shows it as a tag in its own idiom, so a message from
 * the recap blob reads as the recap blob's and not as KOS's.
 */
export interface Sender {
  name: string;
  /** #rrggbb, the blob's body as the dashboard draws it. */
  colour?: string;
  /** The blob's face as a PNG, base64, for a surface that can show a picture beside the name. */
  avatar?: string;
  /** A picture by address, for a speaker who already has one somewhere: the owner, as Discord knows them. */
  avatarUrl?: string;
  /**
   * The webhook several speakers share in a channel, when they wear one face:
   * a project's orchestrator and its agents speak through KOS's, each under
   * its own name per message, rather than one webhook each (a channel holds
   * fifteen).
   */
  hook?: string;
}

export interface OutboundMessage {
  /**
   * Files sent with the words, where the surface can carry them: a Discord
   * message takes them as uploads; a surface that cannot names them.
   */
  files?: Attachment[];
  text: string;
  card?: MessageCard;
  buttons?: MessageButton[];
  from?: Sender;
  /** Posted without a notification: the owner's own words shown back to them, which nobody needs to be buzzed for. */
  silent?: boolean;
  /** From a turn that read text the owner did not write: the surface makes no link preview, which it would fetch. */
  noPreviews?: boolean;
  /** A job's fixed post, its values escaped for this surface already: sent as written, with no markup of KOS's own read into it and no one pinged. */
  fixed?: boolean;
  /** A notice of KOS's own (ops/notice.ts): a title and its facts, text from outside among them, shown character for character with nothing read as markup, a mention or a link. */
  literal?: boolean;
  /** A literal message mentions the owner in front of its title. */
  ping?: boolean;
  /** The chat it was said in, for a surface whose buttons act back on it. */
  conversationId?: string;
  /**
   * A standing notice it is news of, by key. Posted with a notification, it
   * becomes the notice; silent, it is written over the last one, where the
   * surface can edit what it posted and that is still there.
   */
  notice?: string;
}

/**
 * Where a message goes.
 *
 * "owner" is the default and the only one that needs no permission: it is the
 * person KOS belongs to. Anything else is a message somewhere the owner may
 * not be watching, which is why the tool escalates it.
 */
/**
 * Where a message goes: which surface, and where on it.
 *
 * The surface is a channel adapter by name -- discord, and whatever else is
 * connected later. Omitted means wherever the owner already is, which is the
 * ordinary case and the one that needs no thought.
 *
 * Where on it is separate, because it is the part that decides permission: a
 * message to the owner asks nothing wherever it is sent, and a message to a
 * channel is KOS speaking somewhere the owner did not pick, on any surface.
 */
export interface MessageTarget {
  /** Adapter name. Absent means whichever surface is wired. */
  surface?: string;
  /** Whom, on that surface. */
  kind: "owner" | "user" | "channel";
  /** Native id, for a user or a channel. */
  id?: string;
}

/** A button that was pressed, on its way back to the conversation that sent it. */
export interface ButtonPress {
  /** The agent's own id for the button, as given when it was sent. */
  buttonId: string;
  label: string;
  /** Opaque token the runtime uses to find where the press belongs. */
  token: string;
  /** Channel-native id of whoever pressed it. */
  pressedBy: string;
  /** Set when the presser is a guest of the channel rather than the owner. */
  guest?: Guest;
  /**
   * The room chat of the place a guest pressed in. A guest's press runs
   * there alone, and only for a button of the room's own project.
   */
  room?: string;
  /** What that room starts as, when the press is the first a guest made there. */
  newIn?: ConversationSeed;
}

/** What anyone but the owner is told when they reach for something of the owner's. */
export const OWNER_ONLY = "Only the owner can do this.";

/** Someone in a channel who is not the owner, as the surface names them. */
export interface Guest {
  id: string;
  name: string;
}

/**
 * How to answer a press, handed to whoever handles one.
 *
 * A surface may hold the presser waiting on a spinner, and it will not hold
 * one for long: Discord wants an acknowledgement within seconds and a real
 * answer within minutes. So answering is a sequence -- ask for the form, say
 * you are working, then say the thing -- rather than a value returned.
 */
export interface PressResponder {
  /**
   * Put a form in front of the presser and wait for it. Resolves with what
   * they typed, or undefined if they closed it or took too long.
   */
  openForm(modal: ModalSpec): Promise<Record<string, string> | undefined>;
  /**
   * Say the work has started, before doing it. Whether the answer is private
   * has to be settled here, because the surface is told at this point.
   */
  working(opts?: { ephemeral?: boolean }): Promise<void>;
  /** The answer. */
  send(msg: OutboundMessage): Promise<void>;
  /**
   * Another message into the same interaction, before the answer.
   *
   * This is the only way to reach the presser privately: a surface can make
   * an interaction response private, and cannot make an ordinary message
   * private at all. So a card sent during a press has to come through here
   * rather than as a message of its own.
   */
  followUp(msg: OutboundMessage): Promise<void>;
}

export interface ApprovalRequest {
  /** Pending-action id from the approval queue. */
  id: string;
  /** Human-readable description of the risky action awaiting a decision. */
  text: string;
  /** Tool name (for rich surfaces / embeds). */
  tool?: string;
  /** Structured or JSON args. */
  args?: string | Record<string, unknown>;
  reason?: string | null;
  /** When it lapses if nobody decides, epoch ms: a turn waiting on it takes the silence as a no then. */
  expiresAt?: number;
  /** A picture of what it would act on, base64 JPEG, for surfaces that can show one. */
  picture?: string;
  /** What the agent said just before it asked, in its own words. */
  why?: string;
  /** What to call the ids in the arguments: a channel's name, a chat's title, a job's name. */
  names?: (kind: string, id: string) => string | undefined;
  /** Where the asking chat's file paths land, so the card names the place a path really is. */
  where?: ActionHome;
  /**
   * Who is asking: the chat the action belongs to, by the name the owner
   * knows it by (a blob's title, a project's name, KOS itself). A prompt
   * without it is a command with no one behind it, and a yes to that is a
   * yes to anyone.
   */
  asker?: Asker;
  /** The rule a yes-and-remember keeps, when the call's shape can be named: a surface offers "always" by it. */
  rule?: { tool: string; scope: string | null; project: string | null; job?: number };
  /** A browser ask that acts in the owner's own Chrome, not KOS's browser: a card says where. */
  yours?: boolean;
  /** It always asks (it places a secret): no surface offers a remembered yes for it. */
  asksAlways?: boolean;
  /** It asks even in a chat set to act on its own; a surface may say so. */
  beyondAuto?: boolean;
  /** Why only a press of its button approves it, as the host judged it; null for one a key may. */
  barred?: AskBar | null;
  /** A yes is as good as full access: a surface that shows less than the whole card offers no Approve for it. */
  fullAccess?: boolean;
  /** The secret a secrets tool's ask places, and where, for a card's secret block; never a value. */
  secret?: AskSecret;
  /** No turn waits on the answer: a yes runs it and its result goes to its chat, which the card warns of. */
  detached?: AskDetached;
  /** Asked again from Runs after its run failed: when it was first asked, which the card says. */
  againAt?: number;
  /** The owner's timezone, for that time on a host whose clock is another. */
  timeZone?: string;
  /** What the asking turn read that the owner did not write: the card says so in one line. */
  taint?: readonly TaintSource[];
  /** Only that reading kept Auto or a saved yes from covering it: the card says so plainly. */
  heldByTaint?: boolean;
  /** The elements a browser call's refs point at, as the turn's looks named them. */
  targets?: AskTargets;
}

/** Who settled an ask and when, as a settled prompt says it. */
export interface ApprovalDecided {
  /** A name for whoever decided: "you", "auto mode". */
  by?: string;
  /** When, epoch ms. */
  at?: number;
}

export interface Asker {
  name: string;
  conversationId: string;
}

export interface ApprovalDecision {
  id: string;
  approved: boolean;
  /** Channel-native id of whoever decided. */
  deciderId: string;
  /** Approve, and stop asking for this shape. */
  remember?: boolean;
  /** The one-time code typed into the card of an ask for one; held in memory, never stored or logged. */
  code?: string;
  /** The yes was a key's and not its button's: the host judges it again, and may leave it asked. */
  keyed?: true;
  /** From an app too old to say whether a key gave the yes: judged as a key's. */
  unmarked?: true;
  /** Given away from the opened card: judged again as it is given, and its call runs as Auto would run it. */
  from?: OffCard;
}

/**
 * Live turn presence: show progress while the agent works, then replace with
 * the final reply. Discord uses reactions + an editable status message; plain
 * adapters may no-op and let the runtime send() the reply.
 */
/** What a story carries beside its words. */
export interface StoryExtra {
  /** The chat is in Auto: the story says so, as its answer does, where no mode chip shows. */
  auto?: boolean;
  /** The newest picture a step took, base64 JPEG, for a surface that shows it beside the story. */
  picture?: { id: number; image: string };
  /** A step began or changed: to a live surface, sent before anything that follows it (an approval's card), not when next due. */
  now?: true;
  /** Who is speaking, by name, when it is not the chat's own voice: a blob addressed by name, answering from its own thread. */
  from?: string;
}

export interface TurnPresence {
  /**
   * The surface draws the running turn in place, words as they arrive: a
   * reply with no step in it is told too, whole, and the story stands until
   * the finished chat takes its place. Without it a story is a message of its
   * own, worth sending once the turn has taken a step.
   */
  readonly live?: true;
  update(status: string, extra?: StoryExtra): Promise<void>;
  /**
   * The finished answer. A message rather than a string, so a turn can answer
   * with a card and buttons instead of having to send them alongside.
   * `waiting` when the turn is not finished but held on the owner's decision:
   * the answer says so, and the rest of the turn follows it. `heard` when
   * the message was taken into the turn already running, whose answer
   * follows: only that it was heard is said here.
   */
  complete(reply: OutboundMessage, how?: { waiting?: boolean; heard?: boolean }): Promise<void>;
  /** `unread`: the turn never began, a Stop having taken the words first; they are these, as they stood, for a surface with a box to give them back to. `gone`: the chat they were for is not there any more. Answers false where the words are neither back nor kept to be given back. */
  fail(message: string, unread?: string, gone?: boolean): Promise<void | boolean>;
  /** Optional: the turn is over and its story is told; a surface that keeps it for a restart lets it go. */
  close?(): void;
}

export type MessageHandler = (msg: InboundMessage) => Promise<void> | void;
/** How an ask went once a decision on it was taken: as decided, or as it already had been elsewhere. */
export interface ApprovalSettled {
  outcome: ApprovalOutcome;
  already?: boolean;
  /** Already decided, and on this surface rather than the dashboard. */
  here?: boolean;
  /**
   * The approved action and the turn it resumes, still running once the
   * decision is recorded: the prompt is labelled first, then this is waited.
   */
  done?: Promise<void>;
}

/** A yes given off its card that only the card may give: the ask still waits, and this is why, in a sentence. */
export interface ApprovalRefused {
  refused: string;
}

export type ApprovalHandler = (
  decision: ApprovalDecision,
) => Promise<ApprovalSettled | ApprovalRefused | void> | ApprovalSettled | ApprovalRefused | void;
export type ButtonPressHandler = (
  press: ButtonPress,
  respond: PressResponder,
) => Promise<void> | void;

/**
 * Is this channel-native sender allowed to talk to KOS? The runtime derives it
 * from the identity mapping; adapters only ask, never decide.
 */
export type SenderAuthorizer = (senderId: string) => boolean;

/** How an ask was settled: by the owner either way, or by nobody in time. */
export type ApprovalOutcome = "approved" | "denied" | "expired";

/**
 * A messaging surface. `requestApproval` renders an approve/deny prompt (native
 * buttons on Discord, a text reply elsewhere); the decision arrives via
 * `onApproval`. Adapters are started and stopped by the harness.
 */
export interface ChannelAdapter {
  readonly name: string;
  /**
   * Its chats are its own: /chats and /switch reach only the chats made on
   * this surface, not every chat of the owner's. The Chrome side panel is
   * one, a place of its own rather than a window onto the dashboard.
   */
  readonly contained?: boolean;
  /** Words a Stop took are kept for the device they came from until its box has them, so the chat needs no note of them. */
  readonly takesBack?: boolean;
  start(): Promise<void>;
  stop(): Promise<void>;
  /**
   * Optional: whether the surface can reach anyone right now. Wired but not
   * connected (logging in, dropped by its gateway) is not an error: a
   * message for the owner is left on the dashboard instead.
   */
  connected?(): boolean;
  onMessage(handler: MessageHandler): void;
  send(recipientId: string, msg: OutboundMessage): Promise<void>;
  /**
   * Optional: send somewhere other than a direct message to one person, which
   * for a bot on a server is most of the point of being on it. An adapter
   * without the notion refuses, and the caller is told rather than the message
   * being delivered somewhere it did not ask for.
   */
  sendTo?(target: MessageTarget, msg: OutboundMessage): Promise<{ id?: string } | void>;
  /** Optional: told when a button KOS sent was pressed. */
  onButton?(handler: ButtonPressHandler): void;
  requestApproval(recipientId: string, req: ApprovalRequest): Promise<void>;
  onApproval(handler: ApprovalHandler): void;
  /**
   * Optional: a decision was made somewhere else, so settle the prompt.
   *
   * A prompt sent here keeps its buttons until this surface is the one that
   * answers it. Decided from the dashboard, it sat there still offering a
   * choice that had already been made, and pressing it reported that the
   * action did not exist.
   */
  settleApproval?(id: string, outcome: ApprovalOutcome, decided?: ApprovalDecided): Promise<void>;
  /**
   * Optional: acknowledge an inbound message and return a presence handle so
   * the runtime can show progress and edit the final reply in place.
   */
  acknowledge?(msg: InboundMessage): Promise<TurnPresence | undefined>;
  /** Optional: a message came again that KOS has, by its id, and nothing runs; how it stands. */
  repeated?(msg: InboundMessage, standing: HadMessage): Promise<void>;
  /**
   * Optional: receive the authorization predicate at start, so a surface with
   * native UI (Discord buttons) can refuse an unauthorized sender before it
   * mutates any state. The runtime enforces the same check regardless.
   */
  setAuthorizer?(isAuthorized: SenderAuthorizer): void;
}
