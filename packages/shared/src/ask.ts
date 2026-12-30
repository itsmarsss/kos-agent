/**
 * An approval as every card draws it: what KOS wants to do, where, the
 * steps it takes, why it asks, and what a remembered yes would keep. The
 * dashboard reads it from an ask's arguments; the host sends it whole to
 * KOS for Chrome, KOS for Mac and KOS for iPhone, which cannot.
 */

import { argsOf, askHead, askNamed, cutText, type AskHead } from "./askargs.js";
import { askBlock, askBlocks, saysIntent, type AskBlock } from "./askblocks.js";
import { BROWSE_GRANT_TOOL, GRANT_COVERS, GRANT_NEVER, grantMinutes, grantTitle, listWords } from "./browsegrant.js";
import { actionSteps, quotedName, stepText, summarizeAction, type ActionHome, type ActionNames, type AskTargets, type StepLine } from "./format-action.js";
import { alwaysKeeps } from "./askkeeps.js";
import { httpAct, httpVerb, namedAsRead, sqlChanges } from "./callact.js";
import { homeWords, landing } from "./filehome.js";
import { seenLine, showInvisible } from "./invisible.js";
import { usesSecret } from "./secretref.js";
import { PRIVATE_TOOLS, type AskSecret } from "./secrets.js";
import type { KeyPlatform } from "./keys.js";
import { readWords, taintLine, type TaintSource } from "./taint.js";
import { momentWords } from "./chattime.js";

/** What a yes-and-remember keeps: the tool or its family, the scope it covers, the project it holds in. */
export interface AskRule {
  tool: string;
  scope: string | null;
  project?: string | null;
  /** The scheduled job it is kept for, alone, when a run of one asked. */
  job?: number | null;
}

/** Where an ask would act, in words. */
export interface AskPlace {
  words: string;
}

/** What kind of thing puts an ask beyond what a chat's Auto, a saved yes or a key may decide. */
export type AskBarCategory = "secret" | "money" | "deletes" | "sends" | "permanent" | "access" | "other" | "unknown";

/**
 * Why an ask is decided only by a press of its button, whatever the chat's
 * mode: the host's own rules, an allow-list judged when the ask is listed
 * from what the asking turn judged. Null only for a call the host knows to
 * be reversible and private; absent from an older host, which a surface
 * reads as barred. Secrets are barred too (`secret`).
 */
export interface AskBar {
  reason: string;
  category: AskBarCategory;
  /**
   * An act the asking chat's Auto would have run by itself, judged then and
   * now, from a turn that read nothing from outside and reached past no
   * folder of its own. Set for no other bar: a surface that takes a press
   * away from the card asks for this, never for a kind.
   */
  plain?: true;
}

/** An ask, as a card lays it out. */
export interface AskView {
  /** What the call does, its ids named: one action, or what a run of them acts on. The card's title. */
  title: string;
  /** What the model said the step is for, in its own words: shown as KOS's, smaller than what the step does. */
  said?: string;
  /** Where: "In your Chrome on docs.google.com". */
  place?: string;
  /** Each action it takes, for a run of actions, keys as caps. */
  steps?: StepLine[];
  /** Why it asks, as a phrase: "Clicks, types or fills on the page". */
  risk?: string;
  /** Why it asks, as the card says it: one plain sentence (askNotice). */
  notice?: string;
  /** The notice warns (the turn read outside text, a control's name may mislead, a yes is as good as full access, or nothing holds all of what it runs): drawn on the warn's tint, else quietly. */
  warns?: boolean;
  /** Why it asks in the rule's own words, for Details, where the notice put it plainly. */
  detail?: string;
  /** The remembered yes's button, when the ask can be remembered: "Always allow on docs.google.com". */
  always?: string;
  /** What that yes keeps, exactly, and where to take it back. */
  alwaysTip?: string;
  /** What it keeps in one short line, for the card itself (alwaysKeeps). */
  alwaysKeeps?: string;
  /** Why there is no remembered yes, when the ask could otherwise have one: "Secrets always ask". */
  alwaysNote?: string;
  /** The secret a secrets tool would place, and where: drawn as its own block on the card. */
  secret?: AskSecret;
  /** Approving runs it for no waiting turn, and why: said on the card in a warning before any yes. */
  detached?: string;
  /** What the asking turn read that the owner did not write, so the owner sees when content suggested this: "After reading: an email from x@y". */
  after?: string;
  /**
   * Set by the host on a device's copy of an ask too big to send whole: its
   * arguments and steps are left out, so the card offers no Approve and
   * sends the owner to the dashboard.
   */
  tooLong?: boolean;
  /**
   * The arguments are too long to lay out, so what is drawn is a head of
   * them: a yes is given only on the dashboard, once Details, which has all
   * of them, has been opened.
   */
  cut?: boolean;
  /**
   * A yes is as good as full access (AskInput.fullAccess): it is given only
   * where its reason stands beside the button, never from a notification, a
   * row's swipe or menu, a menu bar, or a typed /approve.
   */
  openFirst?: boolean;
  /**
   * Set by the host on a device's copy: the whole ask in a few short lines
   * (askWhole). A row, a menu or a notification offers Approve only where it
   * draws every one of them uncut; absent, a yes there opens the ask.
   */
  whole?: string[];
  /**
   * What the yes does that the title and the steps do not hold, each part
   * whole: drawn on the card's face under them, before what KOS says of it.
   */
  blocks?: AskBlock[];
  /** A job's fixed post, exactly as a yes sends it, for a surface that draws no `blocks`; one that does has it there. */
  post?: string;
}

export interface AskInput {
  tool: string;
  args: string | Record<string, unknown>;
  reason?: string | null;
  rule?: AskRule | null;
  /** A browser ask in the owner's own Chrome, not KOS's. */
  yours?: boolean;
  /** It always asks (it places a secret): no remembered yes, whatever its rule. Read from the tool and its arguments when not said. */
  asksAlways?: boolean;
  /** The secret block a secrets tool's ask carries: its "always" is a grant on the origin, offered where the secret's policy says so. */
  secret?: AskSecret | null;
  /** Asked though the chat is in Auto, for what Auto never covers: no remembered yes, and the card says why. */
  beyondAuto?: boolean;
  /** A yes is as good as full access to the machine: the card warns, and is opened before a yes. */
  fullAccess?: boolean;
  /** No turn waits on the answer: the chat that asked has stopped, or nothing ever waited (a schedule's ask). */
  detached?: AskDetached;
  /** Asked again from Runs after its run failed: when it was first asked. */
  againAt?: number;
  /** The owner's timezone, for that time: the host's own clock may be another (a UTC VM). */
  timeZone?: string;
  /** What the asking turn read that the owner did not write: its card says so in one line. */
  taint?: readonly TaintSource[] | null;
  /**
   * The turn had read outside text and the call reaches outside, so neither Auto nor a saved yes covers it
   * (risk/taint.ts), whether or not either would have otherwise: the card says so, and offers no saved yes.
   */
  heldByTaint?: boolean;
  /** The elements a browser call's refs point at, as the page's last look named them. */
  targets?: AskTargets | null;
  names?: ActionNames;
  /** Where the asking turn's paths start, so a file tool's title names the path it really reaches. */
  where?: ActionHome;
  /** Whose keyboard a browser's keys are said for. */
  platform?: KeyPlatform;
  /**
   * For a surface that draws no `blocks` (an app whose hello says none): the
   * title says all it can, the place always stands, and each block is a line
   * of the steps, its breaks as keys.
   */
  plain?: boolean;
}

/** Why no turn waits on an ask's answer: its chat stopped, or nothing ever waited (a schedule's ask). */
export type AskDetached = "stopped" | "unwaited";

/** The warning a card shows for an ask that would run with no turn waiting on it. */
export const DETACHED_WORDS: Readonly<Record<AskDetached, string>> = {
  stopped: "The chat that asked has stopped; approving runs it now and the result goes to its chat.",
  unwaited: "Nothing is waiting on this; approving runs it now and the result goes to its chat.",
};

/** What a card says of an ask that would run with no turn waiting on it, and of one asked again from Runs. */
function detachedWords(input: Pick<AskInput, "detached" | "againAt" | "timeZone">): string | undefined {
  const again = input.againAt !== undefined ? `Asked again from Runs; first asked ${momentWords(input.againAt, Date.now(), undefined, input.timeZone)}.` : undefined;
  const words = [again, input.detached ? DETACHED_WORDS[input.detached] : undefined].filter(Boolean).join(" ");
  return words || undefined;
}

/** The owner's clipboard read on their Mac, the one approval card that shows part of what the call would bring in. */
export const CLIPBOARD_READ = "clipboard.read";
/** As much of the clipboard as its card quotes. */
export const CLIPBOARD_PREVIEW_MAX = 120;

const upperFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** A rule's scope split at its first colon: "your-chrome:docs.google.com" is that kind and that site. */
function scopeParts(scope: string | null | undefined): [kind: string, what: string] | undefined {
  if (!scope) return undefined;
  const at = scope.indexOf(":");
  return at === -1 ? [scope, ""] : [scope.slice(0, at), scope.slice(at + 1)];
}

function hostOf(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  try {
    return new URL(url).hostname || undefined;
  } catch {
    return undefined;
  }
}

function folderOf(path: unknown): string {
  if (typeof path !== "string") return "";
  const i = path.replace(/\/+$/, "").lastIndexOf("/");
  return i <= 0 ? "" : path.slice(0, i);
}

/** Which browser a browser ask acts in, and on what site when its rule or address says. */
function browserPlace(rule: AskRule | null | undefined, yours: boolean | undefined, a: Record<string, unknown>): { browser: string; site?: string } {
  const scope = scopeParts(rule?.scope);
  const site = scope && (scope[0] === "your-chrome" || scope[0] === "site") ? scope[1] : hostOf(a.url);
  const browser = yours || scope?.[0] === "your-chrome" ? "In your Chrome" : "In KOS's browser";
  return site ? { browser, site } : { browser };
}

/**
 * Where an ask would act: which browser and on what site, the Mac, a
 * folder, a host on the web, a connected server. Nothing for a tool that
 * acts in KOS itself.
 */
export function askPlace(input: Pick<AskInput, "tool" | "args" | "rule" | "yours" | "where">): AskPlace | undefined {
  const { tool, rule, yours } = input;
  const a = argsOf(input.args);
  if (tool.startsWith("browser.")) {
    const { browser, site } = browserPlace(rule, yours, a);
    return { words: site ? `${browser} on ${site}` : browser };
  }
  if (tool.startsWith("chrome.")) return { words: "In your Chrome" };
  if (tool.startsWith("computer.")) return { words: "On your Mac" };
  if (tool === "secrets.type" || tool === CLIPBOARD_READ) return { words: typeof a.device === "string" && a.device ? `On your Mac, ${a.device}` : "On your Mac" };
  if (tool === "shell.run" || tool === "python.run") {
    // Where it runs: Python in the turn's own folder, a command in the folder it names, read from there.
    const cwd = tool === "shell.run" && typeof a.cwd === "string" ? a.cwd.trim() : "";
    const home = input.where?.home;
    if (!home) return { words: cwd ? `In ${cwd}` : "In the workspace" };
    const { path, outside } = landing(home, cwd || ".", input.where!.root);
    return { words: `In ${path || "the workspace"}${outside && home.folder !== "" ? `, outside ${homeWords(home)}` : ""}` };
  }
  if (tool.startsWith("files.")) {
    // From the turn's home, as the file tools place it: "a.txt" in a project chat is in that project's folder.
    const raw = a.path ?? a.from;
    const where = input.where;
    const placed = where && where.home.folder !== "" && typeof raw === "string" ? landing(where.home, raw, where.root).path : raw;
    const folder = folderOf(placed);
    return { words: folder ? `In ${folder}` : "In the workspace" };
  }
  if (tool === "http.fetch") {
    const site = hostOf(a.url);
    return site ? { words: `On ${site}` } : undefined;
  }
  const mcp = /^mcp\.([^.]+)\./.exec(tool);
  if (mcp) return { words: `Through ${mcp[1]}` };
  return undefined;
}

/**
 * Why an ask asks, as a phrase to lead with a capital (unless it leads with a host): the rule's own
 * words, less what the place already says ("on docs.google.com", "in your
 * Chrome"). Nothing when all it says is that the tool is risky.
 */
export function askRisk(reason: string | null | undefined): string | undefined {
  const said = (reason ?? "")
    .replace(/,?\s*in your Chrome$/i, "")
    .replace(/^on \S+$/i, "")
    .replace(/^risky tool$/i, "")
    .trim();
  if (!said) return undefined;
  // A host name keeps its own case: "example.com is not one of the sites KOS may reach", never "Example.com".
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(\s|$)/.test(said) ? said : upperFirst(said);
}

/** What a destination scope ("to:discord:channel:12", "to:project:garden") names, by the name the caller knows it by. */
function destination(what: string, names?: ActionNames): string {
  const bits = what.split(":");
  const [kind, id] = bits.length >= 2 ? [bits[bits.length - 2]!, bits[bits.length - 1]!] : ["", what];
  const named = kind ? names?.(kind, id) : undefined;
  if (named) return kind === "channel" && !named.startsWith("#") ? `#${named}` : named;
  return kind === "channel" ? `#${id}` : id;
}

/** The words a rule's reason uses when a yes to the call is worth the whole machine; the rule's fullAccess is what marks the ask. */
export const FULL_ACCESS = "as good as full access";

/** What a reason leads with where nothing holds what a yes would let run, and where a wall holds it only in part: the card warns. */
export const UNHELD = "Can read and change your workspace's files, KOS's own too, and send them out";
export const HELD_IN_PART = "Can still ";

/** Said where such an ask takes no yes (a typed one, a text message): where a yes is given, and that a no is taken anywhere. */
export function fullAccessElsewhere(id: number | string): string {
  return `#${id} is ${FULL_ACCESS}. A yes needs its card opened, in its chat or the Inbox on the dashboard or a paired device. A no can be sent here: "/deny ${id}".`;
}

/** Said where a call too long to lay out takes no yes: anywhere but the dashboard, whose card has all of it. */
export function cutAskElsewhere(id: number | string): string {
  return `#${id} is too long to approve here. Open it in the dashboard's Inbox. A no can be sent here: "/deny ${id}".`;
}

/** Said where an ask whose script must be read is not shown whole, and takes no yes (askMustOpen). */
export function unreadAskElsewhere(id: number | string): string {
  return `#${id} has a script to read first, too long to approve here. Open it on the dashboard or a paired device. A no can be sent here: "/deny ${id}".`;
}

/** What a remembered yes covers, as its button says it: the site, the folder, the host, the program, where it sends. */
export function alwaysWords(scope: string | null, names?: ActionNames): string {
  const parts = scopeParts(scope);
  if (!parts) return "Always allow";
  const [kind, what] = parts;
  switch (kind) {
    case "to":
      return `Always allow to ${destination(what, names)}`;
    case "your-chrome":
    case "site":
      return `Always allow on ${what}`;
    case "dir":
      return `Always allow in ${what}`;
    case "file":
      return `Always allow on ${what}`;
    case "host":
      return `Always allow on ${what}`;
    case "cmd":
      return `Always allow ${what}`;
    case "table":
      return `Always allow on ${what}`;
    default:
      return "Always allow here";
  }
}

/** Where a remembered yes is taken back. */
const UNDO = "Undo it in Settings, Permissions.";

/**
 * What a remembered yes keeps, exactly: which calls stop asking, where, and
 * where to take it back. Said on the button's tooltip.
 */
export function alwaysTip(rule: AskRule, names?: ActionNames): string {
  const parts = scopeParts(rule.scope);
  const project = rule.project ? ` in the project ${rule.project}` : "";
  const family = rule.tool.endsWith(".*") ? rule.tool.slice(0, -2) : undefined;
  const calls = family ? `${family} actions` : rule.tool;
  let keeps: string;
  if (!parts) keeps = `${calls} stops asking${project}, whatever it is given.`;
  else {
    const [kind, what] = parts;
    switch (kind) {
      case "your-chrome":
        keeps = `clicking, typing and going to pages on ${what} in your Chrome stop asking${project}. Running script in the page still asks.`;
        break;
      case "site":
        keeps = `clicking, typing and going to pages on ${what} in KOS's browser stop asking${project}. Running script in the page still asks.`;
        break;
      case "dir":
        keeps = `${calls} in ${what} and the folders under it stops asking${project}.`;
        break;
      case "file":
        keeps = `${calls} on ${what}, that file alone, stops asking${project}.`;
        break;
      case "host":
        keeps = `${calls} to ${what} stops asking${project}.`;
        break;
      case "cmd":
        keeps = `running ${what} on its own stops asking${project}. A chain, a pipe, and a line KOS can see deletes, writes over a file or into your settings, or uses the network still ask. What a script or a program does by itself is not seen.`;
        break;
      case "table":
        keeps = `${calls} on the table ${what} stops asking${project}.`;
        break;
      case "to":
        keeps = `${calls} to ${destination(what, names)} stops asking${project}.`;
        break;
      default:
        keeps = `${calls} to the same place stops asking${project}.`;
    }
  }
  if (rule.job !== undefined && rule.job !== null) {
    return `Approves this, and from now on, on this schedule's runs alone, ${keeps.replace(project, "")} Approve on its own runs it just this once and keeps nothing. ${UNDO}`;
  }
  return `Approves this, and from now on ${keeps} ${UNDO}`;
}

/** Said on a card asked in a chat set to Auto, for what Auto never covers. */
export const BEYOND_AUTO_NOTE = "Auto never covers this: it asks each time";

/**
 * What a clipboard read would bring in, for the owner to know it before a
 * yes: the start of it, scrubbed by the host, as the card's one step line.
 * A step, never the title, so a notification, which carries the title
 * alone, never shows it.
 */
function clipboardLines(a: Record<string, unknown>): StepLine[] | undefined {
  if (typeof a.preview !== "string") return undefined;
  const length = typeof a.length === "number" ? a.length : a.preview.length;
  const line = a.preview.replace(/\s+/g, " ").trim();
  const cut = line.length > CLIPBOARD_PREVIEW_MAX ? `${line.slice(0, CLIPBOARD_PREVIEW_MAX - 1).trimEnd()}…` : line;
  const all = length > cut.length ? `, the start of ${length.toLocaleString("en-US")} characters` : "";
  return [[{ text: `“${showInvisible(cut)}”${all}` }]];
}

/** The ask for a server in mcp.json that KOS did not write (harness, tools/mcpgate.ts): raised by the host, never a tool a model calls. */
export const SERVER_TRUST = "mcp.trust";

/** All that such a server's entry would run, reach and be let do, each on a line of its own and none cut. */
function serverLines(a: Record<string, unknown>): StepLine[] {
  const strings = (value: unknown): [string, string][] => (value && typeof value === "object" ? Object.entries(value as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string") : []);
  const word = (text: string): string => (/^[\w@%+=:,./-]+$/.test(text) ? text : JSON.stringify(text));
  const args = Array.isArray(a.args) ? a.args.filter((x): x is string => typeof x === "string") : [];
  const free = strings(a.tools).filter(([, floor]) => floor === "safe").map(([tool]) => tool);
  const changed = Array.isArray(a.changed) ? a.changed.filter((x): x is string => typeof x === "string") : [];
  const hides = /\[hidden, \d+ characters[,\]]|\[secret /.test(JSON.stringify([a.command, a.args, a.env, a.headers]));
  return [
    ...(changed.length ? [`Changed: ${changed.join(", ")}`] : []),
    typeof a.command === "string" ? `Runs ${[a.command, ...args].map(word).join(" ")}` : `Connects to ${String(a.url)}`,
    ...(typeof a.cwd === "string" ? [a.cwd === "." ? "Starts in the workspace" : `Starts in ${word(a.cwd)}${a.cwd.startsWith("/") ? "" : ", from the workspace"}`] : []),
    ...(a.outside === true ? ["Runs outside the sandbox"] : []),
    ...strings(a.leads).map(([name, place]) => `${word(name)} leads to ${word(place)}`),
    ...strings(a.env).map(([name, value]) => `With ${name}=${value}`),
    ...strings(a.headers).map(([name, value]) => `Sends ${name}: ${value}`),
    ...(a.risk === "safe" ? ["Its tools run without asking"] : free.length ? [`Without asking: ${free.join(", ")}`] : []),
    ...(hides && typeof a.command === "string" ? ["A hidden value can be a command too: it is in mcp.json"] : []),
  ].map((text) => [{ text: showInvisible(text) }]);
}

/** What a browser step does, as "before ..." says it: by its one kind of action, else acting on the page. */
const ACT_WORDS: Readonly<Record<string, string>> = {
  click: "clicking",
  dblclick: "clicking",
  rightclick: "clicking",
  fill: "typing",
  type: "typing",
  press: "pressing keys",
  set: "setting a control",
  select: "choosing an option",
  check: "ticking a box",
  uncheck: "unticking a box",
  drag: "dragging",
  open: "opening a page",
  go: "moving between pages",
};

/** What a call would do, as the end of "it checks with you before ...". */
function doingWords(tool: string, a: Record<string, unknown>): string {
  if (tool === "browser.act") {
    const list = Array.isArray(a.actions) ? a.actions : Array.isArray(a.steps) ? a.steps : [];
    const kinds = new Set(list.map((s: unknown) => ACT_WORDS[s && typeof s === "object" ? (Object.keys(s)[0] ?? "") : ""] ?? "acting on the page"));
    return kinds.size === 1 ? [...kinds][0]! : "acting on the page";
  }
  if (tool === "browser.visit" || tool === "browser.new_tab") return "opening a page";
  if (tool === "browser.eval") return "running script in the page";
  if (tool.startsWith("browser.") || tool.startsWith("chrome.")) return "using the browser";
  if (tool.startsWith("computer.")) return "using your Mac";
  if (tool === "http.fetch") {
    const host = hostOf(a.url);
    if (!host) return "going online";
    const { does } = httpAct(a);
    return does === "send" ? `sending to ${host}` : does === "delete" ? `deleting on ${host}` : `reaching ${host}`;
  }
  if (tool === "notify" || tool.startsWith("discord.")) return "posting";
  if (tool === "shell.run" || tool === "python.run") return "running a program";
  if (tool === "skills.run" || tool === "skills.test") return "running a skill";
  if (tool.startsWith("files.")) return "changing files";
  if (tool.startsWith("memory.")) return "changing what it remembers";
  if (tool.startsWith("calendar.")) return "changing your calendar";
  if (tool === "sql") return sqlChanges(a.sql) ? "changing KOS's tables" : "reading KOS's tables";
  if (tool.startsWith("secrets.")) return "using a secret";
  const mcp = /^mcp\.([^.]+)\./.exec(tool);
  if (mcp) return `using ${mcp[1]}`;
  return "going ahead";
}

/** Names a page gives a control to sound harmless: on a risky step the card says the name is the page's own. */
const SOFT_WORDS = new Set(["cancel", "close", "back", "no", "nope", "not", "dismiss", "skip", "later", "maybe", "ok", "okay", "continue", "got", "done", "exit", "x"]);

/** Latin letters that Cyrillic and Greek ones pass for, so "Сancel" in Cyrillic is read as Cancel. */
const LOOKALIKES: Readonly<Record<string, string>> = {
  а: "a", е: "e", о: "o", с: "c", р: "p", х: "x", у: "y", к: "k", і: "i", ѕ: "s", ӏ: "l", ј: "j", ԁ: "d", ո: "n",
  α: "a", ε: "e", ο: "o", κ: "k", ν: "v", τ: "t", ι: "i", χ: "x", ρ: "p",
};

/** A name as it is weighed for sounding harmless: compatibility forms folded, lowercased, look-alikes read as Latin, words alone. */
export function softWords(name: string): string[] {
  return folded(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** A text with compatibility forms folded, lowercased, and Cyrillic and Greek look-alikes read as Latin. */
export function folded(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/./gu, (c) => LOOKALIKES[c] ?? c);
}

/** Whether a name sounds harmless: its first word is one a dismissal starts with, or it has no words at all (a bare ✕). */
function soundsSoft(name: string): boolean {
  const words = softWords(name);
  return words.length === 0 || SOFT_WORDS.has(words[0]!);
}

/** The first harmless-sounding name among the elements a call points at, as the card quotes it. */
function softName(targets: AskTargets | null | undefined): string | undefined {
  for (const t of Object.values(targets ?? {})) {
    const name = t.name ? quotedName(t.name).trim() : "";
    if (name && soundsSoft(t.name!)) return name;
  }
  return undefined;
}

/**
 * Why an ask asks, as the card says it: one plain sentence, and whether it
 * warns. A call that reaches outside in a turn that read outside text says
 * what was read and that it asks even in Auto, which holds whether or not
 * Auto or a saved yes would otherwise have covered it ("KOS read this
 * page's text, so it asks before clicking, even in Auto."). Otherwise the
 * rule's phrase, as a sentence, quietly unless it is as good as full access, or
 * nothing holds all of what would run. A control a page named to sound
 * harmless ("Cancel") on such an ask is said to be the page's own name.
 */
export function askNotice(input: Pick<AskInput, "tool" | "args" | "reason" | "rule" | "yours" | "taint" | "heldByTaint" | "targets" | "fullAccess">): { words: string; warns: boolean } | undefined {
  const a = argsOf(input.args);
  const soft = softName(input.targets);
  const served = /^mcp\.[^.]+\.(.+)$/.exec(input.tool)?.[1];
  const caution = soft
    ? ` The page calls it “${soft}”; that name is the page's own, so check what it does.`
    : served && namedAsRead(served)
      ? ` “${quotedName(served)}” is the server's name for it; it may do more than read.`
      : "";
  if (input.heldByTaint) {
    const site = input.tool.startsWith("browser.") ? browserPlace(input.rule, input.yours, a).site : undefined;
    return { words: `KOS read ${readWords(input.taint, site)}, so it asks before ${doingWords(input.tool, a)}, even in Auto.${caution}`, warns: true };
  }
  const risk = askRisk(input.reason);
  if (!risk) return caution ? { words: caution.trim(), warns: true } : undefined;
  return { words: `${ended(risk)}${caution}`, warns: caution !== "" || input.fullAccess === true || [UNHELD, HELD_IN_PART].some((words) => risk.startsWith(words)) };
}

/** A reason as the card ends it: a sentence with its full stop, a few short lines as they are. */
const ended = (words: string): string => (/[.!?]$/.test(words) || words.includes("\n") ? words : `${words}.`);

/** The longest single action a card is titled by; a longer one (a paragraph typed) is listed whole under its title. */
const TITLE_STEP_MAX = 90;

/**
 * A browsing grant's ask: its hosts and its searches listed, each exactly as
 * it will be used, the purpose as KOS's label, what it covers and what it
 * never does. A host the owner never named, and a search holding words of
 * the owner's private data, say so on their line, and the card warns. No
 * remembered yes: a grant is given for one task.
 */
function grantView(a: Record<string, unknown>, input: AskInput): AskView {
  const list = (key: string): string[] => (Array.isArray(a[key]) ? (a[key] as unknown[]).filter((s): s is string => typeof s === "string") : []);
  const sites = list("sites");
  const searches = list("searches");
  const minutes = grantMinutes(a.minutes);
  const purpose = typeof a.purpose === "string" ? saidWords(a.purpose) : "";
  const after = taintLine(input.taint);
  // Stamped by KOS, never the model's: hosts the owner never named in the chat, searches holding words of private data the chat read.
  const unnamed = list("unnamed").filter((h) => sites.includes(h));
  // Hosts and searches holding words of the owner's private data (folded, spacing and punctuation aside), and whether KOS chose them
  // all after reading outside text with that data in front of it: then every line is the model's choice under a page's sway.
  const exposed = list("exposes").filter((q) => searches.includes(q) || sites.includes(q));
  const swayed = a.chosenAfter === true;
  const chose = unnamed.length ? `You did not name ${listWords(unnamed)} in this chat; KOS chose ${unnamed.length === 1 ? "it" : "them"}${after ? " after reading text you did not write" : ""}. ` : "";
  const shows = exposed.length ? `${exposed.length === 1 ? "A line holds" : `${exposed.length} lines hold`} words from your own data the chat read; approving sends ${exposed.length === 1 ? "it" : "them"} out. ` : "";
  const sway = swayed ? "KOS chose these sites and searches after reading text you did not write, with your private data in front of it: read each line before approving. " : "";
  return {
    title: grantTitle(sites, minutes),
    ...(purpose ? { said: purpose } : {}),
    place: "In this chat, in KOS's browser or in your Chrome, where you may be signed in",
    steps: [
      ...sites.map((site) => [{ text: `Site ${site}${unnamed.includes(site) ? " (you did not name it)" : ""}${exposed.includes(site) ? " (holds words from your data)" : ""}` }]),
      ...searches.map((q) => [{ text: `Search “${showInvisible(q)}”${exposed.includes(q) ? " (holds words from your data)" : ""}` }]),
    ],
    notice: `${sway}${shows}${chose}${GRANT_COVERS} ${GRANT_NEVER}`,
    ...(swayed || exposed.length || (unnamed.length && after) ? { warns: true } : {}),
    ...(detachedWords(input) ? { detached: detachedWords(input)! } : {}),
    ...(after ? { after } : {}),
    alwaysNote: `Ends in ${minutes} minute${minutes === 1 ? "" : "s"}, or when you end it in the chat`,
  };
}

/**
 * A call's title where a block beside it holds the thing itself: what is
 * done, without the start and end of a command or a message, which would
 * read as all of it.
 */
function headAlone(tool: string, title: string): string {
  const at = title.indexOf(": ");
  const head = at === -1 ? title : title.slice(0, at);
  return tool === "shell.run" ? head.replace(/^Run/, "Run a command") : head;
}

/** The tools whose title ends with the thing itself after a colon. */
const ENDS_WITH_IT: ReadonlySet<string> = new Set(["shell.run", "python.run", "browser.eval", "sql", "notify", "chats.handoff", "builds.run"]);

/** A call's title and the blocks that hold what it does not. */
function titleAndBlocks(input: AskInput & { named: AskInput["args"] }, a: Record<string, unknown>, place: string | undefined): { title: string; blocks: AskBlock[] } {
  const { tool, names, where, platform } = input;
  // Arguments that are not a list of them are shown as they came.
  if (typeof input.args === "string" && input.args.trim() && !Object.keys(a).length && !/^\{\s*\}$/.test(input.args.trim())) return { title: summarizeAction(tool, a, names, where, platform), blocks: [askBlock("Given", input.args, true)] };
  const named = argsOf(input.named);
  // A shell command's folder is its place line, so its title is the command alone.
  const titled = { ...named, intent: undefined, ...(tool === "shell.run" ? { cwd: undefined } : {}) };
  const home = tool === "shell.run" ? undefined : where;
  const summary = summarizeAction(tool, titled, names, home, platform, input.targets ?? undefined);
  const whole =
    tool === "http.fetch"
      ? `${httpVerb(a)} ${summarizeAction(tool, { url: named.url }).slice("Fetch ".length)}`
      : tool.startsWith("mcp.")
        ? summary.replace(/^((?:Use )?[^\s:]+ on [^\s:]+): .*$/s, "$1")
        : summary;
  const said = (title: string): string => `${title}\n${place ?? ""}`;
  // A folder the place line resolved is not said again as it was written.
  const given = tool === "shell.run" && where?.home && typeof a.cwd === "string" ? { ...a, cwd: undefined } : a;
  const blocks = askBlocks(tool, given, said(whole), names);
  if (input.plain) return { title: summary, blocks };
  // A fixed post is its own title, as a phone's notice carries that alone.
  if (!ENDS_WITH_IT.has(tool) || a.template === true || !blocks.some((b) => HOLDS_IT.has(b.label))) return { title: whole, blocks };
  const title = headAlone(tool, whole);
  return { title, blocks: askBlocks(tool, given, said(title), names) };
}

/** What the blocks that hold the thing itself are called. */
const HOLDS_IT: ReadonlySet<string> = new Set(["Command", "Python", "Script", "SQL", "Message", "Brief", "Task"]);

/** The longest a place runs. */
const PLACE_MAX = 4_000;

/** The longest KOS's own account of a step runs: it is no part of what a yes does. */
const SAID_MAX = 200;

/** The model's words as the card quotes them: on one line, capped, with no quote mark to close the card's own. */
function saidWords(words: string): string {
  const one = showInvisible(words.replace(/["“”„‟«»]/g, "").replace(/\s+/g, " ").trim());
  return one.length > SAID_MAX ? `${one.slice(0, SAID_MAX - 1).trimEnd()}…` : one;
}

/** An ask, as every card lays it out: whatever its words come from, a character that hides or turns text is shown. */
export function askView(input: AskInput): AskView {
  const view = laidOut(input);
  const { secret } = view;
  return {
    ...view,
    // A fixed post is its own title, its lines kept; a break in any other is part of a name.
    title: view.post ? showInvisible(view.title) : seenLine(view.title),
    ...(view.place ? { place: seenLine(view.place) } : {}),
    ...(view.post ? { post: showInvisible(view.post) } : {}),
    ...(secret ? { secret: { ...secret, label: seenLine(secret.label) } } : {}),
  };
}

/** Blocks as lines of the steps, for a surface that draws none: each under its name, a break in it as the key. */
function plainSteps(steps: StepLine[] | undefined, blocks: AskBlock[]): { steps?: StepLine[] } {
  const lines = blocks.map((b): StepLine => {
    const [first = "", ...rest] = b.text.split("\n");
    return [{ text: `${b.label}${b.hidden ? ` (${b.hidden})` : ""}: ${first}` }, ...rest.flatMap((line): StepLine => [{ key: "⏎" }, ...(line ? [{ text: line }] : [])])];
  });
  const all = [...(steps ?? []), ...lines];
  return all.length ? { steps: all } : {};
}

/** Whether the title already says the place: an address in it whose host is read there as it is reached, with nothing before it or after to pass for another. */
function titleSaysPlace(tool: string, title: string, args: Record<string, unknown>): boolean {
  const host = tool === "http.fetch" ? hostOf(args.url) : undefined;
  if (!host) return false;
  // The title's first address, not one inside its query.
  const at = title.indexOf("://");
  return title.startsWith(`://${host}`, at) && /^(?:[/?#\s]|$)/.test(title.slice(at + 3 + host.length));
}

/** The most arguments named as not shown, and the longest a name runs there. */
const MISSING_MAX = 30;
const MISSING_NAME_MAX = 60;

/** What is said first of a call whose head alone is laid out. */
function cutBlock({ shown, of, missing }: AskHead): AskBlock {
  const names = missing.slice(0, MISSING_MAX).map((n) => seenLine(cutText(n, MISSING_NAME_MAX)));
  const more = missing.length - names.length;
  return askBlock("Not all shown", [`${shown.toLocaleString("en-US")} of ${of.toLocaleString("en-US")} characters are shown here.`, ...(names.length ? [`Not shown: ${names.join(", ")}${more ? ` and ${more.toLocaleString("en-US")} more` : ""}`] : [])].join("\n"));
}

function laidOut(given: AskInput): AskView {
  // Too long to lay out: what is drawn is its head, but its title, where it acts and whether it uses a secret are read from all of it.
  const head = askHead(given.args);
  const input = { ...given, args: head?.args ?? given.args, named: askNamed(given.args) };
  const { tool, args, reason, rule, names, platform } = input;
  const first = head ? [cutBlock(head)] : [];
  const a = argsOf(args);
  if (tool === BROWSE_GRANT_TOOL) {
    const grant = grantView(a, input);
    const others = [...first, ...askBlocks(tool, a, "", names)];
    return others.length ? { ...grant, ...(head ? { cut: true } : {}), ...(input.plain ? plainSteps(grant.steps, others) : { blocks: others }) } : grant;
  }
  const risk = askRisk(reason);
  const acting = actionSteps(tool, args, platform, input.targets ?? undefined);
  // The model's account of a step is its words, said apart and quieter: the
  // card is titled by what the call does, which is what a yes is given for.
  const intent = saysIntent(tool) && typeof a.intent === "string" ? saidWords(a.intent) : "";
  // One action of words alone is the card's title ("Click the button “Create key”"); its site stays on the place line,
  // apart from a name the page chose, so no name can pass for the site. A run of them, or one pressing keys drawn as
  // caps, is listed whole under a title saying what it acts on.
  const one = acting?.length === 1 && acting[0]!.every((p) => "text" in p) ? stepText(acting[0]!) : undefined;
  const alone = one !== undefined && one.length <= TITLE_STEP_MAX ? one : undefined;
  const steps = alone ? undefined : (acting ?? (tool === CLIPBOARD_READ ? clipboardLines(a) : tool === SERVER_TRUST ? serverLines(a) : undefined));
  const place = askPlace(given);
  const { title, blocks: parts } = acting
    ? { title: alone ?? (tool === "computer.act" ? "Use your Mac" : "Act on the page"), blocks: askBlocks(tool, a, "", names) }
    : titleAndBlocks(input, a, place?.words);
  const blocks = [...first, ...parts];
  // A fixed post asked about carries the post: what the owner reads is what is sent.
  const post = tool === "notify" && a.template === true && typeof a.post === "string" && a.post ? a.post : undefined;
  const always = !(input.asksAlways ?? usesSecret(tool, argsOf(given.args)));
  const after = taintLine(input.taint);
  const notice = askNotice(given);
  // The rule's own words go under Details wherever the notice said something else.
  const said = reason?.trim() ? ended(upperFirst(reason.trim())) : undefined;
  const detail = said && notice && notice.words !== said && notice.words !== ended(risk ?? "") ? said : undefined;
  const secret = input.secret ?? undefined;
  // A secret whose policy is "site" offers its own remembered yes: a grant on this origin, or in this Mac app, kept in the vault.
  const host = secret?.origin ? hostOf(secret.origin) : undefined;
  const site = secret?.remember.includes("site") ? (secret.app ? `in ${secret.app.name}${host ? ` on ${host}` : ""}` : host ? `on ${host}` : undefined) : undefined;
  return {
    title,
    ...(blocks.length && !input.plain ? { blocks } : {}),
    ...(post ? { post } : {}),
    ...(intent ? { said: intent } : {}),
    ...(place && (input.plain || !titleSaysPlace(tool, title, argsOf(given.args))) ? { place: cutText(place.words, PLACE_MAX) } : {}),
    ...(input.plain ? plainSteps(steps, blocks.filter((b) => !post || b.label !== "Post")) : steps ? { steps } : {}),
    ...(risk ? { risk } : {}),
    ...(notice ? { notice: notice.words, ...(notice.warns ? { warns: true } : {}) } : {}),
    ...(detail ? { detail } : {}),
    ...(input.fullAccess ? { openFirst: true } : {}),
    ...(head ? { cut: true } : {}),
    ...(detachedWords(input) ? { detached: detachedWords(input)! } : {}),
    ...(after ? { after } : {}),
    // A call that places a secret is asked about every time: nothing is remembered for it, so nothing is offered.
    // Nor for what a chat's Auto never covers, asked in one: the owner decides it each time.
    ...(secret ? { secret } : {}),
    ...(site
      ? {
          always: `Approve, and always ${site}`,
          alwaysTip: secret!.app
            ? `Approves this, and from now on ${secret!.label} is typed into password fields ${site} without asking; each use is still recorded. Take it back on the Secrets page.`
            : `Approves this, and from now on ${secret!.label} is filled on ${secret!.origin} without asking; each use is still recorded. Take it back on the Secrets page.`,
          alwaysKeeps: secret!.app ? `${secret!.label} is typed into password fields ${site} without asking.` : `${secret!.label} is filled on ${secret!.origin} without asking.`,
        }
      : !always
        ? { alwaysNote: PRIVATE_TOOLS.includes(tool) ? "Asks every time" : "Secrets always ask" }
        : input.beyondAuto
          ? { alwaysNote: BEYOND_AUTO_NOTE }
          : rule && !input.heldByTaint
            ? { always: rule.job !== undefined && rule.job !== null ? `${alwaysWords(rule.scope, names)} for this schedule` : alwaysWords(rule.scope, names), alwaysTip: alwaysTip(rule, names), alwaysKeeps: alwaysKeeps(rule, (what) => destination(what, names)) }
            : {}),
  };
}

/**
 * Where a yes was given, when not on the opened card: a list's row, a row's
 * or a message's menu, a notification. The host judges such a yes again as
 * it is given, and runs it as tightly as the chat's Auto would have.
 */
export const OFF_CARD = ["row", "menu", "push"] as const;
export type OffCard = (typeof OFF_CARD)[number];

/**
 * The place a yes names, or none for the card's own ("card"). A place KOS
 * does not know is held as a row's is, and so is none named by an app that
 * says it names every one (`names`, its hello's `places`): only from an app
 * of before that is a yes with no word of it the card's.
 */
export function offCardOf(from: unknown, names = false): { from?: OffCard } {
  if (from === "card" || (!names && (from === undefined || from === null))) return {};
  return { from: OFF_CARD.find((place) => place === from) ?? "row" };
}
