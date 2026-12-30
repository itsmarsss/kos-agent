import {
  Fragment,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { AnimatePresence, LayoutGroup, m } from "motion/react";
import { ASK, commandIn, type CommandSpec, MODE_WORDS, NEEDS_CHAT, CHAT_HEAD_WORDS, type ChatMode, DASHBOARD_SENDER, fileRef, type HadMessage, mayBeginSecret, mayKeep, MESSAGE_MENU_WORDS, MESSAGE_WORDS, type MessageMenuEntry, ownLineState, ownWords, OTHER_WORDS, messageKey, newMessageId, type OwnerLine, ownMessageId, runningTail, secretsIn, stepMechanics, summarizeAction, timeMarks, TRUSTED_AGAIN, type UndoTurn, CHAT_ASKS, startsChat, chatAgeSaid } from "@kos/shared";
import { announce, backIn, type BoxModel, type ChipOption, type Draft, type Edit, type Edited, EMPTY_DRAFT, GivenBack, BoxLine, EditingLine, BrowserRecognizer, dictated, browserSpeech, ChatFlags, ChatHeadButton, ChatTokens, COMPOSER_ROWS, type Crumb, fromFoot, GrowMore, heldItems, holdWords, HEARD_MARK_ID, type HeardMark, keptInChat, saidOfChat, KosLink, Menu, MenuFacts, type MenuItem, MessageBox, MessageMark, MessageWord, type MenuMessage, micAccess, NavIcon, NotFound, type OverflowItem, PageBar, type PageStatus, rise, showAt, showWaiting, toast, TranscriptLoading, Unconfirmed, type KeptMessage, type Quoted, QuoteLine, unquoted, type Recognizer, turnWords, useAutoGrow, useBoxVoice, useEditing, useGrowing, useHeardBox, useMessageMenu, wordsIn, newDrafts, useHeldMenu, VoiceNote, useSheetDrag, useSheetMode, useStopping, Waiting, Leaves } from "@kos/kit";
import { keep, peek } from "./resource.js";
import { voiceConsent } from "./voiceconsent.js";
import { ArchiveIcon, RowGroup, type BlockActions, ChatIcon, Chips, ClockIcon, Field, MessageTime, SearchField, SheetFoot, When, Timed, TimeLine, card, ChevronLeft, CloseIcon, ComposeIcon, Count, ease, EmptyChat, EmptyState, Face, faceLookOf, HashIcon, IconButton, KOS_SEED, listItem, Markdown, MentionNames, moodOf, MoreIcon, PanelIcon, RefChip, spring, stagger, StatusDot, StepPicture, useFocusTrap, useKosLook, useOverlayScroll, WrenchIcon, topGround, useTopGround } from "@kos/kit";

import { PictureGallery } from "./Lightbox.js";
import { PendingAsk } from "./PendingAsk.js";
import { PhoneChatHead } from "./PhoneChatHead.js";
import { SecretOffer, useSecretGate, type Offers } from "./SecretOffer.js";

import { useChatMemory } from "./chatmemory.js";
import { byAttention, groupChats, isBusy, placeOf, projectSummary } from "./chattree.js";
import { AgentPanel, type BlobControls } from "./AgentPanel.js";
import { ConfirmButton } from "./kit.js";
import { type ColumnSpec, useColumn } from "./columnwidth.js";
import { Gutter } from "./Gutter.js";
import { NewProjectDialog, type NewProjectDialogProps } from "./NewProjectDialog.js";
import { railRowKeys, railSearchKeys } from "./railkeys.js";
import { ProjectMark } from "./ProjectMark.js";
import { ProjectPanel } from "./ProjectPanel.js";
import { ArtifactRail, ArtifactSheet, ArtifactStrip, type RailOwner, useArtifactTitles, useOwnedArtifacts } from "./ArtifactRail.js";
import { ArtifactViewer, afterViewer, rootChatId, type ViewerHandle } from "./ArtifactsPage.js";
import { chatIdOf } from "./artifactowner.js";
import { PANEL_ROOM, panelWidthFor, usePanelDrawer, useWidthOf } from "./paneldrawer.js";
import { ArtifactOpen, type ArtifactOpeners } from "./ArtifactStep.js";
import { RailGroup, useRailFolds } from "./RailGroup.js";
import {
  api,
  HttpError,
  UnreadError,
  type CronJob,
  type Attachment,
  type ChatEvent,
  type Conversation,
  type PageSummary,
  type BrowserTabInfo,
  type BuildRecord,
  type PendingAction,
  type PendingMessage,
  type Project,
  type DiscordChannel,
} from "./api.js";
import { answeredAside, retireAsides, waitingAsides, waitingRows, type Aside } from "./asides.js";
import { tabName } from "./address.js";
import { useAttachments, useDropZone, useFilePicker, type ChatFiles } from "./Attachments.js";
import { AttachmentStrip, type StripItem } from "./AttachmentStrip.js";
import { AWAY_ID } from "./HostBanner.js";
import { OriginLine, surfaceName } from "./OriginLine.js";
import { MODELS_HREF, useChatModel } from "./chatmodel.js";
import { useChatMode } from "./chatmode.js";
import { HighlightedInput } from "./HighlightedInput.js";
import {
  applySuggestion,
  AutocompleteMenu,
  readTrigger,
  useSuggestions,
  type Suggestion,
  type Trigger,
} from "./Autocomplete.js";
import { MessageTurn } from "./MessageTurn.js";
import { UndoSheet } from "./UndoSheet.js";
import { undoAnchors } from "./undoAnchors.js";
import { EarlierButton, JumpToLatest, useAwayFromLatest } from "./ThreadEnds.js";
import { useBackCloses } from "./backcloses.js";
import { useKeptScroll } from "./scrollmemory.js";
import { usePhoneStack } from "./phonestack.js";
import { answering, pause, Unreached, useReach } from "./reach.js";
import { useStable } from "./stable.js";
import { chatHand, chatKept, leftHere } from "./chatkept.js";
import { PhoneChatList } from "./PhoneChatList.js";
import { projectListed, shownArchive, type ListedChat } from "./phonelist.js";
import { projectMenu } from "./projectmenu.js";
import { useProjectOps } from "./projectops.js";
import { ProjectEdit } from "./ProjectEdit.js";

import {
  clearProgress,
  settleProgress,
  seedProgress,
  useProgress,
  onNote,
  onTurnEnd,
  onRenamed,
  type Live,
} from "./progress.js";
import { LiveFoot, LiveTurn } from "./LiveTurn.js";
import { ChatRow } from "./ChatRow.js";
import { ActivityDot, buildDot, QueuedMark } from "./StatusDot.js";
import { Signed } from "./signed.js";
import { isTurnItem, stretchesOf, TurnSteps } from "./TurnSteps.js";
import { ChatConfig } from "./ChatConfig.js";
import { Modal } from "./Modal.js";
import { HandoffForm } from "./HandoffForm.js";
import { useFound } from "./found.js";
import { stillThere } from "./gonepages.js";
import { goBack, goTo, openRoot, replaceHash } from "./navhistory.js";
import { hrefFor, parseRoute, type ChatShow } from "./routes.js";
import { useHashParam, withParams } from "./hashparams.js";
import { composerKeyDown, unsentHome, useStickToBottom } from "./composer.js";

/**
 * The chats page: a list that stays usable at fifty conversations, and the
 * selected one open beside it. Tabs in a slide-over stopped working somewhere
 * around five, which is why this exists as its own place rather than more
 * chrome bolted onto the panel.
 */

/** The page scoped to one project. See ChatsPageProps.project. */
export interface ProjectMode {
  slug: string;
  onOpenPage: (id: string) => void;
  onOpenFile: (path: string) => void;
  onError: (message: string) => void;
}

/** The page scoped to one blob. See ChatsPageProps.agent. */
export interface AgentMode {
  name: string;
  /** Out of the agent, back to the list: a phone's Back. */
  onBack: () => void;
  /** An older widget page from its list, which opens on its own page. */
  onOpenPage: (id: string) => void;
  onOpenFile: (path: string) => void;
  onError: (message: string) => void;
  /** The agent was removed from its panel: nothing is left to show here. */
  onRemoved: () => void;
}

export interface ChatsPageProps {
  /** KOS works a device of the owner's, or did a moment ago: what the microphone hears may be the room's (the status says). */
  overWork?: boolean;
  /** The microphone opened or closed here: the page's title says so. */
  onListening?: (on: boolean) => void;
  conversations: Conversation[];
  /** Manifest projects, so the rail shows a project even before it has an orchestrator conversation. */
  projects: Project[];
  activeId?: string;
  /** The chats have not been read yet: a chat's address shows where its thread will be, not the landing. */
  loading?: boolean;
  /** The landing was asked for (New chat): on a phone it takes the list's place, as an open chat does. */
  composing?: boolean;
  /** The kind a phone's list is cut to, and its page of archived chats: the address says them (routes.ts). */
  show?: ChatShow;
  inArchive?: boolean;
  /**
   * Every action waiting on the owner, so this chat can show the ones that
   * belong to it but are not in its transcript: a build's own requests come
   * from a sub-agent, not from a tool call the conversation made.
   */
  approvals: PendingAction[];
  /** Actions being decided right now. */
  deciding: ReadonlySet<number>;
  /** Coding sub-agents, so a chat that started one can link to it. */
  agents: BuildRecord[];
  onOpenAgent: (id: number) => void;
  /** The browser's tabs, so a chip can name one by its page rather than its id. */
  tabs?: BrowserTabInfo[];
  /** Every job, so a project's rail can show its own. */
  crons: CronJob[];
  /** Open the editor on a job, or on a new one for a project. */
  onEditCron: (job?: CronJob, projectSlug?: string) => void;
  /** Opens a chat; `made`: it as it was just made, before any list has it. */
  onOpen: (id: string, made?: Conversation) => void;
  /** A project row opens the project's workspace; its chat is one action from there. */
  onOpenProject: (slug: string) => void;
  /** An empty project from the rail's +, the same dialog the Projects page has. */
  onCreateProject?: NewProjectDialogProps["onCreate"];
  /** Delete a project from its row's menu; two presses, like deleting a chat. */
  onDeleteProject?: (slug: string) => Promise<void>;
  /**
   * Project mode: the page is scoped to one project. The rail lists its
   * orchestrator and agents (nothing else), the view is whichever of those
   * is open, and a third column holds the project's files, pages and tables.
   */
  project?: ProjectMode;
  /**
   * Agent mode: the page is one blob's. The rail is its thread
   * and the chats it has in projects, the view is its thread, and the third
   * column holds its file and schedule. Its thread stays off the Chats tab.
   */
  agent?: AgentMode;
  /** `/btw <question>`: ask it beside this chat, in the quick-question window. */
  onAside: (question: string) => void;
  /** A line of feedback shown briefly over the page: what a command just did. */
  onNotice: (text: string) => void;
  onChanged: () => void;
  onDecide: (pendingId: string, approved: boolean, remember?: boolean, code?: string, keyed?: boolean) => void;
  /**
   * A message handed to the server rather than typed here, shown until the
   * transcript has it. Without it a fix attempt opened on an agent thinking
   * about nothing, and the question it was answering appeared a minute later.
   */
  seed?: { id: string; text: string };
  /** Words to put in the composer once, as asking about a file from Files does; stamped so the same words can be asked again. */
  compose?: { text: string; n: number };
  /** The composer took them. */
  onComposed?: () => void;
}

/** A desk's bar while KOS cannot be reached. */
const AWAY: PageStatus = { tone: "warn", word: CHAT_HEAD_WORDS.away };

/** Each chat's box, kept while another page of the dashboard is open. In memory alone, but for words given back into one (`chatKept`): a draft may hold a secret. */
export const chatDrafts = newDrafts();
/** What was given back into them, and the place of each message among those that went: several given back stand in the order they were said. */
const chatGivenBack = new GivenBack(chatKept);
let chatSends = 0;
/** The files beside them, and what became of a secret in them. */
export const chatFiles: ChatFiles = new Map();
export const chatSecrets: Offers = new Map();
/** Those given back into a box as KOS never had them, which it may have yet: the box of each, and its place, with its files. */
export const chatLapsed = new Map<string, Lapsed>();
/** The message edited in each chat's box: until it is sent or let go, whatever is open meanwhile; words of the box's own once that message is gone. */
export const chatEdits = new Map<string, Edit<Reword>>();
/**
 * What is edited, and the `files` the box held, given back with its draft: a
 * message KOS has, by its line, said again there or `anew` in a copy of the
 * chat, the files it `carried` going along; or one that waited, `queued`, out
 * of its queue as it was sent.
 */
type Reword = { files: Attachment[] } & ({ line: OwnerLine; anew: boolean; carried: StripItem[] } | { queued: Taken });
/** One that waited, taken back: kept in this browser by its `id`, which it goes by when it is sent, until it is sent, put back or dropped. */
type Taken = Given & { files: Attachment[]; id: string };
interface Lapsed {
  chat: string;
  n: number;
  files: Attachment[];
}
/** The latest few, as their files are held with them. */
const LAPSED_MAX = 20;
export function lapse(mid: string, lapsed: Lapsed): void {
  chatLapsed.set(mid, lapsed);
  if (chatLapsed.size > LAPSED_MAX) chatLapsed.delete(chatLapsed.keys().next().value!);
}
/** Each message that did not reach KOS, or that nobody knows of yet, by its id and with the bubble that stands for it in its chat, for its Retry and Edit. */
export const chatUnsent = new Map<string, Map<string, Unsent>>();
function holdUnsent(chat: string, mid: string, unsent: Unsent | undefined): void {
  const rest = new Map(chatUnsent.get(chat));
  rest.delete(mid);
  chatUnsent.set(chat, unsent ? rest.set(mid, unsent) : rest);
}

/** What New chat's page sent into the chat it opened, until KOS has answered it: that chat's first read may come before the words are in it. */
const chatOpenings = new Map<string, Bubble>();

chatHand.typing = () => [...chatDrafts.boxes.values()].some((d) => d.text.trim()) || [...chatFiles.values()].some((files) => files.length > 0) || chatEdits.size > 0;

/** The words that opened a chat, while its events do not hold them yet. */
function openingOf(id: string, events: ChatEvent[]): ChatEvent[] {
  const words = chatOpenings.get(id);
  return !words || events.some((e) => e.kind === "message" && e.mid === words.mid) ? [] : [words];
}

/** A chat's events as KOS has them, with the owner's messages it does not have among them, each where it was sent: those that did not reach it, and the one that opened it. */
function withUnsent(id: string, events: ChatEvent[]): ChatEvent[] {
  const all = [...events];
  for (const e of [...[...(chatUnsent.get(id)?.values() ?? [])].map((u) => u.bubble), ...openingOf(id, events)]) {
    const sent = timeOf(e);
    const next = all.findIndex((x) => timeOf(x) > sent);
    all.splice(next < 0 ? all.length : next, 0, e);
  }
  return all;
}
/** Those KOS has after all stand in the chat, or among what waits there, as it has them: said once. */
function landed(id: string, has: readonly { mid?: string }[]): void {
  for (const { mid } of has) {
    if (mid === undefined || !chatUnsent.get(id)?.has(mid)) continue;
    holdUnsent(id, mid, undefined);
    chatKept.message(ownMessageId(DASHBOARD_SENDER, mid) ?? mid, undefined);
  }
}
const timeOf = (e: ChatEvent): number => (e.kind === "message" ? (e.at ?? 0) : 0);
/** What the menus know the words by that opened a turn running here, said somewhere else. */
const LIVE_SAID = "live-said";
/** Whether KOS has it: its place in the chat, and the owner's turns, are counted by those alone. */
const reached = (e: ChatEvent): boolean => e.kind !== "message" || e.unsent === undefined;
/** Whether it is one of the owner's turns, as rewind counts them. */
const isTurn = (e: ChatEvent): boolean => e.kind === "message" && e.role === "you" && reached(e);

/** The owner's turns KOS still holds, below the last divider: each as rewind names it, its words and its place among the events. */
function ownerLines(events: ChatEvent[], ownerAbove: number): { line: OwnerLine; text: string; i: number }[] {
  const divider = events.map((e) => e.kind).lastIndexOf("divider");
  let index = divider < 0 ? ownerAbove : 0;
  return events.flatMap((e, i) =>
    i > divider && isTurn(e) && e.kind === "message" ? [{ line: { index: index++, ...(e.mid !== undefined ? { mid: e.mid } : e.at !== undefined ? { at: e.at } : {}) }, text: e.text, i }] : [],
  );
}
/** The one a line names, wherever it stands by now. */
function lineIn(lines: ReturnType<typeof ownerLines>, line: OwnerLine): (typeof lines)[number] | undefined {
  const same = lines.filter((l) => (line.mid !== undefined ? l.line.mid === line.mid : line.at !== undefined ? l.line.at === line.at : l.line.index === line.index));
  return same.find((l) => l.line.index === line.index) ?? same[0];
}

/** How long a heard message waits to hear whether KOS works a device of the owner's: past it, it is taken as heard over that work. */
const WORK_ASKED_MS = 2_000;

/** What a message is besides what the composer holds: a block's Send, one that did not reach KOS sent again, or words just heard. */
interface Given {
  text: string;
  files?: Attachment[];
  /** What it was said about, as a queued message kept it. */
  quote?: Quoted;
  heard?: HeardMark;
  /** Heard, and typed on. */
  byHand?: true;
  /** Sent once already, by the owner: under this id, so that KOS runs it once. */
  again?: { id: string; n: number };
  /** Let past the offer over the box it was typed in. */
  offered?: true;
  /** Typed on New chat: KOS runs no command about a chat for it. */
  newChat?: true;
  /** The id it is kept by already. */
  id?: string;
}

type Bubble = ChatEvent & { kind: "message" };

/** A message in the thread that KOS may not have, its place among those that went, and what is sent again. */
interface Unsent {
  bubble: Bubble;
  given: Given & { again: { id: string; n: number } };
}

/** A message as it went: what is needed to say what became of it. */
interface Out extends Unsent {
  chat: string;
  command: boolean;
  midTurn: boolean;
  /** For a chat being opened: on its way into sight while none is. */
  opening?: true;
}

/** Whether the words an earlier page left were taken up yet: once for each page. */
export const chatPage = { began: false };
/** What a message of the owner's reads as in its chat, as it goes. */
const bubbleOf = (mid: string, text: string, files: Attachment[], quote?: Quoted): Bubble => ({
  kind: "message",
  role: "you",
  text,
  mid,
  at: Date.now(),
  ...(quote ? { quote } : {}),
  ...(files.length ? { attachments: files.map((f) => ({ name: f.name, ...(f.mediaType.startsWith("image/") ? { src: `data:${f.mediaType};base64,${f.data}` } : {}) })) } : {}),
});

/** The mark of one that waits, as KOS says it was heard. */
const markOf = (heard: PendingMessage["heard"]): HeardMark | undefined => heard && { duringSession: heard.duringSession === true, at: [Date.now()] };

/** Whether one asked back is out of its queue, by how it stands. KOS lists every message of this page's; one of another surface's that it does not list may have run. */
const outOfQueue = (id: string, had: HadMessage | undefined): boolean => (had ? had.standing === "dropped" : !id.includes(":"));

/** One out of its queue, kept as it stands in the box; as it was, where nothing is left of it there or what is may not be written. */
function keepTaken(chat: string, was: Taken, now?: Draft): void {
  const as = now?.text.trim() && mayKeep(now.text) && !mayBeginSecret(now.text) ? { words: now.text, mark: now.mark, byHand: now.byHand } : { words: was.text, mark: was.heard, byHand: was.byHand };
  const { words, mark, byHand } = as;
  chatKept.message(was.id, { chat, words, at: Date.now(), ...(was.quote ? { quote: was.quote } : {}), ...(was.files.length ? { files: true } : {}), ...(mark ? { mark } : {}), ...(byHand ? { byHand } : {}) }, now !== undefined);
}

/** Said where the words of a chat that is gone went to. */
const CHAT_GONE = "That chat is gone";

/**
 * How a message stands with KOS, as soon as it says; undefined where it never
 * had it. Only its own list says that, or a KOS from before there was one
 * (404). Any other answer is none: a KOS that starts, a proxy in front of it,
 * a sign-in that lapsed. It is asked again, or a message that waits in there
 * would run beside its copy.
 */
async function standingOf(id: string): Promise<HadMessage | undefined> {
  for (let time = 0; ; time++) {
    try {
      const { standings } = await api.standings([id]);
      if (standings) return standings[id];
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) return undefined;
      if (err instanceof Unreached) {
        await answering();
        continue;
      }
    }
    await pause(time);
  }
}

/** What listens on this page: the browser's own recognizer, where it has one. */
function pageRecognizer(): Recognizer | undefined {
  const engine = browserSpeech();
  return engine && new BrowserRecognizer(engine, navigator.language || "en-US", voiceConsent, () => micAccess(true));
}

/** What a running conversation is doing, for the list. */
function liveLabel(l: Live | undefined): string {
  if (!l) return "working";
  if (l.text) return "replying";
  if (l.congregation?.members.some((m) => m.status === "working")) return "gathering";
  const tool = l.steps.find((s) => s.kind === "tool" && !s.done);
  return tool && tool.kind === "tool" ? tool.tool : "thinking";
}

/**
 * A thread's state as a dot.
 *
 * An approval waiting on the owner comes first: a turn paused on one is
 * not ended, so the live view still says working, and the dot stayed blue
 * over the one thing that needed a hand. Then what the live view knows,
 * because it is ahead of the list's poll; then what the server said.
 */
/**
 * A chat row as a screen reader hears it: the title first, then its state
 * once, then when ("Fetch the status page, needs you, 1m ago"). The dot's
 * own label led and the text said the state again; "read" said nothing.
 */
export function chatRowWords(title: string, chat: Pick<Conversation, "activity" | "unread" | "updatedAt">, opts: { waiting?: boolean; working?: boolean; queued?: number } = {}): string {
  const state =
    opts.waiting || chat.activity === "needs-you" ? "needs you" : opts.working || chat.activity === "working" ? "working" : chat.activity === "error" ? "failed" : chat.unread ? "unread" : null;
  const queued = opts.queued ? `${opts.queued} queued` : null;
  return [title, state, queued, chatAgeSaid(chat.updatedAt)].filter(Boolean).join(", ");
}

function ThreadDot({
  live,
  chat,
  waiting,
}: {
  live: Live | undefined;
  chat: Pick<Conversation, "activity" | "lastError" | "unread">;
  /** An approval in this thread is waiting on the owner. */
  waiting?: boolean;
}): ReactElement | null {
  if (waiting || chat.activity === "needs-you") return <StatusDot state="needs-you" label="needs you" />;
  if (live && !live.ended) return <StatusDot state="working" label={liveLabel(live)} />;
  return <ActivityDot activity={chat.activity} error={chat.lastError} unread={chat.unread} />;
}

/** The message box of a chat not made yet, on a phone's New chat: no chat has this id. */
const NEW_BOX = "new";

/** What the landing's Send does with what was typed. */
export type LandingMode = "kos" | "chat" | "project";

/** Why a mode is not set from New chat while its words go to KOS's own chat. */
const KOS_MODE_WORDS = "Set in KOS's chat";

const LANDING_MODES: readonly ChipOption<LandingMode>[] = [
  ["kos", "Ask KOS", "KOS answers, and starts a chat or a project if it needs one"],
  ["chat", CHAT_HEAD_WORDS.newChat, "Opens a chat of its own with these words"],
  ["project", "New project", "Makes a project, and its chat, from this description"],
];

/** The rail's New chat starts a chat of the owner's own; Chats opened bare is KOS's front door. */
export function landingMode(composing: boolean): LandingMode {
  return composing ? "chat" : "kos";
}

/** What KOS's own chat is for, in place of the prompt it runs on. */
export const KOS_CHAT_LINE = "Tell KOS what you want done.";

/**
 * The one line under a chat's title. KOS's chat, a project's orchestrator
 * and Maintenance carry KOS's own prompt as their brief, written for the
 * model: KOS's line says what it is for, a project's is the project's
 * description, or none. Any other chat's brief is the owner's own, set in
 * Configure.
 */
export function chatLine(chat: Pick<Conversation, "kind" | "brief" | "projectSlug">, projects: readonly Pick<Project, "slug" | "description">[]): string | null {
  if (chat.kind === "orchestrator") return KOS_CHAT_LINE;
  if (chat.kind === "project") return projects.find((p) => p.slug === chat.projectSlug)?.description ?? null;
  return chat.brief ?? null;
}

export function ChatsPage({
  overWork = false,
  onListening,
  conversations,
  projects,
  activeId,
  loading = false,
  composing = false,
  show = "all",
  inArchive = false,
  approvals,
  deciding,
  agents,
  onOpenAgent,
  tabs = [],
  crons,
  onEditCron,
  onOpen,
  onOpenProject,
  onCreateProject,
  onDeleteProject,
  project,
  agent,
  onAside,
  onNotice,
  onChanged,
  onDecide,
  seed,
  compose,
  onComposed,
}: ChatsPageProps): ReactElement {
  const [query, setQuery] = useState("");
  /** KOS's face, wherever KOS is drawn on this page. */
  const kos = useKosLook();
  /** A row's link: a project's thread links into the project, the rest into Chats. */
  const hrefOf = (c: Conversation): string => hrefFor(placeOf(c.id, c));
  const [events, setEvents] = useState<ChatEvent[]>([]);
  /** The chat whose Configure sheet is up, and whether it is: kept by id, so another chat opened under a changed draft does not take the draft with it. */
  const [editing, setEditing] = useState<{ id: string; open: boolean } | null>(null);
  /** A phone's rows and sheets, and a list with no ⋯ of its own on a row. */
  const phoneRows = useSheetMode();
  /** The chat this page just had made and opened, which the list may not have yet: what was on screen stays until it does. */
  const madeHere = useRef<string>(undefined);
  // New chat on a phone has the message box every chat has, and what is typed there is kept there.
  // Begun so it stays so until it is left, the phone turned on its side or not: its words are in that box.
  const boxedLanding = useRef(false);
  if (activeId ? activeId !== madeHere.current || conversations.some((c) => c.id === activeId) : !composing) boxedLanding.current = false;
  else if (composing && (phoneRows || Boolean(chatDrafts.boxes.get(NEW_BOX)?.text.trim()) || (chatFiles.get(NEW_BOX) ?? []).length > 0)) boxedLanding.current = true;
  const boxOf = activeId ?? (boxedLanding.current ? NEW_BOX : "");
  const box = useHeardBox(boxOf, undefined, chatDrafts);
  const { setText: setDraft } = box;
  const edits = useEditing(box, chatEdits);
  const draft = box.draft.text;
  const secrets = useSecretGate(boxOf, chatSecrets);
  /** The landing's own field is no chat's. */
  const [landingOffers] = useState<Offers>(() => new Map());
  const landingSecrets = useSecretGate("", landingOffers);
  // KOS not answering this tab: sending waits, and says so, until it is back.
  const reach = useReach();
  /** References put in the composer after what is typed, and the composer focused for the question. */
  const addToDraft = (words: string): void => {
    setDraft((d) => (d.trim() ? `${d.replace(/\s+$/, "")} ${words} ` : `${words} `));
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  useEffect(() => {
    if (!compose) return;
    addToDraft(compose.text);
    onComposed?.();
    // The stamp is what makes this fire: the same words asked twice are put in twice.
  }, [compose?.n]);
  /** Files asked about from the panel beside the chat: referenced in its composer. */
  const askAboutFiles = (paths: string[]): void => {
    drawer.close();
    addToDraft(paths.map((path) => fileRef(path)).join(" "));
  };
  // The tools a typed block's Send may name; none known, it offers no Send.
  const [toolNames, setToolNames] = useState<string[]>([]);
  useEffect(() => {
    void api.tools().then((tools) => setToolNames(tools.map((t) => t.name)), () => setToolNames([]));
  }, []);
  // Which conversation is mid-send, not whether any is: shared across chats it
  // showed "sending" in every other thread while one was working.
  const [sendingIn, setSendingIn] = useState<string | null>(null);
  // Sent but not yet run. Read from the server rather than kept here, so a
  // reload still shows what was already taken.
  // Replies to slash commands, which are not in the transcript and were
  // therefore thrown away by the reload after sending: /help printed nothing
  // at all, and /clear emptied the chat without saying it had.
  const [notes, setNotes] = useState<{ id: number; text: string }[]>([]);
  /** The one line over the box, until the owner types, sends or leaves the chat. */
  const [boxLine, setLine] = useState<{ chat: string | undefined; text: string }>();
  /** Said over a chat's box; the open one's, where none is named. */
  const setBoxLine = (text: string | undefined, chat = activeIdRef.current): void => setLine(text === undefined ? undefined : { chat, text });
  const [pending, setPending] = useState<PendingMessage[]>([]);
  /**
   * Sent while a turn was running here, until the server answers for it. The
   * turn takes it in at its next step, or it runs after; either way it waits
   * under the running turn, never above the steps and words already shown.
   */
  const [asides, setAsides] = useState<Aside[]>([]);
  /** A chat's waiting rows as fetched: each new row is an aside sent here, which it then stands for. */
  const showPending = (id: string, rows: PendingMessage[]): void => {
    if (id === activeIdRef.current) setPending(rows);
    setAsides((a) => retireAsides(a, id, rows));
  };
  const attachments = useAttachments(boxOf, chatFiles);
  /** The files of a message given back, with its words: under an edit, where those go too. */
  const filesBack = (files: Attachment[], to = activeId ?? ""): void => {
    const edit = chatEdits.get(to);
    if (!edit) attachments.restore(files, to);
    else if (!edit.of.files.length) edit.of.files = files;
  };
  /** Ends an edit, and gives the box back what it held. */
  const takeEdit = (chat: string): Edited<Reword> | undefined => {
    const was = edits.stop(chat);
    if (was) attachments.put(was.of.files, chat);
    if (was && "queued" in was.of) chatKept.message(was.of.queued.id, undefined);
    return was;
  };
  const progress = useProgress();
  /** Threads with an approval waiting, from the same list the inbox shows. */
  const waitingOn = useMemo(
    () => new Set(approvals.map((a) => a.conversationId).filter((id): id is string => typeof id === "string")),
    [approvals],
  );
  // A reply landing anywhere refreshes the list at once, so the unread dot
  // appears when the reply does rather than on the next poll.
  useEffect(() => onTurnEnd(() => onChanged()), [onChanged]);
  // And a chat's new name the moment it lands, in the list and the header.
  useEffect(() => onRenamed(() => onChanged()), [onChanged]);

  // The list is the authority on what is running: a turn that started before
  // this view opened produced no events it could have seen, and one that
  // finished while the connection was down would otherwise stay on screen.
  // Not, though, for a turn the stream has just announced: the list in hand
  // was fetched before it began and still says idle, and clearing on that
  // word wiped every turn started from Discord or another tab the moment it
  // started, leaving the next poll to seed it back as a resumed fragment
  // with no words and no streamed text. A fresh entry is given time for the
  // list to catch up.
  useEffect(() => {
    seedProgress(
      conversations.filter((c) => c.activity === "working").map((c) => c.id),
    );
    for (const c of conversations) {
      const live = progress[c.id];
      if (!live || c.activity === "working") continue;
      const stale = live.resumed || Date.now() - live.since > FRESH_TURN_MS;
      // Nothing left to hand over, or nobody here to hand it to: a turn that
      // ended in a conversation the reader is not looking at has no transcript
      // to be swapped into.
      if ((stale && live.steps.length === 0) || (live.ended && c.id !== activeId)) {
        clearProgress(c.id);
      }
    }
  }, [conversations, progress, activeId]);
  const [creating, setCreating] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  /*
   * On a phone there is no room for two panes. The list is the page, and an
   * open chat a layer pushed over it (phonestack.ts); over the chat the list
   * is a sheet from the foot, opened from the chat's name and shut again when
   * a chat is picked.
   */
  const narrow = useNarrow();
  /** A chat, or the landing, is open: on a phone, the layer over the list. */
  const hasView = Boolean(activeId) || composing;
  /** A phone's list, as the address last said it: what is under a chat opened from it, and what its Back shows. */
  const listAt = useRef({ show, inArchive });
  if (!hasView) listAt.current = { show, inArchive };
  const under = listAt.current;
  /** The kind the list over an open chat is cut to: that chat has the address. */
  const [sheetShow, setSheetShow] = useState<ChatShow>("all");
  const [archiveQuery, setArchiveQuery] = useState("");
  const [listOpen, setListOpen] = useState(false);
  useEffect(() => setListOpen(false), [activeId]);
  const [showArchived, setShowArchived] = useState(inArchive);
  /** A chat just archived, said with Undo; `reopen` when it was open, so Undo brings the owner back to it. */
  const sayArchived = (was: { id: string; title: string; reopen?: boolean }): void =>
    void toast.success(`Archived “${was.title}”`, {
      action: {
        label: "Undo",
        run: () =>
          void api.archiveConversation(was.id, false).then(
            () => {
              onChanged();
              if (was.reopen) onOpen(was.id);
            },
            (err: unknown) => toast.error(`Could not unarchive “${was.title}”: ${err instanceof Error ? err.message : String(err)}`),
          ),
      },
    });
  /** What is typed on the landing, before there is a chat to put it in. */
  const [opening, setOpening] = useState("");
  /**
   * What the landing's Send does with what was typed:
   * - kos: hand it to KOS, which decides between a chat and a project.
   * - chat: a plain conversation that does the work itself.
   * - project: stand up a project and its orchestrator, with this as the goal.
   */
  const [mode, setMode] = useState<LandingMode>(landingMode(composing));
  /** The chat New chat made for its words, until New chat is left. */
  const freshHere = useRef<string>(undefined);
  const openMade = (id: string, made?: Conversation): void => {
    madeHere.current = id;
    onOpen(id, made);
  };
  /** The mode New chat's chip shows, for the chat it is to make: read as that chat is made, so what the chip last showed is what it gets. */
  const [nextMode, setNextMode] = useState<ChatMode>(ASK);
  const nextModeNow = useRef(nextMode);
  const pickMode = (next: ChatMode): void => {
    const was = nextModeNow.current;
    nextModeNow.current = next;
    setNextMode(next);
    // The chat is made and not in sight yet: it is that chat's to have, and never KOS's own.
    if (freshHere.current) void api.setChatMode(freshHere.current, next).catch((err: unknown) => {
      toast.error(err);
      // Refused, the chat is as it was, and the chip says so.
      if (nextModeNow.current !== next) return;
      nextModeNow.current = was;
      setNextMode(was);
    });
  };
  // New chat means a chat of the owner's own; opening Chats bare means KOS's front door.
  // A mode is picked for the one chat this New chat makes. Both stay as they are until that chat is in sight.
  useEffect(() => {
    if (activeId !== undefined && activeId === madeHere.current) return;
    setMode(landingMode(composing));
    freshHere.current = undefined;
    nextModeNow.current = ASK;
    setNextMode(ASK);
  }, [composing, activeId]);
  /** Where the landing's words go. Under Ask KOS no mode is New chat's to give, so one picked is let go with the chip that showed it. */
  const pickLanding = (next: LandingMode): void => {
    setMode(next);
    if (next === "kos" && nextModeNow.current.mode !== "ask") pickMode(ASK);
  };
  /** The chat the landing's words go to: KOS's own thread, where a command that names no chat runs too, or one made for them (`fresh`). */
  const landingChat = async (text: string, command: boolean): Promise<{ id: string; made?: Conversation; fresh?: true }> => {
    if (command && startsChat(text)) {
      const made = await api.newConversation(text.replace(/^\/\S+\s*/, ""));
      return { id: made.id, made, fresh: true };
    }
    if (mode === "project" && !command) return { id: (await api.createProject(text.split("\n")[0]!.slice(0, 48) || "New project")).conversationId, fresh: true };
    if (mode === "chat" && !command) {
      const made = await api.newConversation();
      return { id: made.id, made, fresh: true };
    }
    const own = orchestrator ?? (await api.conversations()).find((c) => c.kind === "orchestrator");
    if (!own) throw new Error("KOS is still starting");
    return { id: own.id, made: own };
  };
  /** One chat is made at a time, whatever is pressed or heard between two renders. */
  const making = useRef(false);
  /**
   * What the landing holds, or `asked`, one of the things to ask: its chat made
   * and opened at once, and the words sent there, where they are seen, and what
   * became of them. A phone's box is held to what an open chat's is
   * (`staysInBox`), and what is in it stays until the chat that takes it is there.
   */
  const startFromLanding = async (asked?: string): Promise<void> => {
    if (making.current || creating || reach.down || activeId) return;
    const boxed = asked === undefined && phoneLanding;
    making.current = true;
    freshHere.current = undefined;
    try {
      // A file still being read goes with the words it was put beside.
      if (boxed) await attachments.ready();
      const held = boxed ? box.now(NEW_BOX) : undefined;
      const text = asked ?? (held?.text ?? opening).trim();
      const files = held ? (chatFiles.get(NEW_BOX) ?? []) : [];
      if (!text && files.length === 0) return;
      // Words a microphone heard are never a command.
      const command = held?.mark || asked !== undefined ? undefined : commandIn(text);
      if (command && !startsChat(text) && notForNewChat(command, text)) return;
      if (held) {
        if (staysInBox(NEW_BOX)) return;
      } else if (asked === undefined) {
        if (landingSecrets.holds(opening)) return;
        if (runLocally(text)) return setOpening("");
      }
      setCreating(true);
      const { id, made, fresh } = await landingChat(text, command !== undefined);
      if (boxed) await attachments.ready();
      if (fresh) {
        await giveMode(id);
        freshHere.current = id;
      }
      // A command takes no files: they stay the owner's, in the box of the chat it opens.
      const going = command ? [] : files;
      if (phoneLanding) movedOn(held ?? EMPTY_DRAFT, going, id);
      else if (asked === undefined) setOpening("");
      onChanged();
      openMade(id, made);
      // The chat it asks for is its whole answer. The rest is past the box's own checks, or KOS's words to ask.
      if (!(command && startsChat(text))) void send({ text, newChat: true, ...(going.length ? { files: going } : {}), ...(held?.quote ? { quote: held.quote } : {}), ...(held?.mark ? { heard: held.mark } : {}), ...(held?.byHand ? { byHand: true } : {}), offered: true }, id);
    } catch (err) {
      // Nothing was sent: what was typed or heard is still in the box.
      toast.error(err);
      setCreating(false);
    } finally {
      making.current = false;
    }
  };
  /**
   * A command New chat answers itself, with its files or none beside it: /mode
   * is its own chip's, and one about the chat it is typed in has none, its
   * words left there. This is only the sooner answer: what goes from here says
   * so (`newChat`), and KOS refuses such a command itself.
   */
  const notForNewChat = (command: CommandSpec, text: string): boolean => {
    const refuse = (why: string): true => {
      setBoxLine(why);
      // The commands offered as it was typed would stand over that line.
      setTrigger(null);
      return true;
    };
    if (command.name === "mode" && mode !== "kos") {
      const to = /^\/\S+\s*(\S*)\s*$/.exec(text)?.[1]?.toLowerCase();
      if (to === "ask" || to === "auto") pickMode({ mode: to });
      else if (to === "") toast.info(MODE_WORDS[nextModeNow.current.mode].label);
      else return refuse("/mode ask or /mode auto");
      if (phoneLanding) setDraft("");
      else setOpening("");
      return true;
    }
    if (command.noChat) return false;
    return refuse(command.name === "mode" ? KOS_MODE_WORDS : NEEDS_CHAT);
  };
  /**
   * Puts a chat this page just made, and no other, in the mode the chip shows,
   * the last it showed if that changed meanwhile. Auto that failed is said and
   * the words still go, the chat in Ask, or in Auto where only the answer was
   * lost: so Ask picked by then is still set, and where that fails they do not.
   */
  const giveMode = async (id: string): Promise<void> => {
    let has: ChatMode = ASK;
    // Each pick is its own: Auto for an hour is not the Auto before it.
    for (let next = nextModeNow.current; next !== has && (next.mode === "auto" || has.mode === "auto"); next = nextModeNow.current) {
      has = next;
      try {
        await api.setChatMode(id, next);
      } catch (err) {
        if (next.mode === "ask") throw err;
        toast.error(err);
      }
    }
  };
  /**
   * A phone's New chat box emptied of what its new chat has. What was put in it
   * meanwhile is in that chat's box, after anything there: heard still, unless
   * the owner only typed on after what went.
   */
  const movedOn = (sent: Draft, files: Attachment[], to: string): void => {
    const now = box.now(NEW_BOX);
    const added = sent.text !== "" && now.text.startsWith(sent.text) && (/\s$/.test(sent.text) || /^(\s|$)/.test(now.text.slice(sent.text.length)));
    const words = added ? now.text.slice(sent.text.length).trimStart() : now.text;
    const mark = added && now.mark === sent.mark && !now.phrases.some((p) => words.includes(p.words)) ? undefined : now.mark;
    // Heard phrases are remembered as an open chat's Send leaves them: cut from here and pasted, they are heard still.
    box.put({ ...EMPTY_DRAFT, phrases: now.phrases }, NEW_BOX);
    const there = box.now(to);
    if (words) box.put(backIn(there, [{ words, ...(mark ? { mark, ...(now.byHand ? { byHand: true as const } : {}) } : {}) }], there.text), to);
    const newer = (chatFiles.get(NEW_BOX) ?? []).filter((f) => !files.includes(f));
    attachments.put([], NEW_BOX);
    if (newer.length) attachments.put([...(chatFiles.get(to) ?? []), ...newer], to);
  };
  /**
   * Words heard on a phone's New chat are in its box before anything else, so
   * they are lost to nothing: they go from there, unless they stand beside
   * something not sent yet or a chat is being made, where they wait.
   */
  const heardOnLanding = (words: string, duringSession: boolean): void => {
    const was = box.now(NEW_BOX);
    box.put(dictated(was, words, duringSession), NEW_BOX);
    if (!was.text.trim() && attachments.files.length === 0) void startFromLanding();
  };
  const [menuFor, setMenuFor] = useState<string | null>(null);
  /** The New project dialog, from the rail's +. */
  const [makingProject, setMakingProject] = useState(false);
  /** The project whose edit form is open, from its row's long press. */
  const [editingProject, setEditingProject] = useState<string | null>(null);
  const projectOps = useProjectOps(onChanged);
  /** The chat being renamed, with its title as the field starts. */
  /** The chat whose brief is being handed to another, from the menu. */
  const [handingOff, setHandingOff] = useState<{ id: string; title: string } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(
    null,
  );
  /** The ⋯ that opened the row's menu: the one menu hangs from it and gives the focus back to it. */
  const menuAnchor = useRef<HTMLElement | null>(null);
  const closeMenu = useCallback(() => setMenuFor(null), []);
  // A row's menu is the copy's it opened in: the drawer shut, it goes with it, not over to the list under the chat.
  useEffect(() => {
    if (!listOpen) setMenuFor(null);
    else setSheetShow("all");
  }, [listOpen]);
  const [rewinding, setRewinding] = useState(false);
  /** A message's menu is open: the thread keeps still under it. */
  const [menuOpen, setMenuOpen] = useState(false);
  /** The open chat's turns with something to undo, and the one whose sheet is open. */
  const [undoTurns, setUndoTurns] = useState<UndoTurn[]>([]);
  const [undoing, setUndoing] = useState<{ turn: string; rewind?: OwnerLine } | null>(null);
  const [archived, setArchived] = useState<Conversation[]>();
  /** The last read of them failed, and a count that reads them again on Retry. */
  const [archivedUnread, setArchivedUnread] = useState(false);
  const [archivedReads, setArchivedReads] = useState(0);
  const readArchived = (): void => (setArchivedUnread(false), setArchivedReads((n) => n + 1));
  /** The chat open is not among those listed: an archived one, or none there is. */
  const unlisted = activeId !== undefined && !loading && !project && !agent && !conversations.some((c) => c.id === activeId);

  // Fetched only when asked for: an archived chat is something you go looking
  // for, and there was no way to reach one at all.
  const wantsArchived = showArchived || under.inArchive || unlisted;
  useEffect(() => {
    if (!wantsArchived) return;
    void api
      .conversations(true)
      .then((all) => (setArchived(all.filter((c) => c.archived)), setArchivedUnread(false)))
      .catch(() => setArchivedUnread(true));
  }, [wantsArchived, conversations, archivedReads]);
  /** A chat by its id, an archived one too once those are read. */
  const chatById = (id: string | undefined): Conversation | undefined => conversations.find((c) => c.id === id) ?? archived?.find((c) => c.id === id);
  /** The message KOS has that is edited in the box. */
  const rewording = edits.now && "line" in edits.now.of ? edits.now.of : undefined;
  /** Or the one taken back out of its queue. */
  const waited = edits.now && "queued" in edits.now.of ? edits.now.of.queued : undefined;
  // Its own files go along with it, and no others.
  const addFiles = (list: FileList | null): void => void (rewording || attachments.add(list));
  const drop = useDropZone(addFiles);
  const picker = useFilePicker(addFiles);
  const live = activeId ? progress[activeId] : undefined;
  /**
   * A message the server was given directly, shown until the transcript
   * catches up. A fix attempt is started by the harness rather than typed
   * here, so the chat opened on an agent apparently thinking about nothing
   * and the question appeared a minute later when the turn recorded itself.
   * It is KOS's prompt to itself, so it is drawn as KOS's note, and goes
   * once the turn has ended or the transcript holds a note of its own.
   */
  const seeded =
    seed && seed.id === activeId && !live?.ended && !events.some((e) => e.kind === "message" && e.role === "system")
      ? ([{ kind: "message", role: "system", text: seed.text }] as ChatEvent[])
      : [];
  // Said once as a turn starts here: the thread is busy until it ends, and its reply is then read as it lands.
  const workingSince = live && !live.ended ? live.since : undefined;
  useEffect(() => {
    if (workingSince !== undefined) announce("KOS is working");
  }, [workingSince]);
  // A finished turn keeps its steps on screen until the transcript arrives,
  // so "there is a live view" and "work is happening" are no longer the same
  // question.
  const working = Boolean(live) && !live?.ended;
  const running = working || sendingIn === activeId;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const chatsRef = useRef(conversations);
  chatsRef.current = conversations;
  /**
   * How much of a long chat is read: its newest `CHAT_WINDOW` events, more
   * at each Show earlier, back to that on opening another chat; and what is
   * left above them.
   */
  const shownRef = useRef(CHAT_WINDOW);
  const [cut, setCut] = useState<{ earlier: number; ownerAbove: number }>({ earlier: 0, ownerAbove: 0 });
  /** Reads a chat's newest stretch as far back as is shown. Every read of the newest window is what opening the chat again draws first, whoever asked. */
  const readChat = (id: string): ReturnType<typeof api.conversation> => {
    const asked = shownRef.current;
    return api.conversation(id, asked).then((got) => {
      if (asked === CHAT_WINDOW) keep<KeptChat>(chatKey(id), { events: got.events, earlier: got.earlier ?? 0, ownerAbove: got.ownerAbove ?? 0 });
      return got;
    });
  };
  /** The same once a turn has ended there, waited for while KOS cannot be reached. */
  const readAnswered = async (id: string): ReturnType<typeof api.conversation> => {
    for (;;) {
      try {
        return await readChat(id);
      } catch (err) {
        if (!(err instanceof Unreached)) throw err;
        await answering();
      }
    }
  };
  const showChat = (id: string, got: Awaited<ReturnType<typeof api.conversation>>): void => {
    const has = [...got.events.filter((e) => e.kind === "message"), ...got.pending];
    landed(id, has);
    for (const { mid = "" } of has) {
      const back = chatLapsed.get(mid);
      if (!back) continue;
      chatLapsed.delete(mid);
      const inHand = chatGivenBack.take(edits.under, back.chat, back.n);
      const edit = chatEdits.get(back.chat);
      if (!inHand && edit) edit.of.files = edit.of.files.filter((f) => !back.files.includes(f));
      else if (!inHand) attachments.withdraw(back.files, back.chat);
      setBoxLine(inHand ? MESSAGE_WORDS.took : undefined, back.chat);
    }
    setEvents(got.events);
    const next = { earlier: got.earlier ?? 0, ownerAbove: got.ownerAbove ?? 0 };
    setCut((now) => (now.earlier === next.earlier && now.ownerAbove === next.ownerAbove ? now : next));
  };
  /** When the chat on screen was opened, on the page's clock: what its placeholder's wait is counted from. */
  const openedAt = useRef(performance.now());
  // What is on screen belongs to a conversation. Keyed only on id and stamp,
  // returning to a chat mid-turn matched the key it was last loaded under and
  // skipped the fetch, leaving another conversation's transcript on screen.
  const [loadedFor, setLoadedFor] = useState<{ id: string; stamp: number } | null>(null);
  /** The chat whose first read failed, and a count that reads it again on Retry. */
  const [unread, setUnread] = useState<string | null>(null);
  const [retries, setRetries] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const [trigger, setTrigger] = useState<Trigger | null>(null);
  // The server's channels, so "#name" in a chat is coloured and chipped as
  // the channel; none when KOS lives in no server.
  const [channels, setChannels] = useState<DiscordChannel[]>([]);
  useEffect(() => {
    let cancelled = false;
    void api
      .discordChannels()
      .then((r) => {
        if (!cancelled) setChannels(r.channels);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  const channelNames = useMemo(() => new Set(channels.map((c) => c.name.toLowerCase())), [channels]);
  const [acCursor, setAcCursor] = useState(0);
  /*
   * What the menu offers besides the index: inside a project its own files,
   * pages and agents come first, and /approve can name what is waiting.
   */
  const suggestionOptions = useMemo(() => {
    const slug = project?.slug ?? conversations.find((c) => c.id === activeId)?.projectSlug ?? undefined;
    return {
      ...(slug ? { project: slug } : {}),
      approvals: approvals.map((a) => ({
        id: a.id,
        // The steps beside the model's words for them: /approve is a yes too.
        label: [a.summary ?? summarizeAction(a.tool, a.args), a.mechanics ?? stepMechanics(a.tool, a.args)].filter(Boolean).join(" · "),
        here: a.conversationId === activeId,
      })),
    };
  }, [project?.slug, conversations, activeId, approvals]);
  // Words a microphone heard are never a command, so none is offered over them.
  const offers = box.draft.mark && (trigger?.char === "/" || trigger?.char === "arg") ? null : trigger;
  const suggestions = useSuggestions(offers, suggestionOptions);

  /** The words the owner shut the list on: it stays shut until they type on. */
  const shutAt = useRef<string>(undefined);
  const syncTrigger = (): void => {
    const el = inputRef.current;
    if (!el || el.value === shutAt.current) return;
    shutAt.current = undefined;
    setTrigger(readTrigger(el.value, el.selectionStart ?? el.value.length));
    setAcCursor(0);
  };

  const choose = (s: Suggestion): void => {
    const el = inputRef.current;
    if (!el || !trigger) return;
    const next = applySuggestion(el.value, trigger, s);
    setDraft(next.text);
    setTrigger(null);
    // Restored after React writes the value, or the caret jumps to the end.
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    });
  };
  const boxRef = useRef<HTMLDivElement>(null);
  const threadScroll = useOverlayScroll(boxRef);
  const railRef = useRef<HTMLDivElement>(null);
  const railScroll = useOverlayScroll(railRef);
  /** The same rail in the sheet over an open chat on a phone. */
  const sheetScroll = useOverlayScroll<HTMLDivElement>();
  /** The keys go in with the sheet, onto the sheet itself: not its search, which would raise the keyboard over it. Stable, so a render does not take them back. */
  const sheetBox = useRef<HTMLDivElement | null>(null);
  const sheetDim = useRef<HTMLDivElement | null>(null);
  const sheetDimTop = useTopGround(sheetDim);
  // Open, the sheet holds the keys and gives them back as it shuts; Back shuts it rather than leaving the chat, and a pull puts it down.
  const sheetOpen = narrow && hasView && listOpen && !agent && !project;
  useFocusTrap(sheetBox, sheetOpen, { onEscape: () => setListOpen(false), fieldsWait: true });
  useBackCloses(sheetOpen, () => setListOpen(false));
  useSheetDrag(sheetBox, sheetOpen, () => setListOpen(false), sheetDim);
  const viewRef = useRef<HTMLElement>(null);
  usePhoneStack(viewRef, narrow, hasView, (hash) => {
    const next = parseRoute(hash);
    return next.name === "chats" && !next.id && !next.compose;
  });
  // Back to the chats lands the list where it was, as it does the thread.
  useKeptScroll(railRef, "chats-rail");
  // The archive is a page over a phone's list, and under a chat opened from it.
  const archiveRef = useRef<HTMLElement>(null);
  const archiveShown = phoneRows && !project && !agent && under.inArchive;
  usePhoneStack(archiveRef, phoneRows, archiveShown, (hash) => {
    const next = parseRoute(hash);
    return next.name === "chats" && !next.id && !next.compose && !next.archived;
  });
  const inlineScroll = useOverlayScroll<HTMLDivElement>();

  // The orchestrator lives above the list: it is how work gets routed, not one
  // of the threads the routing produces.
  const orchestrator = conversations.find((c) => c.kind === "orchestrator");

  const active = chatById(activeId);
  /** New chat, on a phone. */
  const phoneLanding = (phoneRows || boxedLanding.current) && !activeId && !project && !agent;
  /** The chat its words go to where there is one: KOS's own. */
  const target = phoneLanding && mode === "kos" ? orchestrator : undefined;
  const configuring = editing ? chatById(editing.id) : undefined;
  // A chat the address names that is in no list, archived included: said so, not the landing in its place.
  const strayKey = activeId && !active && !loading && !project && !agent ? `chat:${activeId}:${archivedReads}` : null;
  const stray = useFound(strayKey, () =>
    api.conversations(true).then((all) => {
      const found = all.some((c) => c.id === activeId);
      if (found) stillThere("chat", activeId!);
      return found;
    }),
  );
  // Opening a chat puts the cursor in its box: that is what you came to do. Keyed on the chat being drawn, not
  // on its id alone: the box is not there until the list has the chat, and focus was left on the page. Not over
  // something else that has the focus (a dialog, a field), and not on a phone, where it would raise the keyboard.
  const shownId = active?.id;
  // Typed on the desk's landing, and the window made a phone's: in the box now shown.
  useEffect(() => {
    if (!phoneLanding || !opening) return;
    const there = box.now(NEW_BOX);
    box.put(backIn(there, [{ words: opening }], there.text), NEW_BOX);
    setOpening("");
  }, [phoneLanding, opening, box]);
  // The landing takes nothing more until the chat it made is in sight, however long that takes, or the owner is back.
  useEffect(() => {
    if (!activeId || shownId) setCreating(false);
  }, [activeId, shownId]);
  useEffect(() => {
    if (!shownId || narrow) return;
    const held = document.activeElement;
    if (held && held !== document.body && !held.closest(".side, .chats-list")) return;
    inputRef.current?.focus({ preventScroll: true });
  }, [shownId, narrow]);
  const [chatMode, setChatMode] = useChatMode(active ?? target, onChanged);
  /*
   * A turn is running here, on both accounts.
   *
   * The live view alone is not enough to hold the transcript still. A
   * turn-end that never arrives -- a dropped stream, a sleeping tab -- leaves
   * a live entry that no longer corresponds to anything, and keying only on
   * that would block every refresh from then on: a transcript frozen at
   * whatever it last held, which is the failure the holding was meant to
   * prevent. The list is the other account, and it comes from the server.
   */
  const turnRunningHere = working && active?.activity === "working";
  /*
   * A turn writes its steps to the transcript as they land, so one loaded
   * mid-turn ends with them. While the live view holds them too, it draws
   * them, with their pictures and the words heard on the way; the
   * transcript's copy waits until the turn hands over.
   */
  const liveHasSteps = live?.steps.some((s) => s.kind === "tool") === true;
  const inChat = liveHasSteps ? events.slice(0, runningTail(events)) : events;
  // Until the chat is read, its placeholder stands alone.
  const visible = [...seeded, ...(activeId && (loadedFor?.id === activeId || unread === activeId || chatOpenings.has(activeId)) ? withUnsent(activeId, inChat) : inChat)];
  /**
   * Where each turn's Undo shows: KOS's last reply to the owner's message it
   * answered, with that message's place for taking the chat back to before
   * it, numbered as rewind counts them (below the last divider only).
   */
  const undoAt = new Map<number, { turn: string; rewind?: OwnerLine }>();
  const lines = ownerLines(visible, cut.ownerAbove);
  {
    const anchors = undoAnchors(visible, undoTurns);
    let lastLine = -1;
    visible.forEach((e, i) => {
      if (e.kind === "divider") lastLine = i;
    });
    let owner: OwnerLine | undefined = lastLine < 0 && cut.ownerAbove > 0 ? { index: cut.ownerAbove - 1 } : undefined;
    const byPlace = new Map(lines.map((l) => [l.i, l.line]));
    visible.forEach((_, i) => {
      owner = byPlace.get(i) ?? owner;
      const at = anchors.get(i);
      // A yes that ran after its turn ended answered no message of the owner's: nothing to go back to.
      if (at) undoAt.set(i, { turn: at.turn, ...(owner && i > lastLine && !at.turn.startsWith("approval-") ? { rewind: owner } : {}) });
    });
  }
  const lineAt = new Map(lines.map((l) => [l.i, l]));
  const edited = rewording && lineIn(lines, rewording.line);
  /** Said again in a copy of the chat: only the last of the owner's messages is changed where it is. */
  const anew = rewording !== undefined && (rewording.anew || edited !== lines.at(-1));
  /** What sending the edit replaces starts here, and is dimmed. */
  const replacedFrom = anew ? undefined : edited?.i;
  // The message changed or cut under its edit: what was typed is the box's own, never said over another message.
  const lineGone = rewording !== undefined && !edited && rewording.line.index >= cut.ownerAbove;
  useEffect(() => {
    if (!activeId || !lineGone || rewinding || loadedFor?.id !== activeId || Number.isNaN(loadedFor.stamp)) return;
    loosen(activeId, takeEdit(activeId));
  }, [activeId, lineGone, rewinding, loadedFor]);
  /** What an edit had come to, as words given back at the head of the box. */
  const loosen = (chat: string, was: Edited<Reword> | undefined): void => {
    if (!was) return;
    const queued = "queued" in was.of ? was.of.queued : undefined;
    const typed = was.draft.text.trim() !== "";
    const words = typed ? was.draft.text : (queued?.text ?? "");
    const mark = typed ? was.draft.mark : queued?.heard;
    if (words.trim()) chatGivenBack.put(edits.under, chat, ++chatSends, { words, ...(queued?.quote ? { quote: queued.quote } : {}), ...(mark ? { mark } : {}), byHand: true });
  };
  const stretches = stretchesOf(visible, activeId ?? "", cut.ownerAbove);
  /** The owner's words a running turn is for, said somewhere else and not yet in the transcript. */
  const liveSaid = live?.said && !visible.some((e) => e.kind === "message" && e.role !== "kos" && (live.mid !== undefined && e.mid !== undefined ? e.mid === live.mid : e.text === live.said)) ? live.said : undefined;
  /** Those words are KOS's own (a repair it asked of itself): drawn as its note, never as the owner's. */
  const liveRole = live?.origin?.from?.kind === "kos" ? "system" : "you";
  /** The day and pause lines over the messages, and over those words, from when each was said. */
  const times = [...visible.map((e) => (e.kind === "message" ? e.at : undefined)), liveSaid && live && !live.resumed ? live.since : undefined];
  // Worked out again only when a time changes, not on every stream tick.
  const timesKey = times.join(",");
  const marks = useMemo(() => timeMarks(times), [timesKey]);
  const liveMark = marks[visible.length];

  /**
   * The words for a reference, where this view knows them. A chat and a
   * build are addressed by id, and an id is not a name. A blob (@blob:, and
   * @agent: from before blobs had their name) is addressed by its name.
   */
  const artifactTitles = useArtifactTitles();
  const nameFor = (kind: string, id: string): string | undefined => {
    if (kind === "chat") return conversations.find((c) => c.id === id)?.title;
    // An artifact by its title; its id while the list is still coming.
    if (kind === "page") return artifactTitles.get(id);
    if (kind === "build") {
      const build = agents.find((b) => String(b.id) === id);
      return build ? build.dir : undefined;
    }
    if (kind === "tab") {
      const tab = tabs.find((t) => t.id === id);
      return tab ? tabName(tab) : "a closed tab";
    }
    // A job is referred to by its number, which outlives a rename; shown by name.
    if (kind === "schedule") return crons.find((c) => String(c.id) === id)?.name;
    // A channel is a chip only when it is one; "#3" in a sentence is not.
    if (kind === "channel") return channelNames.has(id.toLowerCase()) ? `#${id}` : undefined;
    return undefined;
  };
  /** A channel opens on Discord; everything else has a page here. */
  const channelLink = (name: string): string | undefined => channels.find((c) => c.name.toLowerCase() === name.toLowerCase())?.url;
  // The guild base of a Discord URL (https://discord.com/channels/<guild>),
  // taken from any channel's own url, so a thread links by its id the way a
  // channel links by name.
  const discordBase = useMemo(() => {
    const u = channels.find((c) => c.url)?.url;
    const cut = u ? u.lastIndexOf("/") : -1;
    return cut > 0 ? u!.slice(0, cut) : undefined;
  }, [channels]);
  const roomLink = (room: { kind: string; id?: string; name?: string }): string | undefined =>
    room.id && discordBase ? `${discordBase}/${room.id}` : room.kind === "channel" && room.name ? channelLink(room.name) : undefined;
  const channelHref = (kind: string, id: string): string | undefined => (kind === "channel" ? channelLink(id) : undefined);

  /**
   * Reload on the conversation changing, and again whenever it has moved on
   * the server. A transcript loaded once goes stale the moment anything writes
   * to it from outside this view: an approval resuming the agent, work
   * dispatched into it, a message arriving over Discord. Keying on updatedAt
   * means one poll upstream keeps every open thread current.
   */
  const stamp = active?.updatedAt ?? 0;
  // A turn ending is worth a reload straight away rather than at the next
  // poll, which is up to five seconds later. The store says so directly: a
  // ref written during render gave the wrong answer under StrictMode, which
  // renders twice and reads the value the first pass had already moved on.
  const justEnded = Boolean(live?.ended);

  // Notes belong to the conversation that produced them.
  useEffect(() => {
    setNotes([]);
    setLine((was) => (was?.chat === activeId ? was : undefined));
  }, [activeId]);

  // Work that outlives the turn that started it: a dispatched agent
  // finishing, say. Shown where a command's answer is shown rather than
  // written into the conversation.
  useEffect(
    () =>
      onNote((conversationId, text) => {
        if (conversationId !== activeId) return;
        setNotes((n) => [...n, { id: Date.now(), text }]);
      }),
    [activeId],
  );

  // Nothing from the previous conversation stays visible while this one
  // loads, not for a frame: cleared before the new one is painted.
  useLayoutEffect(() => {
    if (!activeId || loadedFor?.id === activeId) return;
    shownRef.current = CHAT_WINDOW;
    openedAt.current = performance.now();
    setCut({ earlier: 0, ownerAbove: 0 });
    setEvents([]);
    // Nor is the last one counted as read: come back to before this one is, it would stay empty.
    setLoadedFor(null);
    setUnread(null);
    // A chat read before is drawn from what was kept, and read again behind it (its stamp matches nothing, so the
    // read below still runs). As a transition: the head and the row's selection are on screen first, and drawing a
    // long transcript never holds up a press.
    const kept = peek<KeptChat>(chatKey(activeId));
    if (!kept) return;
    const id = activeId;
    startTransition(() => {
      setEvents(kept.events);
      setCut({ earlier: kept.earlier, ownerAbove: kept.ownerAbove });
      setLoadedFor({ id, stamp: Number.NaN });
    });
  }, [activeId]);
  /** Whether the open chat is drawn from a copy kept before it was opened, on screen yet or not. */
  const wasKept = useMemo(() => Boolean(activeId && peek<KeptChat>(chatKey(activeId))), [activeId]);
  /** The stamp the open chat was read at: NaN for a kept copy, none before its first read. A value, so opening a chat reads it once. */
  const readAt = loadedFor && loadedFor.id === activeId ? loadedFor.stamp : wasKept ? Number.NaN : undefined;
  useEffect(() => {
    if (!activeId) return;
    const mine = readAt !== undefined;
    // A copy kept from an earlier visit is on screen (its stamp is no stamp), not a read of this one: it is from
    // before whatever was sent or done since, so neither a send under way nor a running turn holds back the read
    // that replaces it. Coming back to a chat mid-turn shows the message sent and the steps so far.
    const kept = mine && Number.isNaN(readAt);
    // Mid-send the optimistic bubble is the only record of what was typed.
    if (mine && !kept && sendingIn === activeId) return;
    const holdTranscript = mine && !kept && turnRunningHere && !justEnded;
    if (mine && !holdTranscript && readAt === stamp && !justEnded) {
      return;
    }
    let cancelled = false;
    let again: ReturnType<typeof setTimeout> | undefined;
    const id = activeId;
    const asked = shownRef.current;
    void readChat(id)
      .then((got) => {
        const waiting = got.pending;
        if (cancelled) return;
        /*
         * Queued messages land first, always.
         *
         * They arrive on the same fetch as the transcript, and holding the
         * transcript still during a turn held these back with it -- so a
         * message queued behind a running turn stayed invisible until the
         * turn ended, which is the one moment it did not matter.
         */
        showPending(id, waiting);
        /*
         * The transcript itself waits.
         *
         * A conversation is touched more than once per turn, and replacing
         * the whole transcript under a streaming answer is what made a turn
         * look like it was redrawing itself. loadedFor is left alone too, so
         * the fetch happens again once the turn is over.
         */
        if (holdTranscript) return;
        // Show earlier was pressed on the kept copy while this was out: it is read again as far back as is shown now,
        // never drawn over the longer stretch.
        if (kept && asked < shownRef.current) return setRetries((n) => n + 1);
        const show = (): void => {
          if (cancelled) return;
          showChat(id, got);
          setUnread((u) => (u === id ? null : u));
          setLoadedFor({ id, stamp });
          // The transcript now holds what the live view was holding, so the
          // handover is done and the steps can go. Doing this on turn-end
          // instead left the screen without either for the length of a fetch.
          settleProgress(id);
        };
        // A copy kept from an earlier visit is on screen: what was read takes its place quietly.
        if (kept) return startTransition(show);
        // A chat already on screen takes what was read at once.
        if (mine) return show();
        // Its first read: the placeholder, if it showed, stays its minimum (the kit's waiting rule), and the transcript
        // is drawn as a transition under it.
        const wait = showAt(openedAt.current, performance.now()) - performance.now();
        const land = (): void => startTransition(show);
        if (wait > 0) setTimeout(land, wait);
        else land();
      })
      .catch(() => {
        // Emptying the transcript on a failed fetch turned one dropped
        // request into a chat that looks deleted. What is on screen is
        // still the last thing that was true. A chat never read says so, with Retry.
        if (cancelled) return;
        if (!mine) return setUnread(id);
        // A copy kept from an earlier visit is not the last thing that was true: it says it could not be read, and is
        // read again, at the pace of the page's own poll, until it is.
        if (!kept) return;
        setUnread(id);
        again = setTimeout(() => setRetries((n) => n + 1), KEPT_RETRY_MS);
      });
    return () => {
      cancelled = true;
      clearTimeout(again);
    };
  }, [activeId, stamp, sendingIn, readAt, justEnded, turnRunningHere, retries]);

  /*
   * The message a search opened this chat at (`?at=` on the address, an
   * index into the transcript the view draws): scrolled to and lit once
   * the transcript is here, and taken off the address so a reload opens
   * at the newest message again.
   */
  const [at, clearAt] = useHashParam("at");
  const [foundAt, setFoundAt] = useState<number | null>(null);
  useEffect(() => setFoundAt(null), [activeId]);
  useEffect(() => {
    // A copy kept from an earlier visit counts its messages from where it was cut then: wait for this visit's read.
    if (at === undefined || !activeId || loadedFor?.id !== activeId || Number.isNaN(loadedFor.stamp)) return;
    const index = Number(at);
    if (!Number.isInteger(index) || index < 0) return void clearAt();
    // Above what is read: read back to it first, and come here again when it is in.
    if (index < cut.earlier) {
      shownRef.current = cut.earlier + events.length - index + CHAT_WINDOW / 4;
      void readChat(activeId).then((got) => activeIdRef.current === activeId && showChat(activeId, got)).catch(() => clearAt());
      return;
    }
    clearAt();
    if (index - cut.earlier < events.length) setFoundAt(index - cut.earlier);
  }, [at, activeId, loadedFor, events.length, cut.earlier, clearAt]);
  useEffect(() => {
    if (foundAt === null) return;
    // Again a frame on, after the thread has followed its newest message down.
    const show = (): void => boxRef.current?.querySelector(".bubble.is-found")?.scrollIntoView({ block: "center" });
    show();
    const frame = requestAnimationFrame(show);
    return () => cancelAnimationFrame(frame);
  }, [foundAt]);

  // The live turn grows as it streams, so it is part of what pins the scroll.
  // Back to a thread read part way (from an artifact it made, say) opens where it was left.
  useStickToBottom(boxRef, [events, sendingIn, activeId, live?.steps.length, live?.text, asides.length, pending.length], `${activeId}:${sendingIn === activeId}`, activeId ? `thread:${activeId}` : undefined, menuOpen);

  /*
   * Where each messaging surface talks, pinned with the router.
   *
   * One continuous stream per surface, made by the surface rather than by
   * the owner, so it sits above the list with KOS instead of sorting through
   * it by recency. Neither is theirs to rename, archive or delete, and the
   * list offers none of those here.
   */
  const surfaces = useMemo(
    () =>
      conversations
        .filter((c) => c.kind === "surface")
        .sort((a, b) => a.title.localeCompare(b.title)),
    [conversations],
  );
  const tree = useMemo(() => groupChats(conversations), [conversations]);
  /*
   * Agent mode. The agent's own thread is agent:<name>; its work for the
   * projects that asked are the chats stamped with its role. Its file and
   * schedule are the panel's business.
   */
  const agentThread = agent ? conversations.find((c) => c.id === `agent:${agent.name}`) : undefined;
  /** The blob's state and verbs, from its panel, for the bar over its chats. */
  const [blobBar, setBlobBar] = useState<BlobControls | null>(null);
  const agentInstances = useMemo(
    () => (agent ? conversations.filter((c) => c.blob === agent.name && !c.archived).sort(byAttention) : []),
    [agent, conversations],
  );
  /*
   * What the project or the blob owns, beside its chat, and the one open in
   * place of the thread. A blob owns what its own thread makes, as it owns
   * its folder; a project, what its chats make.
   */
  const [inline, setInline] = useState<string>();
  // Back shuts the artifact open in place of the thread, once its editing is finished, and leaves the chat.
  useBackCloses(inline !== undefined, () => void afterViewer(viewer.current, () => setInline(undefined)));
  const projectSlug = project?.slug;
  const agentName = agent?.name;
  const railOwner = useMemo<RailOwner | undefined>(
    () => (agentName ? { blob: agentName } : projectSlug ? { project: projectSlug } : undefined),
    [agentName, projectSlug],
  );
  // Read again when what was open in place closes, since the owner may have edited it there.
  const owned = useOwnedArtifacts(railOwner, inline);
  // Another project, blob or thread: the thread is what shows, not the artifact open before, once its editing is finished.
  const viewer = useRef<ViewerHandle>(null);
  const shown = useRef(inline);
  useEffect(() => {
    shown.current = inline;
  }, [inline]);
  useEffect(() => {
    let stale = false;
    // Closed only if it is still the one being finished: one opened during the wait stays.
    const settling = shown.current;
    // Moved here by a route, whose change asked the owner already: the frame only finishes, asking nothing from an effect.
    void (viewer.current?.settle(false) ?? Promise.resolve(true)).then(() => !stale && setInline((now) => (now === settling ? undefined : now)));
    return () => {
      stale = true;
    };
  }, [projectSlug, agentName, activeId]);
  const openOwned = (a: PageSummary): void => {
    // An older widget page has no viewer of its own here; it opens on its page.
    if (a.kind !== "html") (project ?? agent)?.onOpenPage(a.id);
    // Another artifact in place of the one open: the owner says first whether an edit not saved goes.
    else void afterViewer(viewer.current, () => setInline(a.id));
  };
  /** KOS's own artifacts, asked for from a phone's header over a chat outside a project. */
  const [kosArtifacts, setKosArtifacts] = useState(false);
  const railProps = { items: owned, ...(inline ? { open: inline } : {}), onOpen: openOwned };
  // An artifact a turn made opens on its own page, or here in place of the thread, as the rail opens one.
  const artifactOpeners = useMemo<ArtifactOpeners>(
    () => ({ projects, open: (id) => goTo(hrefFor({ name: "artifacts", id })), beside: setInline }),
    [projects],
  );

  const q = query.trim().toLowerCase();
  const matches = (c: Conversation): boolean => !q || c.title.toLowerCase().includes(q);
  const filtered = useMemo(() => tree.roots.filter(matches), [tree, q]);
  // Hundreds of chats are drawn a stretch at a time, as far as the one open.
  const chatRows = useGrowing("chats-rail", filtered.length, { reach: activeId ? filtered.findIndex((c) => c.id === activeId) : -1 });
  /**
   * The projects, one row each, from the manifest. A row opens the project's
   * own page, where its orchestrator and agents are; nothing nests under it
   * here. A project:<slug> thread whose project has left the manifest still
   * gets a row, so it can be reached. Busy when any of its threads is.
   */
  const projectRows = useMemo(() => {
    const threads = new Map<string, Conversation>();
    for (const c of conversations) {
      if (c.kind === "project" && c.projectSlug) threads.set(c.projectSlug, c);
    }
    const busy = (slug: string, thread: Conversation | undefined): boolean =>
      (thread !== undefined && (isBusy(thread) || (progress[thread.id] !== undefined && !progress[thread.id]!.ended))) ||
      (tree.byProject.get(slug) ?? []).some(isBusy);
    // Listed means the manifest has it, so it can be deleted; a thread whose
    // project is already gone has only its own chat menu for that.
    const rows = projects
      .filter((p) => p.status !== "archived")
      .map((p) => {
        const thread = threads.get(p.slug);
        return { slug: p.slug, name: p.name, type: p.type, colour: p.colour ?? null, thread, busy: busy(p.slug, thread), listed: true };
      });
    for (const [slug, c] of threads) {
      if (!rows.some((r) => r.slug === slug)) {
        rows.push({ slug, name: c.title, type: "project", colour: null, thread: c, busy: busy(slug, c), listed: false });
      }
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  }, [conversations, projects, tree, progress]);
  // Maintenance is where KOS repairs itself, not work of the owner's: it
  // waits at the foot of the rail with the archive, out of the projects.
  const systemProjects = projectRows.filter((p) => p.type === "system");
  const shownProjects = projectRows.filter(
    (p) => p.type !== "system" && (!q || p.name.toLowerCase().includes(q) || (tree.byProject.get(p.slug) ?? []).some(matches)),
  );
  const ownProjects = projectRows.length - systemProjects.length;
  const shownSurfaces = surfaces.filter((c) => !q || surfaceName(c.channel ?? c.title).toLowerCase().includes(q));
  const shownKos = orchestrator !== undefined && matches(orchestrator);
  const shownArchived = (archived ?? []).filter(matches);
  /** What a thread is at, as this page sees it: ahead of the list's poll. */
  const isAt = (c: Conversation): Conversation["activity"] => (waitingOn.has(c.id) ? "needs-you" : progress[c.id] && !progress[c.id]!.ended ? "working" : c.activity);
  const listedAs = (c: Conversation, kind: ListedChat["kind"], name = c.title): ListedChat => ({ id: c.id, kind, name, activity: isAt(c), unread: c.unread === true, updatedAt: c.updatedAt, chat: c, ...(c.queued ? { queued: c.queued } : {}) });
  /** Everything a phone's one list may hold (phonelist.ts puts it in order). */
  const listed: ListedChat[] = phoneRows
    ? [
        ...(orchestrator ? [listedAs(orchestrator, "kos")] : []),
        ...surfaces.map((c) => listedAs(c, "surface", surfaceName(c.channel ?? c.title))),
        ...tree.roots.map((c) => listedAs(c, "chat")),
        ...projectRows.filter((p) => p.type !== "system").map((p) => projectListed(p.slug, p.name, conversations, isAt, projects.find((each) => each.slug === p.slug))),
        ...conversations.filter((c) => c.kind === "schedule").map((c) => listedAs(c, "schedule")),
      ]
    : [];
  const archivedRows = shownArchive(archived ?? [], archiveQuery).map((c) => listedAs(c, "chat"));
  /** A chat's row as a screen reader hears it, from what this page knows of it. */
  const rowWords = (c: Conversation, label?: string): string =>
    chatRowWords(label ?? c.title, c, { waiting: waitingOn.has(c.id), working: Boolean(progress[c.id] && !progress[c.id]!.ended), ...(c.queued ? { queued: c.queued } : {}) });
  /** A stream with something to say: only then does its row carry a dot. */
  const stirring = (c: Conversation): boolean =>
    waitingOn.has(c.id) ||
    (progress[c.id] !== undefined && !progress[c.id]!.ended) ||
    (c.activity !== undefined && c.activity !== "idle") ||
    Boolean(c.unread);
  const folds = useRailFolds(SHUT_BY_DEFAULT);
  /** What a project is called, for a crumb: the manifest's name, else its thread's title. */
  const projectName = (slug: string): string =>
    projects.find((p) => p.slug === slug)?.name ?? conversations.find((c) => c.id === `project:${slug}`)?.title ?? slug;

  /*
   * Project mode. The project comes from the manifest, its orchestrator is
   * the project:<slug> thread, and its agents are the chats stamped with its
   * slug. A project built inline has no orchestrator thread until something
   * opens it, so opening the project is what stands it up.
   */
  const projectRecord = project ? projects.find((p) => p.slug === project.slug) : undefined;
  const projectOrchestrator = project
    ? conversations.find((c) => c.id === `project:${project.slug}`)
    : undefined;
  const projectAgents = project ? (tree.byProject.get(project.slug) ?? []) : [];
  const shownAgents = q ? projectAgents.filter(matches) : projectAgents;
  /** An agent thread in this project, opened empty, to be named by what is said in it. */
  const startAgent = async (): Promise<void> => {
    if (!project || creating) return;
    setCreating(true);
    try {
      const made = await api.createProjectAgent(project.slug);
      onChanged();
      onOpen(made.id);
    } catch (err) {
      project.onError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };
  const needsOrchestrator = Boolean(project && projectRecord && !projectOrchestrator);
  useEffect(() => {
    if (!project || !needsOrchestrator) return;
    void api
      .projectChat(project.slug)
      .then(onChanged)
      .catch((err: unknown) => project.onError(err instanceof Error ? err.message : String(err)));
    // Once per project, and again only if its thread goes missing.
  }, [project?.slug, needsOrchestrator]);
  /** Column widths the owner set by dragging, remembered per browser. */
  const railCol = useColumn(RAIL_W);
  const panelCol = useColumn(PANEL_W);
  const railW = railCol.width;
  /** Whether the project's files, pages and tables are shown beside the thread. */
  const [panelOpen, setPanelOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem("kos.project.panel") !== "0";
    } catch {
      return true;
    }
  });
  const rememberPanel = (): void => {
    const next = !panelOpen;
    setPanelOpen(next);
    try {
      localStorage.setItem("kos.project.panel", next ? "1" : "0");
    } catch {
      // Remembered for this visit only.
    }
  };
  /*
   * Without the room for a third column the panel is a drawer over the chat,
   * opened by the same toggle and shut by it, the backdrop or Escape, and not
   * remembered: the next narrow visit starts on the chat.
   */
  const root = useRef<HTMLDivElement>(null);
  const pageW = useWidthOf(root);
  const panelFits = pageW === 0 || pageW > PANEL_ROOM;
  /** The panel as drawn, and as wide as a drag may take it: the chat keeps its room beside it. */
  /** No rail: shut by the owner, or a blob's page, whose chats are in its panel. */
  const shut = (collapsed || agent !== undefined) && !narrow;
  const panelShownW = panelWidthFor(panelCol.width, pageW, shut ? 0 : railW, PANEL_W.min);
  const panelMaxW = panelWidthFor(PANEL_W.max, pageW, shut ? 0 : railW, PANEL_W.min);
  const drawer = usePanelDrawer(root, panelFits);
  const panelShown = panelFits ? panelOpen : drawer.open;
  const togglePanel = (): void => (panelFits ? rememberPanel() : drawer.toggle());

  /*
   * Threads a schedule runs in, kept apart from the ones the owner started.
   *
   * They are conversations like any other and belong in the list, because
   * watching a run and reading last week's happen here. Sorted in with the
   * rest they would crowd it out: a job that runs hourly is the most recent
   * thing in the workspace nearly all the time.
   */
  const scheduled = useMemo(() => {
    const jobs = conversations.filter((c) => c.kind === "schedule");
    const q = query.trim().toLowerCase();
    if (!q) return jobs;
    return jobs.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, query]);

  /** Jobs mid-run, so a shut section still says something is happening. */
  const runningJobs = scheduled.filter(
    (c) => (progress[c.id] && !progress[c.id]!.ended) || c.activity === "working",
  ).length;

  /** This chat as a markdown file, saved by the browser. */
  const exportTranscript = (): void => {
    if (!active) return void toast.info("No chat open");
    const lines = [`# ${active.title}`, ""];
    for (const e of events) {
      if (e.kind === "message") {
        lines.push(`**${e.role === "you" ? "You" : e.role === "kos" ? "KOS" : "System"}**`, "", e.text, "");
      } else if (e.kind === "tool") {
        lines.push(`> \`${e.name}\` ${e.summary}${e.isError ? " (failed)" : ""}`, "");
      }
    }
    const name = `${active.title.replace(/[\\/:*?"<>|]+/g, "-").trim() || "chat"}.md`;
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Saved ${name}`);
  };

  /**
   * Commands the page answers itself. The kernel has no window to open and
   * no file to hand the browser, so these never reach it from here.
   */
  const runLocally = (text: string): boolean => {
    const m = /^\/(btw|aside|export|download|files|workspace)\b\s*([\s\S]*)$/i.exec(text);
    if (!m) return false;
    const verb = m[1]!.toLowerCase();
    const arg = m[2]!.trim();
    if (verb === "btw" || verb === "aside") {
      if (arg) onAside(arg);
      else toast.info("/btw needs a question", { description: "/btw what did we decide?" });
    } else if (verb === "export" || verb === "download") {
      exportTranscript();
    } else if (project) {
      if (!panelShown) togglePanel();
      toast.info("The project's files are in the panel on the right");
    } else if (active?.projectSlug) {
      onOpenProject(active.projectSlug);
    } else {
      goTo(hrefFor({ name: "files" }));
    }
    return true;
  };

  /**
   * Whether what a box holds goes no further than this page: a command this
   * page runs, done; or what looks like a secret, which waits there under the
   * offer to keep it, typed or heard. Every Send of a box asks this, an open
   * chat's and a phone's New chat's.
   */
  function staysInBox(chat: string): boolean {
    const now = box.now(chat);
    if (!now.mark && runLocally(now.text.trim())) {
      setDraft("");
      takeEdit(chat);
      return true;
    }
    return secrets.holds(now.text);
  }

  /** Heard messages still asking, for the next to wait behind: they arrive as they were sent. */
  const asking = useRef<Promise<void>>(undefined);
  /**
   * Sends what the composer holds; or, `given`, that message alone, which
   * leaves whatever the composer holds now alone. Words a microphone heard
   * go marked so, for KOS to take as heard: no command, and tainted where
   * they were heard over its work (`voice` on the send). `to`: the chat it
   * is for, when that is one being opened rather than the one open.
   */
  async function send(given?: Given, to?: string): Promise<void> {
    const composed = given === undefined;
    if (composed && rewording) return sendEdit();
    const target = to ?? activeId;
    const turnThere = to === undefined ? live : progress[to];
    const busyThere = to === undefined ? running : turnThere !== undefined && !turnThere.ended;
    const now = box.now(target);
    const text = given ? given.text : now.text.trim();
    const files = given ? (given.files ?? []) : attachments.files;
    const heard = given ? given.heard : now.mark;
    const quote = given ? given.quote : (waited?.quote ?? now.quote);
    const typedOn = (given ?? now).byHand;
    if ((!text && files.length === 0) || !target) return;
    const id = given?.again?.id ?? given?.id ?? (composed ? waited?.id : undefined) ?? newMessageId();
    const mid = messageKey(DASHBOARD_SENDER, id);
    const bubble = bubbleOf(mid, text, files, quote);
    const place = given?.again?.n ?? ++chatSends;
    const again: Unsent["given"] = { text, files, ...(quote ? { quote } : {}), ...(heard ? { heard } : {}), ...(typedOn ? { byHand: true } : {}), ...(given?.newChat ? { newChat: true } : {}), again: { id, n: place } };
    const keepIt = (): void => chatKept.message(id, { chat: target, words: text, at: Date.now(), ...(quote ? { quote } : {}), ...(files.length ? { files: true } : {}), ...(heard ? { mark: heard } : {}), ...(typedOn ? { byHand: true } : {}) });
    // Nothing goes while KOS is not answering: the words stay in the box until it is back; and one that was put back in its queue, in the thread.
    if (reach.down) {
      if (!given?.id) return;
      keepIt();
      holdUnsent(target, mid, { bubble: { ...bubble, unsent: "unsent" }, given: again });
      return setEvents((all) => [...all]);
    }
    if (composed && staysInBox(target)) return;
    if (!composed && !given.again && !given.offered && secretsIn(text).length > 0) {
      const under = edits.under.now(target);
      const next = heard ? dictated(under, text, heard.duringSession, heard.at[0]) : backIn(under, [{ words: text, ...(quote ? { quote } : {}) }]);
      edits.under.put(typedOn ? { ...next, byHand: true } : next, target);
      filesBack(files, target);
      if (target === activeIdRef.current && !chatEdits.has(target)) secrets.holds(next.text);
      return;
    }
    // The message is sent the moment Send is pressed, so it should read that
    // way: the bubble carries its attachments straight away and the composer
    // is empty. Waiting for the turn meant the files sat in the composer,
    // looking unsent, until the answer came back.
    // A command is not part of the conversation, so it gets no bubble: one
    // appeared and was taken away again by the reload a moment later.
    setBoxLine(undefined);
    const looksLikeCommand = !heard && /^\/\S/.test(text) && files.length === 0;
    /*
     * Not blocked while a turn runs: the turn hears it at its next step, or
     * it runs next. A bubble in the transcript would draw it above the
     * running turn's steps and words, so it waits under the turn instead,
     * and the live view puts it where the turn took it in.
     */
    const aside: Aside | null =
      busyThere && !looksLikeCommand
        ? {
            mid,
            conversationId: target,
            text,
            attachments: files.map((f) => ({ name: f.name })),
          }
        : null;
    if (aside) setAsides((a) => [...a, aside]);
    else setSendingIn(target);
    if (!looksLikeCommand && !aside) {
      if (to === undefined) setEvents((e) => [...e, bubble]);
      else chatOpenings.set(to, bubble);
    }
    if (composed) {
      setDraft("");
      attachments.clear();
      takeEdit(target);
    }

    const out: Out = { chat: target, command: looksLikeCommand, midTurn: aside !== null, ...(to !== undefined ? { opening: true as const } : {}), bubble, given: again };
    keepIt();
    let ended = false;
    const over = (): void => {
      if (ended) return;
      ended = true;
      if (chatOpenings.get(target) === bubble) chatOpenings.delete(target);
      if (aside) setAsides((a) => a.filter((x) => x.mid !== mid));
      else setSendingIn((was) => (was === target ? null : was));
    };
    try {
      const res = await api.message(text, target, files, await heardNow(heard), { mid: id, ...(given?.again ? { again: true } : {}), ...(given?.newChat ? { newChat: true } : {}), ...(quote ? { quote } : {}) });
      // Answered, and not run: as an error is, the words are the owner's still.
      if (res.halted || res.repeat?.standing === "notrun") throw new Error(res.repeat?.why ?? (res.reply || MESSAGE_WORDS.unsent));
      chatKept.message(id, undefined);
      if (aside) setAsides((a) => answeredAside(a, aside, res));
      // A command writes nothing to the transcript, so the reload below would
      // drop its reply on the floor. It is kept as a note instead: for /help
      // the reply is the entire output, and for /clear it is the only sign
      // anything happened.
      if (res.isCommand) {
        // Feedback that fits the answer. A line saying what happened (a brief
        // set, a turn stopped) is shown over the page and goes; a list or a
        // report stays in the thread as a note. A move is told over the page
        // too, since a note would be left behind on the thread being left.
        if (res.reply) {
          if (res.switchedTo || !res.reply.includes("\n")) {
            // A new chat is its own answer: empty, with the things to ask.
            if (!startsChat(text)) onNotice(res.reply);
          }
          else setNotes((n) => [...n, { id: Date.now(), text: res.reply }]);
        }
        // A command may ask the surface to open something. The kernel has no
        // UI, so it names the panel and the surface obliges.
        if (res.opens === "tools") setEditing({ id: target, open: true });
        // A command that moved this surface (/new, /fork, /agent, /switch)
        // moves the page with it; the reply went unheeded before.
        if (res.switchedTo) {
          onChanged();
          openMade(res.switchedTo);
          return;
        }
      }
      // Reload rather than appending the reply: the turn may have made tool
      // calls, and those belong in the transcript too. A turn suspended on an
      // approval answers here too, and the reload is what puts its approval
      // card on screen. It was answered: where the reload fails, that says
      // nothing of the message, which is never "Not sent" then.
      const failed = res.repeat?.standing === "failed" && target === activeIdRef.current ? res.repeat.why : undefined;
      // Sent again, and KOS had it: what became of it then is said now, before what the reload says.
      if (failed) setBoxLine(failed);
      const got = await readAnswered(target).catch((err: unknown) => void (failed || setBoxLine(err instanceof Error ? err.message : String(err), target)));
      if (!got) return onChanged();
      if (target === activeIdRef.current) showChat(target, got);
      showPending(target, got.pending);
      // Every path that replaces the transcript is a handover: leaving the
      // finished steps up as well shows each tool call twice until something
      // else happens to clear them.
      settleProgress(target);
      onChanged();
    } catch (err) {
      const lost = err instanceof Unreached;
      const why = lost ? undefined : err instanceof Error ? err : new Error(String(err));
      if (saidAlready(why)) return await verdict(out, why);
      // Nobody knows whether KOS has it, and nothing is said of it: it stands where it was until KOS says.
      if (aside) setAsides((a) => a.map((x) => (x.mid === mid ? { ...x, asking: true } : x)));
      else over();
      hold(out, "asking");
      await verdict(out, why);
    } finally {
      over();
    }
  }

  /** The mark heard words go with, KOS's work on a device asked for fresh: a tab out of sight has not heard of a session begun since, and what cannot be asked is taken as over one. */
  async function heardNow(heard: HeardMark | undefined): Promise<HeardMark | undefined> {
    if (!heard && !asking.current) return undefined;
    let duringSession = heard?.duringSession === true;
    const late = new Promise<true>((r) => setTimeout(r, WORK_ASKED_MS, true));
    const overWork = heard && !duringSession ? Promise.race([api.status().then((s) => s.overWork === true, () => true), late]) : duringSession;
    const asked = Promise.all([overWork, asking.current]);
    const mine = asked.then(() => {
      if (asking.current === mine) asking.current = undefined;
    });
    asking.current = mine;
    [duringSession] = await asked;
    return heard && { ...heard, duringSession };
  }

  /** What KOS answered says by itself that the words are the owner's: given back, or not run as another went under their id. */
  function saidAlready(err: Error | undefined): boolean {
    return err instanceof UnreadError || err?.message === OTHER_WORDS;
  }

  /** The message in its chat's thread, as this page's own until KOS has it. */
  function hold({ chat, command, midTurn, bubble, given }: Out, unsent: "asking" | "unsent" | undefined): void {
    if (unsent && !command && !midTurn) holdUnsent(chat, bubble.mid!, { bubble: { ...bubble, unsent }, given });
    else holdUnsent(chat, bubble.mid!, undefined);
    if (chatOpenings.get(chat) === bubble) chatOpenings.delete(chat);
    setEvents((all) => all.filter((e) => e.kind !== "message" || e.mid !== bubble.mid || e.at !== bubble.at));
  }

  /**
   * What became of a message whose send did not answer as it should, once KOS
   * can say: it has it, and the chat shows it as KOS does; or it has not, and
   * it says "Not sent" in the thread or stands in the box again. `err` is what
   * KOS answered, none where the line was lost.
   */
  async function verdict(out: Out, err?: Error): Promise<void> {
    const { chat: target, command, midTurn, opening, given } = out;
    const { id, n } = given.again;
    // Words a Stop took, or whose chat was deleted, are given back, whether a turn was seen to run or not.
    const back = err instanceof UnreadError ? err : undefined;
    const stands = saidAlready(err) ? undefined : await standingOf(id);
    // One that did not run is the owner's to send again, or not.
    const had = stands?.standing === "notrun" ? undefined : stands;
    const seen = target === activeIdRef.current || (opening === true && !activeIdRef.current);
    if (had) {
      chatKept.message(id, undefined);
      hold(out, undefined);
      const got = await readChat(target).catch(() => undefined);
      const why = err?.message ?? had.why;
      // A turn a restart cut says so in the chat itself.
      const told = !err && why !== undefined && got?.events.slice(-3).some((e) => "text" in e && typeof e.text === "string" && e.text.includes(why));
      if (had.standing === "failed" && why && !told) {
        if (seen) setBoxLine(why, target);
        else onNotice(saidOfChat(chatsRef.current.find((c) => c.id === target)?.title, why));
      }
      if (got) {
        if (target === activeIdRef.current) showChat(target, got);
        showPending(target, got.pending);
      }
      return onChanged();
    }
    // Said once: under the bubble, or over the box where the words are back in it. KOS's own words of an error are said there too, as the owner may mend it.
    const home = unsentHome({ reached: false, command, midTurn: midTurn || back !== undefined || given.files === undefined, seen: seen || opening === true });
    const why = back !== undefined && !back.gone ? undefined : (err?.message ?? stands?.why);
    const line = why ?? (given.files === undefined ? MESSAGE_WORDS.files : MESSAGE_WORDS.unsent);
    hold(out, home === "bubble" ? "unsent" : undefined);
    // One opened from the landing may not be listed yet, and is there all the same.
    const title = back?.gone ? undefined : (chatsRef.current.find((c) => c.id === target)?.title ?? (opening ? CHAT_HEAD_WORDS.newChat : undefined));
    if (home === "bubble") {
      if (!seen) onNotice(keptInChat(title ?? CHAT_HEAD_WORDS.newChat, line));
      else if (why !== undefined) setBoxLine(line, target);
      return;
    }
    if (seen) setBoxLine(line, target);
    // With another chat in sight they are in their own chat's box, or in this one's where theirs is gone, and the page says so.
    else onNotice(title !== undefined ? keptInChat(title, line) : CHAT_GONE);
    // Taken by a Stop while it waited: back as it stood, an edit made to its row kept.
    const words = back?.words ?? given.text;
    const to = title !== undefined || seen ? target : (activeIdRef.current ?? target);
    if (words.trim()) chatGivenBack.put(edits.under, to, n, { words, ...(given.quote ? { quote: given.quote } : {}), ...(given.heard ? { mark: given.heard } : {}), ...(given.byHand || words !== given.text ? { byHand: true } : {}) });
    filesBack(given.files ?? [], to);
    chatKept.message(id, undefined);
    if (!back) lapse(out.bubble.mid!, { chat: to, n, files: given.files ?? [] });
    if (back?.back) void api.tookBack(back.back).catch(() => undefined);
  }

  // Another KOS answers here: nothing said to the first is drawn, or sent again.
  useEffect(() => {
    chatHand.drop = () => {
      for (const held of [chatUnsent, chatOpenings, chatLapsed]) held.clear();
      for (const chat of [...chatEdits.keys()]) takeEdit(chat);
      setEvents((all) => [...all]);
    };
  }, []);

  // What an earlier page of this browser left: the boxes with words given back in them, and each message it had no answer for.
  useEffect(() => {
    // The chats are read first: which chat a message was for, and whether it is there still, is known by them.
    if (chatPage.began || !conversations.length) return;
    chatPage.began = true;
    void leftHere().then(({ messages, boxes }) => {
      chatGivenBack.restore(edits.under, boxes);
      const takeUp = (id: string, { chat, words, at, files, quote, mark, byHand }: KeptMessage): void => {
        const given = { text: words, ...(files ? {} : { files: [] }), ...(quote ? { quote } : {}), ...(mark ? { heard: mark } : {}), ...(byHand ? { byHand } : {}), again: { id, n: ++chatSends } };
        const out: Out = { chat, command: !mark && commandIn(words) !== undefined, midTurn: files === true, bubble: { kind: "message", role: "you", text: words, mid: messageKey(DASHBOARD_SENDER, id), at, ...(quote ? { quote } : {}) }, given };
        hold(out, "asking");
        void verdict(out);
      };
      for (const [id, { asked, ...message }] of messages) {
        if (!asked) takeUp(id, message);
        else
          void standingOf(id).then((had) => {
            // Out of its queue for a page that never heard so: another message from here on, as KOS runs this one no more.
            const back = outOfQueue(id, had);
            const next = newMessageId();
            if (back) chatKept.message(next, message);
            chatKept.message(id, undefined);
            if (back) takeUp(next, message);
          });
      }
    });
  }, [conversations.length > 0]);
  // Words given back are kept as the owner changes them, until they are sent or cleared.
  useEffect(() => chatGivenBack.follow(edits.under), [edits.under.draft.text, activeId]);

  const reloadPending = async (id: string): Promise<void> => {
    try {
      const { pending: waiting } = await readChat(id);
      showPending(id, waiting);
    } catch {
      // The list is refreshed on the next turn either way.
    }
  };

  /** A message in the box, the cursor after it: what was there comes back once it is sent or let go. */
  const startEdit = (chat: string, of: Omit<Extract<Reword, { line: OwnerLine }>, "files"> | Omit<Extract<Reword, { queued: Given }>, "files">, words: Draft, files: Attachment[]): void => {
    stopEdit(chat);
    edits.start(chat, { ...of, files: chatFiles.get(chat) ?? [] }, words);
    attachments.put(files, chat);
    if (chat !== activeIdRef.current) return;
    setBoxLine(undefined);
    inputRef.current?.focus();
    requestAnimationFrame(() => inputRef.current?.setSelectionRange(words.text.length, words.text.length));
  };

  /** The × over an edit: everything as it was. One that waited goes back to wait, whatever the box had come to. */
  const stopEdit = (chat: string): void => {
    const was = takeEdit(chat);
    if (was && "queued" in was.of) void send(was.of.queued, chat === activeIdRef.current ? undefined : chat);
  };

  /** The edit in the box, sent: as words, whatever they are, never as a command. */
  const sendEdit = (): void => {
    if (!activeId || !rewording || reach.down) return;
    const { text } = box.now(activeId);
    if (!text.trim() || secrets.holds(text)) return;
    // Named where it stands by now.
    rewind(edited?.line ?? rewording.line, takeEdit(activeId), anew);
  };

  /** A message that waits, out of its queue and into the box. Its turn begun meanwhile, or a file of it gone, KOS leaves it there and says so. */
  const takeQueued = async (id: number): Promise<void> => {
    const chat = activeId;
    const row = pending.find((p) => p.id === id);
    if (!chat || !row) return;
    const kept = ownMessageId(DASHBOARD_SENDER, row.mid) ?? row.mid;
    const start = (text: string, files: Attachment[], heard?: HeardMark, quote?: Quoted): void => {
      const queued: Taken = { id: newMessageId(), text, files, offered: true, ...(quote ? { quote } : {}), ...(heard ? { heard } : {}) };
      keepTaken(chat, queued);
      startEdit(chat, { queued }, { ...EMPTY_DRAFT, text, ...(heard ? { mark: heard } : {}) }, files);
    };
    // Kept from the press on: the page may go before KOS's answer comes.
    const mark = markOf(row.heard);
    if (kept) chatKept.message(kept, { chat, words: row.text, at: Date.now(), ...(row.quote ? { quote: row.quote } : {}), ...(mark ? { mark } : {}), ...(row.attachments.length ? { files: true } : {}), asked: true });
    try {
      const { text, attachments: files, heard, quote, pending: waiting } = await api.takePending(id, chat);
      showPending(chat, waiting);
      start(text, files, markOf(heard), quote);
    } catch (err) {
      if (err instanceof Unreached && kept && (await lostTo(chat, row.id, kept))) {
        start(row.text, [], mark, row.quote);
        if (row.attachments.length) setBoxLine(MESSAGE_WORDS.files, chat);
      } else {
        setBoxLine(err instanceof Error ? err.message : String(err), chat);
        void reloadPending(chat);
      }
    } finally {
      if (kept) chatKept.message(kept, undefined);
    }
  };
  /** Whether one asked back is out of its queue, the answer that said so lost: not waiting there still, nor begun on. */
  const lostTo = async (chat: string, id: number, mid: string): Promise<boolean> => {
    const got = await readAnswered(chat).catch(() => undefined);
    if (!got) return false;
    showPending(chat, got.pending);
    return !got.pending.some((p) => p.id === id) && outOfQueue(mid, await standingOf(mid));
  };
  // What the box holds of one out of its queue is kept as it is changed.
  useEffect(() => {
    if (activeId && waited) keepTaken(activeId, waited, box.now(activeId));
  }, [activeId, waited, draft]);
  // An edit goes with its chat, deleted from somewhere: its words are in the box in sight.
  const askedOf = useRef(new Set<string>());
  useEffect(() => {
    if (!activeId) return;
    for (const chat of chatEdits.keys()) {
      if (chat === activeId || conversations.some((c) => c.id === chat)) {
        askedOf.current.delete(chat);
        continue;
      }
      // Not listed, it may be archived: asked once, until it is listed again.
      if (askedOf.current.has(chat)) continue;
      askedOf.current.add(chat);
      api.conversation(chat, 1).catch((err: unknown) => {
        const to = activeIdRef.current;
        askedOf.current.delete(chat);
        if (!(err instanceof HttpError && err.status === 404) || !to || !chatEdits.has(chat)) return;
        const files = chatFiles.get(chat) ?? [];
        const was = takeEdit(chat);
        loosen(to, was);
        if (was && "queued" in was.of) filesBack(files, to);
        onNotice(CHAT_GONE);
      });
    }
  }, [activeId, conversations]);

  /** One that waits and is another's words, which are not the owner's to edit. */
  const dropQueued = async (id: number): Promise<void> => {
    const chat = activeId;
    if (!chat) return;
    try {
      showPending(chat, (await api.dropPending(id, chat)).pending);
    } catch (err) {
      setBoxLine(err instanceof Error ? err.message : String(err), chat);
      void reloadPending(chat);
    }
  };

  /** What this chat asks the owner, a call's own asks and a build's alike: its cards, at the thread's end. The call joins its turn's steps once decided. */
  const waitCards = useMemo(() => approvals.filter((a) => a.conversationId === activeId), [approvals, activeId]);

  /** Builds this conversation started, running first. */
  const mine = useMemo(
    () =>
      agents
        .filter((b) => b.conversationId === activeId)
        .sort((a, b) => {
          const aLive = a.status === "running" || a.status === "waiting";
          const bLive = b.status === "running" || b.status === "waiting";
          return aLive === bLive ? b.startedAt - a.startedAt : aLive ? -1 : 1;
        })
        .slice(0, 3),
    [agents, activeId],
  );

  // Said here the moment it is pressed, before KOS answers, and until the turn's end arrives (useStopping).
  // Keyed on the turn: one that begins as the stopped one ends is not the one that was stopped.
  const stopFlag = useStopping(running, `${activeId ?? ""}:${workingSince ?? ""}`);
  const stopping = stopFlag.stopping;

  /** Ask the running turn in this conversation to stop. A request the server refused because nothing was running says so. */
  function stop(): void {
    if (!activeId || !stopFlag.press()) return;
    const failed = (text: string): void => {
      stopFlag.clear();
      setBoxLine(text);
    };
    void api
      .stopConversation(activeId)
      .then((res) => {
        if (!res.stopping) failed("Nothing is running in this chat.");
      })
      .catch((err: unknown) => failed(`Could not stop: ${err instanceof Error ? err.message : String(err)}`));
  }

  // With no chat open there is no box to say so, and nothing listens; another opened ends the listening (useBoxVoice).
  const open = active !== undefined || (phoneLanding && composing);
  const recognizer = useMemo(() => (open ? pageRecognizer() : undefined), [open]);
  const mic = useBoxVoice({
    recognizer,
    box,
    online: !reach.down,
    session: overWork,
    stoppable: running,
    stopSaid: stop,
    stopping: stopping !== undefined,
    // Heard into an edit whose words were cleared, they are what it says.
    send: (text, { duringSession }) => {
      if (edits.now) box.put(dictated(box.now(), text, duringSession));
      else if (phoneLanding) heardOnLanding(text, duringSession);
      else void send({ text, heard: { duringSession, at: [Date.now()] } });
    },
    go: () => void (phoneLanding ? startFromLanding() : send()),
    away: (text, { duringSession, at = [Date.now()], edited }, whole) => {
      if (reach.down || edits.now || phoneLanding) return false;
      const files = whole ? attachments.files : [];
      if (files.length) attachments.clear();
      void send({ text, files, heard: { duringSession, at }, ...(edited ? { byHand: edited } : {}) });
      return true;
    },
    added: attachments.files.length > 0 || edits.now !== undefined || secrets.asks(box.draft.text),
  });
  // The tab says so for as long as the microphone is open: out of sight too, where hands-free stays the owner's to end.
  useEffect(() => {
    onListening?.(mic.open);
    return () => onListening?.(false);
  }, [mic.open]);
  // Words put in the box while what is heard stood in its place are sized as it comes back.
  useAutoGrow(inputRef, draft, COMPOSER_ROWS, `${active?.id ?? (phoneLanding ? NEW_BOX : "")} ${mic.covers}`);
  /** The box's own Stop: what was being heard waits in the box, and hands-free listens on. */
  const stopAll = (): void => {
    mic.drop();
    stop();
  };
  const modelNow = useChatModel(active ?? target, onChanged);
  /** Words put in the box as if typed, and what they open opened. */
  const typeIn = (words: string): void => {
    setDraft((d) => (d.trim() ? `${d.replace(/\s+$/, "")} ${words}` : words));
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      syncTrigger();
    });
  };
  const plusRef = useRef<HTMLButtonElement>(null);
  /** Puts /compact in the box, while it holds nothing else. */
  const compact = draft.trim() === "" ? (): void => typeIn("/compact ") : undefined;
  const memory = useChatMemory({
    conversationId: active?.id,
    // Read again once a turn lands.
    refreshKey: sendingIn === null ? 1 : 0,
    anchor: plusRef,
    back: inputRef,
    compact,
  });


  /**
   * A message of the owner's asked again from where it is, as `said` once
   * edited: here, dropping what answered it, or `anew`, in a copy of the chat
   * that opens in this one's place, this one whole.
   */
  const rewind = (line: OwnerLine, said?: Edited<Reword>, anew = false): void => {
    if (!activeId) return;
    const target = activeId;
    const text = said?.draft.text.trim();
    const was = events;
    // Where KOS is to refuse it the chat stays as it is drawn, and as held as it was.
    const here = !anew && settledHere;
    if (here) {
      // It runs a whole turn, so it holds the view the way sending does: read again on every stamp, the edited message
      // vanished and came back, and the reply streaming under it was rebuilt each time.
      setRewinding(true);
      setSendingIn(target);
      // Cut now: the old answer stayed on screen while a new one was written to a question it no longer matched.
      const pressed = lineIn(lines, line);
      const old = pressed && visible[pressed.i];
      const upTo = old ? events.indexOf(old) : -1;
      if (upTo >= 0 && old?.kind === "message") {
        setEvents([...events.slice(0, upTo), text === undefined ? old : { kind: "message", role: "you", text, at: Date.now(), ...(old.attachments ? { attachments: old.attachments } : {}) }]);
      }
    }
    void heardNow(said?.draft.mark)
      .then((heard) => api.rewind(target, line, { ...(text !== undefined ? { text, heard } : {}), ...(anew ? { forkTitle: "" } : {}) }))
      .then(async (r) => {
        onChanged();
        if (r.conversationId !== target) {
          if (target === activeIdRef.current) onOpen(r.conversationId);
          return;
        }
        // The turn is over, so the transcript is the authority again.
        const got = await readChat(target);
        settleProgress(target);
        showPending(target, got.pending);
        if (target !== activeIdRef.current) return;
        showChat(target, got);
      })
      .catch(async (err: unknown) => {
        const why = err instanceof Error ? err.message : String(err);
        setBoxLine(why, target);
        // Refused, nothing was cut; failed on the way, it was: the chat is drawn as KOS has it, or as it was.
        const got = await readChat(target).catch(() => undefined);
        const now = got && ownerLines(got.events, got.ownerAbove ?? 0);
        const landed = !anew && now && !lineIn(now, line) && now.some((l) => l.line.index === line.index && l.text === text);
        const lost = said && !landed ? said : undefined;
        // In the box as it was, the edit under its line again; with something typed there since, its words over that.
        if (lost) {
          if (edits.again(target, { ...lost, of: { ...lost.of, files: chatFiles.get(target) ?? [] } })) attachments.put([], target);
          else loosen(target, lost);
        }
        if (target !== activeIdRef.current) {
          const title = chatsRef.current.find((c) => c.id === target)?.title;
          return onNotice(lost && title !== undefined ? keptInChat(title, why) : saidOfChat(title, why));
        }
        if (got) {
          showPending(target, got.pending);
          showChat(target, got);
        } else if (here) setEvents(was);
      })
      .finally(() => {
        if (!here) return;
        setRewinding(false);
        setSendingIn((id) => (id === target ? null : id));
      });
  };

  /** A blob's own face, in its chat; none for everything KOS answers itself. */
  const blobFace = (active?.kind !== "orchestrator" && active?.role) || undefined;
  // What a typed block in KOS's words may do here: name a tool this KOS has, and say so to KOS in this chat.
  const ask = useStable((text: string) => void send({ text }));
  /** The things to ask are KOS's own to answer: in its thread and the owner's chats, not a blob's, a project's, a schedule's or a messaging surface's, nor while a turn is at work there. */
  const asksHere =
    active !== undefined && (active.kind === "orchestrator" || active.kind === "chat") && !blobFace && !active.projectSlug && active.activity !== "working" && active.activity !== "needs-you";
  /** One pressed goes as it is, and the cursor to the box, for what comes next; not on a phone, where it would raise the keyboard. */
  const askFrom = (words: string): void => {
    ask(words);
    if (!narrow) inputRef.current?.focus({ preventScroll: true });
  };
  const blockActions: BlockActions = useMemo(() => ({ tools: toolNames, ask }), [toolNames, ask]);
  // A new identity when the rooms it links to are known, so a message drawn before the channels loaded gains its link.
  const linkFor = useCallback(roomLink, [discordBase, channels]); // the room link reads nothing else
  /** Opens a turn's undo sheet, with where the chat can go back to before it. */
  const openUndo = useStable((turn: string) => {
    const at = [...undoAt.values()].find((u) => u.turn === turn);
    setUndoing({ turn, ...(at?.rewind !== undefined ? { rewind: at.rewind } : {}) });
  });
  /** The chat's undoable turns, read again whenever it is settled: opened, a turn ended, an undo done. */
  const settled = activeId !== null && sendingIn !== activeId && !rewinding;
  // Both are about the chat they were opened in: another in sight, they go.
  useEffect(() => {
    setUndoing(null);
    setHandingOff(null);
  }, [activeId]);
  const refreshUndo = useStable(() => {
    if (!activeId) return;
    const id = activeId;
    void api
      .undoTurns(id)
      .then((r) => activeIdRef.current === id && setUndoTurns(r.turns))
      .catch(() => setUndoTurns([]));
  });
  useEffect(() => setUndoTurns([]), [activeId]);
  useEffect(() => {
    if (settled) refreshUndo();
  }, [activeId, settled, events.length, refreshUndo]);

  /** Reads the chat back another window's worth; how many more events it shows. */
  const showEarlier = async (): Promise<number> => {
    if (!activeId) return 0;
    const id = activeId;
    const had = events.length;
    shownRef.current += CHAT_WINDOW;
    const got = await readChat(id);
    if (id !== activeIdRef.current) return 0;
    showChat(id, got);
    return Math.max(0, got.events.length - had);
  };
  const away = useAwayFromLatest(boxRef);
  const threadWho = active ? (active.kind === "orchestrator" ? "KOS" : active.title) : "KOS";

  /** A message that did not reach KOS, out of its thread to be sent or changed: it is in one place only. */
  const takeUnsent = (e: Bubble): Unsent["given"] | undefined => {
    const was = chatUnsent.get(activeId ?? "")?.get(e.mid ?? "")?.given;
    holdUnsent(activeId ?? "", e.mid ?? "", undefined);
    // Not among what KOS has: only drawn anew.
    setEvents((all) => [...all]);
    return was;
  };

  /** Nothing said here can be changed or asked again while a turn, a decision or a message waits on what was said. */
  const settledHere = !running && active?.activity !== "working" && active?.activity !== "needs-you" && !(activeId && waitingOn.has(activeId)) && pending.length === 0;

  /** A message that did not go, sent again from its bubble, which the send draws anew; the box is left as it is. */
  const sendAgain = (e: Bubble): void => {
    const was = takeUnsent(e);
    if (was) void send(was);
  };
  /** The same, back in the box to change, among what else was given back there: sent from there it is another message. */
  const changeUnsent = (e: Bubble): void => {
    const was = takeUnsent(e);
    if (!was) return;
    const chat = activeId ?? "";
    stopEdit(chat);
    if (was.text.trim()) chatGivenBack.put(box, chat, was.again.n, { words: was.text, ...(was.quote ? { quote: was.quote } : {}), ...(was.heard ? { mark: was.heard } : {}), ...(was.byHand ? { byHand: true } : {}) });
    chatKept.message(was.again.id, undefined);
    lapse(e.mid ?? "", { chat, n: was.again.n, files: was.files ?? [] });
    attachments.restore(was.files ?? []);
    inputRef.current?.focus();
  };

  /** What a message's menu knows it by: its id, or its place in the chat and when it was said. */
  const idOf = (e: Bubble, i: number): string => (e.role === "you" && e.mid !== undefined ? e.mid : `${e.role}:${cut.earlier - seeded.length + i}:${e.at ?? ""}`);
  /** What its menu holds. */
  const standsAs = (e: Bubble, i: number): Pick<MenuMessage, "state" | "own" | "changed" | "replaced"> => {
    const replaced = replacedFrom !== undefined && i >= replacedFrom;
    if (e.role === "kos") return { state: "kos", own: false, changed: undoAt.has(i), replaced };
    const line = lineAt.get(i);
    const state = e.unsent === "unsent" ? "unsent" : e.unsent ? "working" : ownLineState({ later: line !== lines.at(-1), busy: !settledHere || rewinding });
    return { state, own: line !== undefined && ownWords(e.origin?.from), changed: false, replaced };
  };
  const messageOf = (id: string): MenuMessage | undefined => {
    const waits = pending.find((p) => `queued:${p.id}` === id);
    if (waits) return { state: "queued", own: waits.own === true, changed: false, drops: !waits.kos, wordless: !waits.text, words: waits.text, of: turnWords("you", undefined, waits.text, waits.attachments).of, down: reach.down };
    const aside = asides.find((a) => a.mid === id);
    const words = aside?.text ?? (id === LIVE_SAID ? liveSaid : undefined);
    if (words !== undefined) return { state: "working", own: false, changed: false, replaced: id === LIVE_SAID && replacedFrom !== undefined, wordless: !words, words, of: turnWords("you", undefined, words, aside?.attachments).of };
    const i = visible.findIndex((e, at) => e.kind === "message" && idOf(e, at) === id);
    const e = visible[i];
    return e?.kind === "message" ? { ...standsAs(e, i), wordless: !e.text, words: e.text, of: turnWords(e.role, e.at, e.text, e.attachments).of, ...(e.at ? { at: e.at } : {}), down: reach.down } : undefined;
  };
  const act = (id: string, entry: Exclude<MessageMenuEntry, "copy" | "select">): void => {
    const waits = pending.find((p) => `queued:${p.id}` === id);
    if (waits) return void (entry === "drop" ? dropQueued(waits.id) : takeQueued(waits.id));
    const i = visible.findIndex((e, at) => e.kind === "message" && idOf(e, at) === id);
    const e = visible[i];
    if (!activeId || e?.kind !== "message") return;
    if (e.unsent) return entry === "retry" ? sendAgain(e) : changeUnsent(e);
    const undoable = undoAt.get(i);
    if (entry === "undo") return undoable && openUndo(undoable.turn);
    const line = lineAt.get(i)?.line;
    if (!line) return;
    if (entry === "retry") return rewind(line);
    startEdit(activeId, { line, anew: entry === "editNew", carried: e.attachments ?? [] }, { ...EMPTY_DRAFT, text: e.text }, []);
  };
  const menus = useMessageMenu({
    of: messageOf,
    act,
    copied: (done) => (done ? toast(MESSAGE_MENU_WORDS.copied) : toast.error(MESSAGE_MENU_WORDS.uncopied)),
  });
  const menuIsOpen = menus.held !== null || menus.opened !== null;
  useEffect(() => setMenuOpen(menuIsOpen), [menuIsOpen]);

  const renderEvent = (e: Exclude<ChatEvent, { kind: "tool" | "reasoning" }>, i: number, lastAt?: number, found = false): ReactElement => {
    // Where the chat was cleared or compacted: a line, so what is above reads
    // as kept for the owner and not as what KOS still has in mind.
    if (e.kind === "divider") {
      return (
        <div key={i} className="chat-divider" role="separator" title={new Date(e.at).toLocaleString()}>
          <span>{e.text}</span>
        </div>
      );
    }

    const word = e.kind === "message" && e.unsent === "unsent" ? <MessageWord state="unsent" down={reach.down} onRetry={() => sendAgain(e)} onEdit={() => changeUnsent(e)} /> : undefined;
    const id = idOf(e, i);
    return (
      <MessageTurn
        key={i}
        event={e}
        id={id}
        {...standsAs(e, i)}
        held={menus.held === id}
        opened={menus.opened === id}
        ways={menus.ways}
        actions={blockActions}
        linkFor={linkFor}
        found={found}
        {...(lastAt !== undefined ? { lateAfter: lastAt } : {})}
        {...(word ? { word } : {})}
      />
    );
  };

  /** A message that waits, as its turn will read, with what stands under it. */
  const waitingTurn = (id: string, files: StripItem[], under: ReactNode): ReactElement | null => {
    const message = messageOf(id);
    if (!message) return null;
    return (
      <Timed className="turn turn--you" label={turnWords("you").label}>
        <div className="turn-said">
          {message.words ? (
            <div className="bubble bubble--you msg-waits" {...holdWords(id, "owner", menus.held === id)}>
              {message.words}
            </div>
          ) : (
            <div className="turn-files msg-waits" {...holdWords(id, "owner", menus.held === id, true)}>
              <AttachmentStrip items={files} />
            </div>
          )}
          <div className="turn-side">
            <MessageMark id={id} message={message} opened={menus.opened === id} ways={menus.ways} />
          </div>
        </div>
        {under}
      </Timed>
    );
  };

  /** A chat carried on elsewhere, from its row and from its head. */
  const passingOn = (c: Conversation): MenuItem[] => [
              {
                label: "Duplicate",
                act: () =>
                  void api
                    .rewind(c.id, { index: 0 }, { forkTitle: `${c.title} copy` })
                    .then((r) => {
                      onChanged();
                      onOpen(r.conversationId);
                    })
                    .catch(() => undefined),
              },
              { label: "Hand off…", act: () => setHandingOff({ id: c.id, title: c.title }) },
            ];
  /** Out of a chat that is gone from the list: on a phone to where it was opened from, the list as it was left. */
  const leaveChat = (): void => (phoneRows ? goBack(hrefFor({ name: "chats" })) : openRoot("#/"));
  /** Opens a row's chat; an archived one, which no list the shell has holds, as it is. */
  const openRow = (c: Conversation): void => onOpen(c.id, c.archived ? c : undefined);
  /** What can be done with a chat from its row: its ⋯ and a finger's long press hold the same. */
  const chatItems = (c: Conversation): MenuItem[] => [
              // Renaming was only reachable by typing /rename, which is a strange thing to have to know for the one bit of a chat the owner is most likely to change.
              { label: "Rename", act: () => setRenaming({ id: c.id, title: c.title }) },
              ...passingOn(c),
              {
                label: c.archived ? "Unarchive" : "Archive",
                // Said, with Undo, as Archive in the chat's head is: the row going was all there was to see.
                act: () =>
                  void api.archiveConversation(c.id, !c.archived).then(() => {
                    onChanged();
                    if (!c.archived) sayArchived({ id: c.id, title: c.title });
                    else toast.success(`Unarchived “${c.title}”`);
                  }),
              },
            ];
  const chatDelete = (c: Conversation): ReactElement => (
            <ConfirmButton
              role="menuitem"
              className="kos-menu-row is-danger is-divided"
              label="Delete"
              text={`Delete “\u2068${c.title}\u2069”?`}
              onConfirm={() => {
                setMenuFor(null);
                heldChat.close();
                heldHead.close();
                void api.deleteConversation(c.id).then(() => {
                  onChanged();
                  if (c.id === activeId) leaveChat();
                });
              }}
            />
  );
  const heldChat = useHeldMenu((id) => {
    const p = listed.find((row) => row.kind === "project" && row.id === id);
    if (p?.project && p.slug !== undefined) {
      const { project: record, slug } = p;
      return projectMenu(record, <ProjectMark slug={slug} name={p.name} colour={record.colour ?? null} />, {
        open: () => onOpenProject(slug),
        details: () => goTo(withParams(hrefFor({ name: "projects" }), { details: slug })),
        edit: () => setEditingProject(slug),
        schedule: () => onEditCron(undefined, slug),
        status: (status) => void projectOps.setStatus(record, status),
        ...(onDeleteProject ? { remove: () => void onDeleteProject(slug).catch(() => undefined) } : {}),
      });
    }
    // A project the manifest has lost has its thread, and what a chat may do.
    const c = p?.chat ?? chatById(id);
    if (!c) return undefined;
    const open = { label: "Open", act: () => openRow(c) };
    const configure = { label: "Configure…", act: () => setEditing({ id: c.id, open: true }) };
    // KOS's own thread and a surface's stream are neither named, copied, put away nor deleted by the owner.
    if (c.kind === "orchestrator" || c.kind === "surface") return { label: c.kind === "surface" ? surfaceName(c.channel ?? c.title) : c.title, mark: c.kind === "surface" ? <HashIcon size={18} title="" /> : <Face seed={KOS_SEED} look={faceLookOf(kos)} size={28} label="" />, items: heldItems([open, configure]) };
    const job = c.kind === "schedule" ? crons.find((each) => `cron:${each.id}` === c.id) : undefined;
    return {
      label: c.title,
      mark: c.role ? <Face seed={c.role} look={c.face ?? {}} size={28} label="" /> : c.kind === "schedule" ? <ClockIcon size={18} /> : <ChatIcon size={18} />,
      items: heldItems([open, job && { label: "Edit schedule", act: () => onEditCron(job) }, ...chatItems(c)]),
      rows: chatDelete(c),
    };
  });

  const endBrowsing = (c: Conversation): Promise<unknown> => api.endBrowsing(c.id).then(() => onChanged());
  /** What a chat is, in the foot of its head's menu: its place, what it lacks, and its times. */
  const factsOf = (c: Conversation): { label: string; value: ReactNode }[] => {
    const facts: { label: string; value: ReactNode }[] = [];
    if (c.kind === "project") facts.push({ label: "Role", value: "Orchestrator" });
    if (c.kind === "agent" || c.blob) facts.push({ label: "Role", value: "Blob" });
    if (c.blob && c.projectSlug) facts.push({ label: "Asked by", value: projectName(c.projectSlug) });
    // Inside the project the rail lists the agents, so the count would say what is already in view.
    if (c.kind === "project" && !project) facts.push({ label: "Holds", value: projectSummary(tree.byProject.get(c.projectSlug ?? "") ?? []) });
    // Only the tool scope is said, and only when it is not the default, because that is a capability the chat lacks.
    if (c.toolAllow !== null) facts.push({ label: "Tools", value: c.toolAllow.length === 0 ? "None" : c.toolAllow.join(", ") });
    if (c.projectSlug && c.kind !== "project" && !c.blob) facts.push({ label: "Project", value: projectName(c.projectSlug) });
    facts.push({ label: "Started", value: <When at={c.createdAt} /> }, { label: "Last active", value: <When at={c.updatedAt} /> });
    return facts;
  };
  /** The open chat's verbs, then its facts: the ⋯ of a desk's bar, a long press on the name in a phone's header. Rename is each one's own. */
  const headMenuOf = (c: Conversation): { verbs: OverflowItem[]; rows: ReactElement; canRename: boolean } => {
    // KOS's own thread, Maintenance and each surface's stream are KOS's: none is archived or renamed, as in the rail.
    const kosOwn = c.kind === "orchestrator" || c.kind === "surface" || (c.kind === "project" && projects.find((p) => p.slug === c.projectSlug)?.type === "system");
    // On a blob's page the blob is what is run, edited and deleted.
    const blob = agent && blobBar;
    const archive = (): void =>
      void api.archiveConversation(c.id).then(() => {
        onChanged();
        sayArchived({ id: c.id, title: c.title, reopen: true });
        leaveChat();
      });
    const unarchive = (): void => void api.archiveConversation(c.id, false).then(() => (onChanged(), toast.success(`Unarchived “${c.title}”`)));
    return {
      canRename: !kosOwn && c.renamable !== false,
      verbs: [
        ...(blob && blob.run ? [{ label: "Run now", act: blob.run, narrow: true, disabled: blob.running }] : []),
        ...(blob ? [{ label: `Edit ${blob.title}`, act: blob.edit }] : []),
        { label: "Configure…", act: () => setEditing({ id: c.id, open: true }) },
        ...(kosOwn || agent ? [] : passingOn(c)),
        ...(kosOwn ? [] : [c.archived ? { label: "Unarchive", act: unarchive } : { label: "Archive", act: archive }]),
      ],
      rows: (
        <>
          {blob ? (
            <ConfirmButton role="menuitem" className="kos-menu-row is-danger is-divided" label={`Delete ${blob.title}`} confirmLabel="Delete for good" text={`Delete ${blob.title}? Its thread stays as a chat.`} disabled={blob.running} onConfirm={blob.remove} />
          ) : (
            !kosOwn && !agent && chatDelete(c)
          )}
          <MenuFacts about={(c.kind !== "orchestrator" && chatLine(c, projects)) || undefined} facts={factsOf(c)} />
        </>
      ),
    };
  };
  const heldHead = useHeldMenu((id) => {
    const c = chatById(id);
    if (!c) return undefined;
    const { verbs, rows, canRename } = headMenuOf(c);
    const browsing = c.browsing && { label: "End browsing", act: () => void endBrowsing(c).catch((err: unknown) => toast.error(err)) };
    // A project's and a blob's are in the panel its header opens; KOS's own have no panel beside a chat, so they are here.
    const artifacts = !project && !agent && { label: "Artifacts", act: () => setKosArtifacts(true) };
    return { label: c.title, items: heldItems([canRename && { label: "Rename", act: () => setRenaming({ id: c.id, title: c.title }) }, artifacts, ...verbs, browsing]), rows };
  });
  const newChat = (): void => {
    setListOpen(false);
    goTo(hrefFor({ name: "chats", compose: true }));
  };

  /** A row of a phone's list: the kit's, where a desk's column has its own. */
  const phoneRow = (r: ListedChat, live = true): ReactElement => {
    const c = r.chat;
    const lead: Pick<Parameters<typeof ChatRow>[0], "lead" | "tone"> =
      r.kind === "kos"
        ? { lead: <Face seed={KOS_SEED} look={faceLookOf(kos)} size={28} mood={moodOf(r.activity)} label="" /> }
        : r.kind === "project"
          ? { lead: <ProjectMark slug={r.slug!} name={r.name} colour={r.project?.colour ?? null} /> }
          : r.kind === "surface"
            ? { lead: <HashIcon size={15} title="" />, tone: "muted" }
            : r.kind === "schedule"
              ? { lead: <ClockIcon size={15} />, tone: "violet" }
              : c?.role
                ? { lead: <Face seed={c.role} look={c.face ?? {}} size={28} mood={moodOf(r.activity)} label="" /> }
                : { lead: <ChatIcon size={15} />, tone: "accent" };
    return (
      <ChatRow
        key={r.id}
        id={r.id}
        name={r.name}
        href={r.kind === "project" ? hrefFor({ name: "project", slug: r.slug! }) : hrefOf(c!)}
        {...lead}
        chat={r}
        here={c !== undefined && c.id === activeId}
        held={live && heldChat.held === r.id}
        onHold={heldChat.onHold}
        onOpen={() => (r.kind === "project" ? onOpenProject(r.slug!) : openRow(c!))}
      />
    );
  };
  /** One chat in the list, at the root or under its project. */
  /** A row for a chat; `label` says what to call it where its own title would not tell rows apart. */
  const renderChat = (c: Conversation, label?: string, live = true): ReactElement => (
      <li key={c.id}>
        {/* Hover reveals what can be done with a chat, so the list is
            a list until you need it to be more. */}
        <div className="chats-row" data-hold-id={c.id}>
          <IconButton
            className="chats-more"
            label={`Actions for ${c.title}`}
            aria-haspopup="menu"
            aria-expanded={live && menuFor === c.id}
            onClick={(e) => {
              e.stopPropagation();
              menuAnchor.current = e.currentTarget;
              setMenuFor(menuFor === c.id ? null : c.id);
            }}
          >
            <MoreIcon />
          </IconButton>
          <Menu
            open={live && menuFor === c.id}
            onClose={closeMenu}
            anchor={menuAnchor}
            label={`Actions for ${c.title}`}
            about={{ name: c.title }}
            items={chatItems(c)}
          >
            {/* Asked once, beside the item: delete is the one thing here that cannot be undone, and a menu item that does it on one click is a trap beside Archive. */}
            {chatDelete(c)}
          </Menu>
          <a
          className={`chats-item ${c.id === activeId ? "is-active" : ""}`}
          href={hrefOf(c)}
          aria-current={c.id === activeId ? "page" : undefined}
          aria-label={rowWords(c, label)}
          onClick={(e) => {
            e.preventDefault();
            onOpen(c.id);
          }}
        >
          {c.id === activeId && (
            <m.span className="chats-active-bar" layoutId="chat-active" transition={spring} />
          )}
          <span className="chats-item-top">
            {/* A thread mid-turn, sitting on an approval or broken looked
                exactly like an idle one, and the only way to find out was
                to open it. A dot says which, and leaves the time alone. */}
            <span className="chats-lead">
              <ThreadDot live={progress[c.id]} chat={c} waiting={waitingOn.has(c.id)} />
            </span>
            {/* An agent working inside a project wears its role's face. */}
            {c.role && <Face seed={c.role} size={16} mood={moodOf(c.activity)} />}
            <span className="chats-item-title">{label ?? c.title}</span>
            <QueuedMark n={c.queued} />
            <span className="chats-item-when"><When at={c.updatedAt} say="age" /></span>
          </span>
          {/* Title and state only. The brief and the tool list made every
              row a paragraph; a chat's details are one click away. */}
          </a>
        </div>
      </li>
  );

  /**
   * The rail: a project's (its orchestrator, agents and schedule) or the root's. Drawn in its column, and on a
   * phone once more in the sheet over an open chat, so the list under the chat never moves.
   */
  const rail = (scroll: (el: HTMLDivElement | null) => (() => void) | undefined, inSheet: boolean): ReactElement => {
    /** The copy the owner is using: the sheet's while it is open over a chat, else the column's. Its menus open in that one only. */
    const live = inSheet === sheetOpen;
    return project ? (
      /* The project's own rail: its orchestrator above, its agents below,
         and nothing from outside it. Back is the way out. */
      <aside className="chats-list chats-list--project" aria-label="Chats in this project" onKeyDown={railRowKeys} {...heldChat.area}>
        {live && heldChat.menu}
        <div className="chats-list-head" data-heads="">
          <SearchField className="chats-find" noun="chats" value={query} onChange={setQuery} onKeyDown={railSearchKeys} />
        </div>
        <div className="chats-pinned">
          {/* The project's own page first: what it holds, and the way back out of its chats. */}
          <a className="chats-root chats-overview" href={hrefFor({ name: "project", slug: project.slug })}>
            <NavIcon name="home" />
            <span className="chats-root-title">Overview</span>
          </a>
          {projectOrchestrator ? (
            <a
              className={`chats-root ${projectOrchestrator.id === activeId ? "is-active" : ""}`}
              href={hrefOf(projectOrchestrator)}
              onClick={(e) => {
                e.preventDefault();
                onOpen(projectOrchestrator.id);
              }}
            >
              <span className="chats-root-text">
                <span className="chats-root-title">
                  Orchestrator
                  <ThreadDot live={progress[projectOrchestrator.id]} chat={projectOrchestrator} waiting={waitingOn.has(projectOrchestrator.id)} />
                  <QueuedMark n={projectOrchestrator.queued} />
                </span>
              </span>
            </a>
          ) : (
            <div className="chats-root is-pending" aria-busy="true">
              <span className="chats-root-text">
                <span className="chats-root-title">Orchestrator</span>
                <span className="chats-root-sub">{projectRecord ? "Starting…" : "No such project"}</span>
              </span>
            </div>
          )}
        </div>
        <div className="label chats-group-head">
          <span>Chats</span>
          {/* Like New chat: the thread opens empty and the first message names it. */}
          <button
            type="button"
            className="chats-group-add"
            aria-label={CHAT_HEAD_WORDS.newChat}
            disabled={creating}
            onClick={() => void startAgent()}
          >
            +
          </button>
        </div>
        <ul className="chats-flat">
          {shownAgents.map((c) => renderChat(c, undefined, live))}
          {shownAgents.length === 0 && (
            <li>
              {q ? (
                <EmptyState variant="inline" className="chats-empty" query={{ noun: "chats", onClear: () => setQuery("") }} />
              ) : (
                <EmptyState variant="inline" loading={loading} className="chats-empty">{CHAT_HEAD_WORDS.noChats}</EmptyState>
              )}
            </li>
          )}
        </ul>
      </aside>
    ) : phoneRows ? (
      <aside className="chats-list chats-list--root" aria-label="Chats" onKeyDown={railRowKeys} {...(inSheet ? {} : { inert: hasView || archiveShown })}>
        {live && heldChat.menu}
        {/* The list is the page, under any chat opened over it: it has the page's bar; over a chat, in the sheet, its search and New chat alone. */}
        {inSheet ? (
          <div className="chats-list-head chats-list-head--root" data-heads="">
            <SearchField className="chats-find" noun="chats" value={query} onChange={setQuery} onKeyDown={railSearchKeys} />
            <IconButton className="chats-compose" label={CHAT_HEAD_WORDS.newChat} onClick={newChat}>
              <ComposeIcon />
            </IconButton>
          </div>
        ) : (
          <PageBar
            className="chats-rail-bar"
            title="Chats"
            search={{ value: query, onChange: setQuery, noun: "chats" }}
            menu={[
              ...(onCreateProject ? [{ label: "New project", act: () => setMakingProject(true) }] : []),
              // Where KOS repairs itself, and what was put away: places gone to now and then, neither a kind of chat.
              ...systemProjects.map((p) => ({ label: p.name, ...(p.busy ? { hint: "Working" } : {}), act: () => onOpenProject(p.slug) })),
              { label: "Archived", act: () => goTo(hrefFor({ name: "chats", archived: true })) },
            ]}
            primary={
              <IconButton label={CHAT_HEAD_WORDS.newChat} onClick={newChat}>
                <ComposeIcon size={16} title="" />
              </IconButton>
            }
          />
        )}
        <PhoneChatList
          rows={listed}
          show={inSheet ? sheetShow : under.show}
          onShow={inSheet ? setSheetShow : (to) => replaceHash(hrefFor({ name: "chats", ...(to === "all" ? {} : { show: to }) }))}
          query={query}
          onClear={() => setQuery("")}
          loading={loading}
          held={live && heldChat.held !== null}
          place={inSheet ? "chats-sheet" : "chats-phone"}
          openId={activeId}
          row={(r) => phoneRow(r, live)}
          empty={CHAT_HEAD_WORDS.noChats}
        />
      </aside>
    ) : (
      <aside className="chats-list chats-list--root" aria-label="Chats" onKeyDown={railRowKeys} {...heldChat.area}>
        {live && heldChat.menu}
        {/* In a narrow window the list is the page, under any chat opened over it: it has the page's bar, and the menu in it; the sheet's copy has neither. */}
        {narrow && !inSheet && <PageBar className="chats-rail-bar" title="Chats" />}
        <div className="chats-list-head chats-list-head--root" data-heads="">
          <SearchField className="chats-find" noun={showArchived ? "archived chats" : "chats"} value={query} onChange={setQuery} onKeyDown={railSearchKeys} />
          {/* New chat opens the landing, where you choose a chat, a project,
              or hand it to KOS, rather than dropping into an empty thread.
              A square beside the search rather than a bar of its own: it
              took the rail's whole first row to say two words. */}
          <IconButton
            className="chats-compose"
            label={CHAT_HEAD_WORDS.newChat}
            title={CHAT_HEAD_WORDS.newChat}
            onClick={newChat}
          >
            <ComposeIcon />
          </IconButton>
        </div>

        {/* One scroll for the whole rail. The projects used to stand still
            while only the chats under them scrolled, so with ten projects
            the chats had a strip at the bottom of the screen. */}
        <div className="chats-scroll" ref={scroll}>
          {showArchived ? (
            <section className="rail-group is-open">
              <div className="rail-group-head">
                <span className="rail-group-fold">
                  <span className="rail-group-title">Archived</span>
                  {shownArchived.length > 0 && <Count n={shownArchived.length} />}
                </span>
              </div>
              <ul className="chats-flat">
                {shownArchived.map((c) => renderChat(c, undefined, live))}
                {shownArchived.length === 0 && <li>{q ? <EmptyState variant="inline" className="chats-empty" query={{ noun: "chats", onClear: () => setQuery("") }} /> : <EmptyState variant="inline" className="chats-empty">Nothing archived.</EmptyState>}</li>}
              </ul>
            </section>
          ) : loading ? (
            /* The rail's rows' places until its chats and projects are both read: drawn group by group as each
               arrived, the Projects group grew under the pointer and pushed Chats down a hundred pixels. */
            <EmptyState loading itemHeight={34} className="chats-rail-loading" />
          ) : (
            <>
              {/* The streams: KOS, which routes the work, and each surface's
                  one continuous thread. Ways in rather than threads being
                  worked in, so they lead and do not fold. */}
              {(shownKos || shownSurfaces.length > 0) && (
                <ul className="chats-streams">
                  {orchestrator && shownKos && (
                    <li>
                      <a
                        className={`chats-item ${orchestrator.id === activeId ? "is-active" : ""}`}
                        href={hrefFor({ name: "chats", id: orchestrator.id })}
                        title="Routes your work to projects and blobs"
                        onClick={(e) => {
                          e.preventDefault();
                          onOpen(orchestrator.id);
                        }}
                      >
                        {orchestrator.id === activeId && (
                          <m.span className="chats-active-bar" layoutId="chat-active" transition={spring} />
                        )}
                        <span className="chats-item-top">
                          <span className="chats-lead">
                            <Face seed={KOS_SEED} look={faceLookOf(kos)} size={18} mood={moodOf(orchestrator.activity)} label="KOS" />
                          </span>
                          <span className="chats-item-title chats-item-title--strong">{orchestrator.title}</span>
                          {stirring(orchestrator) && <ThreadDot live={progress[orchestrator.id]} chat={orchestrator} waiting={waitingOn.has(orchestrator.id)} />}
                        </span>
                      </a>
                    </li>
                  )}
                  {shownSurfaces.map((c) => (
                    <li key={c.id}>
                      <a
                        className={`chats-item ${c.id === activeId ? "is-active" : ""}`}
                        href={hrefFor({ name: "chats", id: c.id })}
                        title={`Everything said on ${surfaceName(c.channel ?? c.title)} arrives here`}
                        aria-current={c.id === activeId ? "page" : undefined}
                        aria-label={rowWords(c, surfaceName(c.channel ?? c.title))}
                        onClick={(e) => {
                          e.preventDefault();
                          onOpen(c.id);
                        }}
                      >
                        {c.id === activeId && <m.span className="chats-active-bar" layoutId="chat-active" transition={spring} />}
                        <span className="chats-item-top">
                          <span className="chats-lead chats-lead--glyph">
                            <HashIcon />
                          </span>
                          <span className="chats-item-title">{surfaceName(c.channel ?? c.title)}</span>
                          {stirring(c) && <ThreadDot live={progress[c.id]} chat={c} waiting={waitingOn.has(c.id)} />}
                          <span className="chats-item-when"><When at={c.updatedAt} say="age" /></span>
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}

              {(!q || shownProjects.length > 0) && (
                <RailGroup
                  title="Projects"
                  count={shownProjects.length}
                  open={q !== "" || folds.isOpen("projects")}
                  {...(q ? {} : { onToggle: () => folds.toggle("projects") })}
                  action={
                    onCreateProject && (
                      <IconButton
                        className="rail-group-add"
                        label="New project"
                        title="Make an empty project: a chat of its own, and nothing else until something is put there"
                        onClick={() => {
                          // From the sheet over a chat: the sheet goes, so the dialog is not under it.
                          setListOpen(false);
                          setMakingProject(true);
                        }}
                      >
                        +
                      </IconButton>
                    )
                  }
                >
                  {ownProjects === 0 ? (
                    loading ? <EmptyState variant="inline" loading className="chats-group-empty" /> : <RowGroup bare label="Projects" empty="None yet" />
                  ) : (
                    /* A row is the project. It opens as its own page, with
                       its orchestrator and agents; nothing unfolds here. */
                    <ul className="chats-projects">
                      {shownProjects.map((p) => {
                        // Keyed apart from the chats' menus: a project's own
                        // thread is a conversation with an id of its own.
                        const menuKey = `proj:${p.slug}`;
                        // One with no thread yet is never the open chat, not even where none is open.
                        const here = p.thread !== undefined && p.thread.id === activeId;
                        return (
                          <li key={p.slug}>
                            <div className="chats-row">
                              {onDeleteProject && p.listed && (
                                <IconButton
                                  className="chats-more"
                                  label={`Actions for ${p.name}`}
                                  aria-haspopup="menu"
                                  aria-expanded={live && menuFor === menuKey}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    menuAnchor.current = e.currentTarget;
                                    setMenuFor(menuFor === menuKey ? null : menuKey);
                                  }}
                                >
                                  <MoreIcon />
                                </IconButton>
                              )}
                              <Menu open={live && menuFor === menuKey} onClose={closeMenu} anchor={menuAnchor} label={`Actions for ${p.name}`} about={{ name: p.name }}>
                                <ConfirmButton
                                  role="menuitem"
                                  className="kos-menu-row is-danger"
                                  label="Delete project"
                                  confirmLabel="Delete for good"
                                  text={`Delete ${p.name}? Its chats, and what of it is in the trash, are kept; the rest goes.`}
                                  onConfirm={() => {
                                    setMenuFor(null);
                                    void onDeleteProject!(p.slug).catch(() => undefined);
                                  }}
                                />
                              </Menu>
                              <a
                                className={`chats-item ${here ? "is-active" : ""}`}
                                href={hrefFor({ name: "project", slug: p.slug })}
                                title={p.type}
                                aria-label={p.name}
                                onClick={(e) => {
                                  e.preventDefault();
                                  onOpenProject(p.slug);
                                }}
                              >
                                {here && (
                                  <m.span className="chats-active-bar" layoutId="chat-active" transition={spring} />
                                )}
                                <span className="chats-item-top">
                                  <span className="chats-lead">
                                    <ProjectMark slug={p.slug} name={p.name} colour={p.colour} />
                                  </span>
                                  <span className="chats-item-title">{p.name}</span>
                                  {p.busy && <StatusDot state="working" label="working" />}
                                </span>
                              </a>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </RailGroup>
              )}

              {/* Threads a schedule runs in. Above the chats rather than under
                  them, so reaching one does not mean scrolling past every
                  chat. Open until folded: shut, it read as no way in. */}
              {scheduled.length > 0 && (
                <RailGroup
                  title="Schedules"
                  count={scheduled.length}
                  {...(runningJobs > 0 ? { note: `${runningJobs} running` } : {})}
                  // Open on the thread being read, whatever was folded: its row is where the reader is.
                  open={q !== "" || folds.isOpen("scheduled") || scheduled.some((c) => c.id === activeId)}
                  {...(q ? {} : { onToggle: () => folds.toggle("scheduled") })}
                >
                  <ul className="chats-jobs">
                    {scheduled.map((c) => (
                      <li key={c.id}>
                        <a
                          className={`chats-item chats-item--job ${c.id === activeId ? "is-active" : ""}`}
                          aria-current={c.id === activeId ? "page" : undefined}
                          aria-label={rowWords(c)}
                          href={hrefFor({ name: "chats", id: c.id })}
                          onClick={(e) => {
                            e.preventDefault();
                            onOpen(c.id);
                          }}
                        >
                          {c.id === activeId && <m.span className="chats-active-bar" layoutId="chat-active" transition={spring} />}
                          <span className="chats-item-top">
                            <span className="chats-lead">
                              <ThreadDot live={progress[c.id]} chat={c} waiting={waitingOn.has(c.id)} />
                            </span>
                            <span className="chats-item-title">{c.title}</span>
                            <QueuedMark n={c.queued} />
                            <span className="chats-item-when"><When at={c.updatedAt} say="age" /></span>
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </RailGroup>
              )}

              {(!q || filtered.length > 0) && (
                <RailGroup
                  title="Chats"
                  count={filtered.length}
                  open={q !== "" || folds.isOpen("chats")}
                  {...(q ? {} : { onToggle: () => folds.toggle("chats") })}
                >
                  <ul className="chats-flat">
                    {filtered.slice(0, chatRows.shown).map((c) => renderChat(c, undefined, live))}
                    {chatRows.more && <GrowMore onMore={chatRows.more} />}
                    {filtered.length === 0 && (
                      <li><EmptyState variant="inline" loading={loading} className="chats-empty">{CHAT_HEAD_WORDS.noChats}</EmptyState></li>
                    )}
                  </ul>
                </RailGroup>
              )}

              {q && !shownKos && shownSurfaces.length === 0 && shownProjects.length === 0 && scheduled.length === 0 && filtered.length === 0 && (
                <EmptyState variant="inline" className="chats-empty" query={{ noun: "chats", onClear: () => setQuery("") }} />
              )}
            </>
          )}
        </div>

        {/* The places you go now and then, at the foot and staying there
            while the rail scrolls: where KOS repairs itself, and the
            archive. Neither is a filter on the list you are reading. */}
        <div className="chats-foot">
          {!showArchived &&
            systemProjects.map((p) => (
              <a
                key={p.slug}
                className="chats-foot-btn"
                href={hrefFor({ name: "project", slug: p.slug })}
                title="Where KOS repairs itself"
                onClick={(e) => {
                  e.preventDefault();
                  onOpenProject(p.slug);
                }}
              >
                <WrenchIcon />
                {p.name}
                {p.busy && <StatusDot state="working" label="working" />}
              </a>
            ))}
          <button
            type="button"
            className={`chats-foot-btn ${showArchived ? "is-on" : ""}`}
            onClick={() => setShowArchived((v) => !v)}
          >
            {showArchived ? <ChevronLeft size={14} /> : <ArchiveIcon />}
            {showArchived ? "Back to chats" : "Archived"}
          </button>
        </div>
      </aside>
    );
  };

  /** On a phone a project's chat goes back to the project's own page, which lists its chats, and a blob's to Blobs: no list over the chat there. */
  const phoneBack = !narrow ? undefined : agent ? { parents: [{ label: "Blobs", href: "#/blobs" }], label: "Back to Blobs", onBack: agent.onBack } : project ? { parents: [{ label: "Projects", href: "#/projects" }], label: `Back to ${projectName(project.slug)}`, onBack: () => goBack(hrefFor({ name: "project", slug: project.slug })) } : undefined;
  const deskHead = `chats-view-head${reach.down ? " is-away" : ""}`;
  /** The list's show/hide at a desk, wherever the view is: a thread's head, or the landing. A blob's page has no list: its chats are in its panel. */
  const listToggle = agent ? undefined : (
    <IconButton className={`chats-toggle ${collapsed ? "" : "is-on"}`} label={collapsed ? "Show the chat list" : "Hide the chat list"} aria-pressed={!collapsed} onClick={() => setCollapsed((v) => !v)}>
      <PanelIcon side="left" on={!collapsed} />
    </IconButton>
  );
  /** The chats, from the name in a phone's header: a sheet from the foot. A project's are on its own page, a blob's in its panel. */
  const headChats = project || agent ? undefined : { open: sheetOpen, toggle: () => setListOpen((v) => !v) };
  const newChatButton = (
    <ChatHeadButton label={CHAT_HEAD_WORDS.newChat} disabled={reach.down} onClick={newChat}>
      <ComposeIcon title="" />
    </ChatHeadButton>
  );
  /** The head over a view that shows no chat: its title, and the way to the chats. */
  const viewHead = (title: string, crumbs: Crumb[] = []): ReactElement =>
    narrow ? (
      <PhoneChatHead name={title} face={{ look: faceLookOf(kos) }} back={phoneBack} {...(headChats ? { chats: headChats } : {})}>
        {headChats && newChatButton}
      </PhoneChatHead>
    ) : (
      <PageBar className={deskHead} lead={listToggle} title={title} crumbs={crumbs} {...(reach.down ? { status: AWAY } : {})} />
    );

  /** The one message box, in a chat's thread and on a phone's New chat (`over`: what stands on it there). */
  const messageBox = ({ label, placeholder, onSend, over, mode = chatMode, onMode = setChatMode, model = modelNow?.model }: { label: string; placeholder: string; onSend: () => void; over?: ReactElement; mode?: ChatMode; onMode?: (mode: ChatMode) => void; model?: BoxModel | undefined }): ReactElement => (
      <div
        className={`chats-composer composer ${drop.over ? "is-over" : ""}`}
        {...drop.handlers}
      >
        {boxLine && boxLine.chat === activeId && <BoxLine>{boxLine.text}</BoxLine>}
        {over}
        <MessageBox
          list={<AutocompleteMenu suggestions={mic.covers ? [] : suggestions} cursor={acCursor} onPick={choose} />}
          over={
            <>
              {edits.now && <EditingLine anew={anew} onStop={() => (stopEdit(activeId ?? ""), inputRef.current?.focus())} />}
              {rewording && <AttachmentStrip items={rewording.carried} />}
              {waited?.quote ? (
                <QuoteLine text={waited.quote.text} from={waited.quote.from} lines={2} />
              ) : (
                !edits.now && box.draft.quote && <QuoteLine text={box.draft.quote.text} from={box.draft.quote.from} lines={2} onRemove={() => box.put(unquoted(box.now()))} />
              )}
              <AttachmentStrip
                items={attachments.files.map((f) => ({ name: f.name, ...(f.mediaType.startsWith("image/") ? { src: `data:${f.mediaType};base64,${f.data}` } : {}) }))}
                onRemove={attachments.remove}
              />
              {modelNow?.problem && (
                <a className="composer-problem" href={MODELS_HREF}>
                  {modelNow.problem}
                </a>
              )}
              <SecretOffer key={activeId} gate={secrets} draft={draft} onDraft={setDraft} />
              <VoiceNote view={mic.view} onAllow={mic.allow} />
            </>
          }
          words={wordsIn(box.draft, attachments.files.length > 0)}
          sendable={!reach.down && (draft.trim() !== "" || attachments.files.length > 0)}
          oneLine={phoneRows}
          usable={!reach.down}
          working={running}
          stopOff={reach.down}
          stopDown={stopping === "pressed"}
          onStop={stopAll}
          onSend={onSend}
          mode={mode}
          onMode={onMode}
          model={model}
          plus={[
            ...(rewording ? [] : [{ label: "Attach files", act: picker.pick }]),
            { label: "Commands", keys: "/", disabled: draft.trim() !== "", act: () => typeIn("/") },
            { label: "Mention", keys: "@", act: () => typeIn("@") },
            ...memory.items,
          ]}
          plusNote={memory.note}
          plusRef={plusRef}
          voice={mic.voice}
          hints={[mic.hint ?? placeholder, ...(mic.hint ? [] : ["Message"])]}
        >
          {(says) => (
            <HighlightedInput value={draft} textareaRef={inputRef} channels={channelNames}>
            <textarea
              className="hl-area"
              ref={inputRef}
              // Where the focus goes after the last ask here is decided from the keyboard.
              data-after-ask=""
              aria-label={label}
              aria-describedby={[reach.down && AWAY_ID, box.draft.mark && HEARD_MARK_ID].filter(Boolean).join(" ") || undefined}
              rows={1}
              value={draft}
              placeholder={says}
              onChange={(e) => {
                mic.machine?.clearNote();
                setBoxLine(undefined);
                setDraft(e.target.value);
                syncTrigger();
              }}
              onClick={syncTrigger}
              onBlur={() => setTrigger(null)}
              onKeyUp={(e) => {
                // Arrows move the caret, so the trigger is re-read after
                // them too, but not while the menu owns them.
                if (suggestions.length === 0) syncTrigger();
                else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                  syncTrigger();
                }
              }}
              onKeyDown={(e) => {
                // An input method's keys (a candidate picked with Enter, its list walked with the arrows) are its own.
                if (suggestions.length > 0 && !e.nativeEvent.isComposing) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setAcCursor((c) => (c + 1) % suggestions.length);
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setAcCursor(
                      (c) => (c - 1 + suggestions.length) % suggestions.length,
                    );
                    return;
                  }
                  if (e.key === "Enter" || e.key === "Tab") {
                    const picked = suggestions[acCursor];
                    if (picked) {
                      e.preventDefault();
                      choose(picked);
                      return;
                    }
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    shutAt.current = draft;
                    setTrigger(null);
                    return;
                  }
                }
                if (e.key === "Escape" && edits.now && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  return stopEdit(activeId ?? "");
                }
                composerKeyDown(e, onSend);
              }}
            />
            </HighlightedInput>
          )}
        </MessageBox>
        {picker.field}
        {memory.panel}
      </div>
  );

  return (
    <ArtifactOpen.Provider value={artifactOpeners}>
      <div
        className={`chats ${shut ? "is-collapsed" : ""} ${narrow ? "is-narrow" : ""} ${hasView ? "has-view" : ""} ${project || agent ? "is-project" : ""} ${(project || agent) && panelFits && !panelOpen ? "panel-hidden" : ""} ${(project || agent) && drawer.drawn ? "is-panel-drawer" : ""} ${railCol.follows || panelCol.follows ? "is-resizing" : ""}`}
        ref={root}
        style={{ "--rail-w": `${railW}px`, "--panel-w": `${panelShownW}px` } as CSSProperties}
      >
        {/* Once, outside the rail, which a phone draws twice: two forms under one id, Create sent the hidden one. */}
        {configuring && editing && (
          <ChatConfig key={configuring.id} open={editing.open} conversation={configuring} onEditBlob={agent && blobBar && agent.name === configuring.setBy?.blob ? blobBar.edit : undefined} onSaved={onChanged} onClose={() => setEditing((e) => (e ? { ...e, open: false } : e))} />
        )}
        <ProjectEdit project={projects.find((p) => p.slug === editingProject) ?? null} taken={projects.map((p) => p.name)} onSave={projectOps.save} onClose={() => setEditingProject(null)} />
        {onCreateProject && <NewProjectDialog open={makingProject} onClose={() => setMakingProject(false)} onCreate={onCreateProject} taken={projects.map((p) => p.name)} />}
        {narrow &&
          !agent &&
          !project &&
          createPortal(
            <AnimatePresence>
              {listOpen && hasView && (
                <Leaves key="shade">
                  <m.div ref={sheetDimTop} className="chats-backdrop" aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={ease} onClick={() => setListOpen(false)} />
                </Leaves>
              )}
              {listOpen && hasView && (
                <Leaves key="sheet">
                  <m.div
                    ref={sheetBox}
                    tabIndex={-1}
                    className="chats-sheet kos-sheet"
                    data-phone=""
                    role="dialog"
                    aria-modal="true"
                    aria-label="Chats"
                    variants={fromFoot}
                    initial="hidden"
                    animate="show"
                    exit="hidden"
                    transition={spring}
                  >
                    {/* Its own active bar, not one flown in from the list under the chat. */}
                    <LayoutGroup id="chats-sheet">{rail(sheetScroll, true)}</LayoutGroup>
                  </m.div>
                </Leaves>
              )}
            </AnimatePresence>,
            document.body,
          )}
        {agent ? (
          /* No rail, but its place in the grid kept at 0 px, so the thread and the panel stay in their columns. */
          narrow ? null : <div className="chats-rail-none" aria-hidden="true" />
        ) : project && narrow ? null : (
          rail(railScroll, false)
        )}
        {phoneRows && !project && !agent && (
          /* Always in the page, so there is something to slide off as it is left (phonestack.ts). */
          <section ref={archiveRef} className="chats-list chats-list--root chats-archive" aria-label="Archived chats" hidden={!archiveShown} inert={hasView}>
            {archiveShown && (
              <>
                <PageBar
                  className="chats-rail-bar"
                  title="Archived"
                  back={{ label: "Back to Chats", onBack: () => goBack(hrefFor({ name: "chats" })) }}
                  search={{ value: archiveQuery, onChange: setArchiveQuery, noun: "archived chats" }}
                />
                {archived === undefined ? (
                  <Waiting failed={archivedUnread} onRetry={readArchived}>
                    <EmptyState loading itemHeight={52} />
                  </Waiting>
                ) : (
                  <PhoneChatList
                    rows={archivedRows}
                    show="all"
                    query={archiveQuery}
                    onClear={() => setArchiveQuery("")}
                    loading={false}
                    held={heldChat.held !== null}
                    place="chats-archive"
                    openId={activeId}
                    row={(r) => phoneRow(r)}
                    empty="Nothing archived."
                  />
                )}
              </>
            )}
          </section>
        )}

        <section className={`chats-view${inline ? " has-inline" : ""}`} ref={viewRef}>
          {inline && (
            <div className="chats-inline" ref={inlineScroll}>
              <ArtifactViewer
                ref={viewer}
                id={inline}
                projects={projects}
                backTo="the chat"
                showBack
                onBack={() => setInline(undefined)}
                onOpenChat={(owner) => {
                  // The thread the request went to: the project's, the blob's, or KOS at the root.
                  setInline(undefined);
                  const id = chatIdOf(owner);
                  if (id) onOpen(id);
                  // Not named (the settings did not load): the chat list, which is what shows once the artifact closes.
                  else void rootChatId().then(onOpen, () => undefined);
                }}
              />
            </div>
          )}
          {/* What is over the page is drawn whatever is under it, so each goes its own way out. */}
          {/* Undo a turn: what it changed, checked against now, and what it did beyond KOS. */}
          <UndoSheet
            turn={active && undoing ? undoing.turn : null}
            conversationId={active?.id ?? ""}
            {...(undoing?.rewind !== undefined ? { rewindTo: undoing.rewind } : {})}
            onClose={() => setUndoing(null)}
            onDone={() => {
              refreshUndo();
              const id = active?.id;
              if (!id) return;
              void readChat(id).then((got) => activeIdRef.current === id && showChat(id, got));
            }}
          />

          {/* Handing a chat on: KOS drafts the brief, the owner sends it
              to a chat or project, which runs with it. The door the agent
              used to find through the sql tool, as a menu item. */}
          <Modal open={handingOff !== null} title={handingOff ? `Hand off “${handingOff.title}”` : "Hand off"} onClose={() => setHandingOff(null)}>
            {handingOff && (
              <HandoffForm
                key={handingOff.id}
                from={handingOff}
                projects={projects}
                conversations={conversations}
                onClose={() => setHandingOff(null)}
                onDone={() => {
                  setHandingOff(null);
                  onChanged();
                }}
              />
            )}
          </Modal>
          {/* Renaming is the one thing about a chat an owner changes most,
              and it was reachable only by knowing to type /rename. */}
          <ArtifactSheet
            open={kosArtifacts}
            onClose={() => setKosArtifacts(false)}
            onOpen={(a) => {
              setKosArtifacts(false);
              if (a.kind === "html") setInline(a.id);
              else goTo(hrefFor({ name: "page", id: a.id }));
            }}
          />
          <Modal
            open={renaming !== null}
            title="Rename chat"
            size="sm"
            onClose={() => setRenaming(null)}
          >
            <form
              className="rename-form"
              onSubmit={(e) => {
                e.preventDefault();
                const next = renaming?.title.trim();
                if (!renaming || !next) return;
                void api
                  .renameConversation(renaming.id, next)
                  .then(() => {
                    setRenaming(null);
                    onChanged();
                  })
                  .catch(() => setRenaming(null));
              }}
            >
              <Field label="Title">
                <input
                  className="kos-input"
                  autoFocus
                  value={renaming?.title ?? ""}
                  onChange={(e) =>
                    setRenaming((r) => (r ? { ...r, title: e.target.value } : r))
                  }
                />
              </Field>
              <SheetFoot
                inline
                onCancel={() => setRenaming(null)}
                primary={
                  <button type="submit" className="btn btn--primary" disabled={!renaming?.title.trim()}>
                    Save
                  </button>
                }
              />
            </form>
          </Modal>
          {!active && (loading || (unlisted && stray !== "gone" && madeHere.current !== activeId)) && (activeId || project || agent) ? (
            <>
              {viewHead("Chats")}
              <div className="chats-placeholder">
                <Waiting failed={!loading && archivedUnread} {...(loading ? {} : { onRetry: readArchived })}>
                  <EmptyState loading className="chats-loading" />
                </Waiting>
              </div>
            </>
          ) : !active && stray === "gone" ? (
            <>
              {viewHead("Not found", [{ label: "Chats", href: hrefFor({ name: "chats" }) }])}
              <NotFound what="chat" name={activeId!} back={{ label: "Back to Chats", href: hrefFor({ name: "chats" }) }} />
            </>
          ) : !active && (project || agent) ? (
            /* Inside a project or a blob there is no landing: its address names a
               thread, which is being read, being stood up, or not there. */
            <>
              {viewHead(agent ? agent.name : (projectRecord?.name ?? project!.slug))}
              <div className="chats-placeholder">
                <p className="ops-muted">
                  {agent
                    ? `No thread for a blob called ${agent.name} yet.`
                    : !projectRecord
                      ? `No project called ${project!.slug}.`
                      : needsOrchestrator
                        ? "Starting the orchestrator…"
                        : "No such thread in this project."}
                </p>
              </div>
            </>
          ) : !active && (phoneRows || boxedLanding.current) ? (
            <>
              {/* New chat is a chat with nothing in it yet: KOS's face and what may be asked, the message box at its foot, and on it where the words go. */}
              {viewHead(CHAT_HEAD_WORDS.newChat)}
              <div className="chats-thread">
                <EmptyChat link={reach.down ? "away" : "on"} said asks={mode === "project" ? [] : CHAT_ASKS.dashboard} onAsk={(words) => void startFromLanding(words)} face={{ look: faceLookOf(kos) }} mood={moodOf(orchestrator?.activity)} />
              </div>
              {messageBox({
                label: CHAT_HEAD_WORDS.newChat,
                placeholder: mode === "project" ? "Describe the project" : "Message KOS",
                onSend: () => void startFromLanding(),
                over: <Chips small round scroll label="What to create" selected={mode} options={LANDING_MODES} onChoose={pickLanding} />,
                // The chat is not there to be set yet: its mode goes to it as it is made, and it starts on the model every new one does.
                // KOS's own is set in its own chat, never from here.
                ...(target ? { onMode: () => setBoxLine(KOS_MODE_WORDS), model: modelNow && { ...modelNow.model, choices: [] } } : { mode: nextMode, onMode: pickMode, model: modelNow && { ...modelNow.model, choices: [] } }),
              })}
            </>
          ) : !active ? (
            <>
            {/* The toggle is here too: with the list folded and no chat open
                there was no button to bring it back. */}
            {viewHead(CHAT_HEAD_WORDS.newChat)}
            <div className="chats-placeholder">
              {/* Opening KOS lands here. It used to say "pick a chat"; a front
                  door should offer the way in. */}
              <m.div
                className="chats-welcome"
                variants={stagger}
                initial="hidden"
                animate="show"
              >
                {/* A project is described, not asked for: its words are its owner's own. */}
                <EmptyChat link={reach.down ? "away" : "on"} said asks={mode === "project" ? [] : CHAT_ASKS.dashboard} onAsk={(words) => void startFromLanding(words)} face={{ look: faceLookOf(kos) }} mood={moodOf(orchestrator?.activity)} />
                {/* The question has to be answerable here. A button that leads
                    to an empty chat is a detour; typing is the way in. */}
                <m.form
                  className="chats-welcome-form"
                  variants={card}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void startFromLanding();
                  }}
                >
                  <SecretOffer gate={landingSecrets} draft={opening} onDraft={setOpening} />
                  {boxLine && boxLine.chat === undefined && <BoxLine>{boxLine.text}</BoxLine>}
                  <div className="chats-welcome-field">
                    <textarea
                      className="hl-area chats-welcome-input"
                      rows={2}
                      autoFocus
                      aria-describedby={reach.down ? AWAY_ID : undefined}
                      value={opening}
                      placeholder={
                        mode === "project"
                          ? "Describe the project to build…"
                          : mode === "chat"
                            ? "Start a chat…"
                            : "Ask, or tell KOS what to build…"
                      }
                      onChange={(e) => (setOpening(e.target.value), setBoxLine(undefined))}
                      onKeyDown={(e) => {
                        const form = e.currentTarget.form;
                        composerKeyDown(e, () => form?.requestSubmit());
                      }}
                    />
                    <div className="chats-welcome-actions">
                      <Chips
                        small
                        round
                        label="What to create"
                        selected={mode}
                        options={LANDING_MODES}
                        onChoose={pickLanding}
                      />
                      {/* Auto, by /mode: said here until it is pressed off, as the message box's chip says it. */}
                      {nextMode.mode === "auto" && mode !== "kos" && <Chips small round label="Mode" selected="auto" options={[["auto", MODE_WORDS.auto.label]]} onChoose={() => pickMode(ASK)} />}
                      <button
                        type="submit"
                        className="btn btn--primary btn--capsule"
                        disabled={creating || reach.down || !opening.trim()}
                      >
                        {creating
                          ? "Opening…"
                          : mode === "project"
                            ? "Create"
                            : mode === "chat"
                              ? "Start"
                              : "Send"}
                      </button>
                    </div>
                  </div>
                </m.form>
                {tree.roots.length > 0 && (
                  <m.div className="chats-welcome-recent" variants={card}>
                    <span className="label">Recent</span>
                    <ul>
                      {tree.roots.slice(0, 5).map((c) => (
                        <li key={c.id}>
                          <RefChip kind="chat" onClick={() => onOpen(c.id)}>
                            {c.title}
                          </RefChip>
                        </li>
                      ))}
                    </ul>
                  </m.div>
                )}
              </m.div>
            </div>
            </>
          ) : (
            <>
              {(() => {
                /* A desk's page bar: where the chat sits (KOS, its project or its
                   blob) as crumbs ending in its title, one chip where it waits on
                   you or read outside text, then the workspace panel and the ⋯. A
                   phone's is the header every surface has (kit ChatHead), its ⋯ a
                   long press on the name. */
                const crumbs: Crumb[] = [];
                const blob = active.blob;
                // A project's chats, its orchestrator's among them, sit under the project's own page; KOS's own project under KOS.
                const within = !blob && active.projectSlug ? active.projectSlug : undefined;
                if (within !== undefined && projects.find((p) => p.slug === within)?.type !== "system") crumbs.push({ label: "Projects", href: "#/projects" });
                if (active.kind === "agent") crumbs.push({ label: "Blobs", href: "#/blobs" });
                if (orchestrator && active.id !== orchestrator.id && crumbs.length === 0) crumbs.push({ label: "KOS", onClick: () => onOpen(orchestrator.id) });
                // A blob's work for a project sits under the blob; the project only asked.
                if (blob) crumbs.push({ label: conversations.find((c) => c.id === `agent:${blob}`)?.title ?? blob, onClick: () => onOpen(`agent:${blob}`) });
                else if (within !== undefined) crumbs.push({ label: projectName(within), href: hrefFor({ name: "project", slug: within }) });
                const line = chatLine(active, projects);
                const waiting = waitingOn.has(active.id) || active.activity === "needs-you";
                // What wants the owner: it waits on you, or it failed. That it works is said at the thread's foot.
                // A blob's own thread says the blob's state, as its list row and panel do.
                const blobStatus = agent && active.id === agentThread?.id && blobBar?.chip ? blobBar.chip : undefined;
                const wants: PageStatus | undefined = blobStatus ?? (waiting ? { tone: "needs" } : active.activity === "error" ? { tone: "failed" } : undefined);
                // Beside it, never lost to it: it read text you did not write, or it browses, each with its action in the card.
                const reads: PageStatus | undefined = active.tainted
                  ? { tone: "warn", word: CHAT_HEAD_WORDS.outside, opensDetails: true }
                  : active.browsing
                    ? { tone: "live", word: "Browsing", opensDetails: true }
                    : undefined;
                // Out of reach it says that alone: what waited or was read may not be so any more.
                const status = reach.down ? AWAY : [wants, reads].filter((s) => s !== undefined);
                const { verbs, rows, canRename } = headMenuOf(active);
                const trust = (): Promise<unknown> => api.trustChat(active.id).then(() => onChanged());
                // A desk's crumbs name the project; a phone's header has no crumbs, so its name is the project's.
                const title = active.kind !== "project" ? active.title : narrow ? projectName(active.projectSlug ?? "") : "Orchestrator";
                const panelButton = (project || agent) && (
                  <IconButton
                    className={`chats-panel-toggle ${narrow ? "chat-head-btn" : ""} ${panelShown ? "is-on" : ""}`}
                    aria-pressed={panelShown}
                    label={panelShown ? "Hide the workspace panel" : "Show the workspace panel"}
                    title={panelShown ? "Hide files, pages and tables" : "Show files, pages and tables"}
                    onClick={togglePanel}
                  >
                    <PanelIcon on={panelShown} />
                  </IconButton>
                );
                const tokens = <ChatTokens key={active.id} tokens={memory.tokens} onCompact={compact} />;
                if (narrow)
                  return (
                    <PhoneChatHead
                      // KOS's own thread is no chat with a name: KOS is on the line above, and under it the way to the rest.
                      name={active.kind === "orchestrator" ? "Chats" : title}
                      state={{
                        working: active.activity === "working" || turnRunningHere,
                        waiting: Math.max(approvals.filter((a) => a.conversationId === active.id).length, waiting ? 1 : 0),
                        outside: active.tainted !== undefined,
                      }}
                      seed={active.role ?? undefined}
                      {...(active.role ? {} : { face: { look: faceLookOf(kos) } })}
                      back={phoneBack}
                      {...(headChats ? { chats: headChats } : {})}
                      onWaiting={() => showWaiting(boxRef.current)}
                      onTrust={() => void trust().then(() => toast.success(TRUSTED_AGAIN), (err: unknown) => toast.error(err))}
                      held={{ id: active.id, menu: heldHead }}
                    >
                      {tokens}
                      {panelButton || newChatButton}
                    </PhoneChatHead>
                  );
                return (
                  <PageBar
                    className={deskHead}
                    lead={listToggle}
                    crumbs={crumbs}
                    title={title}
                    titleStill
                    mark={
                      active.kind === "orchestrator" ? (
                        <Face seed={KOS_SEED} look={faceLookOf(kos)} size={18} mood={moodOf(active.activity)} label="" />
                      ) : active.role ? (
                        <Face seed={active.role} size={18} mood={moodOf(active.activity)} label="" />
                      ) : undefined
                    }
                    status={status}
                    {...(line ? { hint: line } : {})}
                    // Its history holds text you did not write, and a browsing grant that covers it: flags with their meaning, and their actions.
                    details={{ children: <ChatFlags key={active.id} tainted={active.tainted} browsing={active.browsing} onTrust={trust} onEndBrowsing={() => endBrowsing(active)} /> }}
                    {...(canRename ? { onRename: (next: string) => void api.renameConversation(active.id, next).then(() => onChanged()).catch((err: unknown) => toast.error(err)) } : {})}
                    menu={verbs}
                    menuRows={rows}
                    actions={
                      <>
                        {tokens}
                        {/* Wide enough, in the row; narrow, in the ⋯ (the menu's narrow item). */}
                        {agent && blobBar?.run && (
                          <button type="button" className="btn btn--sm page-bar-wide" disabled={blobBar.running} onClick={blobBar.run}>
                            {blobBar.running ? "Running…" : "Run now"}
                          </button>
                        )}
                        {panelButton}
                      </>
                    }
                  />
                );
              })()}

              {/* The thread knows the chats and agents by name, so a chip can
                  read "Lane A" rather than the id it is addressed by. */}
              <MentionNames resolve={nameFor} hrefOf={channelHref}>
              {/* Its step pictures open in the Lightbox, the turn's others a step away. */}
              <PictureGallery>
              <KosLink.Provider value={reach.down ? "away" : "on"}>
              <div className="chats-thread" ref={threadScroll} role="log" aria-live="polite" aria-relevant="additions" aria-busy={live !== undefined || sendingIn === activeId} aria-label={`Messages with ${threadWho}`} {...menus.area}>
                {cut.earlier > 0 && <EarlierButton count={cut.earlier} scroller={boxRef} onShow={showEarlier} />}
                {/* Being read: where its messages will be, never a blank pane and never "empty" before the first answer. */}
                {visible.length === 0 && active && loadedFor?.id !== active.id && !live && (
                  <Waiting className="chats-thread-waiting" failed={unread === active.id} onRetry={() => (setUnread(null), setRetries((n) => n + 1))}>
                    <TranscriptLoading />
                  </Waiting>
                )}
                {/* Once read and empty, with no turn begun in it from anywhere: the empty chat every surface has. */}
                <AnimatePresence mode="popLayout">
                  {visible.length === 0 && !live && loadedFor?.id === active.id && (
                    <EmptyChat
                      key={active.id}
                      link={reach.down ? "away" : "on"}
                      said
                      asks={asksHere ? CHAT_ASKS.dashboard : []}
                      onAsk={askFrom}
                      seed={blobFace}
                      {...(blobFace ? {} : { face: { look: faceLookOf(kos) } })}
                      mood={moodOf(active.activity)}
                    />
                  )}
                </AnimatePresence>
                {(() => {
                  // The latest time said so far, to tell a message sent before the ones above it.
                  let lastAt: number | undefined;
                  let place = cut.earlier - seeded.length;
                  return visible.map((e, i) => {
                    const stretch = stretches.at.get(i);
                    // Drawn with the first of its run.
                    if (!stretch && isTurnItem(e)) {
                      place += 1;
                      return null;
                    }
                    const at = place;
                    if (reached(e)) place += 1;
                    const mark = marks[i];
                    const before = lastAt;
                    if (e.kind === "message" && e.at) lastAt = Math.max(lastAt ?? 0, e.at);
                    return (
                      <Fragment key={i}>
                        {/* Where this message starts, by its place in the transcript: what Back to the thread finds it again by (scrollmemory.ts). */}
                        <span className={`thread-anchor${replacedFrom === i ? " edit-from" : ""}`} data-anchor={i < seeded.length ? `seed:${i}` : `${at}${reached(e) ? "" : "+"}`} aria-hidden="true" />
                        {mark && <TimeLine mark={mark} />}
                        {stretch ? (
                          // Read before the live view has the turn's steps, the newest of them are at work.
                          <TurnSteps items={stretch.items} place={stretch.place} runs={running && !liveHasSteps && i + stretch.items.length === visible.length} />
                        ) : (
                          !isTurnItem(e) && renderEvent(e, i, before, reached(e) && at - cut.earlier === foundAt)
                        )}
                      </Fragment>
                    );
                  });
                })()}
                {/* Said somewhere else (Discord, a phone, another tab): the
                    words show now, as they would had they been typed here,
                    rather than when the turn ends. This tab's own message is
                    already in the list above. */}
                {live && liveSaid && (
                  <>
                    {liveMark && <TimeLine mark={liveMark} />}
                    <Timed className={`turn turn--${liveRole}`}>
                      <div className="turn-said">
                        <div className={`bubble bubble--${liveRole}`} {...(liveRole === "you" ? holdWords(LIVE_SAID, "owner", menus.held === LIVE_SAID) : {})}>
                          <Markdown text={liveSaid} />
                        </div>
                        {/* A turn found running when the page loaded began at a time this page never saw. */}
                        {liveRole === "you" ? (
                          <div className="turn-side">
                            {live.resumed ? null : <MessageTime at={live.since} />}
                            <MessageMark id={LIVE_SAID} message={messageOf(LIVE_SAID)!} opened={false} ways={menus.ways} />
                          </div>
                        ) : (
                          !live.resumed && <MessageTime at={live.since} />
                        )}
                      </div>
                      {live.origin ? <OriginLine origin={live.origin} linkFor={roomLink} /> : live.from && live.from !== "dashboard" && <span className="turn-via">via {live.from}</span>}
                      {live.files && live.files.length > 0 && <AttachmentStrip items={live.files} />}
                    </Timed>
                  </>
                )}
                {/* No BlockActions round a running turn: its steps carry the owner's own words too, and
                    KOS's blocks offer Send once the reply is in the thread. */}
                {live && <LiveTurn live={live} placeOf={(said) => stretches.next(said + (liveSaid && liveRole === "you" ? 1 : 0))} />}

                {/* A build this conversation started. It runs somewhere else and
                    for minutes, so the chat says it exists and links to it
                    rather than going quiet and leaving the reader to find the
                    Blobs page on their own. */}
                {mine.map((b) => (
                  <button
                    type="button"
                    className={`chat-agent chat-agent--${b.status}`}
                    key={b.id}
                    onClick={() => onOpenAgent(b.id)}
                  >
                    <StatusDot state={buildDot(b.status)} label={b.status} />
                    <span className="chat-agent-main">
                      <span className="chat-agent-dir">{b.dir}</span>
                      <span className="chat-agent-latest">{b.latest}</span>
                    </span>
                    <span className="chat-agent-go">Open log →</span>
                  </button>
                ))}

                {notes.map((n) => (
                  <m.div
                    className="chats-note"
                    key={n.id}
                    variants={listItem}
                    initial="hidden"
                    animate="show"
                  >
                    {/* A command's answer is a reply to something you did, not
                        part of the conversation, and it sat there until the
                        chat was reloaded. */}
                    <IconButton
                      className="note-close"
                      label="Dismiss"
                      onClick={() =>
                        setNotes((all) => all.filter((x) => x.id !== n.id))
                      }
                    >
                      <CloseIcon size={12} title="" />
                    </IconButton>
                    <Markdown text={n.text} />
                    {/* Also at the end: a long answer meant scrolling back to
                        the top to reach the corner. */}
                    <button
                      type="button"
                      className="btn btn--sm note-done"
                      onClick={() =>
                        setNotes((all) => all.filter((x) => x.id !== n.id))
                      }
                    >
                      Dismiss
                    </button>
                  </m.div>
                ))}

                {/* Sent, taken, and waiting for the turn ahead of it. Shown
                    after the running turn because that is the order they will
                    be answered in. */}
                {/* Nothing queued runs until the turn ahead of it finishes, and
                    the only lever on that is stopping the turn. Offered once,
                    above the queue, rather than on every message: it acts on
                    the running turn, not on any one of them. */}
                {pending.length > 0 && running && (
                  <div className="queued-head">
                    <button
                      type="button"
                      className="btn btn--sm"
                      title="Stop what KOS is doing now so the next message starts"
                      onClick={() => stop()}
                    >
                      Interrupt and send next
                    </button>
                  </div>
                )}

                <AnimatePresence initial={false}>
                {/* A queued message whose turn has just begun is already on
                    the screen as the live turn's own words; shown here too it
                    would read twice until the next fetch. */}
                {waitingRows(pending, live).map((p) => (
                  <m.div
                    className="queued"
                    key={p.id}
                    layout
                    variants={listItem}
                    initial="hidden"
                    animate="show"
                    exit="exit"
                    transition={ease}
                  >
                    {waitingTurn(
                      `queued:${p.id}`,
                      p.attachments,
                      <>
                        {/* Where it came from, as it will read once sent: a
                            message waiting from Discord is one here too. */}
                        {p.origin && <OriginLine origin={p.origin} linkFor={roomLink} />}
                        {/* What came with it, by name: the files are kept when the turn runs. */}
                        {p.text && p.attachments.length > 0 && <AttachmentStrip items={p.attachments} />}
                        <MessageWord state="queued" />
                      </>,
                    )}
                  </m.div>
                ))}
                {/* Sent here mid-turn and not yet a row on the server: under the
                    turn, waiting, until the turn takes it in. */}
                {activeId !== undefined &&
                  waitingAsides(asides, activeId, live).map((a) => (
                    <m.div className="queued" key={a.mid} layout variants={listItem} initial="hidden" animate="show" exit="exit" transition={ease}>
                      {waitingTurn(
                        a.mid,
                        a.attachments,
                        <>
                          {a.text && a.attachments.length > 0 && <AttachmentStrip items={a.attachments} />}
                          <MessageWord state={a.asking ? "going" : "queued"} />
                        </>,
                      )}
                    </m.div>
                  ))}
                </AnimatePresence>
                {/* Kept from an earlier visit and not read again yet: under its newest message it says so if the read is slow or failed. */}
                {active && loadedFor?.id === active.id && Number.isNaN(loadedFor.stamp) && (
                  <Unconfirmed when failed={unread === active.id} onRetry={() => (setUnread(null), setRetries((n) => n + 1))}>
                    {null}
                  </Unconfirmed>
                )}
                {/* The working line keeps this place as the thread grows. A turn that has ended holds its steps
                    until the transcript with them arrives, and no longer says it works. */}
                {running && (
                  <LiveFoot live={working ? live : undefined} waiting={activeId !== undefined && (waitingOn.has(activeId) || active?.activity === "needs-you")} card={waitCards.length > 0} stopping={stopping} />
                )}

                {/* What waits on a decision, a call's of this chat and a build's alike. */}
                <AnimatePresence initial={false}>
                {waitCards.map((a) => (
                  <m.div
                    className="loose-approval"
                    key={a.id}
                    layout="position"
                    variants={rise}
                    initial="hidden"
                    animate="show"
                    exit="exit"
                    transition={ease}
                  >
                    <PendingAsk ask={a} deciding={deciding} onDecide={(id, ...how) => onDecide(String(id), ...how)}>
                      {/* The page a browser action is aimed at, when there is one. */}
                      {a.picture && <Signed url={`/api/approvals/${a.id}/picture`}>{(src) => <StepPicture src={src} alt="The page this would act on" caption={a.title ?? a.summary ?? a.tool} />}</Signed>}
                    </PendingAsk>
                  </m.div>
                ))}
                </AnimatePresence>
              </div>
              </KosLink.Provider>
              </PictureGallery>
              </MentionNames>
              {menus.menu}
              {/* Outside the log, so showing it is not read as a new message. */}
              {away && <JumpToLatest scroller={boxRef} onJumped={() => inputRef.current?.focus({ preventScroll: true })} />}

              {messageBox({ label: `Message ${active.title}`, placeholder: "Message KOS", onSend: () => void send() })}
            </>
          )}
          {/* A phone's are in the panel, a press on the header away, and in the thread where they were made. */}
          {(project || agent) && !phoneRows && <ArtifactStrip {...railProps} />}
        </section>

        <AnimatePresence>{(project || agent) && drawer.open && <Leaves><m.div ref={topGround} className="chats-panel-backdrop" aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={ease} onClick={drawer.close} /></Leaves>}</AnimatePresence>
        {project && (
          /* Mounted while hidden, so hiding is the column sliding shut rather
             than the panel vanishing; it polls nothing until it is back. */
          <ProjectPanel
            slug={project.slug}
            rail={<ArtifactRail {...railProps} />}
            crons={crons}
            onEditCron={(job) => onEditCron(job, project.slug)}
            onOpenFile={project.onOpenFile}
            onAskAboutFiles={askAboutFiles}
            onChanged={onChanged}
            hidden={!panelShown}
            modal={drawer.drawn}
            onClose={drawer.close}
          />
        )}
        {agent && (
          <AgentPanel
            name={agent.name}
            onOpenFile={agent.onOpenFile}
            onAskAboutFiles={askAboutFiles}
            onChanged={onChanged}
            onError={agent.onError}
            onNotice={onNotice}
            onRemoved={agent.onRemoved}
            crons={crons}
            chats={{
              ...(agentThread ? { own: agentThread } : {}),
              asked: agentInstances.map((c) => ({ chat: c, project: c.projectSlug ? projectName(c.projectSlug) : c.title })),
              ...(activeId ? { activeId } : {}),
              onOpen,
              // The marks its rail gave each chat: live, waiting on you, unread, queued.
              mark: (c) => (
                <>
                  <ThreadDot live={progress[c.id]} chat={c} waiting={waitingOn.has(c.id)} />
                  <QueuedMark n={c.queued} />
                </>
              ),
            }}
            onControls={setBlobBar}
            hidden={!panelShown}
            modal={drawer.drawn}
            onClose={drawer.close}
            rail={<ArtifactRail {...railProps} />}
          />
        )}

        {/* The columns are the owner's to size. The handles sit in the gaps. */}
        {!narrow && !agent && (
          <Gutter
            className="chats-gutter--rail"
            label="the chat list"
            value={railW}
            min={RAIL_W.min}
            max={RAIL_W.max}
            fallback={RAIL_W.fallback}
            grows="right"
            {...railCol.handle}
            // Pushed past its narrowest: shut; dragged back out: open again.
            collapsed={collapsed}
            onCollapse={() => {
              railCol.fold();
              setCollapsed(true);
            }}
            onExpand={() => setCollapsed(false)}
          />
        )}
        {(project || agent) && !narrow && (
          <Gutter
            className="chats-gutter--panel"
            label="the workspace panel"
            value={panelShownW}
            min={PANEL_W.min}
            max={panelMaxW}
            fallback={PANEL_W.fallback}
            grows="left"
            {...panelCol.handle}
            collapsed={!panelOpen}
            onCollapse={() => {
              panelCol.fold();
              if (panelOpen) rememberPanel();
            }}
            onExpand={() => {
              if (!panelOpen) rememberPanel();
            }}
          />
        )}
      </div>
    </ArtifactOpen.Provider>
  );
}

/** How long a turn the stream announced is believed over a list that still says idle: three polls. */
const FRESH_TURN_MS = 15_000;
/**
 * Events of a chat read at a time: a long chat opens on its newest few
 * screens, the rest a Show earlier away. Two hundred at once was half a
 * megabyte over the wire and most of a second of drawing on a phone before
 * the first message showed.
 */
const CHAT_WINDOW = 60;
/** How long before a kept chat whose read failed is read again. */
const KEPT_RETRY_MS = 5000;

/** A chat as last read, kept between visits (resource.ts), so opening it again draws it at once. */
interface KeptChat {
  events: ChatEvent[];
  earlier: number;
  ownerAbove: number;
}
const chatKey = (id: string): string => `chat:${id}`;

const RAIL_W: ColumnSpec = { key: "kos.chats.rail", min: 120, max: 420, fallback: 240 };
const PANEL_W: ColumnSpec = { key: "kos.project.panel.w", min: 160, max: 640, fallback: 300 };
/**
 * The rail sections that start folded. None: the schedules folded shut read
 * as no way to reach a schedule's thread at all.
 */
const SHUT_BY_DEFAULT: readonly string[] = [];

/** True below the width at which the two panes stop fitting side by side. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof matchMedia === "function" ? matchMedia("(max-width: 860px)").matches : false,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia("(max-width: 860px)");
    const sync = (): void => setNarrow(mq.matches);
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return narrow;
}
