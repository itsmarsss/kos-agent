import { CdpClient, type CdpEvent } from "./cdp.js";
import { within, type ChromeHost, type ChromeLaunch, type ChromeState } from "./chrome.js";
import { keptSessionCookies, type CdpCookie } from "./cookies.js";
import { PICTURE } from "./hands.js";
import { Page, type PageLimits, type PageShot, type Session } from "./page.js";
import { urlFor } from "./address.js";
import { frameTrees, isChallenge, type FrameInfo } from "./frames.js";
import { domainOf, Suspects } from "./suspects.js";
import { noSecrets, type FilledValue, type Kin, type TabSecrets } from "./taint.js";

/**
 * The browser, watched.
 *
 * KOS runs one Chrome and every agent works in a tab of it, each tab in a
 * window of its own so that all of them paint at once. This is KOS's eyes
 * on that Chrome, over Chrome's own protocol: the list of tabs and whose
 * each is, a screencast of any tab for whoever is watching it, and a
 * watcher's clicks and keys passed to the tab they are looking at.
 *
 * The hands are here too: each tab has a Page, which drives it over the
 * same connection, so what an agent does and what the owner watches are
 * one session on one tab, and there is no second program to lose a reply.
 */

export interface BrowserFrame {
  seq: number;
  /** JPEG bytes, base64. Kept encoded: the dashboard wants it that way too. */
  data: string;
  width: number;
  height: number;
  /** Capture time, epoch ms. */
  at: number;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  /** The conversation this tab was made for; absent for a stray. */
  owner?: string;
  /** The owner has taken it: an agent's hands wait until they let go. */
  held?: true;
  /** An agent is waiting for the owner to let go of it. */
  waiting?: true;
}

export interface BrowserStatus {
  chrome: ChromeState;
  /** This end is connected to Chrome. */
  attached: boolean;
  tabs: BrowserTab[];
  /** Where the address bar sends words that are not an address, with %s for them. */
  search: string;
  /** Why the browser is not running, when the last try to start it failed. */
  problem?: string;
}

export type BrowserEvent =
  | { type: "status"; status: BrowserStatus }
  | { type: "tabs"; tabs: BrowserTab[] }
  | { type: "frame"; tab: string; frame: BrowserFrame }
  /** The watched tab closed. */
  | { type: "gone"; tab: string };

export type BrowserListener = (event: BrowserEvent) => void;

/** Input the dashboard may send through. Shapes follow the live view's own protocol. */
export type BrowserInput =
  | { type: "input_mouse"; eventType: "mousePressed" | "mouseReleased" | "mouseMoved" | "mouseWheel"; x: number; y: number; button?: string; clickCount?: number; deltaX?: number; deltaY?: number; modifiers?: number }
  | { type: "input_keyboard"; eventType: "keyDown" | "keyUp" | "char"; key?: string; code?: string; text?: string; modifiers?: number };

const INPUT_TYPES = new Set(["input_mouse", "input_keyboard"]);
const MOUSE_EVENTS = new Set(["mousePressed", "mouseReleased", "mouseMoved", "mouseWheel"]);
const KEY_EVENTS = new Set(["keyDown", "keyUp", "char"]);

/** Only the shapes above go to the browser; anything else is refused. */
export function parseInput(raw: unknown): BrowserInput {
  if (!raw || typeof raw !== "object") throw new Error("input must be an object");
  const o = raw as Record<string, unknown>;
  const type = o["type"];
  if (typeof type !== "string" || !INPUT_TYPES.has(type)) throw new Error("unknown input type");
  const eventType = o["eventType"];
  if (typeof eventType !== "string") throw new Error("eventType required");
  const num = (k: string, required = false): number | undefined => {
    const v = o[k];
    if (v === undefined) {
      if (required) throw new Error(`${k} required`);
      return undefined;
    }
    if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${k} must be a number`);
    return v;
  };
  const str = (k: string): string | undefined => {
    const v = o[k];
    if (v === undefined) return undefined;
    if (typeof v !== "string" || v.length > 64) throw new Error(`${k} must be a short string`);
    return v;
  };
  const modifiers = num("modifiers");
  if (type === "input_mouse") {
    if (!MOUSE_EVENTS.has(eventType)) throw new Error("unknown mouse event");
    const out: Extract<BrowserInput, { type: "input_mouse" }> = {
      type: "input_mouse",
      eventType: eventType as Extract<BrowserInput, { type: "input_mouse" }>["eventType"],
      x: num("x", true)!,
      y: num("y", true)!,
    };
    const button = str("button");
    const clickCount = num("clickCount");
    const deltaX = num("deltaX");
    const deltaY = num("deltaY");
    if (button !== undefined) out.button = button;
    if (clickCount !== undefined) out.clickCount = clickCount;
    if (deltaX !== undefined) out.deltaX = deltaX;
    if (deltaY !== undefined) out.deltaY = deltaY;
    if (modifiers !== undefined) out.modifiers = modifiers;
    return out;
  }
  if (!KEY_EVENTS.has(eventType)) throw new Error("unknown keyboard event");
  const out: Extract<BrowserInput, { type: "input_keyboard" }> = {
    type: "input_keyboard",
    eventType: eventType as Extract<BrowserInput, { type: "input_keyboard" }>["eventType"],
  };
  const key = str("key");
  const code = str("code");
  const text = str("text");
  if (key !== undefined) out.key = key;
  if (code !== undefined) out.code = code;
  if (text !== undefined) out.text = text;
  if (modifiers !== undefined) out.modifiers = modifiers;
  return out;
}

/** The keys Chrome needs a virtual key code (and a character) for to act on. */
const SPECIAL_KEYS: Record<string, { code: number; text?: string }> = {
  Enter: { code: 13, text: "\r" },
  Backspace: { code: 8 },
  Tab: { code: 9, text: "\t" },
  Escape: { code: 27 },
  Delete: { code: 46 },
  ArrowLeft: { code: 37 },
  ArrowUp: { code: 38 },
  ArrowRight: { code: 39 },
  ArrowDown: { code: 40 },
  Home: { code: 36 },
  End: { code: 35 },
  PageUp: { code: 33 },
  PageDown: { code: 34 },
  " ": { code: 32, text: " " },
};

/** A watcher's input as the CDP call that does it. */
export function inputCommand(input: BrowserInput): { method: string; params: Record<string, unknown> } {
  if (input.type === "input_mouse") {
    const params: Record<string, unknown> = { type: input.eventType, x: input.x, y: input.y, modifiers: input.modifiers ?? 0 };
    params["button"] = input.eventType === "mouseMoved" ? "none" : (input.button ?? "left");
    if (input.eventType === "mousePressed" || input.eventType === "mouseReleased") params["clickCount"] = input.clickCount ?? 1;
    if (input.eventType === "mouseWheel") {
      params["deltaX"] = input.deltaX ?? 0;
      params["deltaY"] = input.deltaY ?? 0;
    }
    return { method: "Input.dispatchMouseEvent", params };
  }
  const params: Record<string, unknown> = { type: input.eventType, modifiers: input.modifiers ?? 0 };
  if (input.eventType === "char") {
    params["text"] = input.text ?? "";
    return { method: "Input.dispatchKeyEvent", params };
  }
  if (input.key !== undefined) params["key"] = input.key;
  if (input.code !== undefined) params["code"] = input.code;
  const special = input.key ? SPECIAL_KEYS[input.key] : undefined;
  if (special) {
    params["windowsVirtualKeyCode"] = special.code;
    params["nativeVirtualKeyCode"] = special.code;
    if (special.text && input.eventType === "keyDown") params["text"] = special.text;
  }
  return { method: "Input.dispatchKeyEvent", params };
}

/** Where the address bar sends words that are not an address, with %s for them. */
export const DEFAULT_SEARCH = "https://duckduckgo.com/?q=%s";

/** How KOS runs its Chrome, as Settings > Browser has it. */
export interface BrowserConfig {
  /** Show Chrome's own windows on the machine as well. */
  headed: boolean;
  /** A Chrome binary to use instead of the first one found. */
  chrome?: string;
  /** Unpacked extension folders loaded at each start. */
  extensions: string[];
  search: string;
  /** Each tab's page size. */
  viewport?: { width: number; height: number };
}

export const DEFAULT_CONFIG: BrowserConfig = { headed: false, extensions: [], search: DEFAULT_SEARCH, viewport: { width: 1600, height: 1000 } };

/** A stored config read leniently: a field that is not right is the default's. */
export function parseBrowserConfig(raw: unknown): BrowserConfig {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const search = typeof o["search"] === "string" && o["search"].includes("%s") ? o["search"] : DEFAULT_SEARCH;
  const chrome = typeof o["chrome"] === "string" && o["chrome"].trim() ? o["chrome"].trim() : undefined;
  const v = o["viewport"] as { width?: unknown; height?: unknown } | undefined;
  const size = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 200 && n <= 10_000;
  const viewport = v && size(v.width) && size(v.height) ? { width: v.width, height: v.height } : DEFAULT_CONFIG.viewport;
  return {
    headed: o["headed"] === true,
    extensions: Array.isArray(o["extensions"]) ? o["extensions"].filter((p): p is string => typeof p === "string" && p.trim() !== "").map((p) => p.trim()) : [],
    search,
    ...(chrome ? { chrome } : {}),
    ...(viewport ? { viewport } : {}),
  };
}

/**
 * How Chrome is started for a config. The window is the viewport plus its
 * own frame when shown, so the page is the size asked for.
 */
export function launchFor(config: BrowserConfig): ChromeLaunch {
  return {
    headed: config.headed,
    extensions: config.extensions,
    ...(config.chrome ? { binary: config.chrome } : {}),
    ...(config.viewport ? { windowSize: { width: config.viewport.width, height: config.viewport.height + (config.headed ? 90 : 0) } } : {}),
  };
}

/** A file the browser finished downloading, with whose tab it came from. */
export interface BrowserDownload {
  guid: string;
  url: string;
  suggestedFilename: string;
  /** Where Chrome put it: the staging folder, named by guid. */
  stagingPath: string;
  conversationId?: string;
}

export interface BrowserLiveOptions {
  config: () => BrowserConfig;
  chrome: ChromeHost;
  /** Where Chrome puts downloads first; KOS moves them into the workspace from here. */
  downloadsDir?: string;
  onDownload?: (download: BrowserDownload) => void;
  /** Frames per second asked of a screencast. */
  maxFps?: number;
  /** How long an agent waits on a tab the owner has taken. */
  holdWaitMs?: number;
  /** How long a page may take to load. */
  pageLimits?: Partial<PageLimits>;
  now?: () => number;
  report?: (message: string) => void;
  /**
   * Every saved value, read where the host keeps them (the scrubber's
   * registry), never copied: cleaned out of what KOS reads back from any
   * tab, in the host. None of these is sent into a page.
   */
  saved?: () => readonly FilledValue[];
  /** The saved values of secrets for the site of any of these origins: the only saved ones a page there is sent, to mask its pictures. */
  savedFor?: (origins: readonly string[]) => readonly FilledValue[];
  /** Why browser.eval may not run on an origin, if it may not: a site a saved secret may be filled on. */
  evalBlocked?: (origin: string) => string | undefined;
  /** The registrable domains saved secrets may be filled on: their service workers are cleared each time Chrome is attached. */
  workerSites?: () => readonly string[];
}

interface Target {
  id: string;
  title: string;
  url: string;
  type: string;
  /** The tab that opened this one, for a popup. */
  opener?: string;
}

interface Watch {
  listeners: Set<BrowserListener>;
  /** The CDP session the screencast runs on, once started. */
  sessionId?: string;
  starting?: Promise<void>;
  seq: number;
  /** The newest frame, for a watcher who arrives while the page is still. */
  last?: BrowserFrame;
}

/** A conversation's tabs: the one it is on, and every one it has. */
interface Binding {
  target: string;
  lastUsed: number;
  tabs: Set<string>;
}

/** Frames of a tab in processes of their own, attached flattened as they come, and nothing else (no workers): the page runs on as it would. */
const FRAMES_ATTACHED = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: "iframe", exclude: false }, { exclude: true }] };

/** How often session cookies are given an expiry while Chrome runs. */
const KEEP_LOGINS_MS = 60_000;
/** How long session cookies may take to be given an expiry as KOS stops: past it Chrome is asked to close without. */
const LAST_KEEP_MS = 1_000;
/** How long Chrome asked to close may take to write its cookies and go. With the above, inside the 8 s a host has to stop. */
const CLOSE_MS = 6_000;
/** How long an agent waits for the owner to let go of a tab before it is told the owner still has it. */
export const HOLD_WAIT_MS = 10 * 60_000;
/** How long the list of service workers may go quiet before it is taken as whole. */
const WORKERS_QUIET_MS = 300;
/** The most the list may take: a page that keeps registering workers keeps it from going quiet, and its sites then stay uncleared. */
const WORKERS_LIST_MS = 3_000;
/** How long a tab may take to say which frames it holds, before it is taken to hold any. */
const FRAMES_MS = 3_000;
/** The address of a tab KOS makes for its own work: never listed, never given to a conversation. */
const INTERNAL_URL = "about:blank#kos-internal";

export class BrowserLive {
  private readonly cdp = new CdpClient();
  private dialing: Promise<void> | null = null;
  private problem: string | undefined;
  private readonly targets = new Map<string, Target>();
  /** Conversation -> the tabs KOS made or took for it. */
  private readonly bindings = new Map<string, Binding>();
  /** Each tab's hands, made on first use. */
  private readonly pages = new Map<string, Page>();
  /** Tab -> what it holds of the secrets filled into it: kept here, as the tab outlives its hands (made again after a detach). */
  private readonly secrets = new Map<string, TabSecrets>();
  /** Tab -> its documents (by loader) a script of KOS's ran in, or loaded while one ran: none takes a fill. */
  private readonly scripted = new Map<string, Set<string>>();
  /** Tabs a script of KOS's in a related tab (an opener or a popup) could reach: none of their documents takes a fill. */
  private readonly reached = new Set<string>();
  /** The open pages that could plant a service worker on their site: while one is open, clearing the site's is not the end of it. */
  private readonly suspects = new Suspects();
  /** Service workers being cleared off credential sites: a fill waits for it. */
  private purging: Promise<void> = Promise.resolve();
  /** Credential sites (registrable domains) whose service workers are not known to be cleared: none takes a fill. */
  private readonly unpurged = new Set<string>();
  /** Those of them that were cleared while a page that could plant one again was open. */
  private readonly watched = new Set<string>();
  /** When each site's workers were last cleared, and when clearing one found there ended, by `tick`. */
  private readonly workersPurged = new Map<string, number>();
  private readonly workersFound = new Map<string, number>();
  /** A clock that only goes forward, for documents' starts against purges: a step of the wall clock cannot reorder them. */
  private ticks = 0;
  private readonly tick = (): number => ++this.ticks;
  /** Tabs KOS made for its own work (a purge's): never listed, never given to a conversation. */
  private readonly internal = new Set<string>();
  /** KOS's own tabs being made: a tab created at INTERNAL_URL with no opener meanwhile is one of them. */
  private makingInternal = 0;
  /** Conversation -> every value KOS filled in any of its tabs, for the conversation's life: its tabs share them (see Kin). */
  private readonly filled = new Map<string, FilledValue[]>();
  /** Tabs the owner has taken, each by which of their windows. */
  private readonly held = new Map<string, string>();
  /** How often each tab's page has moved under its agent: navigated, taken by the owner, let go. */
  private readonly moves = new Map<string, number>();
  /** Agents waiting on a held tab, woken when it is let go. */
  private readonly waiters = new Map<string, Set<() => void>>();
  private keeping: ReturnType<typeof setInterval> | null = null;
  /** Downloads under way, by guid, until Chrome says they are done. */
  private readonly downloads = new Map<string, { url: string; suggestedFilename: string; conversationId?: string }>();
  private readonly listeners = new Set<BrowserListener>();
  private readonly watches = new Map<string, Watch>();
  /** CDP sessions attached per tab, for input and the screencast. */
  private readonly sessions = new Map<string, string>();
  /**
   * The sessions Chrome attached for frames of a tab that run in a process
   * of their own (a frame of another site, most payment frames), by
   * session: the tab, the frame (its target's id), and the line its hands
   * reach it by (Page's Session.frame).
   */
  private readonly frameSessions = new Map<string, { tab: string; frame: string; line: Session }>();
  private readonly maxFps: number;
  private readonly now: () => number;
  private readonly report: (message: string) => void;
  /** Why no Chrome is started any more, once that is so. */
  private closed?: string;

  constructor(private readonly options: BrowserLiveOptions) {
    this.maxFps = options.maxFps ?? 30;
    this.now = options.now ?? Date.now;
    this.report = options.report ?? ((m) => console.error(`[browser] ${m}`));
    // Once, for every connection the client makes: one listener per dial would hear each event once per reconnect.
    this.cdp.on((event) => this.onEvent(event));
    options.chrome.onExit(() => this.onChromeGone());
  }

  status(): BrowserStatus {
    return {
      chrome: this.options.chrome.state,
      attached: this.cdp.open,
      tabs: this.tabs(),
      search: this.options.config().search,
      ...(this.problem && !this.cdp.open ? { problem: this.problem } : {}),
    };
  }

  /** How Chrome would start now, and the binary that resolves to. */
  launch(): ChromeLaunch & { found?: string } {
    return this.options.chrome.launch;
  }

  /** The page tabs, with whose each is. */
  tabs(): BrowserTab[] {
    const owners = new Map<string, string>();
    for (const [conversationId, b] of this.bindings) for (const tab of b.tabs) owners.set(tab, conversationId);
    return [...this.targets.values()]
      .filter((t) => t.type === "page" && !this.internal.has(t.id))
      .map((t) => {
        const owner = owners.get(t.id);
        return {
          id: t.id,
          title: t.title,
          url: t.url,
          ...(owner ? { owner } : {}),
          ...(this.held.has(t.id) ? { held: true as const } : {}),
          ...(this.waiters.get(t.id)?.size ? { waiting: true as const } : {}),
        };
      });
  }

  /** The tab a conversation works in, if it has one. */
  tabOf(conversationId: string): string | undefined {
    const b = this.bindings.get(conversationId);
    return b && this.targets.has(b.target) ? b.target : undefined;
  }

  /** The tabs a conversation has. */
  tabsOf(conversationId: string): string[] {
    return [...(this.bindings.get(conversationId)?.tabs ?? [])].filter((t) => this.targets.has(t));
  }

  /** Chrome up and this end attached. */
  async ensure(): Promise<void> {
    if (this.closed) throw new Error(this.closed);
    if (this.cdp.open) return;
    if (this.dialing) return this.dialing;
    this.dialing = this.attach()
      .then(
        () => (this.problem = undefined),
        (err: unknown) => {
          this.problem = err instanceof Error ? err.message : String(err);
          this.emit({ type: "status", status: this.status() });
          throw err;
        },
      )
      .finally(() => {
        this.dialing = null;
      });
    return this.dialing;
  }

  /** The tab a conversation works in, in a window of its own, made the first time and remembered. */
  async tabFor(conversationId: string): Promise<string> {
    await this.ensure();
    const known = this.tabOf(conversationId);
    if (known) return known;
    return this.openTab("about:blank", conversationId);
  }

  /** A tab's hands, ready to drive it. */
  async page(tab: string): Promise<Page> {
    if (!this.targets.has(tab)) throw new Error("no such tab");
    let page = this.pages.get(tab);
    if (!page) {
      // The session is looked up at each call, so a tab re-attached after a detach is still reached.
      page = new Page(
        {
          send: async (method, params, timeoutMs) => this.cdp.send(method, params, await this.sessionFor(tab), timeoutMs),
          frame: (id) => this.frameLine(tab, id),
          frames: () => [...this.frameSessions.values()].flatMap((f) => (f.tab === tab && this.frameLine(tab, f.frame) ? [f.frame] : [])),
        },
        {
          now: this.now,
          ...(this.options.pageLimits ? { limits: this.options.pageLimits } : {}),
          gate: (signal) => this.whileHeld(tab, signal),
          kin: () => this.kinOf(tab),
          ...(this.options.saved ? { saved: this.options.saved } : {}),
          ...(this.options.savedFor ? { savedFor: this.options.savedFor } : {}),
          ...(this.options.evalBlocked ? { evalBlocked: this.options.evalBlocked } : {}),
          scripted: { has: (loader) => this.reached.has(tab) || this.scripted.get(tab)?.has(loader) === true, mark: (loader, origin) => this.markScripted(tab, loader, origin) },
          settled: () => this.purging,
          workerBar: (origin, loadedAt, controlled) => this.workerBar(origin, loadedAt, controlled),
          leaving: (url) => this.clearAhead(tab, url),
          tick: this.tick,
          secrets: this.secretsOf(tab),
        },
      );
      this.pages.set(tab, page);
    }
    return page;
  }

  private secretsOf(tab: string): TabSecrets {
    let held = this.secrets.get(tab);
    if (!held) this.secrets.set(tab, (held = noSecrets()));
    return held;
  }

  /**
   * A script of KOS's ran in (or reached) a document of a tab: it takes no
   * fill, and neither does any document of a tab joined to it by an opener,
   * which the script can reach through window.opener or window.open.
   */
  private markScripted(tab: string, loader: string, origin: string): void {
    this.scripted.set(tab, (this.scripted.get(tab) ?? new Set()).add(loader));
    for (const other of this.relatives(tab)) if (other !== tab) this.reached.add(other);
    this.suspect(tab, loader, domainOf(origin));
  }

  /** A document that may plant a service worker on its site, and with it every tab it can reach. */
  private suspect(tab: string, loader: string, domain: string): void {
    this.suspects.mark(tab, loader, domain);
    for (const other of this.relatives(tab)) if (other !== tab) this.suspects.reach(other, domain);
  }

  /** A tab and every tab joined to it by openers, either way. */
  private relatives(tab: string): Set<string> {
    const out = new Set([tab]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const t of this.targets.values()) {
        if (t.opener && out.has(t.opener) !== out.has(t.id)) {
          out.add(t.opener);
          out.add(t.id);
          grew = true;
        }
      }
    }
    return out;
  }

  /**
   * Every service worker on the given sites (registrable domains)
   * unregistered, and its origin's workers and Cache Storage cleared;
   * cookies and logins kept. One planted before a site was a credential
   * site could catch a fill as it is sent. Fills wait for it, and a site
   * whose clearing failed (or has not run) takes no fill until one works.
   * Nor does one cleared while a page was open on it that may hold code the
   * site did not write: that page can plant another worker later, so the
   * site is cleared again once it has gone. No page is closed for this,
   * since the owner may have typed in it.
   */
  purgeWorkers(domains: readonly string[]): Promise<void> {
    if (domains.length === 0) return this.purging;
    for (const domain of domains) this.unpurged.add(domain);
    const sites = new Set(domains);
    this.purging = this.purging.then(() => this.purgeNow(sites)).catch((err: unknown) => this.report(`service workers not cleared: ${err instanceof Error ? err.message : String(err)}`));
    return this.purging;
  }

  private async purgeNow(sites: ReadonlySet<string>): Promise<void> {
    // Chrome not attached: the sites stay uncleared, and the next attach clears every credential site's.
    if (!this.cdp.open) return;
    // Read before the clearing: a page gone by now plants nothing after it.
    const watched = new Set<string>();
    for (const domain of sites) {
      this.watched.delete(domain);
      if (await this.suspectOpen(domain)) watched.add(domain);
    }
    // The ServiceWorker and Storage domains live on a page: one of KOS's own, made and closed for this, kept out of the tab list.
    this.makingInternal++;
    let targetId: string;
    try {
      targetId = String((await this.cdp.send("Target.createTarget", { url: INTERNAL_URL, background: true, newWindow: false }))["targetId"] ?? "");
      this.internal.add(targetId);
    } finally {
      this.makingInternal--;
    }
    try {
      const { sessionId } = (await this.cdp.send("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
      const scopes = new Set<string>();
      /** Each site's pages (by target) a worker ran as the clearing went, which it may have served. */
      const served = new Map<string, Set<string>>();
      let heard = (): void => undefined;
      const off = this.cdp.on((event) => {
        if (event.sessionId !== sessionId) return;
        for (const v of event.method === "ServiceWorker.workerVersionUpdated" ? ((event.params["versions"] as { scriptURL?: string; status?: string; controlledClients?: string[] }[] | undefined) ?? []) : []) {
          // One cleared before is told of for a while, with the pages it had then.
          if (v.status === "redundant") continue;
          const domain = domainOf(v.scriptURL ?? "");
          served.set(domain, new Set([...(served.get(domain) ?? []), ...(v.controlledClients ?? [])]));
        }
        if (event.method !== "ServiceWorker.workerRegistrationUpdated") return;
        for (const r of (event.params["registrations"] as { scopeURL?: string; isDeleted?: boolean }[] | undefined) ?? []) if (r.scopeURL && !r.isDeleted) scopes.add(r.scopeURL);
        heard();
      });
      const failed = new Set<string>();
      try {
        // Enabling it lists every registration in the profile, in a burst: taken once it goes quiet.
        await this.cdp.send("ServiceWorker.enable", {}, sessionId);
        let late = false;
        const deadline = setTimeout(() => ((late = true), heard()), WORKERS_LIST_MS);
        try {
          for (let quiet = false; !quiet; ) {
            quiet = !(await new Promise<boolean>((r) => ((heard = () => r(true)), setTimeout(() => r(false), WORKERS_QUIET_MS))));
            if (late) throw new Error("the list of service workers never went quiet");
          }
        } finally {
          clearTimeout(deadline);
        }
        for (const scope of scopes) {
          const url = new URL(scope);
          const domain = domainOf(scope);
          if (!sites.has(domain)) continue;
          try {
            await this.cdp.send("ServiceWorker.unregister", { scopeURL: scope }, sessionId);
            await this.cdp.send("Storage.clearDataForOrigin", { origin: url.origin, storageTypes: "service_workers,cache_storage" }, sessionId);
          } catch (err) {
            failed.add(domain);
            this.report(`service worker at ${scope} not cleared: ${err instanceof Error ? err.message : String(err)}`);
          } finally {
            // Every document that began before the clearing ended may have been served by the worker (and clearing hides that it was): none takes a fill.
            this.workersFound.set(domain, this.tick());
          }
        }
      } finally {
        off();
      }
      for (const domain of sites) {
        if (await this.suspectServed(domain, served.get(domain))) watched.add(domain);
        if (failed.has(domain)) continue;
        this.workersPurged.set(domain, this.tick());
        if (watched.has(domain)) {
          this.watched.add(domain);
          continue;
        }
        this.unpurged.delete(domain);
        this.suspects.clean(domain);
      }
    } finally {
      await this.cdp.send("Target.closeTarget", { targetId }).catch(() => undefined);
    }
  }

  /** Every frame of a tab now, as the browser has them; undefined when it does not say in time. */
  private async framesOf(tab: string): Promise<FrameInfo[] | undefined> {
    try {
      const sessionId = await this.sessionFor(tab);
      const { frames } = await frameTrees({
        send: (method, params) => this.cdp.send(method, params, sessionId, FRAMES_MS),
        frame: (id) => {
          const line = this.frameLine(tab, id);
          return line && ((method, params) => line.send(method, params, FRAMES_MS));
        },
        frames: () => [...this.frameSessions.values()].flatMap((f) => (f.tab === tab ? [f.frame] : [])),
      });
      return [...frames.values()];
    } catch {
      return undefined;
    }
  }

  /** Whether a page that could plant a worker on a site is open. A tab that does not answer is taken as one. */
  private async suspectOpen(domain: string): Promise<boolean> {
    for (const tab of this.suspects.on(domain)) {
      const frames = this.targets.has(tab) ? await this.framesOf(tab) : [];
      if (!frames || this.suspects.shows(tab, frames, domain)) return true;
    }
    return false;
  }

  /** The documents a site's cleared workers ran (by target) marked, since a worker can serve a page with code of its own; whether there are any. */
  private async suspectServed(domain: string, clients: ReadonlySet<string> = new Set()): Promise<boolean> {
    const tabs = new Set([...clients].map((id) => [...this.frameSessions.values()].find((f) => f.frame === id)?.tab ?? id));
    for (const tab of tabs) {
      if (!this.targets.has(tab)) continue;
      const frames = await this.framesOf(tab);
      if (!frames) this.suspects.reach(tab, domain);
      for (const f of frames ?? []) if (domainOf(f.origin) === domain) this.suspect(tab, f.loader, domain);
    }
    return this.suspectOpen(domain);
  }

  /**
   * An agent opens a page in a tab: where the page left or the one opened is
   * on a site not known to be cleared, the old page goes first and the site
   * is cleared then, before the new one loads. Cleared with either there, a
   * worker of the site's own could not be told from one planted.
   */
  private async clearAhead(tab: string, url: string): Promise<void> {
    const uncleared = (): string[] => [...new Set([domainOf(url), domainOf(this.targets.get(tab)?.url ?? "")])].filter((d) => this.unpurged.has(d));
    if (uncleared().length === 0) return;
    await this.purging;
    const domains = uncleared();
    if (domains.length === 0) return;
    // One that will not go is still there to be found, and the site stays uncleared.
    await this.cdp.send("Page.navigate", { url: "about:blank" }, await this.sessionFor(tab)).catch(() => undefined);
    await this.purgeWorkers(domains);
  }

  /**
   * Why a frame on `origin` of a document that began at `loadedAt` takes
   * no fill, if it does not: its site's service workers were not cleared,
   * or the document is from before they were and may still run through one.
   */
  private async workerBar(origin: string, loadedAt: number, controlled: boolean): Promise<string | undefined> {
    const domain = domainOf(origin);
    if (!domain) return undefined;
    const stale = (): string | undefined => {
      const found = this.workersFound.get(domain);
      const purged = this.workersPurged.get(domain);
      return (found !== undefined && loadedAt <= found) || (controlled && purged !== undefined && loadedAt <= purged)
        ? `the page was loaded before a service worker on ${domain} was cleared, and may still run through it`
        : undefined;
    };
    const before = stale();
    if (before) return before;
    // Not cleared yet (a clearing failed, never ran, or a page that could undo it was open): tried once more now.
    if (this.unpurged.has(domain)) await this.purgeWorkers([domain]);
    const now = stale();
    if (now) return now;
    if (!this.unpurged.has(domain)) return undefined;
    if (this.watched.has(domain)) return `another tab has a page of ${domain} from before its service workers were cleared, which could plant one that catches what is filled; that tab must be closed or taken to another page first (the owner can)`;
    return `the service workers on ${domain} could not be cleared, and one could catch what is filled`;
  }

  /** The tabs a tab shares its secrets with: its conversation's, popups among them. None for a tab of no one's. */
  private kinOf(tab: string): Kin | undefined {
    const conversationId = [...this.bindings].find(([, b]) => b.tabs.has(tab))?.[0];
    if (conversationId === undefined) return undefined;
    let values = this.filled.get(conversationId);
    if (!values) this.filled.set(conversationId, (values = []));
    return { values, holding: () => this.tabsOf(conversationId).some((t) => this.pages.get(t)?.holdsSecret() === true) };
  }

  /**
   * The owner takes a tab: their clicks and keys are the only ones on it, and
   * an agent's hands wait until they let go. `holder` is the window that took
   * it, so one closing lets go of what it held.
   */
  hold(tab: string, holder: string): void {
    if (!this.targets.has(tab)) throw new Error("no such tab");
    this.held.set(tab, holder);
    this.used(tab);
    this.moved(tab);
    this.emitTabs();
  }

  /** The owner lets go of a tab, from the window that took it. */
  release(tab: string, holder: string): void {
    if (this.held.get(tab) !== holder) return;
    this.letGo(tab);
  }

  /** A window of the owner's closed: every tab it held is let go. */
  releaseAll(holder: string): void {
    for (const [tab, by] of [...this.held]) if (by === holder) this.letGo(tab);
  }

  /** The owner is at work in a tab: whoever's it is, it is not idle. */
  private used(tab: string): void {
    for (const b of this.bindings.values()) if (b.tabs.has(tab)) b.lastUsed = this.now();
  }

  private moved(tab: string): void {
    this.moves.set(tab, (this.moves.get(tab) ?? 0) + 1);
  }

  /** Where a conversation's tab is, and how often its page has moved under it. */
  spot(conversationId: string): { tab: string; url: string; moved: number } | undefined {
    const tab = this.tabOf(conversationId);
    return tab ? { tab, url: this.targets.get(tab)?.url ?? "", moved: this.moves.get(tab) ?? 0 } : undefined;
  }

  private letGo(tab: string): void {
    this.used(tab);
    this.moved(tab);
    this.held.delete(tab);
    const waiting = this.waiters.get(tab);
    this.waiters.delete(tab);
    for (const wake of waiting ?? []) wake();
    this.emitTabs();
  }

  /**
   * Until the owner lets go of a tab: at once when they have not taken it.
   * True when it waited. One that waits longer than an agent should is told
   * the owner still has it; one stopped stops waiting, and the tab no longer
   * shows it waiting.
   */
  private async whileHeld(tab: string, signal?: AbortSignal): Promise<boolean> {
    if (!this.held.has(tab) || signal?.aborted) return false;
    const waiting = this.waiters.get(tab) ?? new Set<() => void>();
    this.waiters.set(tab, waiting);
    let wake: () => void = () => undefined;
    const ended = await new Promise<"freed" | "late" | "stopped">((resolve) => {
      const done = (how: "freed" | "late" | "stopped"): void => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stopped);
        resolve(how);
      };
      const stopped = (): void => done("stopped");
      const timer = setTimeout(() => done("late"), this.options.holdWaitMs ?? HOLD_WAIT_MS);
      signal?.addEventListener("abort", stopped, { once: true });
      wake = () => done("freed");
      waiting.add(wake);
      this.emitTabs();
    });
    waiting.delete(wake);
    if (ended === "stopped") {
      this.emitTabs();
      return false;
    }
    if (ended === "late") {
      this.emitTabs();
      throw new Error("the owner has taken this tab and has not let go; tell them what you were doing, or try again later");
    }
    return true;
  }

  /**
   * A new tab in a window of its own: the owner's, or a conversation's own
   * next to the ones it has, which it is then on.
   */
  async openTab(url = "about:blank", owner?: string): Promise<string> {
    await this.ensure();
    const result = await this.cdp.send("Target.createTarget", { url, newWindow: true });
    const target = String(result["targetId"] ?? "");
    if (!target) throw new Error("Chrome made no tab");
    if (!this.targets.has(target)) this.targets.set(target, { id: target, title: "", url, type: "page" });
    if (owner) this.take(owner, target);
    this.emitTabs();
    return target;
  }

  /**
   * A conversation moves to a tab that is open: one the owner pointed at,
   * or another's. A tab is one conversation's at a time, so whoever had it
   * is moved to another of theirs, or starts afresh on their next call.
   * Another's tab the owner holds (a handoff, a payment) is not taken, nor
   * one of a conversation that filled a secret in any of its tabs: a page
   * there may echo it, and a popup can reach its opener.
   */
  useTab(conversationId: string, target: string): void {
    const t = this.targets.get(target);
    if (!t || t.type !== "page" || this.internal.has(target)) throw new Error("no such tab");
    const other = [...this.bindings].find(([id, b]) => id !== conversationId && b.tabs.has(target))?.[0];
    if (other !== undefined && this.held.has(target)) throw new Error("that tab is another conversation's, and the owner has it now; open a tab of your own; it shares this browser's sign-ins");
    if (other !== undefined && (this.filled.get(other)?.length || this.secrets.get(target)?.filled.length)) {
      throw new Error("that tab is another conversation's, and a secret was filled in its tabs; open a tab of your own; it shares this browser's sign-ins");
    }
    this.take(conversationId, target);
    this.emitTabs();
  }

  private take(owner: string, target: string): void {
    for (const [conversationId, b] of this.bindings) {
      if (conversationId === owner || !b.tabs.has(target)) continue;
      b.tabs.delete(target);
      if (b.target === target) this.move(conversationId, b);
    }
    const b = this.bindings.get(owner) ?? { target, lastUsed: 0, tabs: new Set<string>() };
    b.target = target;
    b.tabs.add(target);
    b.lastUsed = this.now();
    this.bindings.set(owner, b);
  }

  /** A conversation's tab went: on to another of its tabs, or out of the list. */
  private move(conversationId: string, b: Binding): void {
    const next = [...b.tabs].find((tab) => this.targets.has(tab));
    if (next) b.target = next;
    else {
      this.bindings.delete(conversationId);
      this.filled.delete(conversationId);
    }
  }

  /** A tab is gone: whoever had it moves on. */
  private forget(target: string): void {
    if (this.held.has(target)) this.letGo(target);
    this.targets.delete(target);
    this.sessions.delete(target);
    this.forgetFrames(target);
    this.pages.delete(target);
    this.secrets.delete(target);
    this.moves.delete(target);
    this.waiters.delete(target);
    this.scripted.delete(target);
    this.reached.delete(target);
    this.suspects.forget(target);
    this.internal.delete(target);
    for (const [conversationId, b] of [...this.bindings]) {
      if (!b.tabs.has(target)) continue;
      b.tabs.delete(target);
      if (b.target === target) this.move(conversationId, b);
    }
  }

  /** Close one tab, whosever it is. */
  async closeTab(target: string): Promise<void> {
    if (!this.targets.has(target)) throw new Error("no such tab");
    await this.cdp.send("Target.closeTarget", { targetId: target });
    this.forget(target);
    this.emitTabs();
  }

  /** Send a tab somewhere, as the address bar does. */
  async navigate(tab: string, url: string): Promise<void> {
    if (!this.targets.has(tab)) throw new Error("no such tab");
    // The web only, as for an agent: a tab sent to a file would show it to whoever works in the tab next.
    const address = urlFor(url);
    const sessionId = await this.sessionFor(tab);
    const result = await this.cdp.send("Page.navigate", { url: address }, sessionId);
    if (typeof result["errorText"] === "string" && result["errorText"]) throw new Error(result["errorText"]);
  }

  /** Back or forward through a tab's history. False when there is nowhere to go. */
  async history(tab: string, delta: -1 | 1): Promise<boolean> {
    if (!this.targets.has(tab)) throw new Error("no such tab");
    const sessionId = await this.sessionFor(tab);
    const got = await this.cdp.send("Page.getNavigationHistory", {}, sessionId);
    const entries = (got["entries"] as { id: number }[] | undefined) ?? [];
    const at = typeof got["currentIndex"] === "number" ? got["currentIndex"] : -1;
    const entry = entries[at + delta];
    if (!entry) return false;
    await this.cdp.send("Page.navigateToHistoryEntry", { entryId: entry.id }, sessionId);
    return true;
  }

  async reload(tab: string): Promise<void> {
    if (!this.targets.has(tab)) throw new Error("no such tab");
    await this.cdp.send("Page.reload", {}, await this.sessionFor(tab));
  }

  /**
   * Chrome closed and started again, so a changed launch setting (the
   * window shown, a binary, extensions) takes effect. Every tab goes with
   * it; each conversation gets a fresh one on its next call. Sign-ins stay.
   */
  async restart(): Promise<void> {
    await this.keepLogins().catch(() => 0);
    if (this.cdp.open) {
      await this.cdp.send("Browser.close").catch(() => undefined);
      // Closed properly, as at shutdown, so what it writes as it closes is written before any signal.
      await this.options.chrome.waitExit(CLOSE_MS);
    }
    await this.options.chrome.stop();
    this.onChromeGone();
    await this.ensure();
  }

  /** A conversation is browsing: its tabs are not idle. */
  touch(conversationId: string): void {
    const b = this.bindings.get(conversationId);
    if (b) b.lastUsed = this.now();
  }

  /** Session cookies given an expiry, so the next start is still signed in. How many there were. */
  async keepLogins(): Promise<number> {
    if (!this.cdp.open) return 0;
    const got = await this.cdp.send("Storage.getCookies", {});
    const kept = keptSessionCookies((got["cookies"] as CdpCookie[] | undefined) ?? [], this.now());
    if (kept.length) await this.cdp.send("Storage.setCookies", { cookies: kept });
    return kept.length;
  }

  /**
   * Close the tabs of conversations nothing has used for a while, so a
   * browser that served twenty agents today is not twenty windows tonight.
   * One whose tabs went is given a fresh one the next time it browses.
   * The owner's own tabs are nobody's and stay until they close them, and
   * so does every tab of a conversation the owner holds or watches one of.
   */
  async closeIdle(maxIdleMs: number, keep: (conversationId: string) => boolean = () => false): Promise<string[]> {
    if (!this.cdp.open) return [];
    const closed: string[] = [];
    const cutoff = this.now() - maxIdleMs;
    for (const [conversationId, b] of [...this.bindings]) {
      if (b.lastUsed > cutoff || keep(conversationId) || [...b.tabs].some((tab) => this.held.has(tab) || this.watches.has(tab))) continue;
      this.bindings.delete(conversationId);
      this.filled.delete(conversationId);
      for (const tab of b.tabs) {
        await this.cdp.send("Target.closeTarget", { targetId: tab }).catch(() => undefined);
        closed.push(tab);
      }
    }
    if (closed.length) this.emitTabs();
    return closed;
  }

  /** Watch: the tab list and status always; frames of `tab` when one is named. */
  subscribe(listener: BrowserListener, tab?: string): () => void {
    this.listeners.add(listener);
    listener({ type: "status", status: this.status() });
    listener({ type: "tabs", tabs: this.tabs() });
    void this.ensure().catch((err: unknown) => this.report(`not attached: ${err instanceof Error ? err.message : String(err)}`));
    let unwatch: (() => void) | undefined;
    if (tab) unwatch = this.watch(tab, listener);
    return () => {
      this.listeners.delete(listener);
      unwatch?.();
    };
  }

  /**
   * One picture of a tab, small enough to send anywhere: what an approval
   * shows, and what a step keeps. Base64 JPEG, its longer side at most `maxEdge`.
   */
  async capture(tab: string, maxEdge = 900): Promise<string | undefined> {
    if (!this.targets.has(tab)) return undefined;
    // A tab whose conversation filled a secret anywhere is pictured masked, or not at all.
    const page = await this.page(tab);
    return page.masked((format) => this.shoot(tab, maxEdge, format), PICTURE.quality).catch(() => undefined);
  }

  /** The tab's viewport, its longer side at most `maxEdge`: as a JPEG, or as a PNG for a picture to be painted over first. */
  private async shoot(tab: string, maxEdge: number, format: "png" | "jpeg"): Promise<PageShot | undefined> {
    const sessionId = await this.sessionFor(tab);
    const metrics: Record<string, unknown> = await this.cdp.send("Page.getLayoutMetrics", {}, sessionId).catch(() => ({}));
    const size = (metrics["cssVisualViewport"] ?? metrics["layoutViewport"] ?? {}) as Record<string, unknown>;
    const num = (key: string): number => (typeof size[key] === "number" ? (size[key] as number) : 0);
    const [width, height] = [num("clientWidth"), num("clientHeight")];
    const scale = Math.min(1, maxEdge / Math.max(width, height, 1));
    // A clip is in the document's coordinates: the part drawn now is at the visual viewport's place in it, however far the page is scrolled.
    const clip = width && height ? { x: num("pageX"), y: num("pageY"), width, height, scale } : undefined;
    const shot: Record<string, unknown> = await this.cdp
      .send("Page.captureScreenshot", { format, ...(format === "jpeg" ? { quality: PICTURE.quality } : {}), ...(clip ? { clip } : {}) }, sessionId)
      .catch(() => ({}));
    return typeof shot["data"] === "string" && shot["data"] ? { data: shot["data"], width, height } : undefined;
  }

  /** The host of the page a conversation's tab is on, if it has one. */
  siteOf(conversationId: string): string | undefined {
    const tab = this.tabOf(conversationId);
    const url = tab ? this.targets.get(tab)?.url : undefined;
    if (!url || url === "about:blank") return undefined;
    try {
      return new URL(url).host || undefined;
    } catch {
      return undefined;
    }
  }

  /** Pass a watcher's input to a tab. */
  async input(tab: string, raw: unknown): Promise<void> {
    const command = inputCommand(parseInput(raw));
    if (!this.targets.has(tab)) throw new Error("no such tab");
    this.used(tab);
    const sessionId = await this.sessionFor(tab);
    await this.cdp.send(command.method, command.params, sessionId);
  }

  /**
   * KOS stopping: sign-ins kept, and Chrome closed properly and waited for,
   * since a Chrome killed with KOS loses what it had not yet written (the
   * cookies of the last half minute among it). A Chrome too busy to say what
   * its cookies are is asked to close all the same, and one this end
   * had lost touch with is closing by itself, its line gone. Either is told
   * to quit by signal only once that time is up: a signal cuts the close
   * short, and now and then a cookie with it. KOS waits until it has gone,
   * since in a container it ends when KOS does, and starts no other.
   */
  async shutdown(): Promise<void> {
    this.closed = "KOS is stopping";
    if (this.cdp.open) {
      await within(this.keepLogins().catch(() => 0), LAST_KEEP_MS);
      void this.cdp.send("Browser.close", {}, undefined, CLOSE_MS).catch(() => undefined);
    }
    // One still starting has nothing to write, and its line is not cut.
    if (this.options.chrome.state !== "starting") await this.options.chrome.waitExit(CLOSE_MS);
    await this.options.chrome.stop();
    this.close();
  }

  close(): void {
    this.closed ??= "the live view is closed";
    this.stopKeeping();
    this.cdp.close();
    this.targets.clear();
    this.watches.clear();
    this.sessions.clear();
    this.frameSessions.clear();
    this.pages.clear();
    this.secrets.clear();
    this.bindings.clear();
  }

  private stopKeeping(): void {
    if (this.keeping) clearInterval(this.keeping);
    this.keeping = null;
  }

  private async attach(): Promise<void> {
    this.cdp.attach(await this.options.chrome.ensure(), () => this.onChromeGone());
    const listed = await this.cdp.send("Target.getTargets");
    this.targets.clear();
    for (const info of (listed["targetInfos"] as Record<string, unknown>[] | undefined) ?? []) this.remember(info);
    await this.cdp.send("Target.setDiscoverTargets", { discover: true });
    // A worker planted on a credential site while KOS was away is cleared before anything is filled: fills wait for it, the rest need not.
    void this.purgeWorkers(this.options.workerSites?.() ?? []);
    // Downloads land in the staging folder named by guid, and Chrome says
    // when each is done, so KOS can move it to where it belongs.
    if (this.options.downloadsDir) {
      await this.cdp
        .send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: this.options.downloadsDir, eventsEnabled: true })
        .catch((err: unknown) => this.report(`downloads not set up: ${err instanceof Error ? err.message : String(err)}`));
    }
    // Extensions are loaded over the protocol: branded Chrome ignores --load-extension.
    for (const path of this.options.config().extensions) {
      await this.cdp.send("Extensions.loadUnpacked", { path }).catch((err: unknown) => this.report(`extension ${path} not loaded: ${err instanceof Error ? err.message : String(err)}`));
    }
    this.stopKeeping();
    this.keeping = setInterval(() => void this.keepLogins().catch(() => 0), KEEP_LOGINS_MS);
    this.keeping.unref?.();
    this.emit({ type: "status", status: this.status() });
    this.emitTabs();
  }

  private onChromeGone(): void {
    this.stopKeeping();
    for (const tab of [...this.held.keys()]) this.letGo(tab);
    this.options.chrome.lost();
    this.cdp.close();
    for (const [tab, watch] of this.watches) {
      for (const listener of watch.listeners) listener({ type: "gone", tab });
    }
    this.watches.clear();
    this.sessions.clear();
    this.frameSessions.clear();
    this.pages.clear();
    this.secrets.clear();
    this.scripted.clear();
    this.reached.clear();
    this.suspects.clear();
    this.internal.clear();
    this.targets.clear();
    this.bindings.clear();
    this.emit({ type: "status", status: this.status() });
    this.emitTabs();
  }

  private remember(info: Record<string, unknown>): void {
    const id = typeof info["targetId"] === "string" ? info["targetId"] : "";
    if (!id) return;
    const opener = typeof info["openerId"] === "string" && info["openerId"] ? info["openerId"] : undefined;
    this.targets.set(id, {
      id,
      title: typeof info["title"] === "string" ? info["title"] : "",
      url: typeof info["url"] === "string" ? info["url"] : "",
      type: typeof info["type"] === "string" ? info["type"] : "page",
      ...(opener ? { opener } : {}),
    });
  }

  /** A popup is the tab of whoever's page opened it, beside the one they are on. */
  private adoptPopup(tab: string, opener: string): void {
    // A popup of a page a script ran in, or could reach, is within that script's reach.
    if (this.reached.has(opener) || (this.scripted.get(opener)?.size ?? 0) > 0) this.reached.add(tab);
    this.suspects.adopt(tab, opener);
    for (const b of this.bindings.values()) {
      if (b.tabs.has(opener)) {
        b.tabs.add(tab);
        return;
      }
    }
  }

  private onEvent(event: CdpEvent): void {
    if (event.sessionId) {
      for (const [tab, sessionId] of this.sessions) {
        if (sessionId === event.sessionId) this.pages.get(tab)?.handle(event);
      }
      // A frame of another process: heard only for where its frames went, for the hands' worlds in them.
      const child = this.frameSessions.get(event.sessionId);
      if (child) this.pages.get(child.tab)?.handle(event, child.frame);
    }
    switch (event.method) {
      case "Target.attachedToTarget":
        if (event.sessionId) this.frameAttached(event.sessionId, event.params);
        return;
      case "Target.targetCreated":
      case "Target.targetInfoChanged": {
        const info = event.params["targetInfo"] as Record<string, unknown> | undefined;
        if (info) {
          this.remember(info);
          const made = this.targets.get(String(info["targetId"] ?? ""));
          if (event.method === "Target.targetCreated" && made && this.makingInternal > 0 && made.url === INTERNAL_URL && !made.opener) this.internal.add(made.id);
          if (event.method === "Target.targetCreated" && made?.opener) this.adoptPopup(made.id, made.opener);
          if (!made || !this.internal.has(made.id)) this.emitTabs();
        }
        return;
      }
      case "Target.targetDestroyed": {
        const id = String(event.params["targetId"] ?? "");
        this.forget(id);
        const watch = this.watches.get(id);
        if (watch) {
          for (const listener of watch.listeners) listener({ type: "gone", tab: id });
          this.watches.delete(id);
        }
        this.emitTabs();
        return;
      }
      case "Browser.downloadWillBegin": {
        // The main frame's id is its tab's id, which says whose download it is.
        const guid = String(event.params["guid"] ?? "");
        if (!guid) return;
        const frame = String(event.params["frameId"] ?? "");
        const owner = [...this.bindings].find(([, b]) => b.tabs.has(frame))?.[0];
        this.downloads.set(guid, {
          url: typeof event.params["url"] === "string" ? event.params["url"] : "",
          suggestedFilename: typeof event.params["suggestedFilename"] === "string" ? event.params["suggestedFilename"] : "download",
          ...(owner ? { conversationId: owner } : {}),
        });
        return;
      }
      case "Browser.downloadProgress": {
        const guid = String(event.params["guid"] ?? "");
        const state = event.params["state"];
        const started = this.downloads.get(guid);
        if (!started || (state !== "completed" && state !== "canceled")) return;
        this.downloads.delete(guid);
        if (state === "completed" && this.options.downloadsDir) {
          this.options.onDownload?.({ guid, ...started, stagingPath: `${this.options.downloadsDir}/${guid}` });
        }
        return;
      }
      case "Target.detachedFromTarget": {
        // The tab's hands go with its session: a new one is attached, and set up, on next use, holding what the tab held.
        const sessionId = String(event.params["sessionId"] ?? "");
        for (const [tab, s] of this.sessions) {
          if (s !== sessionId) continue;
          this.sessions.delete(tab);
          this.forgetFrames(tab);
          this.pages.delete(tab);
        }
        const child = this.frameSessions.get(sessionId);
        if (child) {
          this.frameSessions.delete(sessionId);
          this.pages.get(child.tab)?.partGone(child.frame);
        }
        // A cast on that session went with it: started again on a new one.
        for (const [tab, watch] of this.watches) {
          if (watch.sessionId !== sessionId) continue;
          watch.sessionId = undefined;
          void this.startCast(tab, watch).catch((err: unknown) => this.report(`screencast of ${tab} not started again: ${err instanceof Error ? err.message : String(err)}`));
        }
        return;
      }
      case "Page.navigatedWithinDocument":
        if (event.params["frameId"] && event.sessionId) for (const [tab, s] of this.sessions) if (s === event.sessionId && event.params["frameId"] === tab) this.moved(tab);
        return;
      case "Page.frameNavigated": {
        // A cross-site navigation swaps the renderer under the cast, and the
        // cast dies quietly with it. Started again for the new page.
        const frame = event.params["frame"] as Record<string, unknown> | undefined;
        if (!event.sessionId || !frame || frame["parentId"]) return;
        for (const [tab, s] of this.sessions) if (s === event.sessionId) this.moved(tab);
        const navigated = [...this.watches].find(([, w]) => w.sessionId === event.sessionId);
        if (navigated) void this.recast(navigated[0], navigated[1]);
        return;
      }
      case "Page.loadEventFired": {
        // The loaded page, pictured, since a still one casts nothing more.
        if (!event.sessionId) return;
        const loaded = [...this.watches].find(([, w]) => w.sessionId === event.sessionId);
        if (loaded) void this.picture(loaded[0], loaded[1]);
        return;
      }
      case "Page.screencastFrame": {
        if (!event.sessionId) return;
        const entry = [...this.watches].find(([, w]) => w.sessionId === event.sessionId);
        if (!entry) return;
        const [tab, watch] = entry;
        const meta = (event.params["metadata"] ?? {}) as Record<string, unknown>;
        const frame: BrowserFrame = {
          seq: ++watch.seq,
          data: typeof event.params["data"] === "string" ? event.params["data"] : "",
          width: typeof meta["deviceWidth"] === "number" ? meta["deviceWidth"] : 0,
          height: typeof meta["deviceHeight"] === "number" ? meta["deviceHeight"] : 0,
          at: typeof meta["timestamp"] === "number" ? Math.round(meta["timestamp"] * 1000) : this.now(),
        };
        void this.cdp.send("Page.screencastFrameAck", { sessionId: event.params["sessionId"] }, event.sessionId).catch(() => undefined);
        if (frame.data) this.deliver(tab, watch, frame);
        return;
      }
      default:
        return;
    }
  }

  private deliver(tab: string, watch: Watch, frame: BrowserFrame): void {
    watch.last = frame;
    for (const listener of watch.listeners) listener({ type: "frame", tab, frame });
  }

  /** A listener's hold on a tab's screencast; the cast runs while any hold does. */
  private watch(tab: string, listener: BrowserListener): () => void {
    // A tab from before a restart, or one that closed a moment ago: the
    // watcher is told it is gone and picks another; nothing to start.
    if (this.cdp.open && !this.targets.has(tab)) {
      listener({ type: "gone", tab });
      return () => undefined;
    }
    let watch = this.watches.get(tab);
    if (!watch) {
      watch = { listeners: new Set(), seq: 0 };
      this.watches.set(tab, watch);
    }
    watch.listeners.add(listener);
    if (watch.last) listener({ type: "frame", tab, frame: watch.last });
    const held = watch;
    void this.ensure()
      .then(() => this.startCast(tab, held))
      .catch((err: unknown) => this.report(`screencast of ${tab} not started: ${err instanceof Error ? err.message : String(err)}`));
    return () => {
      held.listeners.delete(listener);
      if (held.listeners.size === 0 && this.watches.get(tab) === held) {
        this.watches.delete(tab);
        if (held.sessionId) void this.cdp.send("Page.stopScreencast", {}, held.sessionId).catch(() => undefined);
      }
    };
  }

  private async startCast(tab: string, watch: Watch): Promise<void> {
    if (watch.sessionId || watch.starting) return watch.starting;
    watch.starting = (async () => {
      const sessionId = await this.sessionFor(tab);
      if (this.watches.get(tab) !== watch) return;
      watch.sessionId = sessionId;
      await this.cdp.send("Page.enable", {}, sessionId).catch(() => undefined);
      await this.recast(tab, watch);
    })().finally(() => {
      watch.starting = undefined;
    });
    return watch.starting;
  }

  /** Start (or start again) a tab's cast, and picture it once. */
  private async recast(tab: string, watch: Watch): Promise<void> {
    const sessionId = watch.sessionId;
    if (!sessionId || this.watches.get(tab) !== watch) return;
    // A cast that survived the navigation refuses to start twice; stopping
    // one that is not running is a no-op, so stop first either way.
    await this.cdp.send("Page.stopScreencast", {}, sessionId).catch(() => undefined);
    await this.cdp
      .send(
        "Page.startScreencast",
        { format: "jpeg", quality: 75, maxWidth: 1920, maxHeight: 1200, everyNthFrame: Math.max(1, Math.round(60 / this.maxFps)) },
        sessionId,
      )
      .catch((err: unknown) => this.report(`cast of ${tab}: ${err instanceof Error ? err.message : String(err)}`));
    await this.picture(tab, watch);
  }

  /**
   * One picture of the tab as it is, delivered as a frame. A still page
   * casts nothing until something on it moves, so the first look, and the
   * look after a load, are taken rather than waited for.
   */
  private async picture(tab: string, watch: Watch): Promise<void> {
    const sessionId = watch.sessionId;
    if (!sessionId || this.watches.get(tab) !== watch) return;
    const shot: Record<string, unknown> = await this.cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 75 }, sessionId).catch(() => ({}));
    const data = typeof shot["data"] === "string" ? shot["data"] : "";
    if (!data || this.watches.get(tab) !== watch) return;
    const metrics: Record<string, unknown> = await this.cdp.send("Page.getLayoutMetrics", {}, sessionId).catch(() => ({}));
    const size = (metrics["cssVisualViewport"] ?? metrics["layoutViewport"] ?? {}) as Record<string, unknown>;
    const width = typeof size["clientWidth"] === "number" ? size["clientWidth"] : 0;
    const height = typeof size["clientHeight"] === "number" ? size["clientHeight"] : 0;
    this.deliver(tab, watch, { seq: ++watch.seq, data, width, height, at: this.now() });
  }

  /** The CDP session for a tab, attached on first use, with its frames of other processes attached as they come. */
  private async sessionFor(tab: string): Promise<string> {
    const known = this.sessions.get(tab);
    if (known) return known;
    await this.ensure();
    const result = await this.cdp.send("Target.attachToTarget", { targetId: tab, flatten: true });
    const sessionId = String(result["sessionId"] ?? "");
    if (!sessionId) throw new Error("Chrome gave no session for the tab");
    this.sessions.set(tab, sessionId);
    await this.cdp.send("Target.setAutoAttach", FRAMES_ATTACHED, sessionId).catch((err: unknown) => this.report(`frames of other sites in ${tab} not attached: ${err instanceof Error ? err.message : String(err)}`));
    return sessionId;
  }

  /**
   * A frame of another process attached under a tab's session or one of its
   * frames': its frame events heard, and frames of other processes under it
   * attached in turn. Anything else attached is not KOS's.
   */
  private frameAttached(parent: string, params: Record<string, unknown>): void {
    const sessionId = String(params["sessionId"] ?? "");
    const info = params["targetInfo"] as { type?: unknown; targetId?: unknown; url?: unknown } | undefined;
    const tab = [...this.sessions].find(([, s]) => s === parent)?.[0] ?? this.frameSessions.get(parent)?.tab;
    if (!tab || !sessionId || info?.type !== "iframe" || typeof info.targetId !== "string") return;
    this.frameSessions.set(sessionId, { tab, frame: info.targetId, line: { send: (method, p, timeoutMs) => this.cdp.send(method, p, sessionId, timeoutMs) } });
    // Where its frames go is heard, for the hands' worlds there; a challenge's is let be.
    if (!isChallenge(typeof info.url === "string" ? info.url : "")) void this.cdp.send("Page.enable", {}, sessionId).catch(() => undefined);
    void this.cdp.send("Target.setAutoAttach", FRAMES_ATTACHED, sessionId).catch(() => undefined);
  }

  /**
   * The hands' line to a tab's frame of another process, by the frame's id:
   * none for a challenge's (Turnstile, reCAPTCHA), which looks for a
   * debugger, so it is kept attached but never looked into; pictures paint
   * it over whole.
   */
  private frameLine(tab: string, frame: string): Session | undefined {
    if (isChallenge(this.targets.get(frame)?.url ?? "")) return undefined;
    return [...this.frameSessions.values()].find((f) => f.tab === tab && f.frame === frame)?.line;
  }

  /** A tab's frames of other processes let go of, with its session. */
  private forgetFrames(tab: string): void {
    for (const [sessionId, f] of this.frameSessions) if (f.tab === tab) this.frameSessions.delete(sessionId);
  }

  private emitTabs(): void {
    this.emit({ type: "tabs", tabs: this.tabs() });
  }

  private emit(event: BrowserEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
