import { isDataUrl, urlFor } from "./address.js";
import type { CdpEvent } from "./cdp.js";
import { checkedOff, setControl, type ControlOff } from "./controls.js";
import { scrollToEnd, seconds, waitForChange, type CallArg, type PageHands, type Spot } from "./pagehands.js";
import * as inpage from "./inpage.js";
import { copyKey, parseKeys, type KeyPress } from "./keys.js";
import { controlsOf, HIDDEN_VALUE, holdsValue, indexOf, INDEX_MAX, Refs, secretField, treeOf, type AxNode, type Control, type PageIndex, type RefNames } from "./snapshot.js";
import { WAIT_FOR_MS, type DragEnd, type Step } from "./steps.js";
import { boxesOf, pixelBoxes, steadyShot, type SecretBoxes } from "./boxes.js";
import { ownFrames, partDom, type FrameInfo as TabFrame, type Reach } from "./frames.js";
import { paintedJpeg } from "./paint.js";
import { echoPatterns, isDigitSlot, isSecretSlot, keepFilled, noSecrets, unechoed, type FilledValue, type Kin, type SecretSlot, type TabSecrets, type Taint } from "./taint.js";

/**
 * One tab's hands.
 *
 * Everything an agent does to a page goes through here, over Chrome's own
 * protocol on the tab's session: no daemon in between to lose a reply. Every
 * wait has a deadline and ends in an answer, so a slow page is reported as
 * still loading rather than as a failure, and nothing waits on a page
 * forever. A dialog is answered the moment it opens, since an open alert
 * holds every later command on the tab; what it said is told to the agent.
 * Clicks and keys are real input events, aimed at the middle of the element
 * after it is scrolled into view, and a click that would land on something
 * else (a cookie banner over the button) is refused, naming what is in the
 * way.
 */

/** One command of several sent together. */
export interface Call {
  method: string;
  params?: Record<string, unknown>;
}

/** A tab's commands, already addressed to it. */
export interface Session {
  send(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>>;
  /**
   * Several commands in one round trip, where the line to the tab is long
   * (KOS for Chrome): in order, stopping at the first that fails, or side by
   * side when `parallel`. One answer or error for each; an error for each
   * not sent.
   */
  batch?(calls: Call[], parallel: boolean, timeoutMs?: number): Promise<(Record<string, unknown> | Error)[]>;
  /**
   * The session of a frame of the tab that runs in a process of its own (a
   * frame of another site, most payment frames), by the frame's id
   * (frames.ts); undefined where none is attached.
   */
  frame?(id: string): Session | undefined;
  /** The ids of the frames of other processes `frame` reaches now, where the browser keeps them. */
  frames?(): string[];
}


/** An element as tainted fields are kept: a backend node is its process's own, so it is named with its part. */
const keyOf = (spot: Spot): string => `${spot.via}/${spot.node}`;

/**
 * Commands one by one, as a batch is answered: in order, stopping at the
 * first that fails (an error for it and for each after), or side by side.
 */
export async function sendEach(send: Session["send"], calls: Call[], parallel: boolean, timeoutMs?: number): Promise<(Record<string, unknown> | Error)[]> {
  const asError = (err: unknown): Error => (err instanceof Error ? err : new Error(String(err)));
  if (parallel) return Promise.all(calls.map((c) => send(c.method, c.params, timeoutMs).catch(asError)));
  const out: (Record<string, unknown> | Error)[] = [];
  for (const c of calls) {
    const failed = out.find((r) => r instanceof Error);
    out.push(failed ? new Error(`not sent: ${failed.message}`) : await send(c.method, c.params, timeoutMs).catch(asError));
  }
  return out;
}

/** How long a page may take to be ready to read, and to load in full. */
export interface PageLimits {
  domMs: number;
  loadMs: number;
}

const LIMITS: PageLimits = { domMs: 20_000, loadMs: 30_000 };

/** A picture of the tab as `Page.masked` has it taken: base64, and the CSS size of the page it shows from the viewport's corner (0 when not known). */
export interface PageShot {
  data: string;
  width: number;
  height: number;
}

export interface PageOptions {
  now?: () => number;
  limits?: Partial<PageLimits>;
  /**
   * Waited on before each call and each step: while the owner has taken the
   * tab, the agent's hands wait for them to let go. True when it waited, so
   * the agent is told the page may have changed under it. Once `signal`
   * aborts, the wait is dropped.
   */
  gate?: (signal?: AbortSignal) => Promise<boolean>;
  /** The tabs this one shares its secrets with (its conversation's), looked up at each use: none for a tab of no one's. */
  kin?: () => Kin | undefined;
  /** Every saved value, cleaned out of what KOS reads back from any tab: kept in the host, never sent into a page. */
  saved?: () => readonly FilledValue[];
  /** The saved values a page on these origins may be shown, to mask its pictures: those of secrets for its site. */
  savedFor?: (origins: readonly string[]) => readonly FilledValue[];
  /** Why no script of KOS's runs on an origin, if none may: a site a saved secret may be filled on. */
  evalBlocked?: (origin: string) => string | undefined;
  /** The documents (by loader) of this tab a script of KOS's ran in or could reach, kept by whoever outlives the Page. */
  scripted?: { has(loader: string): boolean; mark(loader: string, origin: string): void };
  /** Waited on before a page is opened in the tab: a site's service workers cleared with no page of it there. */
  leaving?: (url: string) => Promise<void>;
  /** Waited on before a fill: work that must be done first (a credential site's service workers cleared). */
  settled?: () => Promise<void>;
  /**
   * Why no secret may go into a frame on `origin` of a document that began
   * at `loadedAt` (0: before KOS came to it), with a service worker
   * controlling the frame or not, if none may: its site's workers were not
   * cleared, or the document is from before they were.
   */
  workerBar?: (origin: string, loadedAt: number, controlled: boolean) => Promise<string | undefined>;
  /** A clock that only goes forward, which documents' starts are told by against the purges of their sites' workers. */
  tick?: () => number;
  /**
   * Puts a secret into a field itself, where the browser is one that does
   * (KOS for Chrome's secret.fill): the value goes there and nowhere else,
   * and it throws unless the field holds it. Without it the Page sets the
   * value through its own world.
   */
  putSecret?: (put: SecretPut) => Promise<void>;
  /**
   * What the browser says this tab is held to by a secret filled before
   * this Page (KOS for Chrome keeps it across sessions): the document, and
   * the addresses of documents, a secret was in. Either is held as a whole
   * page, since which fields hold it is not known here.
   */
  heldElsewhere?: () => HeldElsewhere | undefined;
  /** What the tab holds of the secrets filled into it, kept by whoever outlives the Page: a Page made again holds the page as the last did. */
  secrets?: TabSecrets;
}

/** A tab's hold as the browser that fills reports it (heldElsewhere). */
export interface HeldElsewhere {
  loader: string;
  urls: string[];
}

/** A secret for one field, as a browser that puts it in itself is given it: where it goes, what must hold there, and the value. */
export interface SecretPut {
  node: number;
  frame: string;
  doc: string;
  origin: string;
  frameOrigin: string;
  slot: SecretSlot;
  value: string;
}
/** After an action: how long a navigation it started may take. */
const SETTLE_NAV_MS = 10_000;
/** The page has answered once its document has not changed for this long, with none of the requests it waits on open. */
const DOM_QUIET_MS = 150;
/** After one of those requests ends, or a message comes on a socket, time for the page to show what it brought. */
const ANSWER_MS = 60;
/** After one the action started ends, time for the page to read what it brought and draw it (a parse, then a render). */
const ANSWERED_MS = ANSWER_MS + DOM_QUIET_MS;
/** The most an action waits for that, after any navigation it started, while nothing it started is still coming. */
const SETTLE_MAX_MS = 800;
/** The most it waits while a request the action started is still open. */
const SETTLE_BUSY_MS = 2_500;
/**
 * At least this long after typing or a key: a field that searches as one
 * types waits a moment first. Paid once for a run of fields filled in turn,
 * after the last of them.
 */
const TYPED_MS = 400;
/** The most one look for what a wait waits for may take. */
const PROBE_MS = 3_000;
/**
 * Steps that pay that floor: one of these next, the floor is left to it. A
 * pick or a tick between pays none, so the typing before it pays its own.
 */
const TYPING = ["type", "fill", "press"];
/** A request the action started, open longer than this, is a long poll or a stream, and does not hold the quiet. */
const STALE_REQUEST_MS = 3_000;
/**
 * A request whose response has begun holds the quiet only while more of it
 * keeps coming: this long after its headers or its last piece with nothing
 * further, it is a body the page is not reading (a report sent and
 * forgotten, a beacon by fetch), and the page has had its answer.
 */
const BODY_QUIET_MS = 250;
/** Responses to one address begun and open at once, at which the page is taken to leave them unread. */
const UNREAD_OPEN = 3;
/** One open from before the action holds it only this long from its start. */
const EARLIER_STALE_MS = 1_000;
/**
 * An address the page asks again and again is a poll, and does not hold the
 * quiet: asked this many times in the window, counting the times it asked
 * while KOS was not at work on the page and the times since the action, not
 * those during earlier steps (a search asked once at each word typed).
 */
const POLL_REPEATS = 3;
const POLL_WINDOW_MS = 10_000;
/** Addresses whose recent requests are counted, at most. */
const PATTERNS_MAX = 200;
/** Requests ended lately that are kept, at most. */
const ENDED_MAX = 20;
/**
 * The requests a page's answer waits on: data it fetches, from any site,
 * and its own documents and scripts. Pictures, fonts, beacons, others'
 * scripts, sockets and streams never hold it. KOS for Chrome forwards only
 * these kinds (relay.ts).
 */
const AWAITED = new Set(["Document", "Script", "XHR", "Fetch"]);
const DATA = new Set(["XHR", "Fetch"]);
/** Said with a step's result when it ended with the page still bringing something in. */
const STILL_LOADING = "The page may still be loading; look again before relying on what it shows.";
/** The world KOS's own page-side scripts run in, apart from the page's. */
const WORLD = "kos-hands";
/** Where a probe's world keeps the nonce it was given: no page script reaches a world of KOS's own to read or set it. */
const NONCE_KEY = "__kosProbe";
/** Said when a probe landed in a world that does not hold its nonce: a stale id after a navigation. */
const STALE_WORLD = "the page's world changed under the probe";

/**
 * A probe as it is sent: run only where KOS's nonce is. Strict, so no getter
 * or patched function of a page's (were a stale id to land it in the page's
 * world) can read this function's source, the nonce and the model's words in
 * it, through caller or a stack trace; and the nonce read from the
 * property's own descriptor, which runs no getter, before the model's words
 * are reached.
 */
export function probeExpression(expression: string, nonce: string): string {
  return `(() => { "use strict"; const own = Object.getOwnPropertyDescriptor(globalThis, ${JSON.stringify(NONCE_KEY)}); if (!own || own.value !== ${JSON.stringify(nonce)}) throw new Error(${JSON.stringify(STALE_WORLD)}); return (${expression}); })()`;
}

/**
 * Whether a call failed only for now: it timed out (the page's own limit, or
 * a device that did not answer in time), or its world went with a
 * navigation. A wait asks again; anything else is said.
 */
function retryable(err: unknown): boolean {
  return err instanceof Error && (err.message.endsWith("timed out") || /did not answer .* in time|Cannot find context|Execution context was destroyed/.test(err.message));
}
const EVAL_MS = 10_000;
/** Moves between a drag's press and its release, as a hand would make them. */
const DRAG_STEPS = 8;
const AX_MS = 20_000;
const INPUT_MS = 10_000;
/** How much of a page's text, or of a script's answer, is handed back. */
const READ_MAX = 24_000;
/** Kinds of dialog note kept for the agent between its calls, at most. */
const NOTES_MAX = 20;
/** Embedded frames read into a look, at most. */
const FRAMES_MAX = 8;
/** Objects made for one call, released after it. */
const GROUP = "kos-hands";

/** How much later than the clocks' last reading a request may be heard before they are taken to have moved apart. */
const CLOCK_SLIP_MS = 2_000;

/**
 * A browser's clock read against this one: the least of when a thing was
 * heard less when the browser says it happened, so one heard late is not
 * taken for one just begun. Read afresh when a thing is heard far later
 * than that says, as after the computer slept (the clock the browser dates
 * events by stands still meanwhile) or a clock was set: kept, the old
 * reading would date every request since long ago.
 */
export class BrowserClock {
  private offset = Infinity;

  /** When by this clock a thing happened that the browser dates `at` (ms by its own), heard `now`. */
  date(at: number, now: number): number {
    const lag = now - at;
    if (lag < this.offset || lag > this.offset + CLOCK_SLIP_MS) this.offset = lag;
    return Math.min(now, at + this.offset);
  }
}


const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** What a step in flight meets once the owner has pressed Stop. */
export class Stopped extends Error {
  constructor() {
    super("stopped by the owner");
  }
}

function exceptionText(details: unknown): string {
  const d = details as { exception?: { description?: string; value?: unknown }; text?: string } | undefined;
  const first = d?.exception?.description?.split("\n")[0];
  return first ?? (d?.exception?.value !== undefined ? String(d.exception.value) : (d?.text ?? "an error"));
}

/** A script that failed to compile on a top-level `return`: written as a function's body, and nothing of it ran. */
function illegalReturn(details: unknown): boolean {
  return details !== undefined && /^SyntaxError: Illegal return statement/.test(exceptionText(details));
}

interface FrameInfo {
  id: string;
  url: string;
}

function childFrames(tree: unknown): FrameInfo[] {
  const out: FrameInfo[] = [];
  const visit = (node: unknown): void => {
    const n = node as { frame?: { id?: string; url?: string }; childFrames?: unknown[] } | undefined;
    for (const child of n?.childFrames ?? []) {
      const c = child as { frame?: { id?: string; url?: string } };
      if (c.frame?.id) out.push({ id: c.frame.id, url: c.frame.url ?? "" });
      visit(child);
    }
  };
  visit(tree);
  return out;
}

/** A url's site, near enough: its host's last two labels (a machine's name or address whole). */
function siteOf(url: string): string {
  try {
    const host = new URL(url).hostname;
    return /^[\d.]+$|:/.test(host) || !host.includes(".") ? host : host.split(".").slice(-2).join(".");
  } catch {
    return "";
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** Where a field is: the page's origin, the origin of the frame it is in, and the document the ref came from. */
export interface FieldSpot {
  origin: string;
  frameOrigin: string;
  doc: string;
  /** What the field is, for the ask: its label, its type, and where and how its form sends. */
  field: { label: string; type: string; action?: string; method?: string };
}

/** What a secret's fill must find, as the owner approved it, and what kind of field it goes into. */
export interface FillExpect extends Omit<FieldSpot, "field"> {
  slot: SecretSlot;
}

/**
 * Why a secret was not filled. Never holds the value. `code` is what the
 * use is recorded as (refused:<code>): the ref is not of this page's last
 * look, the page changed, its origin or the field's frame is not the one
 * approved, the field is not one the secret may go into, it is in a
 * frame KOS cannot reach, a script of KOS's ran in the page, or a service
 * worker from before its site's were cleared may run it. `placed` is true
 * for one raised once the value was on its way into the field (set, typed or
 * handed to KOS for Chrome): some or all of it may be there.
 */
export class SecretRefused extends Error {
  constructor(
    readonly code: "ref" | "changed" | "origin" | "field" | "unreachable" | "focus" | "scripted" | "worker",
    message: string,
    readonly placed = false,
  ) {
    super(message);
    this.name = "SecretRefused";
  }
}

/** Said to a script, a copy or a typing step aimed at a page holding a secret KOS filled. */
export const TAINTED =
  "a secret was filled into this page, so scripts in it, copying from or selecting a secret field, typing into one, and aiming at anything but an @ref (a selector, a text, a wait for words) are refused until a new page loads";

/** A frame's origin as KOS checks it: http or https and a host. A blank, sandboxed or data frame has none. */
const CHECKED_ORIGIN = /^https?:\/\/[^/\s]+$/;

/**
 * What an element a step aims at is, read from the page just before the step
 * runs, for a browsing grant's allow-list (harness risk/browsegrant.ts). Read
 * in KOS's own isolated world in the element's frame, so markup injected into
 * a page (a review, a listing) cannot dress a control up as another by
 * patching what scripts see; the site's own code still decides what its
 * elements do, and can navigate on its own.
 */
export interface TargetFacts {
  tag: string;
  /** The type attribute, lowercased: "search", "submit", "checkbox". */
  type: string;
  role: string;
  /** The address the element or the link around it goes to, absolute; "" when none. */
  href: string;
  /** Its accessible words: aria-label, its label, placeholder, title, text or value, one line. */
  name: string;
  /** Its name attribute and id, for a search field named q. */
  field: string;
  /** A disclosure: aria-expanded, or a summary. */
  toggles: boolean;
  /**
   * The form it submits, when in one: its method and absolute action, and
   * whether it holds a search field. A submit button's own formmethod and
   * formaction first; for a field, which Enter submits through the form's
   * default button, that button's.
   */
  form?: { method: string; action: string; search: boolean; filters: boolean; fields: number };
  /** A link that stays on this document (an empty href, a fragment, javascript:) and so acts by script. */
  inPage?: boolean;
  /** A control a script acts for: an onclick, a data-method, role=button on a link. */
  scripted?: boolean;
  /** The address of the frame the element is in. */
  frame: string;
  /** A select's option values, for a step that chooses among them. */
  options?: string[];
  /** Its autocomplete attribute, lowercased: what the page says a field holds. */
  autocomplete?: string;
}

export interface Look {
  index: PageIndex;
  /** Embedded frames that could not be read, by host. */
  unread: string[];
  /** Parts of the page closed to scripts (closed shadow roots), not read. */
  closed?: number;
}

export class Page {
  private readonly refs = new Refs();
  /** The document the refs belong to. */
  private documentId = "";
  private mainFrame = "";
  /** The nonce set in KOS's world of the main frame, by that world's id: a probe checks it before it runs. */
  private probeNonce: { context: number; nonce: string } | undefined;
  /** The site the main frame is on: its requests are the ones an action's answer waits on. */
  private site = "";
  /** When the main frame last began to load. */
  private loadStarted = 0;
  /** Each frame's world of KOS's own, by frame: undefined where none could be made. */
  private readonly worlds = new Map<string, Promise<number | undefined>>();
  /**
   * The worlds of frames in other processes, by frame, kept only until the
   * call that made them is done (release): such a frame's session can be
   * swapped for another's as it goes to another site, whose ids are not the
   * ones these name.
   */
  private readonly partWorlds = new Map<string, Promise<number | undefined>>();
  /** The part of the tab each frame read so far is in, by frame (frames.ts): none known is the tab's own. */
  private readonly vias = new Map<string, string>();
  /** The part each frame of another process is attached under, by that frame: the part its element is in. */
  private readonly holders = new Map<string, string>();
  /** The parts of other processes commands went to since the last release, whose objects it lets go of. */
  private readonly touched = new Set<string>();
  /** While a secret goes in: the session of each part as it was read for the fill, which every command of the fill goes to. */
  private pinned: Map<string, Session> | undefined;
  /** The main frame's current document, and the lifecycle points it has reached. */
  /** The main frame's current document, the lifecycle points it has reached, and when it began by `tick` (0 for one KOS found already there). */
  private life = { loader: "", reached: new Set<string>(), at: 0 };
  /** Each frame's main-world context, by frame, while a script of KOS's is being placed: its id, its unique id and its origin. */
  private readonly contexts = new Map<string, { id: number; uniqueId: string; origin: string }>();
  private loading = false;
  /** Requests the page's answer may wait on: when each started, and the address it went to, less its query. */
  private readonly inflight = new Map<string, { at: number; pattern: string; heard?: number }>();
  /** Addresses whose responses this document has been seen to leave unread (learnUnread); forgotten with the document. */
  private readonly unread = new Set<string>();
  /** Open responses a later one from the same address finished ahead of, and when: left unread, or only slower (learnUnread). */
  private readonly overtaken = new Map<string, number>();
  /** When the document the tab holds came: what an earlier one asked for and left open says nothing of this one. */
  private documentAt = -Infinity;
  /**
   * Set when a step ended with a response still coming, and kept until the
   * page is next looked at: the document it was on, the requests that were
   * open, and its clock when the page was last seen with them all still
   * open and silent (`at` by this clock). Once one of them has ended, or
   * more of one has come (a response read as it streams changes the page
   * while still open), that moment stands: what changed after it may be
   * what the response brought.
   */
  private late: { loader: string; seen: number | undefined; at: number; open: Set<string>; landed: boolean } | undefined;
  /** Requests ended lately: when each started and ended, and its address, for giving the page time to show its answer. */
  private readonly ended: { at: number; pattern: string; end: number }[] = [];
  /** When the page last asked each address, and whether KOS was at work on the page then, for telling a poll from an answer. */
  private readonly asked = new Map<string, { at: number; idle: boolean }[]>();
  /** Calls at work on the page now. */
  private working = 0;
  /** When a message last came in on one of the page's sockets. */
  private socketAt = 0;
  /** The browser's clock, read against this one: a request is dated by the browser, so one heard late is not taken for one the action started. */
  private readonly clock = new BrowserClock();
  /** How to answer the next dialog, when a step said. */
  private answer: { accept: boolean; text?: string } | null = null;
  /** What a drag the page started would carry, while a drag of the hands' is under way. */
  private dragged: unknown;
  /** What the agent is to hear on its next call, each note once with how often it came: a page may raise dialogs as fast as they are answered. */
  private readonly heard: { text: string; times: number; dialog: boolean }[] = [];
  /** Dialogs' notes past NOTES_MAX kinds since the agent last heard, not kept. */
  private unheard = 0;
  private crashed = false;
  private prepared: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly wakers = new Set<() => void>();
  /** The owner's Stop, for the step in flight. */
  private stop: AbortSignal | undefined;
  /** Elements resolved for this call, by node, and the document they were resolved in. */
  private objects = { loader: "", ids: new Map<string, string>() };
  /** The main frame's address now. */
  private url = "";
  /**
   * What this tab holds of the secrets filled into it: the fields of the
   * document holding one, the addresses of documents one was in (come back
   * to by history, the page may restore what was typed), and every value
   * filled, which a later page may echo (a GET form's address, a
   * confirmation). For the tab's life, so kept by whoever outlives the Page.
   */
  private readonly secrets: TabSecrets;
  /** Masked pictures under way, in turn. */
  private pictures: Promise<unknown> = Promise.resolve();

  private readonly limits: PageLimits;
  private readonly now: () => number;
  private readonly gate: (signal?: AbortSignal) => Promise<boolean>;
  private readonly kin: () => Kin | undefined;
  private readonly saved: () => readonly FilledValue[];
  private readonly savedFor: (origins: readonly string[]) => readonly FilledValue[];
  private readonly evalBlocked: (origin: string) => string | undefined;
  /** Documents a script of KOS's ran in: one may have left a hook for what is filled, so none is filled there. */
  private readonly scripted: { has(loader: string): boolean; mark(loader: string, origin: string): void };
  private readonly settled: () => Promise<void>;
  private readonly leaving: (url: string) => Promise<void>;
  private readonly workerBar: (origin: string, loadedAt: number, controlled: boolean) => Promise<string | undefined>;
  private readonly tick: () => number;
  private readonly putSecret: ((put: SecretPut) => Promise<void>) | undefined;
  private readonly heldElsewhere: () => HeldElsewhere | undefined;

  constructor(
    private readonly session: Session,
    options: PageOptions = {},
  ) {
    this.limits = { ...LIMITS, ...options.limits };
    this.now = options.now ?? Date.now;
    this.gate = options.gate ?? (async () => false);
    this.kin = options.kin ?? (() => undefined);
    this.saved = options.saved ?? (() => []);
    this.savedFor = options.savedFor ?? (() => []);
    this.evalBlocked = options.evalBlocked ?? (() => undefined);
    const scripted = new Set<string>();
    this.scripted = options.scripted ?? { has: (loader) => scripted.has(loader), mark: (loader) => void scripted.add(loader) };
    this.settled = options.settled ?? (async () => undefined);
    this.leaving = options.leaving ?? (async () => undefined);
    this.workerBar = options.workerBar ?? (async () => undefined);
    this.tick = options.tick ?? (() => performance.now());
    this.putSecret = options.putSecret;
    this.heldElsewhere = options.heldElsewhere ?? (() => undefined);
    this.secrets = options.secrets ?? noSecrets();
  }

  /**
   * Calls on one tab, one at a time: two at once would act on each other's
   * page. Once `signal` aborts, a call still waiting for the owner to let go
   * of the tab gives up its turn, and the next call has it.
   */
  run<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const gated = async (): Promise<T> => {
      this.working++;
      try {
        await this.waitForOwner(signal);
        return await work();
      } finally {
        this.working--;
      }
    };
    const next = this.queue.then(gated, gated);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** While the owner has the tab, nothing; once they let go, a word that the page may have changed. A Stop ends the wait. */
  private async waitForOwner(stop = this.stop): Promise<void> {
    if (await this.guard(this.gate(stop), stop)) this.note("The owner had this tab and has let go; what is on it may have changed, so look before acting on it.");
  }

  /**
   * An event from the tab's session, or from the session of a frame of
   * another process (`part`, that frame's id), of which only where its
   * frames went is heard: KOS's worlds in them go with their documents.
   */
  handle(event: CdpEvent, part?: string): void {
    const p = event.params;
    if (part !== undefined) {
      const frame = event.method === "Page.frameNavigated" ? (p["frame"] as { id?: unknown } | undefined)?.id : event.method === "Page.frameDetached" ? p["frameId"] : undefined;
      if (typeof frame !== "string") return;
      this.forgetWorld(frame);
      if (event.method === "Page.frameDetached") this.forgetFrame(frame);
      return;
    }
    switch (event.method) {
      case "Page.frameStartedLoading":
        if (p["frameId"] === this.mainFrame) {
          this.loading = true;
          this.loadStarted = this.now();
        }
        break;
      case "Page.frameStoppedLoading":
        if (p["frameId"] === this.mainFrame) this.loading = false;
        break;
      case "Page.lifecycleEvent":
        if (p["frameId"] === this.mainFrame) {
          const loader = String(p["loaderId"] ?? "");
          if (loader !== this.life.loader) this.life = { loader, reached: new Set(), at: this.tick() };
          this.life.reached.add(String(p["name"] ?? ""));
        }
        break;
      case "Page.frameNavigated": {
        const frame = p["frame"] as { id?: string; parentId?: string; url?: string } | undefined;
        if (frame?.id) this.forgetWorld(frame.id);
        if (frame?.id && !frame.parentId) {
          // A new document: the frames of other processes it holds are read afresh, and what the last one left unread is not held against it.
          this.unread.clear();
          this.overtaken.clear();
          this.documentAt = this.now();
          this.vias.clear();
          this.holders.clear();
          this.mainFrame = frame.id;
          this.site = siteOf(frame.url ?? "");
          this.url = frame.url ?? "";
        }
        break;
      }
      case "Page.frameDetached": {
        const frame = String(p["frameId"] ?? "");
        this.forgetWorld(frame);
        this.forgetFrame(frame);
        // Its fields went with it. A page that held only those is still held whole: which of its own may echo them is not known.
        const taint = this.secrets.taint;
        if (taint) for (const [node, at] of taint.nodes) if (at === frame) taint.nodes.delete(node);
        break;
      }
      case "Page.navigatedWithinDocument":
        if (p["frameId"] === this.mainFrame) {
          this.url = String(p["url"] ?? "");
          // The document keeps its secret at its new address, and history keeps both.
          if (this.secrets.taint && this.secrets.taint.loader === this.life.loader) this.secrets.urls.add(urlKey(this.url));
        }
        break;
      case "Runtime.executionContextCreated": {
        const c = p["context"] as { id?: number; uniqueId?: string; origin?: string; auxData?: { isDefault?: boolean; frameId?: string } } | undefined;
        if (c?.auxData?.isDefault && c.auxData.frameId && typeof c.id === "number") this.contexts.set(c.auxData.frameId, { id: c.id, uniqueId: c.uniqueId ?? "", origin: c.origin ?? "" });
        break;
      }
      case "Page.javascriptDialogOpening":
        this.onDialog(String(p["type"] ?? "alert"), String(p["message"] ?? ""));
        break;
      // The page began a drag of its own: what it would carry, for the drop.
      case "Input.dragIntercepted":
        this.dragged = p["data"];
        break;
      case "Network.requestWillBeSent": {
        const url = (p["request"] as { url?: string } | undefined)?.url ?? "";
        const type = String(p["type"] ?? "");
        if (DATA.has(type) || (AWAITED.has(type) && siteOf(url) === this.site)) this.requested(String(p["requestId"]), url, p["wallTime"] ?? p["timestamp"]);
        break;
      }
      // The response began, or more of it came: when anything of it was last heard.
      case "Network.responseReceived":
      case "Network.dataReceived": {
        const request = this.inflight.get(String(p["requestId"]));
        if (!request) return;
        request.heard = this.now();
        break;
      }
      case "Network.webSocketFrameReceived":
        this.socketAt = this.now();
        break;
      case "Network.loadingFinished":
      case "Network.loadingFailed": {
        const id = String(p["requestId"]);
        const request = this.inflight.get(id);
        if (!request) break;
        this.inflight.delete(id);
        // It ended, so it was read, however many finished ahead of it.
        this.overtaken.delete(id);
        // A later answer from an address has come whole while an earlier one, begun, is still open: left unread, or one of two calls at once that is only slower. Which is told later (learnUnread).
        if (event.method === "Network.loadingFinished") {
          const now = this.now();
          for (const [earlier, r] of this.inflight) if (r.pattern === request.pattern && r.heard !== undefined && r.at < request.at && r.at >= this.documentAt && !this.overtaken.has(earlier)) this.overtaken.set(earlier, now);
        }
        this.ended.push({ at: request.at, pattern: request.pattern, end: this.now() });
        if (this.ended.length > ENDED_MAX) this.ended.shift();
        break;
      }
      case "Inspector.targetCrashed":
        this.crashed = true;
        break;
      default:
        return;
    }
    for (const wake of [...this.wakers]) wake();
  }

  /**
   * A frame of another process let go of (its session detached, as when it
   * goes to another site): its worlds go with it, and a field of it that
   * held a secret is gone from the page as a frame's that detached is.
   */
  partGone(via: string): void {
    for (const [frame, at] of this.vias) if (at === via) this.forgetWorld(frame);
    const taint = this.secrets.taint;
    if (taint) for (const key of taint.nodes.keys()) if (key.startsWith(`${via}/`)) taint.nodes.delete(key);
  }

  private forgetWorld(frame: string): void {
    this.worlds.delete(frame);
    this.partWorlds.delete(frame);
    if (frame === this.mainFrame) this.probeNonce = undefined;
  }

  /** A frame gone from the page: which part it was in, and what it was attached under, with it. */
  private forgetFrame(frame: string): void {
    this.vias.delete(frame);
    this.holders.delete(frame);
  }

  /** What happened on the page that the agent should hear: dialogs answered, a crash recovered. */
  takeNotes(): string[] {
    const notes = this.heard.splice(0).map(({ text, times }) => this.clean(times > 1 ? `${text} (${times.toLocaleString("en-US")} times)` : text));
    if (this.unheard) notes.push(`${this.unheard.toLocaleString("en-US")} more dialogs were not kept.`);
    this.unheard = 0;
    return notes;
  }

  /** A note for the agent: once, counted when it comes again; of a dialog's, which a page raises at will, at most NOTES_MAX kinds. */
  private note(text: string, dialog = false): void {
    const had = this.heard.find((n) => n.text === text);
    if (had) had.times++;
    else if (!dialog || this.heard.filter((n) => n.dialog).length < NOTES_MAX) this.heard.push({ text, times: 1, dialog });
    else this.unheard++;
  }

  /** The tab ready to be driven, and well: a crashed page is loaded again. */
  async ready(): Promise<void> {
    this.prepared ??= this.prepare().catch((err: unknown) => {
      this.prepared = null;
      throw err;
    });
    await this.prepared;
    if (this.crashed) {
      this.crashed = false;
      const [before, since] = [this.life.loader, this.now()];
      await this.send("Page.reload", {});
      await this.settle(before, since);
      this.note("The tab had crashed, and was loaded again.");
    }
  }

  private async prepare(): Promise<void> {
    await this.send("Page.enable");
    await this.send("Page.setLifecycleEventsEnabled", { enabled: true });
    await this.send("Network.enable");
    await this.send("Inspector.enable").catch(() => undefined);
    const tree = await this.send("Page.getFrameTree");
    const frame = (tree["frameTree"] as { frame?: { id?: string; loaderId?: string; url?: string } } | undefined)?.frame;
    this.mainFrame = frame?.id ?? "";
    this.site = siteOf(frame?.url ?? "");
    this.url = frame?.url ?? "";
    // A page already there when KOS came to it: what it has reached is asked, not heard.
    const state = await this.value<string>("document.readyState").catch(() => "complete");
    const reached = state === "complete" ? ["DOMContentLoaded", "load"] : state === "interactive" ? ["DOMContentLoaded"] : [];
    this.life = { loader: frame?.loaderId ?? "", reached: new Set(reached), at: 0 };
    this.documentId = this.life.loader;
  }

  // Going places.

  /**
   * To a url, until the page can be read (or has loaded in full). A page
   * still loading at the deadline is handed back as it is, said to be so.
   */
  async goto(address: string, until: "dom" | "load" = "dom"): Promise<{ stillLoading: boolean }> {
    // Every way here is the web's: a javascript: address would run in the page, a secret's among them.
    const url = urlFor(address);
    if (isDataUrl(url) && this.holding()) throw new Error(`a data: address is refused: ${TAINTED}`);
    await this.leaving(url);
    let answer: Record<string, unknown>;
    try {
      answer = await this.send("Page.navigate", { url }, this.limits.domMs);
    } catch (err) {
      if (err instanceof Error && err.message.endsWith("timed out")) return { stillLoading: true };
      // The device never said whether the navigation went: not "still loading", which would read as on its way.
      if (err instanceof Error && /did not answer .* in time/.test(err.message)) throw new Error(`the device did not say whether ${url} opened; look again before acting on the tab`);
      throw err;
    }
    const error = typeof answer["errorText"] === "string" ? answer["errorText"] : "";
    if (error === "net::ERR_ABORTED") throw new Error(`${url} did not open as a page; if it is a file, it downloaded, and lands in Files`);
    if (error) throw new Error(`could not open ${url}: ${error}`);
    const loader = typeof answer["loaderId"] === "string" ? answer["loaderId"] : "";
    // No new document: the url only moved within the page.
    if (!loader) return { stillLoading: false };
    const want = until === "load" ? "load" : "DOMContentLoaded";
    const reached = await this.waitUntil(() => this.life.loader === loader && this.life.reached.has(want), until === "load" ? this.limits.loadMs : this.limits.domMs);
    if (reached) await this.settle(loader, this.now(), true);
    return { stillLoading: !reached };
  }

  /** Back, forward or reload, as the browser's buttons do. False when there is no page to go to. */
  async go(where: "back" | "forward" | "reload"): Promise<boolean> {
    const [before, since] = [this.life.loader, this.now()];
    if (where === "reload") {
      await this.send("Page.reload", {});
    } else {
      const history = await this.send("Page.getNavigationHistory");
      const entries = (history["entries"] as { id: number; url?: string }[] | undefined) ?? [];
      const at = typeof history["currentIndex"] === "number" ? history["currentIndex"] : -1;
      const entry = entries[at + (where === "back" ? -1 : 1)];
      if (!entry) return false;
      // History holds what anyone opened in the tab, the owner's file among it: only what goto would open is gone to.
      const url = entry.url ?? "";
      if (!opens(url)) throw new Error(`going ${where} is refused: it is not a web page`);
      if (isDataUrl(url) && this.holding()) throw new Error(`going ${where} to a data: address is refused: ${TAINTED}`);
      await this.send("Page.navigateToHistoryEntry", { entryId: entry.id });
    }
    await this.settle(before, since);
    return true;
  }

  // Seeing.

  /**
   * Where the tab is and what the page is called, as the browser holds them
   * (its history's current entry), not as a script of the page says: a busy
   * or hostile page cannot hide where it is. Throws when the browser does not
   * say, rather than answering nowhere.
   */
  async whereAmI(): Promise<{ url: string; title: string }> {
    const history = await this.send("Page.getNavigationHistory", {}, 3_000);
    const entries = (history["entries"] as { url?: string; title?: string }[] | undefined) ?? [];
    const entry = typeof history["currentIndex"] === "number" ? entries[history["currentIndex"]] : undefined;
    if (typeof entry?.url !== "string") throw new Error("the browser did not say where the tab is");
    return { url: this.clean(entry.url), title: this.clean(entry.title ?? "") };
  }

  /** What can be acted on, each with its ref; `scope` limits it to the part of the page a CSS selector names. */
  async index(scope?: string): Promise<Look> {
    this.freshDocument();
    if (scope) this.refsOnly(`looking within ${scope}`);
    // Each look reads where the frames are afresh.
    this.vias.clear();
    this.holders.clear();
    await this.lookedAt();
    const found = await this.found(this.mainFrame, "", scope ?? null, { left: FRAMES_MAX, local: new Map() });
    if (found) return { index: this.cleanIndex(indexOf(found.controls, found.total, this.refs)), unread: found.unread, ...(found.closed ? { closed: found.closed } : {}) };
    // No world of KOS's own on this tab (a KOS for Chrome from before there was one): the tree it was read from before.
    const { nodes, unread } = await this.nodes(scope);
    const { controls, total } = controlsOf(nodes);
    return { index: this.cleanIndex(indexOf(controls, total, this.refs)), unread };
  }

  /** The whole page as an outline, each element with its ref. */
  async tree(scope?: string): Promise<{ text: string; cut: boolean; refs: RefNames; unread: string[] }> {
    this.freshDocument();
    if (scope) this.refsOnly(`looking within ${scope}`);
    await this.lookedAt();
    const { nodes, unread } = await this.nodes(scope);
    const tree = treeOf(nodes, this.refs);
    return { ...tree, text: this.clean(tree.text), refs: this.cleanRefs(tree.refs), unread };
  }

  /** The page's words, or the words of what a selector names, with the links among them. */
  async read(selector?: string): Promise<string> {
    if (selector) this.refsOnly(`reading ${selector}`);
    const got = await this.probe<{ text: string; links: { text: string; href: string }[]; matched: number } | null>(
      `(${inpage.readPage.toString()})(${JSON.stringify(selector ?? null)})`,
    );
    if (!got) throw new Error(selector ? `nothing on the page matches ${selector}` : "the page has nothing to read");
    const text = got.text.length > READ_MAX ? `${got.text.slice(0, READ_MAX)}\n(cut at ${READ_MAX} characters; a selector reads one part)` : got.text;
    const links = got.links.length ? `\n\nLinks:\n${got.links.map((l) => `- ${l.text}: ${l.href}`).join("\n")}` : "";
    const many = selector && got.matched > 1 ? `(${got.matched} elements match ${selector})\n` : "";
    return this.clean(`${many}${text || "(no text)"}${links}`);
  }

  /** A script run in the page, top-level await allowed; its answer as text. */
  async evaluate(code: string): Promise<string> {
    // A script could read a secret straight out of its field.
    if (this.holding()) throw new Error(`browser.eval is refused: ${TAINTED}`);
    // On a site a secret may be filled on, a script could read a copy the site keeps, or wait for the next fill. The frames of the
    // tab's own process are the ones a script in the page reaches; one of another process it cannot, and the document it ran in takes no fill.
    const before = await this.document();
    const refuse = (origin: string, why: string): never => {
      throw new Error(`browser.eval is refused on ${origin}: ${why}, so no script of KOS's runs in its pages. Looking, reading, acting with steps and browser.handoff still work here.`);
    };
    for (const { origin } of before.frames) {
      const why = /^https?:/i.test(origin) ? this.evalBlocked(origin) : undefined;
      if (why) refuse(origin, why);
    }
    // Each frame's own context says its origin: one about:blank, a popup's among them, has its opener's, though its frame says none.
    const contexts = await this.mainWorlds();
    const main = contexts.get(before.frame);
    if (!main) throw new Error("browser.eval found no page to run in (it may be loading); look at the page again");
    // Asked again of every frame, with nothing waited on before the document is marked: a site listed meanwhile runs none, or knows it did.
    for (const { id, origin } of before.frames) {
      const own = contexts.get(id)?.origin ?? origin;
      const why = this.evalBlocked(own) ?? this.evalBlocked(origin);
      if (why) refuse(own, why);
    }
    this.scripted.mark(before.loader, main.origin);
    // Run in the context checked, which no later page can host; and only while it is still on the origin checked.
    const guard = /^https?:/i.test(main.origin) ? `if (self.origin !== ${JSON.stringify(main.origin)}) throw new Error("the page moved to another site before the script ran");\n` : "";
    const run = (body: string): Promise<Record<string, unknown>> =>
      this.send(
        "Runtime.evaluate",
        { expression: guard + body, uniqueContextId: main.uniqueId, replMode: true, awaitPromise: true, returnByValue: true, userGesture: true, timeout: EVAL_MS, objectGroup: GROUP },
        EVAL_MS + 2_000,
      );
    // A script written as a function's body (its answer a top-level `return`) does not compile as a console line, so nothing of it ran: it runs as that body.
    const first = await run(code);
    const answer = illegalReturn(first["exceptionDetails"]) ? await run(`(async () => {\n${code}\n})()`) : first;
    const after = await this.document();
    if (after.loader !== before.loader) {
      // The script may have run on the next document too, or reached it: that one takes no fill either, and what came back is not said.
      this.scripted.mark(after.loader, after.frames[0]?.origin ?? "");
      throw new Error("the page loaded another document while the script ran, so its answer is withheld; look at the page again");
    }
    if (answer["exceptionDetails"]) throw new Error(`the script threw: ${this.thrown(answer["exceptionDetails"])}`);
    const result = answer["result"] as { type?: string; value?: unknown; description?: string } | undefined;
    if (!result || result.type === "undefined") return "undefined";
    // Cleaned whole, then cut: a value cut in half would not be found.
    const out = this.clean(typeof result.value === "string" ? result.value : result.value !== undefined ? JSON.stringify(result.value, null, 2) : (result.description ?? ""));
    return out.length > READ_MAX ? `${out.slice(0, READ_MAX)}\n(cut at ${READ_MAX} characters)` : out;
  }

  // Acting.

  /** What the element a step aims at is, for a grant's allow-list, read in KOS's isolated world of its frame; throws as a step would for a target that is not there. */
  async targetFacts(target: string): Promise<TargetFacts> {
    const spot = await this.element(target);
    const { frame } = await this.spotOf(spot);
    return this.callIn<TargetFacts>(frame, spot.node, function (this: Element) {
      const el = this as HTMLElement & { form?: HTMLFormElement | null; labels?: NodeListOf<HTMLLabelElement> | null; value?: string };
      const line = (v: string | null | undefined): string => (v ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
      const absolute = (v: string | null): string => {
        if (v === null) return "";
        try {
          return new URL(v, document.baseURI).href;
        } catch {
          return "";
        }
      };
      // The element itself is the link, or it is not one: a button inside a link is the button.
      const link = el.matches("a[href], area[href]") ? el : null;
      // A link to this very document (empty, a fragment, javascript:) does what its script does.
      const inPage = (href: string): boolean => {
        const h = href.trim();
        if (!h || h.startsWith("#") || /^javascript:/i.test(h)) return true;
        const to = absolute(h);
        return to !== "" && to.split("#")[0] === location.href.split("#")[0] && to.includes("#");
      };
      // How many fields a form sends that someone types or picks: its hidden inputs and buttons aside.
      const fieldsOf = (f: HTMLFormElement): number =>
        Array.from(f.elements).filter((e) => e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement || (e instanceof HTMLInputElement && !["hidden", "submit", "button", "image", "reset"].includes(e.type))).length;
      // A filter form: its controls are ticks, choices, ranges and a submit, and its own words say it filters or sorts.
      const filterForm = (f: HTMLFormElement): boolean => {
        const controls = Array.from(f.elements).filter((e) => !(e instanceof HTMLInputElement && e.type === "hidden") && !(e instanceof HTMLFieldSetElement));
        const choices = controls.length > 0 && controls.every((e) => e instanceof HTMLSelectElement || (e instanceof HTMLInputElement && ["checkbox", "radio", "range", "submit", "image"].includes(e.type)) || (e instanceof HTMLButtonElement && e.type !== "reset"));
        const words = [f.id, f.getAttribute("class"), f.getAttribute("name"), f.getAttribute("aria-label"), f.getAttribute("action")].join(" ");
        return choices && /filter|sort|refine|facet/i.test(words);
      };
      // Its form as the browser submits it: el.form follows form=, and a submitter's own formmethod and formaction win.
      const form = (el.form !== undefined ? el.form : el.closest("form")) ?? null;
      const label = el.getAttribute("aria-label") || (el.labels && el.labels[0] ? el.labels[0].textContent : "") || el.getAttribute("placeholder") || el.getAttribute("title") || el.textContent || (typeof el.value === "string" ? el.value : "");
      const search = 'input[type=search i], [role=searchbox], input[name=q], input[name=s], input[name=query], input[name=keyword], input[name=keywords], input[name=search], input[name=term]';
      // What submits: the element if it is a submit button, else (Enter in a field) the form's default button, its first submit button, form= ones outside it included.
      const submits = (e: Element): boolean => (e.tagName === "BUTTON" && ((e.getAttribute("type") ?? "submit").toLowerCase() === "submit")) || (e.tagName === "INPUT" && ["submit", "image"].includes((e.getAttribute("type") ?? "").toLowerCase()));
      const submitter = submits(el) ? el : form ? (Array.from(form.elements).find(submits) ?? null) : null;
      // Only a method the page wrote: a form with none may be a script's, sending whatever it likes.
      const method = (submitter?.getAttribute("formmethod") ?? form?.getAttribute("method") ?? "").toLowerCase();
      const action = submitter?.hasAttribute("formaction") ? absolute(submitter.getAttribute("formaction")) : absolute(form?.getAttribute("action") ?? "");
      return {
        tag: el.tagName.toLowerCase(),
        type: (el.getAttribute("type") ?? "").toLowerCase(),
        role: (el.getAttribute("role") ?? "").toLowerCase(),
        href: link ? absolute(link.getAttribute("href")) : "",
        name: line(label),
        field: line(`${el.getAttribute("name") ?? ""} ${el.id ?? ""}`),
        toggles: el.hasAttribute("aria-expanded") || el.tagName === "SUMMARY",
        ...(form ? { form: { method, action, search: form.querySelector(search) !== null || Array.from(form.elements).some((e) => e.matches(search)), filters: filterForm(form), fields: fieldsOf(form) } } : {}),
        ...(link ? { inPage: inPage(link.getAttribute("href") ?? "") } : {}),
        ...(el.hasAttribute("onclick") || el.hasAttribute("data-method") || el.hasAttribute("data-remote") || (link !== null && el.getAttribute("role") === "button") ? { scripted: true } : {}),
        frame: location.href,
        ...(el instanceof HTMLSelectElement ? { options: Array.from(el.options).map((o) => o.value) } : {}),
        ...(el.hasAttribute("autocomplete") ? { autocomplete: (el.getAttribute("autocomplete") ?? "").toLowerCase() } : {}),
      };
    });
  }

  /**
   * One step on the page; what was done, in words. Once `signal` aborts, the
   * step ends where it is: a wait is woken, a command still out is no longer
   * waited for, and no further one is sent. It throws Stopped. `next` is
   * the step to come in the same run, none at its end. `held` is what holds
   * the run to where it may act (its site, its grant, pages kept off), asked
   * again inside a step that acts more than once: why not to go on, if so.
   */
  async step(step: Step, signal?: AbortSignal, next?: Step, held?: () => Promise<string | undefined>): Promise<string> {
    this.stop = signal;
    try {
      return await this.perform(step, next && TYPING.some((k) => k in next) ? 0 : TYPED_MS, held);
    } finally {
      this.stop = undefined;
    }
  }

  /** `typed` is the least time given the page after typing or a key. */
  private async perform(step: Step, typed: number, held?: () => Promise<string | undefined>): Promise<string> {
    await this.waitForOwner();
    if ("open" in step) {
      const went = await this.goto(step.open);
      return `opened ${step.open}${went.stillLoading ? " (still loading)" : ""}`;
    }
    if ("go" in step) return (await this.go(step.go)) ? `went ${step.go}` : `there was nowhere to go ${step.go}`;
    if ("click" in step) {
      await this.acting(async () => this.click(await this.element(step.click), step.click));
      return `clicked ${step.click}`;
    }
    if ("dblclick" in step) {
      await this.acting(async () => this.click(await this.element(step.dblclick), step.dblclick, { button: "left", count: 2 }));
      return `double-clicked ${step.dblclick}`;
    }
    if ("rightclick" in step) {
      await this.acting(async () => this.click(await this.element(step.rightclick), step.rightclick, { button: "right", count: 1 }));
      return `right-clicked ${step.rightclick}`;
    }
    if ("drag" in step) {
      // A drag carries what it picks up, a secret's text among it.
      if (this.tainted()) throw new Error(`dragging is refused: ${TAINTED}`);
      const { from, to } = step.drag;
      await this.acting(() => this.drag(from, to));
      return `dragged ${endLabel(from)} to ${endLabel(to)}`;
    }
    if ("hover" in step) {
      const at = await this.point(await this.element(step.hover), step.hover);
      await this.mouse("mouseMoved", at);
      await this.pause(150);
      return `hovered over ${step.hover}`;
    }
    if ("fill" in step) {
      await this.acting(async () => this.write(await this.element(step.fill.target), step.fill.target, step.fill.text, true), typed);
      return `filled ${step.fill.target}`;
    }
    if ("type" in step) {
      await this.acting(async () => this.write(await this.element(step.type.target), step.type.target, step.type.text, false), typed);
      return `typed into ${step.type.target}`;
    }
    if ("press" in step) {
      const { key, times } = typeof step.press === "string" ? { key: step.press, times: 1 } : step.press;
      const press = parseKeys(key);
      if (await this.keyRefused(press)) throw new Error(`${key} is refused: ${TAINTED}`);
      if (times === 1) {
        await this.acting(() => this.key(press), typed);
        return `pressed ${key}`;
      }
      // One at a time, each to the document the step began on: a press that sends the tab elsewhere is the last, and what holds the run is asked before each.
      const loader = this.life.loader;
      const elsewhere = (): boolean => this.life.loader !== loader || this.loading;
      let pressed = 0;
      let why: string | undefined;
      await this.acting(async () => {
        for (; pressed < times; pressed++) {
          if (pressed > 0) {
            if (elsewhere() || (why = await held?.()) !== undefined) return;
            // Chrome can say a key was taken before it says what the page did with it: once the page has answered, that word is here.
            await this.send("Page.getFrameTree");
            if (elsewhere()) return;
          }
          await this.key(press);
        }
      }, typed);
      if (why !== undefined) throw new Error(`${key} was pressed ${pressed} of ${times} times and no more. ${why}`);
      return pressed < times ? `pressed ${key} ${pressed} of ${times} times: the page began to load another, so the rest were not pressed` : `pressed ${key} ${times} times`;
    }
    if ("set" in step) return setControl(this.hands(), await this.element(step.set.target), step.set.target, step.set.value);
    if ("select" in step) {
      const picked = await this.choose(await this.element(step.select.target), step.select.target, step.select.values);
      return `picked ${picked.join(", ")} in ${step.select.target}`;
    }
    if ("check" in step || "uncheck" in step) {
      const want = "check" in step;
      const target = "check" in step ? step.check : step.uncheck;
      return this.toggle(await this.element(target), target, want);
    }
    if ("scroll" in step) return this.scroll(step.scroll);
    if ("wait" in step) return this.wait(step.wait);
    if ("read" in step) return this.read(step.read.scope);
    this.answer = step.dialog;
    return `will ${step.dialog.accept ? "accept" : "dismiss"} the next dialog`;
  }

  // Secrets.

  /**
   * Where the element a ref names is: the page's origin, the origin of the
   * frame the element sits in, and the document the ref belongs to. Read
   * from the browser (its DOM tree and its frames), never from the page's
   * scripts. A ref from an earlier page, or an element in a frame of another
   * process, which KOS cannot reach, is refused.
   */
  async fieldSpot(ref: string): Promise<FieldSpot> {
    const spot = this.refNode(ref);
    const { main, frames, frame } = await this.spotOf(spot);
    const field = await this.callIn<FieldSpot["field"]>(frame, spot.node, inpage.fieldInfo);
    return { origin: frames.get(main)?.origin ?? "", frameOrigin: frames.get(frame)?.origin ?? "", doc: this.life.loader, field };
  }

  /**
   * A secret into the field a ref names, as approved: the ref from this
   * document's last look, the page and the field's frame on the origins in
   * `expect`, each frame around the field drawn and in view, and the field
   * one `expect.slot` may go into (inpage.fillable). The value is set on
   * that node itself, through the native setter and the events typing
   * raises, so it cannot land wherever the focus is; only a page that
   * refuses that gets real typing, and then only while the field has the
   * keyboard before and after, or it is refused as `focus`. It is checked
   * to hold the value without reading it back. A secret's field is marked,
   * so the page is tainted until its document changes (see TAINTED), and
   * the value is masked in what KOS reads and pictures of the tab from
   * then on. Nothing thrown holds the value.
   */
  async fillSecret(ref: string, value: string, expect: FillExpect): Promise<void> {
    const spot = this.refNode(ref);
    await this.settled();
    if (this.life.loader !== expect.doc) throw new SecretRefused("changed", "the page changed since you approved; look again and ask again");
    if (this.scripted.has(this.life.loader)) throw new SecretRefused("scripted", "a script of yours ran in this page (browser.eval) and could catch what is filled; open the page afresh, look again and ask again");
    const { main, frames, frame, sessions } = await this.spotOf(spot);
    // Every command of the fill goes to the sessions just read: a frame's session swapped for another meanwhile takes none of it.
    this.pinned = sessions;
    for (const via of sessions.keys()) if (via) for (const [id, f] of frames) if (f.via === via) this.partWorlds.delete(id);
    try {
      await this.fillIn(ref, spot, value, expect, main, frames, frame);
    } finally {
      this.pinned = undefined;
    }
  }

  /** The fill's checks and the value going in, once where the field is has been read. */
  private async fillIn(ref: string, spot: Spot, value: string, expect: FillExpect, main: string, frames: Map<string, TabFrame>, frame: string): Promise<void> {
    const { node, via } = spot;
    const origin = frames.get(main)?.origin ?? "";
    // A frame of another process is on the origin its own session says it committed, never the page's word for it.
    const frameOrigin = frames.get(frame)?.origin ?? "";
    if (origin !== expect.origin) throw new SecretRefused("origin", `the page is on ${origin || "no site"} now, not ${expect.origin}, which was approved`);
    if (frameOrigin !== expect.frameOrigin || !CHECKED_ORIGIN.test(frameOrigin)) throw new SecretRefused("origin", `${ref} is in a frame from ${frameOrigin || "no site"}, not ${expect.frameOrigin}, which was approved`);
    // A service worker from before its site was cleared may still run the page, and catch what it sends.
    const controlled = await this.callIn<boolean>(frame, node, inpage.workerControlled);
    for (const at of new Set([origin, frameOrigin])) {
      const why = await this.workerBar(at, this.life.at, controlled);
      if (why) throw new SecretRefused("worker", `${why}; open the page afresh, look again and ask again`);
    }
    // A field in a frame the page hides (a honeypot) is as hidden as a field that is: each frame's element, in the part its parent is in.
    for (let at = frame; at !== main; ) {
      const parent = frames.get(at)?.parent;
      const holder = parent === undefined ? undefined : frames.get(parent)?.via;
      const owner = holder === undefined ? undefined : (await this.sendVia(holder, "DOM.getFrameOwner", { frameId: at }))["backendNodeId"];
      if (!parent || holder === undefined || typeof owner !== "number") throw new SecretRefused("unreachable", `${ref} is in a frame KOS cannot reach`);
      await this.sendVia(holder, "DOM.scrollIntoViewIfNeeded", { backendNodeId: owner }).catch(() => undefined);
      if (!(await this.callIn<boolean>(parent, owner, inpage.frameShown))) throw new SecretRefused("field", `${ref} is in a frame that is hidden or out of view`);
      at = parent;
    }
    await this.sendVia(via, "DOM.scrollIntoViewIfNeeded", { backendNodeId: node }).catch(() => undefined);
    const secret = isSecretSlot(expect.slot);
    const why = await this.callIn<string>(frame, node, inpage.fillable, [{ value: expect.slot }, { value: secret }, { value: frameOrigin }]);
    if (why) throw new SecretRefused("field", `${ref}: ${why}`);
    const digits = isDigitSlot(expect.slot);
    const args: CallArg[] = [{ value }, { value: digits }, { value: frameOrigin }];
    // Marked before it goes in: a field that took part of it holds a secret too, and so may the page.
    if (secret) {
      await this.callIn(frame, node, inpage.taint);
      const taint = this.secrets.taint?.loader === this.life.loader ? this.secrets.taint : (this.secrets.taint = { loader: this.life.loader, nodes: new Map() });
      taint.nodes.set(keyOf(spot), frame);
      this.secrets.urls.add(urlKey(this.url));
      for (const values of [this.secrets.filled, this.kin()?.values]) if (values) keepFilled(values, { text: value, digits, origins: [...new Set([origin, frameOrigin])] });
    }
    // From here the value is on its way in: whatever goes wrong, some or all of it may be in the field.
    const placing = async (work: () => Promise<void>): Promise<void> => {
      try {
        await work();
      } catch (err) {
        throw err instanceof SecretRefused ? new SecretRefused(err.code, err.message, true) : err;
      }
    };
    // A browser that puts it in itself checks all this again on its side, and the field's holding it.
    const put = this.putSecret;
    if (put) return placing(() => this.acting(() => put({ node, frame, doc: this.life.loader, origin, frameOrigin, slot: expect.slot, value }), TYPED_MS));
    await placing(() => this.typeSecret(ref, frame, spot, value, args));
  }

  /** The value into the field: set on the node, or typed while it has the keyboard; refused, never read back, when it does not hold it. */
  private async typeSecret(ref: string, frame: string, { node, via }: Spot, value: string, args: CallArg[]): Promise<void> {
    let held = false;
    await this.acting(async () => {
      held = await this.callIn<boolean>(frame, node, inpage.putValue, args);
      if (held) return;
      // The page wants keys: typed only while the field has the keyboard, checked on both sides of the typing. Keys go to the tab, which sends them where the keyboard is.
      await this.sendVia(via, "DOM.focus", { backendNodeId: node });
      await this.callIn(frame, node, inpage.selectAll);
      if (!(await this.callIn<boolean>(frame, node, inpage.hasKeyboard))) throw new SecretRefused("focus", `${ref} would not keep the keyboard (the page moved it elsewhere); nothing was typed`);
      await this.send("Input.insertText", { text: value }, INPUT_MS);
      if (!(await this.callIn<boolean>(frame, node, inpage.hasKeyboard))) throw new SecretRefused("focus", `the keyboard moved off ${ref} while it was typed into; look at the page before anything else`);
      held = await this.callIn<boolean>(frame, node, inpage.holds, args);
    }, TYPED_MS);
    if (!held) throw new SecretRefused("field", `${ref} did not take it as given (it may format or limit what goes in); look to see what it holds`);
  }

  /**
   * A picture of a page that may show a secret (one filled in this tab or
   * its kin on a frame's origin, or a saved one for its site), or of a page
   * holding one: `shoot` takes it, as a PNG when it is to be painted over,
   * and every text box and every place the page echoes such a value is
   * painted out of it here, the page itself never changed (boxes.ts). A page
   * with none is pictured as it is. Answers a JPEG at `quality`; throws when it cannot
   * mask, so no picture is taken rather than one that shows a secret.
   */
  masked(shoot: (format: "png" | "jpeg") => Promise<PageShot | undefined>, quality: number): Promise<string | undefined> {
    // One at a time: the page is measured on both sides of its picture.
    const next = this.pictures.then(() => this.maskedNow(shoot, quality));
    this.pictures = next.catch(() => undefined);
    return next;
  }

  private async maskedNow(shoot: (format: "png" | "jpeg") => Promise<PageShot | undefined>, quality: number): Promise<string | undefined> {
    const held = this.holdsSecret();
    // Only what a frame may be shown, by its own origin: no frame is sent another's values to find.
    const measure = (): Promise<SecretBoxes | undefined> =>
      boxesOf(this.reach(), (frame, via) => this.world(frame, via), held, (origin) => echoPatterns(this.pageValues([origin]), 1));
    const first = await measure();
    if (!first) return (await shoot("jpeg"))?.data;
    const { shot, boxes } = await steadyShot(measure, () => shoot("png"), first);
    if (!shot) return undefined;
    if (!boxes) return paintedJpeg(shot.data, () => [], quality);
    // The picture is clipped to the size it says from the viewport's corner: a page zoomed in, or of no size known, is not placed on it.
    if (boxes.view.scale !== 1 || !shot.width || !shot.height) throw new Error("the page could not be masked, so it is not pictured");
    return paintedJpeg(shot.data, (image) => pixelBoxes(boxes, image, shot), quality);
  }

  /** The secrets filled into this document, if any: a new document has none. */
  private tainted(): Taint | undefined {
    // A Page not yet ready does not know its document: what the tab held is held until it does.
    if (this.secrets.taint && this.life.loader && this.secrets.taint.loader !== this.life.loader) this.secrets.taint = undefined;
    if (this.secrets.taint) return this.secrets.taint;
    // A document a secret was in, come back to, or one the browser says was filled before this Page: which fields hold it is not known, so the whole page is held to.
    const elsewhere = this.heldElsewhere();
    const before = elsewhere !== undefined && ((elsewhere.loader !== "" && elsewhere.loader === this.life.loader) || elsewhere.urls.includes(urlKey(this.url)));
    return before || this.secrets.urls.has(urlKey(this.url)) ? { loader: this.life.loader, nodes: new Map() } : undefined;
  }

  /** Whether a field may hold a secret KOS filled: one it filled, or any on a page a secret was in come back to, where which is not known. */
  private heldField(spot: Spot): boolean {
    const taint = this.tainted();
    return taint !== undefined && (taint.nodes.size === 0 || taint.nodes.has(keyOf(spot)));
  }

  /** Whether this tab holds a secret KOS filled in its page now. */
  holdsSecret(): boolean {
    return this.tainted() !== undefined;
  }

  /** Whether a secret KOS filled is in this page now, where a script could reach it. */
  private holding(): boolean {
    return this.holdsSecret() || this.kin()?.holding() === true;
  }

  /** Every value filled in this tab or any it shares its secrets with, and every saved one: what is cleaned out of what KOS reads back, in the host. */
  private values(): FilledValue[] {
    return merged(this.secrets.filled, this.kin()?.values ?? [], this.saved());
  }

  /** The values a page on these origins may be sent to mask: those filled in this tab or its kin on one of them, and the saved ones for its site. */
  private pageValues(origins: readonly string[]): FilledValue[] {
    const here = (v: FilledValue): boolean => v.origins === undefined || v.origins.some((o) => origins.includes(o));
    return merged(this.secrets.filled.filter(here), (this.kin()?.values ?? []).filter(here), this.savedFor(origins));
  }

  /** The main frame's document as one answer of the browser has it: its frame, its loader, and every frame with its origin. */
  private async document(): Promise<{ frame: string; loader: string; frames: { id: string; origin: string }[] }> {
    type FrameTree = { frame?: { id?: string; loaderId?: string; securityOrigin?: string }; childFrames?: FrameTree[] };
    const tree = (await this.send("Page.getFrameTree"))["frameTree"] as FrameTree | undefined;
    const frames: { id: string; origin: string }[] = [];
    const walk = (t: FrameTree | undefined): void => {
      if (!t) return;
      frames.push({ id: t.frame?.id ?? "", origin: t.frame?.securityOrigin ?? "" });
      for (const child of t.childFrames ?? []) walk(child);
    };
    walk(tree);
    return { frame: tree?.frame?.id ?? "", loader: tree?.frame?.loaderId ?? "", frames };
  }

  /** Each frame's main-world context, as the browser reports them when asked: Runtime is on only for as long as it takes to hear them. */
  private async mainWorlds(): Promise<Map<string, { id: number; uniqueId: string; origin: string }>> {
    this.contexts.clear();
    try {
      // The contexts there now are reported before the answer.
      await this.send("Runtime.enable");
    } finally {
      await this.send("Runtime.disable").catch(() => undefined);
    }
    return new Map(this.contexts);
  }

  /** What a script in the page threw, which the page wrote, cleaned as its words are. */
  private thrown(details: unknown): string {
    return this.clean(exceptionText(details));
  }

  /** Text read from the page with every secret filled into it said as hidden, where the page echoes one. */
  private clean(text: string): string {
    const values = this.values();
    return values.length ? unechoed(text, values) : text;
  }

  /** The names a look lists, with what was filled into the page kept out, as its lines are. */
  private cleanRefs(refs: RefNames): RefNames {
    if (!this.values().length) return refs;
    return Object.fromEntries(Object.entries(refs).map(([ref, named]) => [ref, { ...named, name: this.clean(named.name) }]));
  }

  private cleanIndex(index: PageIndex): PageIndex {
    return this.values().length ? { ...index, lines: index.lines.map((line) => this.clean(line)), refs: this.cleanRefs(index.refs) } : index;
  }

  /** While the page holds a secret, only a ref names what to act on or read: a selector or a text could find the secret by guessing at it. */
  private refsOnly(what: string): void {
    if (this.tainted()) throw new Error(`${what} is refused: ${TAINTED}`);
  }

  /**
   * Whether a key would carry a secret out of its field or change it in
   * place: a copy, a cut, a select-all or a paste key (keys.copyKey), any
   * editing command, a key that types a character, or a delete, aimed at a
   * field holding one (the one with the keyboard in a frame KOS filled). A
   * page that echoes its field would then show a value cleaning no longer
   * finds. Enter, which sends the form, is no edit. On a page a secret was in
   * come back to, no field is known, so a copy key anywhere, while typing is
   * left as typing a step is.
   */
  private async keyRefused(press: KeyPress): Promise<boolean> {
    const taint = this.tainted();
    const carries = copyKey(press.key, press.code, press.keyCode, press.modifiers, press.commands) || (press.commands?.length ?? 0) > 0;
    const edits = (press.text !== undefined && press.key !== "Enter") || press.key === "Backspace" || press.key === "Delete";
    if (!taint || !(carries || edits)) return false;
    if (taint.nodes.size === 0) return carries;
    const focused = await this.keyboardAt();
    // Where the keyboard is cannot be told: a copy is refused, as it could carry the secret; a key that types is let be.
    if (focused === "unknown") return carries;
    return focused !== undefined && taint.nodes.has(keyOf(focused));
  }

  /**
   * The element a key goes to, followed down from the main frame: the
   * focused element in each frame, into the frame it is, if it is one,
   * through the session of a frame of another process. A frame keeps its
   * own focused element after the keyboard leaves it, so only the chain
   * from the top says where a key lands. Unknown where a frame on the way
   * has no world of KOS's own, or no session reaches it.
   */
  private async keyboardAt(): Promise<Spot | undefined | "unknown"> {
    const local = new Map<string, Promise<Set<string>>>();
    let [frame, via] = [this.mainFrame, ""];
    for (let depth = 0; depth <= FRAMES_MAX; depth++) {
      const context = await this.world(frame, via);
      if (context === undefined) return "unknown";
      const got = await this.sendVia(via, "Runtime.evaluate", { expression: `(${inpage.focusedHere.toString()})()`, contextId: context, objectGroup: GROUP });
      const objectId = (got["result"] as { objectId?: string } | undefined)?.objectId;
      if (!objectId) return undefined;
      const node = (await this.sendVia(via, "DOM.describeNode", { objectId }))["node"] as { backendNodeId?: number; frameId?: string } | undefined;
      if (node?.backendNodeId === undefined) return "unknown";
      if (!node.frameId) return { node: node.backendNodeId, via };
      frame = node.frameId;
      // A frame not in this part's own tree is in a process of its own, followed through its session.
      if (!(await this.localFrames(via, local)).has(frame)) {
        if (!this.session.frame?.(frame)) return "unknown";
        via = frame;
      }
    }
    return "unknown";
  }

  /** The element a ref from this document's last look names. */
  private refNode(ref: string): Spot {
    this.freshDocument();
    const id = /^@?(e\d+)$/.exec(ref)?.[1];
    const spot = id ? this.refs.nodeOf(id) : undefined;
    if (spot === undefined) throw new SecretRefused("ref", `${ref} is not a ref from the last look at this page; look again for the field's ref`);
    return spot;
  }

  /**
   * Where an element is, by the browser's own trees: the frames of its part
   * and of each part above it to the tab's (their frame trees), and the
   * element's frame (its part's DOM). A part a look did not place, or whose
   * session answers for another frame, is refused. The sessions read are
   * the ones a fill keeps to.
   */
  private async spotOf(spot: Spot): Promise<{ main: string; frames: Map<string, TabFrame>; frame: string; sessions: Map<string, Session> }> {
    const unreachable = (): SecretRefused => new SecretRefused("unreachable", "the field is in a frame KOS cannot reach; look again, or hand the tab to the owner with browser.handoff");
    const chain: string[] = [];
    for (let at: string | undefined = spot.via; at !== undefined && !chain.includes(at); at = at ? this.holders.get(at) : undefined) chain.push(at);
    if (chain.at(-1) !== "") throw unreachable();
    const frames = new Map<string, TabFrame>();
    const sessions = new Map<string, Session>();
    let [main, own] = ["", new Map<string, TabFrame>()];
    for (const via of chain) {
      const part = via ? this.session.frame?.(via) : this.session;
      if (!part) throw unreachable();
      sessions.set(via, part);
      const got = await ownFrames((method, params) => this.sendTo(part, method, params, AX_MS), via);
      if (via && got.root !== via) throw unreachable();
      if (!via) main = got.root;
      if (via === spot.via) own = got.own;
      for (const [id, f] of got.own) if (!frames.has(id)) frames.set(id, f);
    }
    const part = sessions.get(spot.via)!;
    const { frameOf } = await partDom((method, params) => this.sendTo(part, method, params, AX_MS), spot.via || main, own);
    const frame = frameOf.get(spot.node);
    if (frame === undefined) throw unreachable();
    for (const [id, f] of frames) this.vias.set(id, f.via);
    return { main, frames, frame, sessions };
  }

  /** The tab as frames.ts reads it: its own session, and each frame of another process through the session attached for it. */
  private reach(): Reach {
    const listed = this.session.frames?.bind(this.session);
    return {
      send: (method, params) => this.send(method, params, AX_MS),
      frame: (id) => {
        const part = this.session.frame?.(id);
        if (!part) return undefined;
        return (method, params) => {
          this.touched.add(id);
          return this.sendTo(part, method, params, AX_MS);
        };
      },
      ...(listed ? { frames: listed } : {}),
    };
  }

  /** A command to one session of the tab, no longer waited for once the owner presses Stop. */
  private sendTo(part: Session, method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>> {
    if (this.stop?.aborted) return Promise.reject(new Stopped());
    return this.guard(part.send(method, params, timeoutMs), this.stop, part);
  }

  /** A command to the session of a part of the tab: the tab's own for "", else that of the frame of another process (frames.ts); during a fill, the one it read. */
  private sendVia(via: string, method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>> {
    const pinned = this.pinned?.get(via);
    if (!via && !pinned) return this.send(method, params, timeoutMs);
    const part = pinned ?? this.session.frame?.(via);
    if (!part) return Promise.reject(new SecretRefused("unreachable", "a frame of the page in another process is gone, or no session reaches it; look again"));
    if (via) this.touched.add(via);
    return this.sendTo(part, method, params, timeoutMs);
  }

  /** A page-side function run on an element in its frame's world of KOS's own, its answer by value. */
  private async callIn<T>(frame: string, node: number, fn: (this: Element, ...args: never[]) => unknown, args: CallArg[] = []): Promise<T> {
    const via = this.vias.get(frame) ?? "";
    const context = await this.world(frame, via);
    if (context === undefined) throw new SecretRefused("unreachable", "KOS cannot look into the frame the field is in");
    const resolved = await this.sendVia(via, "DOM.resolveNode", { backendNodeId: node, executionContextId: context, objectGroup: GROUP });
    const objectId = (resolved["object"] as { objectId?: string } | undefined)?.objectId;
    if (!objectId) throw new SecretRefused("changed", "the field is gone from the page (it changed); take a fresh look");
    const answer = await this.sendVia(via, "Runtime.callFunctionOn", { objectId, functionDeclaration: fn.toString(), arguments: args, returnByValue: true, awaitPromise: true }, EVAL_MS);
    // Not the page's words: a script's error could name what it was given.
    if (answer["exceptionDetails"]) throw new SecretRefused("field", "the field could not be checked");
    return (answer["result"] as { value?: T } | undefined)?.value as T;
  }

  /** Objects made for the last call let go of, so a long session does not hold the page's memory. */
  async release(): Promise<void> {
    this.objects.ids.clear();
    this.partWorlds.clear();
    const parts = [this.session, ...[...this.touched].flatMap((via) => this.session.frame?.(via) ?? [])];
    this.touched.clear();
    await Promise.all(parts.map((part) => part.send("Runtime.releaseObjectGroup", { objectGroup: GROUP }).catch(() => undefined)));
  }

  /** An action, then the page given time to answer it; `floor` is the least of that. */
  private async acting(action: () => Promise<void>, floor = 0): Promise<void> {
    const [before, since] = [this.life.loader, this.now()];
    await action();
    await this.settle(before, since, false, floor);
  }

  /**
   * Until the page has answered what was just done to it: a navigation the
   * action started has reached DOMContentLoaded, then the document has gone
   * still, no request it waits on is open, no socket message has just come
   * and the page has had a moment to draw what a request the action started
   * brought, or the most worth waiting has gone: longer while a request the
   * action started is still coming, and long enough after one ends to draw
   * it. A step that ends with one still open, or with a navigation not yet
   * arrived, is said to have (`stepEnded`). `before` is
   * the document the action was done on, and `since` when; `navigated` says
   * a navigation was already waited for; `floor` is the least time given.
   */
  private async settle(before: string, since: number, navigated = false, floor = 0): Promise<void> {
    await this.settling(before, since, navigated, floor);
    await this.stepEnded(before, since);
  }

  /**
   * What a step that has ended says of a page not done with it, and keeps
   * for the next. A navigation begun and not yet arrived, or a response the
   * step set off that has begun and not ended (and is not to an address
   * this document leaves unread): the page may still be loading, and says
   * so. With such a response open, when the page was last seen is kept
   * until it is looked at again, so every ref aimed at after the page has
   * changed is sent back for a fresh look (`element`).
   */
  private async stepEnded(before: string, since: number): Promise<void> {
    const arriving = this.loading && this.life.loader === before && this.loadStarted >= since;
    this.learnUnread();
    const begun = this.begunOpen(since);
    if ((arriving || begun.length) && !this.heard.some((n) => n.text === STILL_LOADING)) this.note(STILL_LOADING);
    const held = this.late?.loader === this.life.loader ? this.late : undefined;
    // One of the responses an earlier step left coming has ended since, or brought more: what the page was seen as before it stands, whatever this step did.
    const landed = held !== undefined && (held.landed || [...held.open].some((id) => this.broughtSince(id, held.at)));
    const open = new Set([...(held?.open ?? []), ...begun].filter((id) => this.inflight.has(id)));
    if (!held && open.size === 0) {
      this.late = undefined;
      return;
    }
    // Dated before the page's clock is asked: what comes while it answers counts as come since.
    const at = this.now();
    this.late = landed ? { ...held, open, landed } : { loader: this.life.loader, seen: await this.pageClock(), at, open, landed };
  }

  /** Whether a response left coming has ended, or more of it has been heard, since `at`: in the same millisecond counts, since a piece heard then may have come after. */
  private broughtSince(id: string, at: number): boolean {
    const heard = this.inflight.get(id)?.heard;
    return heard === undefined || heard >= at;
  }

  /** The requests the action `since` set off whose response has begun and not ended, of addresses this document has not been seen to leave unread. */
  private begunOpen(since: number): string[] {
    const t = this.now();
    return [...this.inflight].flatMap(([id, { at, pattern, heard }]) => (at >= since && heard !== undefined && t - at < STALE_REQUEST_MS && !this.unread.has(pattern) && !this.polled(pattern, since, t) ? [id] : []));
  }

  /**
   * Addresses the page sends to and does not read the answer of, so one more
   * such says nothing of loading: an address with several responses begun
   * and left open at once, or with one a later answer finished ahead of
   * that is still open STALE_REQUEST_MS after it began, no more of it heard
   * since it was passed (the silence itself may be shorter). A
   * body that is only slow ends or goes on coming, and is not this: of two
   * calls at once to one endpoint, the slower is read like the other.
   */
  private learnUnread(): void {
    const t = this.now();
    const open = new Map<string, number>();
    for (const { at, pattern, heard } of this.inflight.values()) if (heard !== undefined && at >= this.documentAt) open.set(pattern, (open.get(pattern) ?? 0) + 1);
    for (const [pattern, count] of open) if (count >= UNREAD_OPEN) this.leftUnread(pattern);
    for (const [id, since] of this.overtaken) {
      const request = this.inflight.get(id);
      if (!request || (request.heard ?? 0) > since) this.overtaken.delete(id);
      else if (t - request.at >= STALE_REQUEST_MS) {
        this.overtaken.delete(id);
        this.leftUnread(request.pattern);
      }
    }
  }

  private leftUnread(pattern: string): void {
    this.unread.add(pattern);
    if (this.unread.size > PATTERNS_MAX) this.unread.delete(this.unread.values().next().value!);
  }

  /** The main document's own clock, in KOS's world, as its changes are dated (inpage.domQuiet); nothing where it cannot be asked. */
  private async pageClock(): Promise<number | undefined> {
    const at = await this.probe<unknown>("performance.now()", PROBE_MS).catch((err: unknown) => {
      if (err instanceof Stopped) throw err;
      return undefined;
    });
    return typeof at === "number" ? at : undefined;
  }

  /**
   * A look at a page whose last step ended with a response still coming.
   * While one of those is still coming (and is not a stream: open under
   * STALE_REQUEST_MS), the look is the new moment the page was seen, and its
   * refs are held to it; with none, the look is of the page as it came to
   * rest, and nothing is held any more.
   */
  private async lookedAt(): Promise<void> {
    const late = this.late;
    if (!late) return;
    const t = this.now();
    const open = new Set([...late.open].filter((id) => t - (this.inflight.get(id)?.at ?? -Infinity) < STALE_REQUEST_MS));
    this.late = late.loader === this.life.loader && open.size > 0 ? { loader: late.loader, seen: await this.pageClock(), at: t, open, landed: false } : undefined;
  }

  /**
   * Whether the page has changed since it was last seen, when a step ended
   * with a response still coming and the page has not been looked at since:
   * what a ref named then may be another thing now. Asked by every ref aimed
   * at until the next look, not only the first.
   */
  private async changedSinceSeen(): Promise<boolean> {
    const late = this.late;
    if (!late) return false;
    if (late.loader !== this.life.loader) {
      this.late = undefined;
      return false;
    }
    if (late.seen === undefined) return false;
    const changed = await this.probe<unknown>(`(globalThis.kosChanged?.at ?? 0) > ${late.seen}`, PROBE_MS).catch((err: unknown) => {
      if (err instanceof Stopped) throw err;
      return false;
    });
    return changed === true;
  }

  private async settling(before: string, since: number, navigated: boolean, floor: number): Promise<void> {
    const moving = (): boolean => !navigated && (this.life.loader !== before || (this.loading && this.loadStarted >= since));
    let start = this.now();
    // An answer that lands as the busy wait runs out still has its time to be drawn, and its quiet after.
    const end = (): number => {
      const answered = this.answered(since);
      const busy = start + (this.requesting(since) === "started" ? SETTLE_BUSY_MS : SETTLE_MAX_MS);
      return Math.max(busy, Math.min(answered, start + SETTLE_BUSY_MS) + ANSWERED_MS + DOM_QUIET_MS);
    };
    // What is left of the time the page has to draw an answer it brought.
    const drawing = (): number => this.answered(since) + ANSWERED_MS - this.now();
    // Counted from the action at first; after a request or a socket message, from it.
    let grace = Math.max(DOM_QUIET_MS, floor);
    for (;;) {
      if (moving()) {
        navigated = true;
        await this.waitUntil(() => (this.life.loader !== before ? this.life.reached.has("DOMContentLoaded") : !this.loading), SETTLE_NAV_MS);
        start = this.now();
        grace = DOM_QUIET_MS;
      }
      const left = end() - this.now();
      if (left <= 0) {
        if (this.requesting(since) === "started" && !this.heard.some((n) => n.text === STILL_LOADING)) this.note(STILL_LOADING);
        return;
      }
      const socket = this.socketAt;
      const still = await this.domQuiet(grace, left);
      if (moving()) continue;
      if (!this.requesting(since)) {
        if (still && this.socketAt === socket && drawing() <= 0) return;
        if (this.socketAt !== socket) grace = ANSWER_MS;
        if (drawing() > 0) grace = drawing();
        continue;
      }
      // Woken by what the tab says; a response gone quiet says nothing, so the wait is no longer than that takes.
      await this.waitUntil(() => !this.requesting(since) || moving(), Math.max(0, Math.min(end() - this.now(), this.bodyQuietIn())));
      grace = Math.max(ANSWER_MS, drawing());
    }
  }

  /**
   * When a request the action `since` started last ended, as an answer the
   * page will draw: not a long one, and to an address the page had not
   * asked lately. One it had (a poll, a search asked again at each word) is
   * waited out as before, with no time added to draw it. One whose response
   * began and then went quiet, its body unread, answered when it was last
   * heard from. -Infinity if none.
   */
  private answered(since: number): number {
    const t = this.now();
    const unread = [...this.inflight.values()].flatMap(({ at, pattern, heard }) => (heard !== undefined && t - heard >= BODY_QUIET_MS ? [{ at, pattern, end: heard }] : []));
    let last = -Infinity;
    for (const { at, pattern, end } of [...this.ended, ...unread]) {
      if (at < since || end - at >= STALE_REQUEST_MS || end <= last) continue;
      if (!(this.asked.get(pattern) ?? []).some((a) => a.at < at && at - a.at < POLL_WINDOW_MS)) last = end;
    }
    return last;
  }

  /** A request the page's answer may wait on began, `sent` in seconds by the browser's clock when it says. */
  private requested(id: string, url: string, sent: unknown): void {
    const t = typeof sent === "number" && Number.isFinite(sent) ? this.clock.date(sent * 1000, this.now()) : this.now();
    const pattern = url.replace(/[?#].*$/, "");
    this.inflight.set(id, { at: t, pattern });
    const times = (this.asked.get(pattern) ?? []).filter((a) => t - a.at < POLL_WINDOW_MS);
    times.push({ at: t, idle: this.working === 0 });
    this.asked.delete(pattern);
    this.asked.set(pattern, times);
    if (this.asked.size > PATTERNS_MAX) this.asked.delete(this.asked.keys().next().value!);
  }

  /**
   * Whether a request the page's answer waits on is open: one the action
   * `since` started ("started"), one from just before it (true), or none.
   * Not one open so long that it is a long poll or a stream, nor one to an
   * address the page asks again and again (a poll): told apart by age and
   * repetition, not by whose site it is. Nor one whose response began and
   * of which nothing more has come for a moment: the page is not reading it.
   */
  private requesting(since: number): "started" | boolean {
    const t = this.now();
    let open: "started" | boolean = false;
    for (const [id, { at, pattern, heard }] of this.inflight) {
      if (t - at > 60_000) {
        this.inflight.delete(id);
        continue;
      }
      if (heard !== undefined && t - heard >= BODY_QUIET_MS) continue;
      if (t - at >= (at >= since ? STALE_REQUEST_MS : EARLIER_STALE_MS) || this.polled(pattern, since, t)) continue;
      if (at >= since) return "started";
      open = true;
    }
    return open;
  }

  /** How long until the first open response that has begun would count as gone quiet; Infinity with none begun. */
  private bodyQuietIn(): number {
    const t = this.now();
    let due = Infinity;
    for (const { heard } of this.inflight.values()) if (heard !== undefined && t - heard < BODY_QUIET_MS) due = Math.min(due, heard + BODY_QUIET_MS - t);
    return due;
  }

  /** Whether the page asks an address again and again: while KOS was not at work on it, and since the action. */
  private polled(pattern: string, since: number, t: number): boolean {
    const times = this.asked.get(pattern) ?? [];
    return times.filter((a) => t - a.at < POLL_WINDOW_MS && (a.idle || a.at >= since)).length >= POLL_REPEATS;
  }

  /** Until the main document has not changed for a moment and `grace` has gone, or `ms` has; true when it went still. */
  private async domQuiet(grace: number, ms: number): Promise<boolean> {
    const context = await this.world(this.mainFrame);
    if (context === undefined) {
      await this.pause(Math.min(grace, ms));
      return true;
    }
    const wait = Math.max(1, Math.round(ms));
    try {
      const got = await this.send(
        "Runtime.evaluate",
        { expression: `(${inpage.domQuiet.toString()})(${DOM_QUIET_MS}, ${grace}, ${wait})`, contextId: context, awaitPromise: true, returnByValue: true },
        wait + EVAL_MS,
      );
      return (got["result"] as { value?: unknown } | undefined)?.value === true;
    } catch (err) {
      if (err instanceof Stopped) throw err;
      // The document went (a navigation) or its world did: made again when next asked for.
      this.worlds.delete(this.mainFrame);
      await this.pause(Math.min(50, ms));
      return false;
    }
  }

  /**
   * A frame's world of KOS's own, made once for each document it holds.
   * Undefined where the browser will not make one (a KOS for Chrome from
   * before there was one), which is kept; any other failure, a Stop among
   * them, is not, so the next call asks again.
   */
  private world(frame: string, via = this.vias.get(frame) ?? ""): Promise<number | undefined> {
    const worlds = via ? this.partWorlds : this.worlds;
    let made = worlds.get(frame);
    if (!made) {
      made = this.sendVia(via, "Page.createIsolatedWorld", { frameId: frame, worldName: WORLD }).then(
        (r) => (typeof r["executionContextId"] === "number" ? r["executionContextId"] : undefined),
        (err: unknown) => {
          if ((err as { code?: unknown }).code === "method") return undefined;
          if (worlds.get(frame) === made) worlds.delete(frame);
          if (err instanceof Stopped) throw err;
          return undefined;
        },
      );
      worlds.set(frame, made);
    }
    return made;
  }

  private async click(node: Spot, label: string, how: { button: "left" | "right"; count: number } = { button: "left", count: 1 }): Promise<void> {
    const at = await this.reachable(node, label);
    const presses = Array.from({ length: how.count }, (_, i) => [
      this.mouseCall("mousePressed", at, { button: how.button, clickCount: i + 1 }),
      this.mouseCall("mouseReleased", at, { button: how.button, clickCount: i + 1 }),
    ]).flat();
    await this.all([this.mouseCall("mouseMoved", at), ...presses]);
  }

  /**
   * Press on one element, move to another and let go: a slider, a card into
   * a column, a file onto a drop zone. A page that uses the browser's own
   * drag and drop gets it from the drag Chrome would have started, which
   * synthetic pointer moves alone never start.
   */
  private async drag(from: DragEnd, to: DragEnd): Promise<void> {
    const a = await this.dragEnd(from, true);
    const b = await this.dragEnd(to, false);
    this.dragged = undefined;
    await this.send("Input.setInterceptDrags", { enabled: true }).catch(() => undefined);
    let held: { x: number; y: number } | undefined;
    try {
      await this.mouse("mouseMoved", a);
      held = a;
      await this.mouse("mousePressed", a, { button: "left", buttons: 1, clickCount: 1 });
      for (let i = 1; i <= DRAG_STEPS; i++) {
        const t = i / DRAG_STEPS;
        held = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        await this.mouse("mouseMoved", held, { button: "left", buttons: 1 });
        await this.pause(16);
      }
      if (this.dragged) {
        for (const type of ["dragEnter", "dragOver", "drop"]) await this.send("Input.dispatchDragEvent", { type, x: b.x, y: b.y, data: this.dragged, modifiers: 0 }, INPUT_MS);
      }
      await this.mouse("mouseReleased", b, { button: "left", clickCount: 1 });
      held = undefined;
    } finally {
      this.dragged = undefined;
      // Cut short between the press and the release (a Stop, a failure), the button is let go of where the pointer is, not left held on the page.
      if (held) {
        const letGo = this.mouseCall("mouseReleased", held, { button: "left", clickCount: 1 });
        await this.session.send(letGo.method, letGo.params, INPUT_MS).catch(() => undefined);
      }
      await this.session.send("Input.setInterceptDrags", { enabled: false }).catch(() => undefined);
    }
  }

  /**
   * Text into a field: in place of what is there, or after it. A field that
   * ignores typing is set directly. Not one a person could not type into:
   * a disabled or read-only field is refused before anything is typed (the
   * keys would go to whatever holds the keyboard), and one not drawn is not
   * set directly, which would change what the form sends while the picture
   * shows nothing; as `set` refuses them (controls.setControl). Why it is
   * off is asked in KOS's own world of the frame, where the page cannot
   * answer for it.
   */
  private async write(node: Spot, label: string, text: string, replace: boolean): Promise<void> {
    const field = (await this.nodeVia(node, inpage.editableOf)) ?? node;
    const taint = this.tainted();
    if (taint?.nodes.has(keyOf(field)) || taint?.nodes.has(keyOf(node))) throw new Error(`${replace ? "filling" : "typing into"} ${label} is refused: ${TAINTED}`);
    const off = await this.fieldOff(field);
    const refused = (): Error => new Error(`${label} is ${off}, so it cannot be ${replace ? "filled" : "typed into"}`);
    if (off === "disabled" || off === "read-only") throw refused();
    await this.sendVia(field.via, "DOM.focus", { backendNodeId: field.node }).catch(() => this.click(field, label));
    await this.call(field, replace ? inpage.selectAll : inpage.caretToEnd);
    if (text) await this.send("Input.insertText", { text }, INPUT_MS);
    else if (replace) await this.key(parseKeys("Backspace"));
    if (!replace) return;
    const now = await this.call<string | null>(field, inpage.valueOf);
    if (now === null || now === text) return;
    if (off) throw refused();
    const set = await this.call<string>(field, inpage.setValue, [{ value: text }]).catch((err: unknown) => {
      throw new Error(`${label} would not take the text: ${err instanceof Error ? err.message : String(err)}`);
    });
    // Never what it holds: the text may be a password, and an error goes to the model and the transcript.
    if (set !== text) throw new Error(`${label} would not take the text as typed (it may format or limit what goes in); look to see what it holds now`);
  }

  /**
   * Why a person could not type into a field, asked in KOS's own world of
   * its frame. The tab's own document is tried first, which most fields are
   * in and costs no reading of the page; a field of another frame says so
   * there, or does not resolve, and its frame is found the long way (spotOf).
   */
  private async fieldOff(field: Spot): Promise<ControlOff | undefined> {
    if (field.via === "" && this.mainFrame) {
      const here = await this.callIn<unknown>(this.mainFrame, field.node, inpage.fieldOff).then(
        (off) => ({ off }),
        (err: unknown) => {
          if (err instanceof Stopped) throw err;
          return undefined;
        },
      );
      if (here && here.off !== "elsewhere") return checkedOff(here.off);
    }
    return checkedOff(await this.callIn<unknown>((await this.spotOf(field)).frame, field.node, inpage.fieldOff));
  }

  private async choose(node: Spot, label: string, values: string[]): Promise<string[]> {
    const [before, since] = [this.life.loader, this.now()];
    const got = await this.call<{ picked?: string[]; error?: string; options?: string[] }>(node, inpage.selectOptions, [{ value: values }]);
    if (got.error === "not-select") throw new Error(`${label} is not a list box (<select>); click it, then click the option`);
    if (!got.picked?.length) throw new Error(`${label} has no option ${values.map((v) => JSON.stringify(v)).join(" or ")}; it has ${this.clean((got.options ?? []).join(", "))}`);
    await this.settle(before, since);
    return got.picked;
  }

  private async toggle(node: Spot, label: string, want: boolean): Promise<string> {
    const before = await this.call<boolean | null>(node, inpage.checkedOf);
    if (before === want) return `${label} was already ${want ? "checked" : "unchecked"}`;
    await this.acting(() => this.click(node, label));
    const after = await this.call<boolean | null>(node, inpage.checkedOf).catch(() => null);
    if (after !== null && after !== want) throw new Error(`clicking ${label} did not ${want ? "check" : "uncheck"} it`);
    return `${want ? "checked" : "unchecked"} ${label}`;
  }

  private async scroll(where: string): Promise<string> {
    if (where === "top" || where === "bottom") return scrollToEnd(this.hands(), where);
    if (where === "up" || where === "down") {
      const view = await this.viewport();
      await this.mouse("mouseWheel", { x: view.width / 2, y: view.height / 2 }, { deltaX: 0, deltaY: (where === "down" ? 1 : -1) * Math.round(view.height * 0.8) });
      await this.pause(250);
      return `scrolled ${where}`;
    }
    const { node, via } = await this.element(where);
    await this.sendVia(via, "DOM.scrollIntoViewIfNeeded", { backendNodeId: node });
    return `scrolled to ${where}`;
  }

  private async wait(what: Extract<Step, { wait: unknown }>["wait"]): Promise<string> {
    if (typeof what === "number") return waitForChange(this.hands(), what);
    if ("sleep" in what) {
      await this.pause(what.sleep);
      return `waited ${what.sleep}ms`;
    }
    const [kind, value] = "text" in what ? (["text", what.text] as const) : "selector" in what ? (["selector", what.selector] as const) : (["gone", what.gone] as const);
    this.refsOnly(`waiting for ${kind === "selector" ? value : "words"}`);
    const check = `(${inpage.present.toString()})(${JSON.stringify(kind)}, ${JSON.stringify(value)})`;
    const limit = what.ms ?? WAIT_FOR_MS;
    const began = this.now();
    const end = began + limit;
    while (this.now() < end) {
      // Each probe bounded by what is left, so a page slow to answer does not carry the wait past its grant.
      // A probe that timed out is asked again; one that failed otherwise (no world of KOS's, a selector that will not parse) is said, not waited out.
      const there = await this.probe<boolean>(check, Math.max(1, Math.min(PROBE_MS, end - this.now()))).catch((err: unknown) => {
        if (retryable(err)) {
          if (err instanceof Error && /context/i.test(err.message)) this.forgetWorld(this.mainFrame);
          return false;
        }
        throw err;
      });
      if (there) return `"${value}" ${kind === "gone" ? "went" : "appeared"} after ${seconds(this.now() - began)}`;
      await this.pause(200);
    }
    throw new Error(`waited ${limit / 1000}s and ${JSON.stringify(value)} ${kind === "gone" ? "is still there" : "never appeared"}`);
  }

  /**
   * What the steps kept in modules of their own (controls.ts, pagehands.ts)
   * do on the page: this page's own hands, lent for one step.
   */
  private hands(): PageHands {
    return {
      now: () => this.now(),
      loader: () => this.life.loader,
      own: async (spot, fn, args) => this.callIn((await this.spotOf(spot)).frame, spot.node, fn, args),
      held: (spot) => (this.heldField(spot) ? TAINTED : undefined),
      clean: (text) => this.clean(text),
      quiet: async (ms) => void (await this.domQuiet(ms, ms + SETTLE_MAX_MS)),
      key: (press, times) => this.key(press, times),
      acting: (action, floor) => this.acting(action, floor),
      pressAt: async (spot, label, x, y) => {
        const place = await this.clearAt(spot, label, await this.placeOn(spot, label, x, y));
        await this.all([this.mouseCall("mouseMoved", place), this.mouseCall("mousePressed", place, { button: "left", clickCount: 1 }), this.mouseCall("mouseReleased", place, { button: "left", clickCount: 1 })]);
      },
      wheel: async (deltaY) => {
        const view = await this.viewport();
        await this.mouse("mouseWheel", { x: view.width / 2, y: view.height / 2 }, { deltaX: 0, deltaY });
      },
      watch: async <T>(expression: string, timeoutMs: number): Promise<T | "blind" | undefined> =>
        this.probe<T>(expression, timeoutMs).catch((err: unknown) => {
          if (err instanceof Stopped) throw err;
          if (!retryable(err)) return "blind" as const;
          if (err instanceof Error && /context/i.test(err.message)) this.forgetWorld(this.mainFrame);
          return undefined;
        }),
      pause: (ms) => this.pause(ms),
      requesting: (since) => this.requesting(since) !== false,
      untilQuiet: async (since, ms) => void (await this.waitUntil(() => !this.requesting(since), ms)),
    };
  }

  // The parts.

  /** The element a target names: a ref from the last look, a text selector, or the first match of a CSS selector. */
  private async element(target: string): Promise<Spot> {
    const ref = /^@?(e\d+)$/.exec(target);
    if (ref) {
      const spot = this.refs.nodeOf(ref[1]!);
      if (spot === undefined) throw new Error(`there is no @${ref[1]} on this page; refs come from the last look, and a new page has new ones`);
      if (await this.changedSinceSeen()) throw new Error(`the page was still loading when it was last looked at and has changed since, so @${ref[1]} may not be what it was; look again and use the refs from that look`);
      return spot;
    }
    this.refsOnly(`aiming at ${target}`);
    const byText = textSelector(target);
    const expression = byText ? `(${inpage.byText.toString()})(${JSON.stringify(byText.base)}, ${JSON.stringify(byText.text)}, ${String(byText.exact)})` : `document.querySelector(${JSON.stringify(target)})`;
    const found = await this.inProbe(expression, { objectGroup: GROUP }, EVAL_MS);
    if (found["exceptionDetails"]) throw new Error(`${target} is not a selector I can use: ${this.thrown(found["exceptionDetails"])}. A target is a @ref from the last look, a CSS selector, or one by its words: text=Submit, button:has-text('Sub'), button:text-is('18')`);
    const objectId = (found["result"] as { objectId?: string } | undefined)?.objectId;
    if (!objectId) throw new Error(`nothing on the page matches ${target}`);
    return this.backendOf(objectId, "");
  }

  private async backendOf(objectId: string, via: string): Promise<Spot> {
    const described = await this.sendVia(via, "DOM.describeNode", { objectId });
    const node = (described["node"] as { backendNodeId?: number } | undefined)?.backendNodeId;
    if (node === undefined) throw new Error("the element has no node");
    return { node, via };
  }

  /** An element's handle in the page, resolved once a call. */
  private async objectOf(spot: Spot): Promise<string> {
    if (this.objects.loader !== this.life.loader) this.objects = { loader: this.life.loader, ids: new Map() };
    const known = this.objects.ids.get(keyOf(spot));
    if (known) return known;
    const resolved = await this.sendVia(spot.via, "DOM.resolveNode", { backendNodeId: spot.node, objectGroup: GROUP }).catch(() => undefined);
    const objectId = (resolved?.["object"] as { objectId?: string } | undefined)?.objectId;
    if (!objectId) throw new Error("that element is gone from the page (it changed); take a fresh look");
    this.objects.ids.set(keyOf(spot), objectId);
    return objectId;
  }

  /** A page-side function run on an element, its answer by value. */
  private async call<T>(spot: Spot, fn: (this: Element, ...args: never[]) => unknown, args: CallArg[] = []): Promise<T> {
    const objectId = await this.objectOf(spot);
    const answer = await this.sendVia(
      spot.via,
      "Runtime.callFunctionOn",
      { objectId, functionDeclaration: fn.toString(), arguments: args, returnByValue: true, awaitPromise: true },
      EVAL_MS,
    );
    if (answer["exceptionDetails"]) throw new Error(this.thrown(answer["exceptionDetails"]));
    return (answer["result"] as { value?: T } | undefined)?.value as T;
  }

  /** A page-side function run on an element that answers with another element, or with none. */
  private async nodeVia(spot: Spot, fn: (this: Element) => Element | null): Promise<Spot | undefined> {
    const objectId = await this.objectOf(spot);
    const answer = await this.sendVia(spot.via, "Runtime.callFunctionOn", { objectId, functionDeclaration: fn.toString(), objectGroup: GROUP }, EVAL_MS);
    const other = (answer["result"] as { objectId?: string } | undefined)?.objectId;
    return other ? this.backendOf(other, spot.via) : undefined;
  }

  /**
   * KOS's own world in the tab's main frame (its hands' world, the one KOS
   * for Chrome lets it make): where a selector, a text probe or a scope the
   * model wrote is evaluated, so the page's own scripts (a hooked
   * querySelector or String.prototype.includes) never see what the model
   * looks for. The page's DOM is shared; its JavaScript is not. Each world
   * gets a nonce, and every probe checks it before it runs, so a stale world
   * id that now names another world (a navigation to another process) runs
   * nothing there.
   */
  private async isolated(): Promise<{ context: number; nonce: string }> {
    if (!this.mainFrame) {
      const tree = (await this.send("Page.getFrameTree"))["frameTree"] as { frame?: { id?: string } } | undefined;
      this.mainFrame = tree?.frame?.id ?? "";
    }
    const context = this.mainFrame ? await this.world(this.mainFrame, "") : undefined;
    // Never the page's own world: a browser that will not make KOS one is not probed at all.
    if (context === undefined) throw new Error("KOS cannot look into the page with its own world here, so it does not look by a selector or for words; use refs from a look");
    if (this.probeNonce?.context !== context) {
      const nonce = globalThis.crypto.randomUUID();
      const set = await this.send("Runtime.evaluate", { expression: `"use strict"; Object.defineProperty(globalThis, ${JSON.stringify(NONCE_KEY)}, { value: ${JSON.stringify(nonce)}, configurable: true }), true`, contextId: context, returnByValue: true });
      if (set["exceptionDetails"]) throw new Error("KOS could not ready its own world in the page; try again");
      this.probeNonce = { context, nonce };
    }
    return this.probeNonce;
  }

  /** An expression run in KOS's world only when that world holds its nonce; once more in a fresh world if the old one went. */
  private async inProbe(expression: string, params: Record<string, unknown>, timeoutMs: number, again = true): Promise<Record<string, unknown>> {
    const { context, nonce } = await this.isolated();
    const checked = probeExpression(expression, nonce);
    const answer = await this.send("Runtime.evaluate", { ...params, expression: checked, contextId: context }, timeoutMs);
    if (again && JSON.stringify(answer["exceptionDetails"] ?? "").includes(STALE_WORLD)) {
      this.forgetWorld(this.mainFrame);
      return this.inProbe(expression, params, timeoutMs, false);
    }
    return answer;
  }

  /** An expression in KOS's world of the main frame, its answer by value: a probe the page's scripts never see. */
  private async probe<T>(expression: string, timeoutMs = EVAL_MS): Promise<T> {
    const answer = await this.inProbe(expression, { returnByValue: true, awaitPromise: true }, timeoutMs);
    if (answer["exceptionDetails"]) throw new Error(this.thrown(answer["exceptionDetails"]));
    return (answer["result"] as { value?: T } | undefined)?.value as T;
  }

  /** An expression in the page, its answer by value. */
  private async value<T>(expression: string, timeoutMs = EVAL_MS): Promise<T> {
    const answer = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, timeoutMs);
    if (answer["exceptionDetails"]) throw new Error(this.thrown(answer["exceptionDetails"]));
    return (answer["result"] as { value?: T } | undefined)?.value as T;
  }

  /** The middle of an element, scrolled into view, in the tab's viewport; for a control hidden behind its label, the label's. */
  private async point(spot: Spot, label: string, viaLabel = false): Promise<{ x: number; y: number }> {
    const [, quads] = await this.many(
      [
        { method: "DOM.scrollIntoViewIfNeeded", params: { backendNodeId: spot.node } },
        { method: "DOM.getContentQuads", params: { backendNodeId: spot.node } },
      ],
      false,
      spot.via,
    );
    const got = quads instanceof Error || !quads ? {} : quads;
    const quad = ((got["quads"] as number[][] | undefined) ?? []).find((q) => Math.abs((q[4]! - q[0]!) * (q[5]! - q[1]!)) > 1);
    if (quad) {
      const at = (await this.chainTo(spot.via)).at(-1) ?? { x: 0, y: 0 };
      return { x: at.x + (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4, y: at.y + (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4 };
    }
    if (!viaLabel) {
      const drawnBy = await this.nodeVia(spot, inpage.labelOf).catch(() => undefined);
      if (drawnBy !== undefined && drawnBy.node !== spot.node) return this.point(drawnBy, label, true);
    }
    throw new Error(`${label} is not visible on the page (hidden, or inside something closed); open what holds it first`);
  }

  /**
   * How a frame of another process is reached from the tab: each part from
   * the tab's down, the element of the next frame in it, and where that
   * frame's page starts in the tab's viewport. Empty for the tab's own part.
   */
  private async chainTo(via: string): Promise<{ via: string; owner: number; x: number; y: number }[]> {
    if (!via) return [];
    const holder = this.holders.get(via);
    if (holder === undefined) throw new Error("a frame of the page in another process is not placed yet; look again");
    const above = await this.chainTo(holder);
    const owner = (await this.sendVia(holder, "DOM.getFrameOwner", { frameId: via }))["backendNodeId"];
    const model = typeof owner === "number" ? await this.sendVia(holder, "DOM.getBoxModel", { backendNodeId: owner }) : {};
    const content = (model["model"] as { content?: number[] } | undefined)?.content;
    if (typeof owner !== "number" || !content || content.length < 8) throw new Error("a frame of the page in another process is not drawn; look again");
    const base = above.at(-1) ?? { x: 0, y: 0 };
    return [...above, { via: holder, owner, x: base.x + Math.min(content[0]!, content[6]!), y: base.y + Math.min(content[1]!, content[3]!) }];
  }

  /**
   * Where a press on the element lands on it. Its middle, as the hands find
   * it; when something sits over that (most often a bar the page keeps at an
   * edge, over whatever was just scrolled to that edge), the element brought
   * to the middle of the view; failing that, another part of it that is
   * clear. Only an element covered everywhere is refused, naming what is in
   * the way, since then the page is waiting on that first.
   */
  private async reachable(node: Spot, label: string): Promise<{ x: number; y: number }> {
    const at = await this.point(node, label);
    const first = await this.blocker(node, at);
    if (first === undefined) return at;
    await this.call(node, inpage.centre).catch(() => undefined);
    const centred = await this.point(node, label);
    if ((await this.blocker(node, centred)) === undefined) return centred;
    for (const spot of await this.spots(node)) if ((await this.blocker(node, spot)) === undefined) return spot;
    const what = this.clean(await this.call<string>(first, inpage.describe).catch(() => "something"));
    throw new Error(`${label} is covered by ${what} @${this.refs.refOf(first.node, first.via)}; close or answer that first`);
  }

  /**
   * What a press at a point would land on instead of the element, if
   * anything. Hit as a real press is: through anything the pointer passes
   * through, such as the border KOS draws on a tab of the owner's Chrome,
   * which covers the whole page. In a frame of another process the press
   * must land on each frame's element on the way to it, then on it there.
   * The browser hits a point of a part's document, not of its viewport, so
   * each is moved by how far that part's page is scrolled.
   */
  private async blocker(spot: Spot, at: { x: number; y: number }): Promise<Spot | undefined> {
    const hitIn = async (via: string, x: number, y: number): Promise<number | undefined> => {
      const context = await this.world(via || this.mainFrame, via);
      const scrolled = context === undefined ? undefined : await this.sendVia(via, "Runtime.evaluate", { expression: "[scrollX, scrollY]", contextId: context, returnByValue: true }).catch(() => undefined);
      const [sx, sy] = ((scrolled?.["result"] as { value?: unknown } | undefined)?.value as [number, number] | undefined) ?? [0, 0];
      const hit = await this
        .sendVia(via, "DOM.getNodeForLocation", { x: Math.round(x + sx), y: Math.round(y + sy), includeUserAgentShadowDOM: false, ignorePointerEventsNone: false })
        .catch(() => undefined);
      return hit?.["backendNodeId"] as number | undefined;
    };
    let from = { x: 0, y: 0 };
    for (const link of await this.chainTo(spot.via)) {
      const hit = await hitIn(link.via, at.x - from.x, at.y - from.y);
      if (hit !== undefined && hit !== link.owner) return { node: hit, via: link.via };
      from = link;
    }
    const top = await hitIn(spot.via, at.x - from.x, at.y - from.y);
    if (top === undefined || top === spot.node) return undefined;
    const covering = { node: top, via: spot.via };
    const reached = await this.call<boolean>(spot, inpage.reaches, [{ objectId: await this.objectOf(covering) }]).catch(() => true);
    return reached ? undefined : covering;
  }

  /** An element's box in the tab's viewport, as it is drawn now; undefined when it is not. */
  private async box(spot: Spot): Promise<{ left: number; right: number; top: number; bottom: number } | undefined> {
    const got = await this.sendVia(spot.via, "DOM.getContentQuads", { backendNodeId: spot.node }).catch(() => ({}) as Record<string, unknown>);
    const quad = ((got["quads"] as number[][] | undefined) ?? [])[0];
    if (!quad) return undefined;
    const from = (await this.chainTo(spot.via)).at(-1) ?? { x: 0, y: 0 };
    const xs = [quad[0]!, quad[2]!, quad[4]!, quad[6]!].map((x) => x + from.x);
    const ys = [quad[1]!, quad[3]!, quad[5]!, quad[7]!].map((y) => y + from.y);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  }

  /** Other places on an element to press, inside its edges: its quarters, then near its corners. */
  private async spots(spot: Spot): Promise<{ x: number; y: number }[]> {
    const box = await this.box(spot);
    if (!box) return [];
    const at = (fx: number, fy: number): { x: number; y: number } => ({ x: box.left + (box.right - box.left) * fx, y: box.top + (box.bottom - box.top) * fy });
    return [at(0.25, 0.5), at(0.75, 0.5), at(0.5, 0.25), at(0.5, 0.75), at(0.1, 0.15), at(0.9, 0.15), at(0.1, 0.85), at(0.9, 0.85)];
  }

  /** A place on an element, as fractions of its box, brought into view first. */
  private async placeOn(spot: Spot, label: string, x: number, y: number): Promise<{ x: number; y: number }> {
    await this.sendVia(spot.via, "DOM.scrollIntoViewIfNeeded", { backendNodeId: spot.node }).catch(() => undefined);
    const box = await this.box(spot);
    if (!box) throw new Error(`${label} is not visible on the page (hidden, or inside something closed); open what holds it first`);
    return { x: box.left + (box.right - box.left) * x, y: box.top + (box.bottom - box.top) * y };
  }

  /** A place on an element, when a press or a release there lands on it; refused, naming what is on top, when it would land on something else. */
  private async clearAt(spot: Spot, label: string, at: { x: number; y: number }): Promise<{ x: number; y: number }> {
    const over = await this.blocker(spot, at);
    if (over) throw new Error(`${label} is covered there by ${this.clean(await this.call<string>(over, inpage.describe).catch(() => "something"))} @${this.refs.refOf(over.node, over.via)}; close or answer that first`);
    return at;
  }

  /**
   * Where a drag begins or ends: clear at both, as a click's place is. What
   * is let go of over something else would be dropped on that, not on what
   * the step named.
   */
  private async dragEnd(end: DragEnd, pressed: boolean): Promise<{ x: number; y: number }> {
    if (typeof end === "string") {
      const spot = await this.element(end);
      return pressed ? this.reachable(spot, end) : this.clearAt(spot, end, await this.point(spot, end));
    }
    const spot = await this.element(end.target);
    return this.clearAt(spot, end.target, await this.placeOn(spot, end.target, end.x, end.y));
  }

  private mouseCall(type: string, at: { x: number; y: number }, extra: Record<string, unknown> = {}): Call {
    return { method: "Input.dispatchMouseEvent", params: { type, x: at.x, y: at.y, button: "none", modifiers: 0, ...extra } };
  }

  private async mouse(type: string, at: { x: number; y: number }, extra: Record<string, unknown> = {}): Promise<void> {
    await this.all([this.mouseCall(type, at, extra)]);
  }

  /** A key, with what is held around it, as one run of events; `times` over, each a whole press. */
  private async key(press: KeyPress, times = 1): Promise<void> {
    const calls: Call[] = [];
    const event = (params: Record<string, unknown>): void => void calls.push({ method: "Input.dispatchKeyEvent", params });
    let bits = 0;
    for (const held of press.held) {
      bits |= held.bit;
      event({ type: "rawKeyDown", key: held.key, code: held.code, windowsVirtualKeyCode: held.keyCode, modifiers: bits });
    }
    const base = { key: press.key, code: press.code, windowsVirtualKeyCode: press.keyCode, nativeVirtualKeyCode: press.keyCode, modifiers: press.modifiers };
    event({
      ...base,
      type: press.text ? "keyDown" : "rawKeyDown",
      ...(press.text ? { text: press.text, unmodifiedText: press.text } : {}),
      ...(press.commands ? { commands: press.commands } : {}),
    });
    event({ ...base, type: "keyUp" });
    for (const held of [...press.held].reverse()) {
      bits &= ~held.bit;
      event({ type: "keyUp", key: held.key, code: held.code, windowsVirtualKeyCode: held.keyCode, modifiers: bits });
    }
    await this.all(Array.from({ length: times }, () => calls).flat());
  }

  /** Commands in order (or side by side), in one round trip where the session can; to a part of the tab other than its own when `via` names one. */
  private many(calls: Call[], parallel = false, via = ""): Promise<(Record<string, unknown> | Error)[]> {
    const part = via ? this.session.frame?.(via) : this.session;
    if (part?.batch) return this.guard(part.batch(calls, parallel, INPUT_MS), this.stop, part);
    return sendEach((m, p, t) => this.sendVia(via, m, p, t), calls, parallel, INPUT_MS);
  }

  /** A command to the tab, no longer waited for once the owner presses Stop, and not sent after. */
  private send(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>> {
    if (this.stop?.aborted) return Promise.reject(new Stopped());
    return this.guard(this.session.send(method, params, timeoutMs));
  }

  /** Work in flight, given up once the owner presses Stop; what it brings back after is let go of in `session`, not left for the page to hold. */
  private guard<T>(work: Promise<T>, stop = this.stop, session = this.session): Promise<T> {
    if (!stop) return work;
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const onStop = (): void => {
        if (settled) return;
        settled = true;
        reject(new Stopped());
        void work.then((r) => this.letGo(r, session), () => undefined);
      };
      if (stop.aborted) onStop();
      stop.addEventListener("abort", onStop, { once: true });
      work
        .then(
          (r) => {
            settled = true;
            resolve(r);
          },
          (err: unknown) => {
            settled = true;
            reject(err);
          },
        )
        .finally(() => stop.removeEventListener("abort", onStop));
    });
  }

  /** The page objects in answers no one waited for, released one by one: the group they were made in may be another call's by now. */
  private letGo(answer: unknown, session: Session): void {
    for (const one of Array.isArray(answer) ? answer : [answer]) {
      if (typeof one !== "object" || one === null) continue;
      const r = one as { result?: { objectId?: unknown }; object?: { objectId?: unknown } };
      for (const objectId of [r.result?.objectId, r.object?.objectId]) {
        if (typeof objectId === "string") void session.send("Runtime.releaseObject", { objectId }).catch(() => undefined);
      }
    }
  }

  /** A pause in a step, cut short by Stop. */
  private pause(ms: number): Promise<void> {
    return this.guard(sleep(ms));
  }

  /** Commands in order, the first error thrown. */
  private async all(calls: Call[]): Promise<void> {
    const failed = (await this.many(calls)).find((r) => r instanceof Error);
    if (failed) throw failed;
  }

  private async viewport(): Promise<{ width: number; height: number }> {
    const metrics = await this.send("Page.getLayoutMetrics");
    const view = (metrics["cssVisualViewport"] ?? metrics["layoutViewport"] ?? {}) as { clientWidth?: number; clientHeight?: number };
    return { width: view.clientWidth ?? 1280, height: view.clientHeight ?? 800 };
  }

  /** The document the tab holds now, as its loader names it: a reload or a submit to the same address is another one. */
  currentDocument(): string {
    this.freshDocument();
    return this.documentId;
  }

  /** A new document: its elements are new, and so are their refs. */
  private freshDocument(): void {
    if (this.life.loader && this.life.loader !== this.documentId) {
      this.refs.clear();
      this.documentId = this.life.loader;
    }
  }

  /**
   * What can be acted on in a frame (in the part of the tab `via` names),
   * found by the page itself in one call (see inpage.controls), and in the
   * frames it could not reach, each in its own world, side by side: one of
   * another process through its own session. Undefined when the frame has
   * no world of KOS's own to look from. `frames` is how many more frames
   * may be read, and each part's own frames as its frame tree has them.
   */
  private async found(
    frame: string,
    via: string,
    scope: string | null,
    frames: { left: number; local: Map<string, Promise<Set<string>>> },
    again = true,
  ): Promise<{ controls: Control[]; total: number; unread: string[]; closed: number } | undefined> {
    this.vias.set(frame, via);
    const context = await this.world(frame, via);
    if (context === undefined) return undefined;
    let answer: Record<string, unknown>;
    try {
      answer = await this.sendVia(
        via,
        "Runtime.evaluate",
        { expression: `(${inpage.controls.toString()})(${JSON.stringify(scope)}, ${INDEX_MAX})`, contextId: context, objectGroup: GROUP },
        EVAL_MS,
      );
    } catch (err) {
      // Its document went since the world was made: once more, in a new one.
      this.forgetWorld(frame);
      if (again) return this.found(frame, via, scope, frames, false);
      throw err;
    }
    if (answer["exceptionDetails"]) {
      if (scope) throw new Error(`${scope} is not a selector I can use: ${this.thrown(answer["exceptionDetails"])}`);
      throw new Error(`the page could not be read: ${this.thrown(answer["exceptionDetails"])}`);
    }
    const objectId = (answer["result"] as { objectId?: string } | undefined)?.objectId;
    const props = objectId ? await this.sendVia(via, "Runtime.getProperties", { objectId, ownProperties: true }) : {};
    const byName = new Map(((props["result"] as { name: string; value?: { value?: unknown; objectId?: string } }[] | undefined) ?? []).map((p) => [p.name, p.value]));
    const meta = JSON.parse(String(byName.get("kos")?.value ?? "{}")) as { items?: inpage.FoundControl[]; total?: number; missing?: boolean };
    if (meta.missing) throw new Error(`nothing on the page matches ${scope}`);
    const items = meta.items ?? [];
    // An element that may hold a closed shadow root is asked of the browser, which sees through it.
    const describe = (item: inpage.FoundControl, i: number): Call => ({
      method: "DOM.describeNode",
      params: { objectId: byName.get(String(i))?.objectId ?? "", ...(item.closed ? { depth: 1, pierce: true } : {}) },
    });
    const described = items.length ? await this.many(items.map(describe), true, via) : [];
    type Described = { backendNodeId?: number; frameId?: string; shadowRoots?: { shadowRootType?: string }[] };
    const nodes = described.map((d) => (d instanceof Error ? undefined : (d["node"] as Described | undefined)));
    let closed = items.filter((item, i) => item.closed && nodes[i]?.shadowRoots?.some((r) => r.shadowRootType === "closed")).length;
    // The frames it could not reach, read beside one another.
    const inner = await Promise.all(
      items.map(async (item, i) => {
        if (item.frame === undefined) return undefined;
        if (item.loading) return { missed: item.frame };
        const id = nodes[i]?.frameId;
        if (!id || frames.left <= 0) return { missed: item.frame };
        frames.left--;
        // A frame not in this part's own tree runs in a process of its own: read through its session, if one is attached.
        const inPart = await this.localFrames(via, frames.local);
        const part = inPart.has(id) ? via : this.session.frame?.(id) ? id : undefined;
        if (part === undefined) return { missed: item.frame };
        if (part !== via) this.holders.set(id, via);
        const got = await this.found(id, part, null, frames).catch(() => undefined);
        return got ?? { missed: item.frame };
      }),
    );
    const controls: Control[] = [];
    const unread: string[] = [];
    let total = meta.total ?? 0;
    for (const [i, item] of items.entries()) {
      const from = inner[i];
      if (from && "missed" in from) {
        if (!from.missed.startsWith("about:")) unread.push(hostOf(from.missed));
        continue;
      }
      if (from) {
        controls.push(...from.controls.map((c) => (c.dialog === undefined && item.dialog !== undefined ? { ...c, dialog: item.dialog } : c)));
        unread.push(...from.unread);
        total += from.total;
        closed += from.closed;
        continue;
      }
      const node = nodes[i]?.backendNodeId;
      if (node === undefined || item.closed) continue;
      const value = item.value !== undefined && this.heldField({ node, via }) ? HIDDEN_VALUE : item.value;
      controls.push({ node, ...(via ? { via } : {}), role: item.role, name: item.name, states: item.states, ...(value !== undefined ? { value } : {}), ...(item.dialog !== undefined ? { dialog: item.dialog } : {}), ...(item.more ? { more: item.more } : {}) });
    }
    return { controls, total, unread, closed };
  }

  /** The frames a part of the tab holds in its own process, by its frame tree, read once a look. */
  private localFrames(via: string, known: Map<string, Promise<Set<string>>>): Promise<Set<string>> {
    let got = known.get(via);
    if (!got) {
      type Tree = { frame?: { id?: string }; childFrames?: Tree[] };
      const ids = new Set<string>();
      const walk = (t: Tree | undefined): void => {
        if (t?.frame?.id) ids.add(t.frame.id);
        for (const child of t?.childFrames ?? []) walk(child);
      };
      got = this.sendVia(via, "Page.getFrameTree").then((r) => (walk(r["frameTree"] as Tree | undefined), ids));
      known.set(via, got);
    }
    return got;
  }

  /** The accessibility tree of the page and of the frames in it that live in its process, as one. */
  private async nodes(scope?: string): Promise<{ nodes: AxNode[]; unread: string[] }> {
    this.freshDocument();
    const [whole, tree] = await Promise.all([this.send("Accessibility.getFullAXTree", {}, AX_MS), this.send("Page.getFrameTree")]);
    const nodes = (whole["nodes"] as AxNode[] | undefined) ?? [];
    const unread: string[] = [];
    const frames = childFrames(tree["frameTree"]).slice(0, FRAMES_MAX);
    const read = await Promise.all(
      frames.map(async (frame) => {
        try {
          const [owner, inner] = await Promise.all([
            this.send("DOM.getFrameOwner", { frameId: frame.id }),
            this.send("Accessibility.getFullAXTree", { frameId: frame.id }, AX_MS),
          ]);
          return { owner: owner["backendNodeId"], inner: (inner["nodes"] as AxNode[] | undefined) ?? [] };
        } catch {
          if (frame.url && !frame.url.startsWith("about:")) unread.push(hostOf(frame.url));
          return undefined;
        }
      }),
    );
    for (const [i, got] of read.entries()) {
      if (!got) continue;
      const host = nodes.find((n) => n.backendDOMNodeId === got.owner);
      const root = got.inner.find((n) => !n.parentId);
      if (!host || !root) continue;
      const tag = `f${i}:`;
      for (const n of got.inner) {
        n.nodeId = tag + n.nodeId;
        if (n.parentId) n.parentId = tag + n.parentId;
        if (n.childIds) n.childIds = n.childIds.map((c) => tag + c);
      }
      root.parentId = host.nodeId;
      host.childIds = [...(host.childIds ?? []), root.nodeId];
      nodes.push(...got.inner);
    }
    await this.hideSecrets(nodes);
    if (!scope) return { nodes, unread };
    const within = await this.scopeNodes(scope);
    return { nodes: nodes.filter((n) => n.backendDOMNodeId !== undefined && within.has(n.backendDOMNodeId)), unread };
  }

  /**
   * Each field holding a secret has its value said as hidden, by its markup:
   * the tree says what a field holds but not that it is a card number. A
   * field whose markup cannot be read is hidden too.
   */
  private async hideSecrets(nodes: AxNode[]): Promise<void> {
    const valued = nodes.filter((n) => n.backendDOMNodeId !== undefined && holdsValue(n));
    if (valued.length === 0) return;
    const described = await this.many(valued.map((n) => ({ method: "DOM.describeNode", params: { backendNodeId: n.backendDOMNodeId } })), true);
    for (const [i, d] of described.entries()) {
      const flat = d instanceof Error ? undefined : (d["node"] as { attributes?: string[] } | undefined)?.attributes;
      const attributes = Object.fromEntries((flat ?? []).flatMap((v, j, all) => (j % 2 === 0 ? [[v.toLowerCase(), all[j + 1] ?? ""]] : [])));
      if (!flat || secretField(attributes) || this.heldField({ node: valued[i]!.backendDOMNodeId!, via: "" })) valued[i]!.value = { value: HIDDEN_VALUE };
    }
  }

  /** Every node inside what a selector names, through shadow roots and frames. */
  private async scopeNodes(scope: string): Promise<Set<number>> {
    const found = await this.inProbe(`document.querySelector(${JSON.stringify(scope)})`, { objectGroup: GROUP }, EVAL_MS);
    if (found["exceptionDetails"]) throw new Error(`${scope} is not a selector I can use: ${this.thrown(found["exceptionDetails"])}`);
    const objectId = (found["result"] as { objectId?: string } | undefined)?.objectId;
    if (!objectId) throw new Error(`nothing on the page matches ${scope}`);
    const described = await this.send("DOM.describeNode", { objectId, depth: -1, pierce: true });
    const out = new Set<number>();
    const visit = (n: unknown): void => {
      const node = n as { backendNodeId?: number; children?: unknown[]; shadowRoots?: unknown[]; contentDocument?: unknown } | undefined;
      if (!node) return;
      if (node.backendNodeId !== undefined) out.add(node.backendNodeId);
      for (const c of node.children ?? []) visit(c);
      for (const c of node.shadowRoots ?? []) visit(c);
      visit(node.contentDocument);
    };
    visit(described["node"]);
    return out;
  }

  private onDialog(type: string, message: string): void {
    const chosen = this.answer ?? { accept: type === "alert" || type === "beforeunload" };
    this.answer = null;
    // Answered whatever else is under way, Stop included: an open dialog holds every later command on the tab.
    void this.session
      .send("Page.handleJavaScriptDialog", { accept: chosen.accept, ...(chosen.text !== undefined ? { promptText: chosen.text } : {}) })
      .catch(() => undefined);
    const said = message ? ` said ${JSON.stringify(message.length > 200 ? `${message.slice(0, 199)}…` : message)}` : " opened";
    const how = type === "alert" ? "was closed" : chosen.accept ? "was accepted" : `was dismissed; {dialog: "accept"} before the step that opens it accepts it`;
    this.note(`A ${type === "beforeunload" ? "leave-this-page" : type} dialog${said}, and ${how}.`, true);
  }

  /** Until `ok`, or `ms` has gone (false); a Stop ends it at once. */
  private waitUntil(ok: () => boolean, ms: number): Promise<boolean> {
    if (ok()) return Promise.resolve(true);
    return this.guard(
      new Promise((resolve) => {
        const done = (v: boolean): void => {
          clearTimeout(timer);
          this.wakers.delete(check);
          resolve(v);
        };
        const check = (): void => {
          if (ok()) done(true);
        };
        const timer = setTimeout(() => done(false), ms);
        this.wakers.add(check);
      }),
    );
  }
}

/** A drag's end as a step says it: its target, with the place on it when one was given. */
function endLabel(end: DragEnd): string {
  return typeof end === "string" ? end : `${end.target} (${end.x}, ${end.y})`;
}

/** Lists of values as one, each text once. */
function merged(...lists: (readonly FilledValue[])[]): FilledValue[] {
  const out: FilledValue[] = [];
  for (const list of lists) for (const v of list) if (!out.some((had) => had.text === v.text)) out.push(v);
  return out;
}

/** Whether goto would open a url as it is. */
function opens(url: string): boolean {
  try {
    return urlFor(url) === url;
  } catch {
    return false;
  }
}

/** An address as a document is known by in history: less its fragment. */
function urlKey(url: string): string {
  return url.split("#")[0] ?? "";
}

/** The longest target read as a selector by words. */
const TEXT_SELECTOR_MAX = 300;

/**
 * A selector by the words on the thing, as Playwright spells one and a model
 * writes one: `button:has-text('Submit')` or `button:text('Submit')`, `text=Submit`
 * for anything, and `button:text-is('18')` for the one whose words are exactly
 * that (the 18th of a calendar, not the 180 beside it).
 */
export function textSelector(target: string): { base: string; text: string; exact: boolean } | undefined {
  // Longer than any selector a person would write is not read as one: the patterns below would be slow over it.
  if (target.length > TEXT_SELECTOR_MAX) return undefined;
  const plain = /^text=(["']?)(.+)\1$/.exec(target.trim());
  if (plain) return { base: "", text: plain[2]!, exact: false };
  const has = /^(.*):(has-text|text|text-is)\((["'])(.+)\3\)$/.exec(target.trim());
  return has ? { base: has[1]!.trim(), text: has[4]!, exact: has[2] === "text-is" } : undefined;
}
