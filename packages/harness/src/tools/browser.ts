import { STEPS_MAX, VISIT_MAX, act, evaluate, look, stepsOf, touchesPage, urlFor, visit, whereOrNowhere, type OffLimits, type SeeOptions, type Seen, type Tab, type Then } from "@kos/browser";
import { BROWSE_GRANT_TOOL, GRANT_PURPOSE_MAX, GRANT_SEARCH_MAX, GRANT_SEARCHES_MAX, GRANT_SITES_MAX, ScreenMemory, actionsOf, grantMinutes, grantSearch, grantSite, runRefusal, withLines } from "@kos/shared";

import { caller, guestOrigin, isOwnerTurn, onGrant, onSite, onStepGate, scheduledJob, turnStop } from "../kernel/caller.js";
import type { KosModule, ModuleContext } from "../modules/loader.js";
import { notice, places } from "../ops/notice.js";
import type { WatchLook } from "../ops/watches.js";
import type { ToolOutput } from "../agent/registry.js";
import { addressesIn } from "../risk/beyondauto.js";
import { RISKY, SAFE, type ToolRisk } from "../risk/tiers.js";
import { kosPorts } from "../sandbox/jail.js";
import { reachesKos } from "./egress.js";

/**
 * The browser, as tools.
 *
 * Few of them, each doing a whole thing: a visit opens a page and looks; a
 * run of steps acts and looks; every one hands back the page as it is after,
 * a picture with a short index of what can be acted on, so the next call can
 * be the right one without a call in between to find out. The hands are
 * @kos/browser's; this is what the model is told, and how much each costs in
 * trust: looking is free, acting asks unless the site is trusted, and a
 * script in the page asks every time.
 */

/** A tab as the caller is told of it. */
export interface TabInfo {
  id: string;
  title: string;
  url: string;
  /** Another agent's, in words; absent for the caller's own and the owner's. */
  owner?: string;
  /** The caller's own. */
  mine?: boolean;
  /** The one the caller is on. */
  current?: boolean;
}

/**
 * A browser other than KOS's own that a conversation may be working in: the
 * owner's Chrome, through KOS for Chrome. While a conversation is, its
 * browser tools work there, on the tabs that browser gives it.
 */
/**
 * Where a conversation's tab is: which tab, its address, and a count that
 * moves each time its page may have changed under the agent (a navigation,
 * the owner taking the tab or letting it go).
 */
export interface PageSpot {
  tab: string;
  url: string;
  moved: number;
  /** The session the tab is driven in, where one is: a new session on the same tab is not the page last seen. */
  session?: string;
}

export interface BrowserElsewhere {
  /** Whether the conversation is working in it now. */
  active(conversationId: string): boolean;
  /**
   * Whether the conversation's browser is this one even before its session
   * starts: the chat of KOS for Chrome's side panel, whose "this tab" is the
   * owner's. Its browser calls never fall back to KOS's own browser.
   */
  claims?(conversationId: string): boolean;
  /** Start the conversation's session here, unasked by any tool, or say why it cannot; `signal` is the turn's Stop, which withdraws the ask. */
  ensure?(conversationId: string, signal?: AbortSignal): Promise<void>;
  /** Where the conversation's tab there is, if it has one. */
  spot(conversationId: string): PageSpot | undefined;
  /** The conversation's tab there, opened when it has none. */
  tab(conversationId: string): Promise<Tab>;
  tabs(conversationId: string): TabInfo[];
  tabsOf(conversationId: string): string[];
  useTab(conversationId: string, tab: string): Promise<void>;
  newTab(conversationId: string): Promise<string>;
  /** The host of the conversation's tab there, for its site's trust. */
  siteOf(conversationId: string): string | undefined;
  /** Whether the owner let the conversation's session act on this site without asking each step, when they allowed it. */
  actsAlone?(conversationId: string, site: string): boolean;
  /** A picture of the conversation's tab there, if it has one. */
  picture(conversationId: string, maxEdge: number): Promise<string | undefined>;
  /** What it is, in words for a result: "the owner's Chrome (Chrome on macOS)". */
  describe(conversationId: string): string;
  /** The paired device the conversation's session is on, for what a secret's use records and its ask shows. */
  device?(conversationId: string): { id: string; name: string } | undefined;
}

export interface BrowserToolsDeps {
  /** The caller's own tab, made the first time it browses. */
  tab: (opening?: readonly string[]) => Promise<Tab>;
  /** The open tabs, each with whose it is. */
  tabs?: () => TabInfo[];
  /** The ids of the caller's tabs, so a tab a step opened can be named. */
  mine?: () => string[];
  /** Move the caller to an open tab; it is the caller's from then on. */
  useTab?: (tab: string) => Promise<void>;
  /** A new tab of the caller's own, which it is then on. Returns its id. */
  newTab?: () => Promise<string>;
  /** Read a page in the caller's tab and compare it with the last reading under the same name. */
  watch?: (input: { url: string; name?: string; selector?: string; offLimits?: OffLimits }) => Promise<WatchLook>;
  /** Which browser the caller's tab is in, in words: KOS's own, or the owner's Chrome. */
  where?: () => string;
  /** Whether KOS's own browser can run on this host; read when the tools are registered, so their descriptions say where they work. */
  ownBrowser?: () => boolean;
  /** Give the calling chat a browsing grant, once the owner approved it; the words the model is told. */
  grant?: (grant: { sites: string[]; searches: string[]; purpose: string; minutes: number }) => string;
  /** The names KOS is reached by (a tailnet's, a tunnel's, its public URL's), which no step opens or works on. */
  ownHosts?: () => readonly string[];
  /** Of these hosts, those the owner never named in the calling chat: the card marks them as KOS's choice. */
  unnamed?: (sites: readonly string[]) => string[];
  /** Of these searches and hosts, those holding words of private data the chat read, and whether all were chosen after reading outside text with it: the card marks them. */
  exposing?: (texts: readonly string[]) => { exposes: string[]; chosenAfter: boolean };
}

/** A grant's sites as the model wrote them, each its registrable domain, or why one cannot be granted. */
function grantSitesOf(input: Record<string, unknown>, own: readonly string[] = []): { sites: string[] } | { refused: string } {
  const raw = Array.isArray(input["sites"]) ? input["sites"].filter((s): s is string => typeof s === "string" && s.trim() !== "") : [];
  if (raw.length === 0) return { refused: "name the sites the task will browse, as domains" };
  const sites: string[] = [];
  for (const one of raw) {
    const got = grantSite(one);
    if ("refused" in got) return { refused: got.refused };
    if (kosSite(got.site, own)) return { refused: `${got.site} is KOS itself, which a browsing grant never covers` };
    if (!sites.includes(got.site)) sites.push(got.site);
  }
  return sites.length > GRANT_SITES_MAX ? { refused: `a grant names at most ${GRANT_SITES_MAX} sites` } : { sites };
}

/** Whether a grant's site (it, or it with or without "www.") is a name KOS is reached by, on any port. */
function kosSite(site: string, own: readonly string[]): boolean {
  const bare = site.startsWith("www.") ? site.slice(4) : site;
  const names = new Set([site, bare, `www.${bare}`]);
  return [...names].some((name) => reachesKos(`https://${name}`, kosPorts(), own)) || own.some((o) => names.has(hostPart(o)));
}

/** An own-host entry's host, without its port. */
function hostPart(entry: string): string {
  return entry.trim().toLowerCase().replace(/:\d+$/, "").replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

/** A grant's searches as the model wrote them, each as KOS keeps it, or why they cannot be granted. */
function grantSearchesOf(input: Record<string, unknown>): { searches: string[] } | { refused: string } {
  const raw = Array.isArray(input["searches"]) ? input["searches"] : [];
  if (raw.some((q) => typeof q !== "string")) return { refused: "each search is a string" };
  const searches: string[] = [];
  for (const q of (raw as string[]).map(grantSearch)) {
    if (!q) return { refused: "a search is empty" };
    if (q.length > GRANT_SEARCH_MAX) return { refused: `a search is at most ${GRANT_SEARCH_MAX} characters` };
    if (!searches.some((s) => s.toLowerCase() === q.toLowerCase())) searches.push(q);
  }
  return searches.length > GRANT_SEARCHES_MAX ? { refused: `a grant names at most ${GRANT_SEARCHES_MAX} searches` } : { searches };
}

/** The task as the card shows it: one line, whole. */
function grantPurposeOf(input: Record<string, unknown>): string {
  return typeof input["purpose"] === "string" ? input["purpose"].replace(/\s+/g, " ").trim() : "";
}

/**
 * A browsing grant is the owner's for a task they are in: asked in their own
 * turn, never a guest's, a schedule's or work passed on from elsewhere, and
 * named in words the card shows whole.
 */
function grantRefusal(input: Record<string, unknown>, own: readonly string[]): string | false {
  if (!isOwnerTurn() || guestOrigin() !== undefined || scheduledJob() !== undefined) return "A browsing grant is asked for only in a chat the owner is in, in their own turn.";
  const sites = grantSitesOf(input, own);
  if ("refused" in sites) return `Not asked: ${sites.refused}.`;
  const searches = grantSearchesOf(input);
  if ("refused" in searches) return `Not asked: ${searches.refused}.`;
  const purpose = grantPurposeOf(input);
  if (!purpose) return "Not asked: say the task's purpose in one line.";
  if (purpose.length > GRANT_PURPOSE_MAX) return `Not asked: the purpose is one line the owner reads whole, at most ${GRANT_PURPOSE_MAX} characters.`;
  return false;
}

/** Said by a visit that went on to a new tab. */
const MOVED = "This is a new tab of yours: a script of yours could reach the old one from another window, and a saved secret may be filled here. The old tab is still open as it was.";

/** Said to a step that would open KOS's own dashboard or API in a browser. */
export const KOS_PAGE_REFUSED = "That address is KOS itself, on this machine: its dashboard is the owner's, and a browser step never opens it.";

/**
 * The guard that keeps a browser step off KOS itself: the addresses it
 * would open, and the tab it would work in, by where the browser says the
 * tab is. KOS is a local host at one of its ports, or any name it is
 * reached by (`own`), so a dashboard on a tailnet name, where the owner's
 * Chrome is signed in, is as closed as one on loopback.
 */
function kosGuard(own: () => readonly string[]): {
  /** For the hands: why a page is KOS's, checked at each step and each landing. */
  offLimits: OffLimits;
  notKos: (input: Record<string, unknown>) => string | false;
  awayFromKos: (tab: Tab) => Promise<Tab>;
  leaveKos: <T>(tab: Tab, seen: T) => Promise<T>;
} {
  const reaches = (url: string): boolean => reachesKos(url, kosPorts(), own());
  /** Whether a tab is on KOS now, by where the browser says it is: a redirect or a typed address alike. Throws when it does not say. */
  const onKos = async (tab: Tab): Promise<boolean> => {
    const { url } = await tab.page.whereAmI().catch(() => {
      throw new Error("could not confirm the tab is off KOS's dashboard; try again");
    });
    return reaches(url);
  };
  return {
    offLimits: (url) => (reaches(url) ? KOS_PAGE_REFUSED : undefined),
    notKos: (input) => {
      const urls = [...addressesIn(input), ...(Array.isArray(input["urls"]) ? input["urls"].filter((u): u is string => typeof u === "string") : [])];
      return urls.some(reaches) ? KOS_PAGE_REFUSED : false;
    },
    awayFromKos: async (tab) => {
      if (await onKos(tab)) throw new Error(KOS_PAGE_REFUSED);
      return tab;
    },
    // A tab that ended up on KOS itself is taken off it, and nothing it saw there is handed back.
    leaveKos: async (tab, seen) => {
      if (!(await onKos(tab))) return seen;
      await tab.page.goto("about:blank").catch(() => undefined);
      throw new Error(KOS_PAGE_REFUSED);
    },
  };
}

/**
 * Which browser these tools work in. Said plainly, since there are two
 * Chromes and a computer that has one too, and "the browser" was read as
 * the wrong one: the owner calls their own Chrome "the browser" as well.
 */
const WHERE =
  "These tools work in KOS's own browser: a Chrome KOS runs on its own host, which the owner only watches in the dashboard's " +
  "Browser window. It is not the owner's Chrome and not their computer. In the chat of KOS for Chrome's side panel they work in the owner's Chrome, " +
  "in the tab beside the panel, from the first call of a turn the owner said there (they allow it there; any other turn calls chrome.start), and never in KOS's own; elsewhere, while " +
  "this chat holds a paired Chrome (chrome.start: the owner's, or KOS's cloud browser), they work there instead. Each result says which browser it ran in. When " +
  "the owner names their Chrome (my Chrome, my browser, KOS in Chrome) or the cloud browser, call chrome.start first, naming it; when they name their computer " +
  "(my Mac, my screen, KOS in Mac), the work is computer.start's, even for a web page.";
const WHERE_SHORT = "In KOS's own browser, or in a paired Chrome (the owner's from its side panel, or the one chrome.start holds); the result says which.";
/**
 * The same, on a host where KOS's own browser cannot run (no Chrome where KOS
 * runs, as in the container on a VM): a paired Chrome is the only browser
 * these tools have, the owner's or KOS's cloud browser, so "no place named"
 * is not KOS's own.
 */
const WHERE_NO_OWN =
  "KOS's own browser is not available on this host: no Chrome is installed where KOS runs. These tools work only in a paired Chrome, " +
  "through KOS for Chrome: the owner's, in the chat of its side panel, in the tab beside the panel; or, in any other chat, the one chrome.start holds " +
  "(KOS's cloud browser or the owner's Chrome; with none named, the one the owner chose in Settings, Devices). " +
  "For web work with no place named, call chrome.start first; if no Chrome is paired or it is offline, say so in a line and stop. " +
  "When they name their computer (my Mac, my screen, KOS in Mac), the work is computer.start's, even for a web page.";
const WHERE_SHORT_NO_OWN = "Only in a paired Chrome, the owner's from its side panel or the one chrome.start holds: KOS's own browser is not available on this host.";

const THEN = { type: "string", enum: ["look", "snapshot", "read", "none"] };

function thenOf(input: Record<string, unknown>, fallback: Then): Then {
  const v = input["then"];
  return v === "look" || v === "snapshot" || v === "read" || v === "none" ? v : fallback;
}

function str(input: Record<string, unknown>, key: string): string | undefined {
  const v = input[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** The urls a visit was given: `url`, or `urls` for several in one call. */
function urlsOf(input: Record<string, unknown>): string[] {
  const many = Array.isArray(input["urls"]) ? input["urls"].filter((u): u is string => typeof u === "string" && u.trim() !== "").map((u) => u.trim()) : [];
  const one = str(input, "url");
  return [...(one ? [one] : []), ...many.filter((u) => u !== one)];
}

/** A page's result: its words, its pictures, and where it ended with what its look listed, for the asks that follow. */
function answer(seen: Seen): ToolOutput {
  const page = { ...(seen.url ? { url: seen.url } : {}), ...(seen.refs ? { refs: seen.refs } : {}), ...(seen.document ? { document: seen.document } : {}) };
  return { text: seen.text, ...(seen.images.length ? { images: seen.images } : {}), ...(seen.endUnseen ? { endUnseen: true } : {}), ...(Object.keys(page).length ? { page } : {}) };
}

export function createBrowserModule(deps: BrowserToolsDeps): KosModule {
  const { offLimits, notKos, awayFromKos, leaveKos } = kosGuard(() => deps.ownHosts?.() ?? []);
  const NOT_KOS: ToolRisk = { floor: "safe", refuse: notKos };
  /**
   * The last picture each chat was shown, so a page that has not changed
   * since goes as words and its index: the kernel's one memory for every
   * screen surface once active, so a computer's picture is never mistaken
   * for the page's.
   */
  let memory = new ScreenMemory();
  /** A look the chat asked for: its picture goes whatever, and is the one later looks are told from. */
  const always = (): SeeOptions => {
    const chat = caller.getStore();
    return chat ? { unchanged: (image) => (memory.showing(chat, image), false) } : {};
  };
  /** A look after an act: a picture only when the page changed since the last one. */
  const ifChanged = (): SeeOptions => {
    const chat = caller.getStore();
    return chat ? { unchanged: (image) => memory.unchanged(chat, image) } : {};
  };
  let unsubscribe: (() => void)[] = [];
  /** A result, said to have happened where it did. */
  const placed = (seen: Seen): ToolOutput => {
    const where = deps.where?.();
    return answer(where ? { ...seen, text: `In ${where}.\n${seen.text}`.trim() } : seen);
  };
  const placedText = (text: string): string => {
    const where = deps.where?.();
    return where ? `In ${where}.\n${text}` : text;
  };
  return {
    manifest: {
      name: "browser",
      version: "2.0.0",
      provides: [
        { kind: "tool", name: "browser.visit", version: "2.0.0" },
        { kind: "tool", name: "browser.act", version: "2.0.0" },
        { kind: "tool", name: "browser.look", version: "2.0.0" },
        { kind: "tool", name: "browser.eval", version: "1.0.0" },
        { kind: "tool", name: "browser.handoff", version: "1.0.0" },
        { kind: "tool", name: "browser.tabs", version: "1.0.0" },
        { kind: "tool", name: "browser.use_tab", version: "1.0.0" },
        { kind: "tool", name: "browser.new_tab", version: "1.0.0" },
        { kind: "tool", name: "browser.watch", version: "1.0.0" },
        ...(deps.grant ? [{ kind: "tool" as const, name: BROWSE_GRANT_TOOL, version: "1.0.0" }] : []),
      ],
    },
    deactivate() {
      for (const off of unsubscribe) off();
      unsubscribe = [];
    },
    async activate(ctx: ModuleContext) {
      // A new turn or query has not seen the last picture, so the next look sends it whole.
      memory = ctx.services?.screens ?? memory;
      const events = ctx.events;
      if (events) unsubscribe = [events.on("turn:start", (e) => memory.forget(e.conversationId)), events.on("query:fresh", (e) => memory.forget(e.conversationId))];
      const own = deps.ownBrowser?.() ?? true;
      const surface = own ? WHERE : WHERE_NO_OWN;
      const surfaceShort = own ? WHERE_SHORT : WHERE_SHORT_NO_OWN;
      ctx.registerTool(
        {
          name: "browser.visit",
          description:
            `${surface} ` +
            "Open a page in your tab and see it, in one call: a picture of the tab, the title and url, and an index of " +
            "what can be acted on, one line each with its @ref (a dialog's controls first). Read the page from the picture; act " +
            `with browser.act using the refs, which stay the same while the page does. \`urls\` visits up to ${VISIT_MAX} pages in one ` +
            'call. `then: "read"` returns the page as text with its links (for articles); `then: "snapshot"` the whole page as an ' +
            "outline; `scope` limits either to what a CSS selector names. A page still loading after 20 seconds is handed back " +
            'as it is, said to be still loading; `wait: "load"` waits for every resource first. Only http and https pages open.',
          inputSchema: {
            type: "object",
            properties: {
              url: { type: "string" },
              urls: { type: "array", items: { type: "string" }, description: `several pages in one call, at most ${VISIT_MAX}` },
              then: THEN,
              scope: { type: "string", description: "CSS selector to limit what is handed back to" },
              wait: { type: "string", enum: ["dom", "load"], description: "dom (default): the page can be read; load: every resource has loaded" },
            },
          },
        },
        async (input) => {
          const scope = str(input, "scope");
          const urls = urlsOf(input);
          const tab = await deps.tab(urls);
          const seen = await leaveKos(tab, await visit(tab, urls, { then: thenOf(input, "look"), ...(scope ? { scope } : {}), until: input["wait"] === "load" ? "load" : "dom", offLimits, ...always() }));
          return placed(tab.moved ? { ...seen, text: `${MOVED}\n${seen.text}` } : seen);
        },
        NOT_KOS,
      );

      ctx.registerTool(
        {
          name: "browser.act",
          description:
            `${surfaceShort} ` +
            "Do several things on the current page in one call, in order, then see the page as it is afterwards. `actions` is the " +
            "list (`steps` is its older name, still taken). Each is one " +
            "of {click: target}, {dblclick: target}, {rightclick: target}, {drag: {from, to}} (a card into a column, a handle along " +
            "its track; each end a target, or {target, x, y} for a place on it, 0 to 1 across and down), " +
            "{fill: {target, text}} (replaces what is there), {type: {target, text}} (adds to it), " +
            '{press: "Enter" | "Meta+a" | ...} or {press: {key, times}} to press it several times (arrows, Tab, Backspace; never Enter, Space or a shortcut like Alt+x, ' +
            "and it stops at the press that sends the page elsewhere), " +
            "{set: {target, value}} (a slider, the browser's or one the page draws, to a number; a date, time, number or colour " +
            "field to a value like 2027-03-14: one step, not arrow keys or a calendar's clicks), " +
            "{select: {target, values}}, {check: target}, {uncheck: target}, {hover: target}, " +
            '{scroll: "up" | "down" | "top" | "bottom" | target} ("bottom" goes on while the page grows, so a list that loads more as it is scrolled is followed to its end in one step), {open: url}, {go: "back" | "forward" | "reload"}, {wait: ms | {sleep: ms} | {text} | {selector} | {gone: text}}, ' +
            "{read: true | selector} (the page's text, or one part's, as it is at that point in the run: click and read in turn, " +
            '[{click: next}, {read: "table"}, {click: next}, {read: "table"}], brings back every page of a table in one call), ' +
            '{dialog: "accept" | "dismiss"} (how to answer the next dialog; by default an alert is closed and a confirm dismissed). ' +
            "A target is a @ref from the last look, a CSS selector, or a text selector: button:has-text('Submit'), text=Submit, " +
            "button:text-is('18') for words that are exactly that. " +
            "A step may be written as a line instead, which is the quickest to write: \"fill @e4 Ada Lovelace\", \"click @e9\", \"check @e5\", " +
            "\"press Enter\", \"press ArrowDown 5\", \"select @e3 Next week\", \"set @e7 40\", \"scroll bottom\", \"read\", \"read table\", " +
            "\"wait text Report ready\", \"open https://example.org\": the verb, then the target, then everything after it as the text, spaces and all. " +
            "Use the object only for a drag, and for a fill, type, set or select whose target (not its text) has a space in it. " +
            "Each step already waits for what it set off: a page it opened, the network going quiet. So do not add wait steps " +
            "after clicks or keys; each one is time the owner watches. Wait only for something you know is slow: for what you " +
            "expect, {wait: {text}}, or {wait: ms}, which is the most to wait: it ends as soon as the page has changed and gone still, " +
            "and says which, so read what it says before taking the job for done ({wait: {sleep: ms}} is a plain pause that nothing ends early). Put a whole sequence you can foresee in one call: every field of a " +
            "form and then its submit, or answer, then submit, then next. The run stops at a step that fails and says so, so " +
            "nothing is gained by looking in between. A click the page covers (a bar at its edge, a banner) is tried with the target in the middle of " +
            "the view and on other parts of it; only one covered everywhere is refused, naming what is in the way. Steps that only " +
            "look or move (open, go, hover, scroll, wait, read, dialog) run at once; the rest ask the owner unless the site is trusted. " +
            "If a step fails, the run stops and says what was done, why, and what the page offers now. `then` as for browser.visit: " +
            '"snapshot" or "read" when the words on the page are enough, which is quicker; "look" (the default) when how it looks ' +
            "matters (a page that has not changed since your last picture is said in words). " +
            'Say what the call is for in `intent`, a few words the owner reads as the step, like "open the Quizzes tab": without it ' +
            "they see only clicks and refs.",
          inputSchema: {
            type: "object",
            properties: {
              actions: { type: "array", items: {}, minItems: 1, maxItems: STEPS_MAX, description: "the steps in order, each a line like \"click @e9\" or an object with one key" },
              then: THEN,
              intent: { type: "string", description: "What these steps do, in a few words the owner will read, like 'open the Quizzes tab' or 'search for the engagement form'." },
            },
          },
        },
        async (input) => {
          // Refused here as at the guard's door: a call that reaches the tool another way is read no differently.
          const refused = runRefusal("browser.act", input);
          if (refused) throw new Error(refused);
          const steps = stepsOf(actionsOf(input, STEPS_MAX));
          const tab = await awayFromKos(await deps.tab());
          const before = new Set(deps.mine?.() ?? []);
          const site = onSite.getStore();
          const grant = onGrant.getStore();
          const gate = onStepGate.getStore();
          const seen = await leaveKos(tab, await act(tab, steps, thenOf(input, "look"), turnStop.getStore(), { ...ifChanged(), offLimits, ...(site ? { site } : {}), ...(grant ? { grant } : {}), ...(gate ? { gate: (step) => gate(step) } : {}) }));
          const opened = (deps.mine?.() ?? []).filter((t) => !before.has(t));
          const note = opened.length ? `\nIt opened ${opened.length === 1 ? `a tab, ${opened[0]}` : `tabs ${opened.join(", ")}`}; browser.use_tab works there.` : "";
          return placed({ ...seen, text: `${seen.text}${note}` });
        },
        // Asks only when a step touches the page. A watcher that waits four
        // seconds for a table to render was asking the owner every six hours.
        // A step written as a line is its object form before the refusal, the tier and the run read the call.
        { floor: "safe", shape: (input) => withLines("browser.act", input), escalate: (input) => (touchesPage(input) ? "clicks, types or fills on the page" : false), refuse: (input) => runRefusal("browser.act", input) ?? notKos(input) },
      );

      if (deps.grant) {
        const give = deps.grant;
        /*
         * One yes for a browsing task. The owner is asked every time (no
         * remembered yes, no Auto: `held`), sees the hosts, the exact
         * searches, the time and the purpose in the model's words, and the
         * grant covers that chat alone until it ends (risk/browsegrant.ts).
         */
        ctx.registerTool(
          {
            name: BROWSE_GRANT_TOOL,
            description:
              "Ask the owner once for a browsing task that visits a few sites (research, comparing prices, finding something). Name the exact " +
              "hosts (www.indigo.ca, shop.bookcity.ca; each covers itself with or without www), the exact searches the task will type, at most " +
              `${GRANT_SEARCHES_MAX} (the owner reads each one), the purpose in one line (a label, shown as your words), and the minutes (20 by ` +
              "default, at most 60). Approved, in this chat, in Ask and in Auto, these run without asking, at most 60 steps: opening a host's front " +
              "page (its bare address); clicking its links, tabs, pages of results and search filters by @ref from a look; typing one of the approved " +
              "searches, exactly, into its search box by @ref and pressing Enter. Nothing else: no other text, no address you build or copy (follow " +
              "links by clicking them), no selectors, no other host (a step to one asks, and the owner's yes adds it), no signing in, checkout, " +
              "other form or button, download, upload or script. Call it before the first visit of such a task; one live grant a chat, a new one replacing it.",
            inputSchema: {
              type: "object",
              properties: {
                sites: { type: "array", items: { type: "string" }, minItems: 1, maxItems: GRANT_SITES_MAX, description: "the exact hosts: www.indigo.ca, shop.bookcity.ca" },
                searches: { type: "array", items: { type: "string" }, maxItems: GRANT_SEARCHES_MAX, description: "the exact searches the task will type, each as the owner will read it" },
                purpose: { type: "string", description: "what the browsing is for, in one line the owner reads" },
                minutes: { type: "number", description: "how long it lasts, 20 by default, at most 60" },
              },
              required: ["sites", "searches", "purpose"],
            },
          },
          (input) => {
            const sites = grantSitesOf(input, deps.ownHosts?.() ?? []);
            const searches = grantSearchesOf(input);
            if ("refused" in sites) throw new Error(sites.refused);
            if ("refused" in searches) throw new Error(searches.refused);
            return give({ sites: sites.sites, searches: searches.searches, purpose: grantPurposeOf(input), minutes: grantMinutes(input["minutes"]) });
          },
          {
            floor: "risky",
            why: "lets KOS browse these sites in this chat without asking each step",
            held: () => "a browsing grant is the owner's to give for each task",
            detached: "never",
            refuse: (input) => grantRefusal(input, deps.ownHosts?.() ?? []),
            // What the owner says yes to is what is kept: the hosts and searches as granted, the minutes as bounded.
            // `unnamed`, `exposes` and `chosenAfter` are KOS's, never the model's: always set here.
            stamp: (input) => {
              const sites = grantSitesOf(input, deps.ownHosts?.() ?? []);
              const searches = grantSearchesOf(input);
              const hosts = "sites" in sites ? sites.sites : [];
              const qs = "searches" in searches ? searches.searches : [];
              return {
                ...input,
                ...("sites" in sites ? { sites: hosts } : {}),
                ...("searches" in searches ? { searches: qs } : {}),
                purpose: grantPurposeOf(input),
                minutes: grantMinutes(input["minutes"]),
                unnamed: deps.unnamed ? deps.unnamed(hosts) : hosts,
                ...(deps.exposing ? deps.exposing([...qs, ...hosts]) : { exposes: [], chosenAfter: false }),
              };
            },
          },
        );
      }

      ctx.registerTool(
        {
          name: "browser.look",
          description:
            `${surfaceShort} ` +
            "See your tab as it is now, without doing anything to it: the picture and the index of what can be acted on, as " +
            'browser.visit gives. `then: "snapshot"` for the whole outline instead, `then: "read"` for its text; `scope` narrows either.',
          inputSchema: { type: "object", properties: { then: THEN, scope: { type: "string" } } },
        },
        async (input) => placed(await look(await awayFromKos(await deps.tab()), thenOf(input, "look"), str(input, "scope"), always())),
        SAFE,
      );

      /*
       * A script in the page can do anything the page can, as the owner,
       * on whatever site the tab is on. Never trusted by site: it asks
       * every time.
       */
      ctx.registerTool(
        {
          name: "browser.eval",
          description:
            "Run JavaScript in your tab's page and get its answer back as text (JSON for objects); top-level await works, and the " +
            "answer is the last expression's value, as in a console (a top-level `return` works too). For what " +
            "the steps cannot do: reading a value a page keeps in a script, calling the page's own API. It asks the owner every time.",
          inputSchema: { type: "object", properties: { code: { type: "string" } }, required: ["code"] },
        },
        async (input) => {
          const code = str(input, "code");
          if (!code) throw new Error("code required");
          return placedText(await evaluate(await awayFromKos(await deps.tab()), code));
        },
        RISKY,
      );

      /*
       * The owner's hands. A login, a captcha, a payment, a consent: things
       * an agent must not do itself. The ask is queued like any risky call,
       * so the turn waits on the owner's answer; "approved" means the owner
       * has done it in the window, and the handler runs then, handing the
       * agent the page as they left it. Never remembered: each ask is its
       * own.
       */
      ctx.registerTool(
        {
          name: "browser.handoff",
          description:
            "Hand this tab to the owner for something you must not do yourself: a login, a two-factor code, a captcha, a payment, " +
            "a consent. Say plainly what you need them to do. Your turn waits until they say they are done, then continues with " +
            "the page as they left it; take a fresh look before acting on it. If they decline, say so and stop.",
          inputSchema: {
            type: "object",
            properties: { reason: { type: "string", description: "what you need the owner to do, in one line" } },
            required: ["reason"],
          },
        },
        async () => {
          const where = await whereOrNowhere((await deps.tab()).page);
          return `The owner has done it. The tab is now at ${where.url || "the same page"}${where.title ? ` (${where.title})` : ""}. Look again before you act.`;
        },
        RISKY,
      );

      /*
       * Tabs. The owner points at a tab with @tab: (theirs, or another
       * agent's), and an agent may want a second page open beside the first.
       * A tab is one agent's at a time; using one takes it.
       */
      ctx.registerTool(
        {
          name: "browser.tabs",
          description:
            `${surfaceShort} ` +
            "The open tabs there: id, title, url and whose each is. Yours is marked. The owner's own tabs have no owner. " +
            "Use browser.use_tab to work in one.",
          inputSchema: { type: "object", properties: {} },
        },
        async () => {
          const tabs = deps.tabs?.() ?? [];
          if (tabs.length === 0) return placedText("No tabs are open.");
          return placedText(
            tabs
              .map((t) => `${t.id}${t.current ? " (yours, current)" : t.mine ? " (yours)" : t.owner ? ` (${t.owner}'s)` : " (the owner's)"}: ${t.title.trim() || "untitled"}: ${t.url}`)
              .join("\n"),
          );
        },
        SAFE,
      );

      ctx.registerTool(
        {
          name: "browser.use_tab",
          description:
            "Work in a tab that is already open: one the owner pointed at with @tab:, one a step opened, or one from browser.tabs. " +
            "It becomes your tab, and you see the page as it is. `then` as for browser.visit.",
          inputSchema: {
            type: "object",
            properties: { tab: { type: "string", description: "the tab's id" }, then: THEN },
            required: ["tab"],
          },
        },
        async (input) => {
          const tab = str(input, "tab");
          if (!tab) throw new Error("tab required");
          if (!deps.useTab) throw new Error("no browser to switch tabs in");
          await deps.useTab(tab);
          // A tab already on KOS's own dashboard is not one to work in: seen, it would show the page that holds the key.
          const seen = await look(await awayFromKos(await deps.tab()), thenOf(input, "look"), undefined, always());
          return placed({ ...seen, text: `Now on tab ${tab}.\n${seen.text}`.trim() });
        },
        SAFE,
      );

      ctx.registerTool(
        {
          name: "browser.new_tab",
          description:
            `${surfaceShort} ` +
            "Open a new tab of your own, at a url if given, and work in it from now on; your other tabs stay open and you can " +
            "go back to one with browser.use_tab. `then` as for browser.visit.",
          inputSchema: { type: "object", properties: { url: { type: "string" }, then: THEN } },
        },
        async (input) => {
          if (!deps.newTab) throw new Error("no browser to open a tab in");
          const raw = str(input, "url");
          // Checked before the tab is made, so a refused address leaves nothing behind.
          const url = raw ? urlFor(raw) : undefined;
          const id = await deps.newTab();
          if (!url) return placedText(`Opened tab ${id}; it is blank, and yours.`);
          const opened = await deps.tab();
          const seen = await leaveKos(opened, await visit(opened, [url], { then: thenOf(input, "look"), offLimits, ...always() }));
          return placed({ ...seen, text: `Opened tab ${id}.\n${seen.text}`.trim() });
        },
        NOT_KOS,
      );

      /*
       * A page watched for change. Read now and compared with last time
       * under its name; the difference is the answer. With `tell`, a change
       * goes to the owner from here, so a scheduled watch is a plain actions
       * job with no model turn in it.
       */
      ctx.registerTool(
        {
          name: "browser.watch",
          description:
            "Watch a page for change: open the url in your tab, read it, and compare with what was read last time under the same " +
            "name (the url when no name is given). Says it is the first look, that nothing changed since when, or which lines went " +
            "and came. `selector` limits the reading to one part of the page. With `tell: true` a change is sent to the owner, so " +
            'a scheduled job can be the single action {tool: "browser.watch", args: {url, tell: true}} and need no model.',
          inputSchema: {
            type: "object",
            properties: {
              url: { type: "string" },
              name: { type: "string", description: "what to call this watch; the url by default" },
              selector: { type: "string", description: "CSS selector for the part of the page to read" },
              tell: { type: "boolean", description: "send a change to the owner" },
            },
            required: ["url"],
          },
        },
        async (input) => {
          const url = str(input, "url");
          if (!url) throw new Error("url required");
          if (!deps.watch) throw new Error("no browser to watch with");
          const name = str(input, "name");
          const selector = str(input, "selector");
          // KOS's own page is refused where the watch lands, before it is read or kept (readAt).
          const seen = await deps.watch({ url, offLimits, ...(name ? { name } : {}), ...(selector ? { selector } : {}) });
          const when = new Date(seen.changedAt).toISOString();
          if (seen.first) return `First look at ${seen.key}: kept for next time.`;
          if (!seen.changed) return `No change at ${seen.key} since ${when}.`;
          const said = `Changed: ${seen.key}\n${seen.url}\n${seen.diff ?? ""}`.trim();
          if (input["tell"] === true) {
            const chat = ctx.services?.callerConversation?.();
            ctx.services?.tellOwner?.(
              notice({
                title: "Watched page changed",
                facts: [{ name: "Page", value: name ? seen.key : seen.url, code: true, outside: true }, { name: "Changed", value: seen.diff ?? "", long: true, outside: true }],
                ...(chat ? { open: places.chat(chat) } : {}),
              }),
            );
          }
          return said;
        },
        NOT_KOS,
      );
    },
  };
}
