import { usesSecret, type AskBar, type AskBarCategory } from "@kos/shared";

import type { RiskAssessment } from "./tiers.js";
import { oneLine, quotedIn } from "./words.js";

/**
 * What a chat's Auto mode never lets through without the owner, decided
 * deterministically from the tool and its arguments, as every risk rule is.
 * A tool's own `beyondAuto` (its ToolRisk) says the same for what only the
 * tool can see, such as whether a path is a folder or a page is a checkout;
 * these are the rules that read the name and the arguments alone. The menu's
 * "Auto never covers" is this list in words.
 */

const PAYS = /(^|[^a-z])(pay|payment|purchase|checkout|charge|buy|order|transfer|send_money|refund|donate|subscribe)(?![a-z])/;
/** Words of paying anywhere in what a call would do: a checkout, a card, an amount. A best-effort net, never the line itself. */
const PAYS_IN_WORDS = /\b((?<!\bgit )check ?out|place (?:your |the )?order|buy(?: now)?|purchase|pay(?:s|ing|ment|ments)?|billing|subscribe|donate|refund|spends? money|card (?:field|number))\b|[$€£¥]\s?\d|\b\d+(?:[.,]\d+)?\s?(?:usd|eur|gbp|cad|aud)\b/i;

/** An amount the way anyone writes one: any currency's sign or code on either side of the number, or its name after it. */
const CODES = "usd|eur|gbp|cad|aud|nzd|jpy|cny|rmb|chf|inr|krw|sek|nok|dkk|pln|brl|mxn|sgd|hkd|zar";
const AMOUNT = new RegExp(`\\p{Sc}\\s?\\d|\\d\\s?\\p{Sc}|\\b(?:${CODES})\\s?\\d|\\d\\s?(?:${CODES})\\b|\\d\\s?(?:dollars?|euros?|pounds?|cents?|bucks?|yen|yuan|francs?|rupees?|pesos?|won|crowns?|kron(?:er|or|a))\\b`, "iu");

/** Text as it is read, whatever it was written with: one form for each letter, nothing unseen, and words told apart where a name joins them or a line break came escaped. */
function asRead(text: string): string {
  return text.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\\+[nrt]/g, " ").replace(/[_-]+/g, " ");
}

/** Whether any of these texts names a payment or an amount, as written or as read. English words and the common currencies: a net, not the line. */
export function paysInWords(texts: readonly (string | undefined)[]): boolean {
  const written = texts.filter(Boolean).join("\n");
  const read = asRead(written);
  return PAYS_IN_WORDS.test(written) || PAYS_IN_WORDS.test(read) || AMOUNT.test(read);
}

/** Every string in a call's arguments, names included, as it reads: in JSON a line's first word runs into the break before it (`\\nPay`). */
function wordsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(wordsOf);
  if (value !== null && typeof value === "object") return Object.entries(value).flatMap(([key, v]) => [key, ...wordsOf(v)]);
  return [];
}

const DELETES = /(^|[^a-z])(delete|remove|destroy|drop|purge|trash|erase|wipe|unlink|rm|cancel|revoke)(?![a-z])/;
const SENDS = /(^|[^a-z])(send|post|message|email|mail|reply|publish|tweet|comment|invite|share)(?![a-z])/;

/**
 * Why no shell or Python run is Auto's where nothing narrower than the host
 * or the container holds it: a command runs unwrapped beside KOS, and nothing
 * keeps it off the network or KOS's own ports, so the offline line Auto
 * relies on is not there.
 */
export const CONTAINED_BEYOND_AUTO = "nothing narrower than the container holds the network";

/** Why Auto does not cover a tool by this name, and what kind of thing it is, or null. */
function barByName(name: string): AskBar | null {
  // Words split where camelCase joins them: removeLabel reads as remove_label, sendMoney as send_money.
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  if (PAYS.test(words)) return { reason: "may spend money", category: "money" };
  if (DELETES.test(words)) return { reason: "may delete or cancel something outside the workspace", category: "deletes" };
  if (SENDS.test(words)) return { reason: "may send or publish something others see", category: "sends" };
  return null;
}

/** Why Auto does not cover a tool by this name (one KOS did not write: an MCP server's), or false. */
export function beyondAutoByName(name: string): string | false {
  return barByName(name)?.reason ?? false;
}

/**
 * A browser step from an MCP server: agent-browser's `agent_browser_*`, a
 * `browser_*` tool, or any tool of a server named for a browser. Judged on
 * the page as KOS's own browser steps are, since a checkout is a checkout
 * whichever tool clicks on it.
 */
export function mcpBrowserStep(tool: string): boolean {
  const [kind, server, name] = tool.split(".");
  if (kind !== "mcp" || server === undefined || name === undefined) return false;
  return /browser/.test(server) || /^(agent_)?browser_/.test(name);
}

/** KOS's own tools that undo something for good, change what KOS itself is, run on without the owner, or speak in public: never under Auto. */
const PERMANENT: Record<string, string> = {
  "systems.project_delete": "deletes a project for good",
  "chats.delete": "deletes a chat for good",
  "blobs.remove": "removes a standing helper for good",
  "daemons.remove": "removes a daemon for good",
  "discord.prune": "deletes threads on the server",
  "skills.commit": "commits code KOS runs from now on",
  "skills.promote": "makes a skill part of KOS",
  "modules.instantiate": "adds a module to KOS",
  "modules.create": "writes a module KOS loads",
  "modules.promote": "makes a module part of KOS",
  "daemons.create": "sets up a program that keeps running",
  "daemons.start": "starts a program that keeps running",
  "sites.create": "publishes a site",
  "cron.set_check": "keeps a script that runs before each of a schedule's runs",
  "cron.schedule": "schedules work that runs later without you",
  "builds.run": "starts a coding agent that runs on its own",
  // Seen by everyone on the server: a role hands out access, a reaction speaks in public.
  "discord.role": "makes a role that hands out access on the server",
  "discord.react": "reacts in public on the server",
};

/**
 * Why Auto never covers this call of one of KOS's own tools, or false. A
 * place opened to others, and what deletes for good or changes KOS itself
 * ask as they would in Ask. A message to anyone but the owner is notify's
 * own rule (sendsElsewhere), so the two never disagree.
 */
export function beyondAutoRule(tool: string, input: Record<string, unknown>): string | false {
  const permanent = PERMANENT[tool];
  if (permanent) return permanent;
  if (tool === "discord.audience" && input["audience"] !== "owner") return "lets people besides you see a channel";
  if (tool === "discord.access") return "changes who may see a place on the server";
  return false;
}

/** A risky call's assessment with KOS's own rules for Auto beside the tool's, as GuardedTools judges it. */
export function withBeyondAuto(assessment: RiskAssessment, tool: string, input: Record<string, unknown>): RiskAssessment {
  if (assessment.tier !== "risky" || assessment.beyondAuto) return assessment;
  const barred = beyondAutoRule(tool, input);
  return barred ? { ...assessment, beyondAuto: barred } : assessment;
}

/**
 * What a shell command line would destroy past undoing, or false: a
 * recursive delete, a forced push or a hard reset, a wipe of untracked
 * files, a raw disk write, a format, a recursive change of owner or mode,
 * and a redirect that truncates a file that exists outside the scratch
 * folder. `exists` says whether a workspace path is there now; `scratch`
 * whether it is in the scratch folder.
 */
export function destructiveCommand(command: string, exists: (path: string) => boolean, scratch: (path: string) => boolean): string | false {
  const line = command.replace(/\\\n/g, " ");
  if (/(^|[\s;&|(])rm\s+(?:[^;&|\n]*\s)?(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)\b/.test(line)) return "deletes recursively";
  if (/\bgit\s+push\b[^;&|\n]*\s(?:--force(?:-with-lease)?|-[a-zA-Z]*f[a-zA-Z]*|\+\S+)/.test(line)) return "force-pushes";
  if (/\bgit\s+reset\b[^;&|\n]*\s--hard\b/.test(line)) return "throws work away with git reset --hard";
  if (/\bgit\s+clean\b/.test(line)) return "deletes untracked files with git clean";
  if (/(^|[\s;&|(])dd\s[^;&|\n]*\bof=/.test(line)) return "writes raw bytes with dd";
  if (/(^|[\s;&|(])mkfs(\.[a-z0-9]+)?\b/.test(line)) return "formats a disk";
  if (/(^|[\s;&|(])(chmod|chown)\s+(?:[^;&|\n]*\s)?(?:-[a-zA-Z]*R[a-zA-Z]*|--recursive)\b/.test(line)) return "changes owner or mode recursively";
  // A lone > (not >>, not 2>&1) truncates its target: one that exists outside scratch is lost.
  for (const m of line.matchAll(/(?:^|[^>&0-9])[01]?>\|?\s*([^\s;&|<>()]+)/g)) {
    const target = m[1]!.replace(/^["']|["']$/g, "");
    if (target.startsWith("/dev/") || target.startsWith("&")) continue;
    if (!scratch(target) && exists(target)) return `overwrites ${quotedIn(target)}`;
  }
  return false;
}

/** A page address that is a checkout or a payment step. */
const CHECKOUT_PATH = /(^|[/._-])(checkout|payment|payments|pay|purchase|buy|place-?order|billing)([/._?#-]|$)/i;
/** Words a checkout or payment page shows; read over the whole page, in it. */
export const CHECKOUT_WORDS = /\b(checkout|check out|place (?:your )?order|buy now|pay now|payment)\b/i;
/** A payment provider's frame, whose card fields the page itself cannot see into. */
export const PAY_FRAMES = /(js\.stripe\.com|stripe\.network|paypal\.com|paypalobjects\.com|adyen\.com|braintree(gateway|-api)?\.com|checkout\.com|squareup\.com|klarna\.com)/i;

/** A button that pays, by its words. */
export const PAY_BUTTON = /^(place (?:your |the )?order|pay(?: now| \S+)?|buy now|complete (?:your |the )?(?:purchase|order)|confirm (?:and pay|purchase|order)|checkout|check out|subscribe)\b/i;

/**
 * What a browser step's page tells of it: the first checkout phrase in its
 * words, a card field (autocomplete cc-*), a payment provider's frame that is
 * shown (a hidden stripe.js frame is on every page that loads it), and a
 * button that pays.
 */
export interface PageLook {
  text: string;
  cardField: boolean;
  payFrame?: boolean;
  payButton?: boolean;
}

/**
 * Whether a browser step acts on a checkout or a payment page, in KOS's
 * browser or the owner's Chrome, so a chat's Auto does not take it: an
 * address on the way (the tab's, one a step opens) whose path is a checkout,
 * a card field on the page, or a checkout's words on it.
 */
export function looksLikeCheckout(urls: readonly string[], page: PageLook | undefined): string | false {
  for (const url of urls) {
    let path = url;
    try {
      const u = new URL(url);
      path = `${u.pathname}${u.search}`;
    } catch {
      // A bare address is read as it was given.
    }
    if (CHECKOUT_PATH.test(path)) return "acts on a checkout or payment page";
  }
  if (page?.cardField) return "acts on a page with a card field";
  if (page?.payFrame) return "acts on a page with a payment provider's frame";
  // A checkout's words alone are a footer's too ("Payment methods"): they count beside a button that pays.
  if (page?.payButton) return CHECKOUT_WORDS.test(page.text) ? "acts on a page that reads like a checkout" : "acts on a page with a button that pays";
  return false;
}

/**
 * The verdict for a browser step under Auto: the addresses first, then the
 * page as read (`null`: no tab yet, nothing to read), and a page that could
 * not be read in time (`undefined`) holds back any step that touches it.
 */
/** Why a step is held when its page would not be read in time: nothing was ruled out, so nothing is let through. */
export const PAGE_UNREAD = "could not read the page to rule out a checkout";
/** The same, when the reading itself failed. */
export const PAGE_UNCHECKED = "could not check the page for a checkout";

/** Whether a reading of a page named a checkout: not one that found none, and not one that could not be made. */
export function namesCheckout(reason: string | undefined): boolean {
  return reason !== undefined && reason !== "" && reason !== PAGE_UNREAD && reason !== PAGE_UNCHECKED;
}

/**
 * The reading a call was let through on, made again for one step of its run
 * (a StepGate): the step alone, on the page as it is by then. A reading that
 * fails holds the step as one that could not be made does: never a pass.
 */
export function checkoutGate(says: (input: Record<string, unknown>) => Promise<string | undefined>): (step: Record<string, unknown>) => Promise<string | undefined> {
  return (step) => says({ actions: [step] }).catch(() => PAGE_UNCHECKED);
}

export function checkoutVerdict(urls: readonly string[], look: PageLook | null | undefined, touches: boolean): string | false {
  const byAddress = looksLikeCheckout(urls, undefined);
  if (byAddress) return byAddress;
  if (look === undefined) return touches ? PAGE_UNREAD : false;
  return look ? looksLikeCheckout([], look) : false;
}

/** The addresses a browser call's steps would open: every string under an open, goto, url or visit key. */
export function addressesIn(input: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown, key?: string): void => {
    if (typeof v === "string") {
      if (key && /^(open|goto|url|visit|href|navigate)$/i.test(key)) out.push(v);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(input);
  return out;
}

/** The kind of thing a rule's words say a call does, for a reason that came with no kind of its own. What the reason quotes (a path, a button's name) is the call's and says nothing of the kind. Words no kind is known by are "unknown", never "other": that is said only where the rule itself knows. A shell line's reason (`shell`) names programs and git's commands and never a payment: "git checkout" is none. */
export function barCategoryOf(reason: string, shell = false): AskBarCategory {
  const r = reason.replace(/“[^”]*”/g, "").toLowerCase();
  if (!shell && /spend|money|pay|checkout|card field|purchase/.test(r)) return "money";
  if (/delet|remov|replac|overwrit|cancel|destroy|wipe|prune|throws? (work )?away|force-push|raw bytes|truncate|formats a disk/.test(r) || /write over|moves away|through a link|\b(writes?|pointed at) .*outside the workspace|^runs (rm|rmdir|unlink|shred)\b/.test(r)) return "deletes";
  if (/send|messag|publish|post|share|someone besides|in public|needs the network/.test(r)) return "sends";
  if (/who may see|access|people besides you|owner or mode/.test(r)) return "access";
  if (/for good|commits|part of kos|module|schedul|keeps running|on its own|without you/.test(r)) return "permanent";
  return "unknown";
}

/** What the asking turn judged of a call, kept on its ask (ApprovalQueue's `assessed`). */
export interface BarJudged {
  beyond: string | null;
  reached: boolean;
  checkout: string | null;
}

/** Where a file call lands, read from the asking chat's own folder when the ask is listed (and again when a key decides it). */
export interface BarPlace {
  /** Inside the asking chat's own folder: a project's or a blob's, never the workspace root. */
  inHome: boolean;
  /** Something is at that path already. */
  exists: boolean;
}

/** What a list knows of an ask beside its tool and arguments. */
export interface BarFacts {
  /** The asking turn's judgment, as raised; null or absent for an ask raised before it was kept, or outside a turn. */
  judged?: BarJudged | null;
  /** The tool's own word now (its ToolRisk, read outside the turn): a second look, never the only one. */
  beyond?: string | false | undefined;
  /** The stored reason of an ask held beyond Auto. */
  asked?: string | undefined;
  /** It places a secret or shows private data (the host's `secret`, `asksAlways`). */
  secret?: boolean;
  /** The asking turn had read what the owner did not write (its taint, or the ask held for it). */
  tainted?: boolean;
  /** Where a file call lands, for the calls a key may decide. */
  place?: BarPlace;
  /** A copy asked again from Runs: a deliberate one-off, so only its button decides it. */
  again?: boolean;
}

/** Bars named for tools whose risk the rules above do not word, so the pane can say what kind of thing it is. */
const NAMED_BARS: Readonly<Record<string, AskBar>> = {
  "systems.migrate": { reason: "changes a table's shape, which may drop what it held", category: "deletes" },
  "discord.make": { reason: "makes a place on the server others may be let into", category: "access" },
  "discord.bind": { reason: "binds a channel others may read", category: "access" },
  "skills.run": { reason: "runs a skill's own code", category: "permanent" },
  "browser.eval": { reason: "runs code on a page", category: "other" },
};

/** An http request's method, as the tool reads it: GET unless it says. */
function methodOf(input: Record<string, unknown>): string {
  return String(input["method"] ?? "GET").toUpperCase();
}

/**
 * The calls a key may approve, and nothing else: a new file written, or a
 * new folder made, inside the asking chat's own folder, nothing at that path
 * yet, the turn having judged it so and read nothing the owner did not
 * write. Both are undone by deleting what they made and reach no one. A
 * shell line, an edit, a read and a fetch are the button's: a keyed shell
 * line runs in the approved jail, not Auto's; an edit always replaces; a GET
 * can carry data out and do things; a read never asks.
 */
const KEYABLE: Readonly<Record<string, (facts: BarFacts) => boolean>> = {
  "files.write": (f) => newInHome(f),
  "files.mkdir": (f) => newInHome(f),
};

function newInHome(f: BarFacts): boolean {
  const j = f.judged;
  return j != null && j.beyond === null && !j.reached && j.checkout === null && f.tainted !== true && f.place?.inHome === true && !f.place.exists;
}

/** The longest a bar's reason is said. */
const REASON_MAX = 200;

/** The bar of a call whose words name a payment. A command's may as well be a file's or a program's: it is barred the same, and not said to pay. */
export const namesAPayment = (tool: string): AskBar => ({ reason: "names a payment or an amount", category: tool === "shell.run" ? "other" : "money" });

/**
 * Why an ask is decided only by its button, whatever the chat's mode, or
 * null for one a key may decide. An allow-list: a key decides only a call
 * KEYABLE names and the turn judged so; everything else is barred, with
 * the most specific reason that can be told (a secret, money, a delete, a
 * send, something for good, access), else "unknown". The page a browser
 * step acts on is what the turn read when it asked (`judged.checkout`).
 */
export function barOf(tool: string, input: Record<string, unknown>, facts: BarFacts = {}): AskBar | null {
  const bar = barFound(tool, input, facts);
  return bar && { ...bar, reason: oneLine(bar.reason, REASON_MAX) };
}

function barFound(tool: string, input: Record<string, unknown>, facts: BarFacts): AskBar | null {
  const { judged, beyond, asked } = facts;
  if (facts.again) return { reason: "was asked again from Runs", category: "other" };
  if (facts.secret || usesSecret(tool, input)) return { reason: "places a secret or shows your private data", category: "secret" };
  const checkout = looksLikeCheckout(addressesIn(input), undefined) || judged?.checkout;
  if (checkout) return { reason: checkout, category: "money" };
  const named = barByName(tool);
  if (named) return named;
  const permanent = PERMANENT[tool];
  if (permanent) return { reason: permanent, category: "permanent" };
  const rule = beyondAutoRule(tool, input);
  if (rule) return { reason: rule, category: barCategoryOf(rule) };
  const listed = NAMED_BARS[tool];
  if (listed) return listed;
  if (tool === "http.fetch" && methodOf(input) === "DELETE") return { reason: "deletes something outside the workspace", category: "deletes" };
  if (tool === "http.fetch" && (!["GET", "HEAD"].includes(methodOf(input)) || (input["body"] !== undefined && input["body"] !== null && input["body"] !== ""))) return { reason: "sends to an outside site", category: "sends" };
  if (tool.startsWith("browser.") || mcpBrowserStep(tool)) return { reason: "acts on a page", category: "other" };
  if (tool.startsWith("mcp.")) return { reason: "a tool KOS did not write", category: "unknown" };
  for (const said of [judged?.beyond, beyond || undefined, asked]) {
    if (said !== undefined && said !== null) return { reason: said || "beyond what Auto covers", category: barCategoryOf(said, tool === "shell.run") };
  }
  if (judged?.reached) return { reason: "reaches past the asking chat's own folder", category: "other" };
  if (facts.tainted) return { reason: "asked after reading what you did not write", category: "other" };
  if (KEYABLE[tool] && facts.place) {
    if (!facts.place.inHome) return { reason: "lands outside the asking chat's own folder", category: "other" };
    if (facts.place.exists) return { reason: tool === "files.write" ? "replaces a file that is there" : "a folder that is there already", category: tool === "files.write" ? "deletes" : "other" };
  }
  if (KEYABLE[tool]?.(facts)) return paysInWords([JSON.stringify(input), ...wordsOf(input)]) ? namesAPayment(tool) : null;
  // A line the asking chat's Auto would have run by itself, judged then and read again now.
  if (tool === "shell.run" && judged) return paysInWords(wordsOf(input)) ? namesAPayment(tool) : { reason: "runs a command on KOS's machine", category: "other", plain: true };
  return { reason: "KOS can't tell what it changes", category: "unknown" };
}

/** A reason's own words of Auto, which mean nothing to a reader of a card. */
const OF_AUTO = /, (?:which a chat's Auto does not (?:run|set) unasked|which a line Auto runs does not have|or an option Auto does not know)/g;

/** The reasons that tell a card's reader nothing its title, its place or its other lines do not. */
const ADDS_NOTHING: ReadonlySet<string> = new Set([
  "KOS can't tell what it changes",
  "runs a command on KOS's machine",
  "beyond what Auto covers",
  "acts on a page",
  "a tool KOS did not write",
  "reaches past the asking chat's own folder",
  "asked after reading what you did not write",
  "writes into another project",
  CONTAINED_BEYOND_AUTO,
]);

/** A bar's reason as a card says it, and whether it tells its reader anything: "runs curl" is only the title again, "runs git stash that moves changes" is not. */
export function barSaid(bar: AskBar): { words: string; tells: boolean } {
  const words = bar.reason.replace(OF_AUTO, "");
  return { words, tells: !bar.plain && !ADDS_NOTHING.has(bar.reason) && !(words !== bar.reason && /^runs (?!.* (?:that|making) )/.test(words)) };
}
