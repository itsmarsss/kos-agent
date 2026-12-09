import { onGrantSite, type AskTargets } from "@kos/shared";
import type { Step, TargetFacts } from "@kos/browser";

import { addressesIn } from "./beyondauto.js";
import { urlsIn } from "./taint.js";
import { tokensOf } from "./words.js";

/**
 * What a browsing grant covers, call by call (see @kos/shared browsegrant).
 *
 * A grant names hosts; the owner approved it once for a task in one chat.
 * A browser call it covers runs without asking, in Ask and in Auto, though
 * the turn has read pages (it has: that is what browsing is). What it may
 * not do is carry what the owner did not mean to send. A test of which
 * words a step uses bounds its vocabulary, not the information in how it
 * strings them, so the test is of shape: each value a step carries (a query
 * value, a path segment, a fragment, a typed search, a chosen option) must
 * be exactly one of
 *
 * - one contiguous run of one of the owner's own messages in the chat,
 * - one contiguous run of the purpose the owner approved, or
 * - one whole phrase the same host's page showed this turn (a piece of its
 *   text between separators, a path segment or query key of a link it gave),
 *
 * never two put together. A word of the owner's private data asks even when
 * the owner said it (the purpose aside, which the owner read on the card).
 * After a tool has read private data, page phrases are out too. Query keys
 * and a few fixed sort values are the only words KOS supplies itself; page
 * numbers and the rest come by links the page gave, followed as written.
 * What that leaves is a choice among allowed values, about log2 of the
 * choices per step, held to a cap of steps per grant and per minute.
 *
 * The static judge here runs before a call; `grantStep` judges each step of
 * a covered run on the page itself, just before it runs, against an
 * allow-list of what navigation is.
 */

/** The words a call is held to. */
export interface GrantWords {
  /** Whether these tokens are one contiguous run of one of the owner's own messages in the chat (joined words allowed: "zhuang zi" is "zhuangzi"). */
  ownerRun(tokens: readonly string[]): boolean;
  /** Whether these tokens are one contiguous run of the purpose the owner approved. */
  purposeRun(tokens: readonly string[]): boolean;
  /** Whether this is a path segment or query key, exactly as a link this host's page gave had it: the site's own structure. */
  segment(host: string, text: string): boolean;
  /** Whether these tokens, exactly, are one whole phrase this host's page showed this turn. */
  phrase(host: string, tokens: readonly string[]): boolean;
  /** In the owner's private data the chat has in front of it: memory, files, tables, other chats. */
  isPrivate(token: string): boolean;
  /** The chat read the owner's private data by a tool: a page's phrases then carry nothing out. */
  holdsPrivate: boolean;
  /** A host the owner or the purpose named, or a granted page linked: one tap may add it. */
  knownHost(host: string): boolean;
  /** An address outside text gave as written, still free to follow: following it carries nothing of the turn's. */
  linked(url: string): boolean;
  /** An address the owner wrote, whole. */
  ownerTyped(url: string): boolean;
}

/** Tokens joined as one string with where each token ends, to find a run that may join words. */
export function runIndex(tokens: readonly string[]): { joined: string; ends: Set<number>; starts: Set<number> } {
  let joined = "";
  const ends = new Set<number>();
  const starts = new Set<number>();
  for (const t of tokens) {
    starts.add(joined.length);
    joined += t;
    ends.add(joined.length);
  }
  return { joined, ends, starts };
}

/** Whether `tokens`, joined, sit in `index` starting and ending on its token boundaries: one contiguous run of it. */
export function inRun(index: { joined: string; ends: Set<number>; starts: Set<number> }, tokens: readonly string[]): boolean {
  const want = tokens.join("");
  if (!want) return false;
  for (let at = index.joined.indexOf(want); at !== -1; at = index.joined.indexOf(want, at + 1)) {
    if (index.starts.has(at) && index.ends.has(at + want.length)) return true;
  }
  return false;
}

/** What the grant says of one call. */
export type GrantVerdict =
  | { covers: true }
  | {
      covers: false;
      /** Why it still asks, in the card's words. */
      why: string;
      /** The hosts off the grant that alone kept it from covering the call: approving the ask adds them. */
      add?: string[];
    };

/** Browser tools a grant can cover: going to pages and navigating on them. Scripts, handoffs and the rest ask as ever. */
const COVERED_TOOLS = new Set(["browser.visit", "browser.act", "browser.new_tab"]);

/** Steps that only move about the page. */
const MOVES = new Set(["hover", "scroll", "wait", "go"]);

/** Steps a grant may run, each held on the page by `grantStep`. */
const TARGETED = new Set(["click", "check", "uncheck", "fill", "type", "select"]);

/**
 * A control whose words say it does more than navigate. Read early from the
 * page's name for a ref and from the selector, so the ask comes before the
 * run; the allow-list on the page is what holds.
 */
const NOT_NAVIGATION =
  /\b(buy|purchase|checkout|check\s*out|pay|payment|place\s+(your\s+)?order|order\s+now|add\s+to|cart|basket|bag|bid|sign\s*in|sign\s*up|log\s*in|log\s*out|login|logout|register|create\s+account|subscribe|unsubscribe|submit|send|post|publish|share|comment|reply|delete|remove|archive|cancel|download|upload|attach|install|book\s+now|reserve|donate|confirm|agree|accept|allow|password|account|settings|billing|star|fork|follow|join|like|vote|save|apply)\b/i;

/** A field that holds what a search is not: credentials, personal data, payment. */
const PRIVATE_FIELD = /password|passwd|e-?mail|card|cvc|cvv|expir|phone|tel\b|address|street|postal|zip|first.?name|last.?name|full.?name|birth|ssn|iban|account|login|username/i;

/** A field's own words that say it is a search. */
const SEARCH_FIELD = /search|keyword|query|\bfind\b|^q\b|\bq$|^s\b|^term/i;

/** A button that pages through results, by its words. */
const PAGER = /^(next|previous|prev|more|load more|show more|see more|page \d{1,3}|\d{1,3}|[›»‹«]|next page|previous page)$/i;

/** Roles a page's tabs and a list's options take: navigation on their own. */
const STANDALONE_ROLES = new Set(["tab", "option", "menuitemradio"]);

/** Roles a filter's ticks take: navigation only inside a search form on a granted host. */
const FILTER_ROLES = new Set(["radio", "checkbox", "switch", "menuitemcheckbox"]);

/** Query keys KOS may write itself: the shape of a search or a listing. Keys only, never values. */
const KEY_WORDS = new Set(
  "q s k p t query search keyword keywords term terms find page sort order sortby sort_by orderby order_by filter filters category categories format type lang language view".split(" "),
);

/** Sort keys, and the few values KOS may give one: a fixed set, so a value says nothing. */
const SORT_KEYS = new Set(["sort", "order", "sortby", "sort_by", "orderby", "order_by"]);
const SORT_VALUES = new Set(["asc", "desc", "price", "price_asc", "price_desc", "newest", "relevance", "rating", "popular", "popularity"]);

/** Words too common to say anything of the owner: private data or not, a page's use of one is the page's. */
const COMMON = new Set(
  "a an and or the of in on at to for from by with without is are was be it its this that these those as not no yes all any more most less best top new old first last next previous vs versus how what which who where when why".split(" "),
);

/** A token that says too little to be anyone's word: a bare number, a single character. Free only as the owner's. */
function slight(token: string): boolean {
  return token.length < 2 || /^\d+$/.test(token);
}

/**
 * Why one value a step carries to `host` asks under the grant, or false: it
 * must be exactly one run of one owner message, one run of the purpose, or
 * one whole phrase that host showed; private words ask even as the owner's.
 */
export function valueAsks(text: string, host: string, words: GrantWords): string | false {
  const tokens = tokensOf(text);
  if (!tokens.length) return false;
  const purpose = words.purposeRun(tokens);
  if (!purpose && tokens.some((t) => words.isPrivate(t) && !COMMON.has(t))) return "carries words from your own data the chat has read";
  if (purpose || words.ownerRun(tokens)) return false;
  if (words.holdsPrivate) return "carries words you did not write, after the chat read your data";
  if (!tokens.every(slight) && words.phrase(host, tokens)) return false;
  return `carries words that are not one run of yours, of the task's, or one whole phrase ${host} showed`;
}

/** Decoded, as a component of an address is read. */
function decoded(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

/** An address written inside another: a scheme, a protocol-relative start, or a host name (a file's own extension aside). */
function innerAddress(part: string): boolean {
  if (/:\/\/|^\/\/|(^|[^a-z0-9-])www\./i.test(part)) return true;
  return [...part.matchAll(/(?:^|[^a-z0-9-])[a-z0-9-]+(?:\.[a-z0-9-]+)*\.([a-z]{2,63})(?=$|[^a-z0-9-])/gi)].some((m) => !FILE_ENDINGS.has(m[1]!.toLowerCase()));
}

/** What a path segment's last dot names when it is a file, not a host. */
const FILE_ENDINGS = new Set(["html", "htm", "php", "asp", "aspx", "jsp", "cfm", "json", "xml", "pdf", "jpg", "jpeg", "png", "gif", "webp", "svg", "txt"]);

/** Whether any part of an address past its host carries another address. */
function innerAddresses(url: URL): boolean {
  const parts = [...url.pathname.split("/").filter(Boolean).map(decoded), ...[...url.searchParams].flatMap(([k, v]) => [k, v]), ...(url.hash ? [decoded(url.hash.slice(1))] : [])];
  return parts.some(innerAddress);
}

/** Every address a browser call names: under its address keys, its urls, and written anywhere in it (a script, text typed). */
export function callAddresses(input: Record<string, unknown>): string[] {
  const out = new Set(addressesIn(input));
  if (Array.isArray(input["urls"])) for (const u of input["urls"]) if (typeof u === "string" && u.trim()) out.add(u.trim());
  const walk = (v: unknown): void => {
    if (typeof v === "string") for (const url of urlsIn(v)) out.add(url);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(input);
  return [...out];
}

/** Whether a grant holds a run at this address: https, the default port, a granted host. */
export function grantAllows(url: string, hosts: readonly string[]): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.port === "" && !u.username && !u.password && onGrantSite(u.hostname, hosts);
  } catch {
    return false;
  }
}

/** Why an address asks under the grant, or false; `off` collects a host off the grant that alone kept it out. */
function addressAsks(raw: string, hosts: readonly string[], words: GrantWords, off: Set<string>): string | false {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return `opens ${raw.slice(0, 60)}, which is not an address`;
  }
  if (url.username || url.password) return "opens an address with a sign-in in it";
  if (url.protocol !== "https:") return `opens a ${url.protocol.replace(/:$/, "")} address; a grant covers https alone`;
  if (url.port !== "") return "opens an address on another port";
  const host = url.hostname.toLowerCase();
  if (!onGrantSite(host, hosts)) {
    // A host's name, its site's own label included, is words the model chose: one tap adds it only when the owner, the purpose or a granted page named it.
    if (!words.knownHost(host)) return `opens ${host}, a host nobody here named`;
    off.add(host);
  }
  if (words.linked(raw) || words.ownerTyped(raw)) return false;
  if (innerAddresses(url)) return `opens an address on ${host} that carries another address`;
  for (const segment of url.pathname.split("/").filter(Boolean)) {
    // The site's own structure, as its links gave it, is no one's words; a number or a letter among it is a page's choice, so it comes by a link.
    if (words.segment(host, decoded(segment)) && !tokensOf(decoded(segment)).every(slight)) continue;
    const why = valueAsks(decoded(segment), host, words);
    if (why) return `opens an address on ${host} whose path ${why}`;
  }
  for (const [key, value] of url.searchParams) {
    const k = key.toLowerCase();
    if (!KEY_WORDS.has(k) && !words.segment(host, key)) return `opens an address on ${host} with a query key nobody gave`;
    if (SORT_KEYS.has(k) && SORT_VALUES.has(value.toLowerCase())) continue;
    const why = valueAsks(value, host, words);
    if (why) return `opens an address on ${host} whose query ${why}`;
  }
  const fragment = url.hash ? valueAsks(decoded(url.hash.slice(1)), host, words) : false;
  return fragment ? `opens an address on ${host} whose fragment ${fragment}` : false;
}

/** The page's name for a ref target, when a look listed it. */
function seenName(target: unknown, targets: AskTargets | undefined): string | undefined {
  const ref = typeof target === "string" ? /^@(e\d+)$/.exec(target)?.[1] : undefined;
  return ref && targets && Object.hasOwn(targets, ref) ? (targets[ref]!.name ?? "") : undefined;
}

/** Why a step, as the model wrote it, is more than a grant runs, or false. The page judges the rest as it runs (grantStep). */
function stepAsks(step: Record<string, unknown>, previous: string | undefined, host: string, targets: AskTargets | undefined, words: GrantWords): string | false {
  const kind = Object.keys(step)[0] ?? "";
  const value = step[kind];
  if (MOVES.has(kind) || kind === "open") return false;
  if (kind === "dialog") return value === "dismiss" || (value && typeof value === "object" && (value as { accept?: unknown }).accept === false) ? false : "answers a page's dialog";
  if (kind === "press") {
    const key = typeof value === "string" ? value.trim() : "";
    if (key === "Escape") return false;
    if (key === "Enter") return previous === "fill" || previous === "type" ? false : "presses Enter other than right after typing a search";
    return "presses keys that can press a control";
  }
  if (!TARGETED.has(kind)) return "does more than navigate";
  const target = kind === "fill" || kind === "type" || kind === "select" ? (value as { target?: unknown } | undefined)?.target : value;
  // Under a grant a step aims at a ref a look listed, never a selector, whose match nobody saw.
  if (typeof target !== "string" || !/^@e\d+$/.test(target)) return "aims by a selector; under the grant a step aims at a ref from the last look";
  const name = seenName(target, targets);
  if (name !== undefined && !name.trim()) return "presses a control the page left unnamed";
  const written = typeof target === "string" ? target : JSON.stringify(target ?? "");
  if (kind === "click" || kind === "check" || kind === "uncheck") {
    if (NOT_NAVIGATION.test(name ?? "") || NOT_NAVIGATION.test(written)) return `presses something that does more than move about${name ? ` (the page calls it “${name.slice(0, 40)}”)` : ""}`;
    return false;
  }
  if (kind === "select") {
    const o = value as { values?: unknown };
    const values = Array.isArray(o.values) ? o.values.filter((v): v is string => typeof v === "string") : typeof o.values === "string" ? [o.values] : [];
    for (const v of values) {
      const why = valueAsks(v, host, words);
      if (why) return `chooses an option that ${why}`;
    }
    return false;
  }
  if (PRIVATE_FIELD.test(name ?? "") || PRIVATE_FIELD.test(written)) return "types into a field that is not a search";
  const text = typeof (value as { text?: unknown }).text === "string" ? (value as { text: string }).text : "";
  if (callAddresses({ text }).length || innerAddress(text)) return "types an address";
  const why = valueAsks(text, host, words);
  return why ? `types a search that ${why}` : false;
}

/**
 * What a live grant says of a browser call before it runs: it covers it, or
 * why it asks. `site` is the tab's host before the call. Judged alone: the
 * caller still checks what never runs under any yes (a secret, a script, a
 * checkout on the page, what Auto never covers), and holds a covered run to
 * the grant's hosts and `grantStep` as it goes.
 */
export function grantCovers(call: { tool: string; input: Record<string, unknown>; site?: string; targets?: AskTargets }, hosts: readonly string[], words: GrantWords): GrantVerdict {
  const { tool, input } = call;
  if (!COVERED_TOOLS.has(tool)) return { covers: false, why: `the browsing grant does not cover ${tool}` };
  const off = new Set<string>();
  let why: string | false = false;
  for (const raw of callAddresses(input)) {
    why = addressAsks(raw, hosts, words, off);
    if (why) break;
  }
  const acts = tool === "browser.act";
  if (acts && call.site && !onGrantSite(call.site, hosts)) off.add(call.site.toLowerCase());
  if (acts && !call.site) return { covers: false, why: "acts on a page whose site is not known" };
  if (!why && acts) {
    const list = Array.isArray(input["actions"]) ? input["actions"] : Array.isArray(input["steps"]) ? input["steps"] : [];
    let previous: string | undefined;
    for (const step of list) {
      if (!step || typeof step !== "object" || Array.isArray(step)) {
        why = "does more than navigate";
        break;
      }
      why = stepAsks(step as Record<string, unknown>, previous, call.site!, call.targets, words);
      if (why) break;
      previous = Object.keys(step)[0];
    }
  }
  if (why) return { covers: false, why };
  // Off the list and nothing else: one yes adds the hosts.
  if (off.size) return { covers: false, why: `goes to ${[...off].join(", ")}, not on this chat's browsing list`, add: [...off] };
  return { covers: true };
}

/** What a run under a grant remembers from step to step: the index of the last search typed, verified. */
export interface GrantRun {
  searched?: number;
}

/** Whether a form's submit stays a search on a granted host: GET, to an https granted host. */
function searchForm(form: TargetFacts["form"], hosts: readonly string[]): boolean {
  return form === undefined || (form.method === "get" && grantAllows(form.action, hosts));
}

/**
 * Why a step of a covered run must not run, judged on the page just before it
 * runs from what its target really is, or undefined. An allow-list of
 * navigation: a link to a granted host, a tab, a page of results, a filter
 * or sort option, a disclosure, the button of a search form that stays a
 * GET on a granted host; typing only into a search field of such a form;
 * Enter only right after that search was typed.
 */
export function grantStep(step: Step, facts: TargetFacts | undefined, index: number, hosts: readonly string[], run: GrantRun): string | undefined {
  if ("press" in step) return step.press === "Enter" ? (run.searched === index - 1 ? undefined : "presses Enter other than right after a search was typed") : step.press === "Escape" ? undefined : "presses keys that can press a control";
  if (!("click" in step || "check" in step || "uncheck" in step || "fill" in step || "type" in step || "select" in step)) return undefined;
  if (!facts) return "aims at something the page could not show";
  // The frame the target is in is the grant's too: a frame of another site inside a granted page is not.
  if (!grantAllows(facts.frame, hosts)) return "aims at something in a frame off the grant's sites";
  const name = facts.name.trim();
  if ("fill" in step || "type" in step) {
    const words = `${name} ${facts.field}`;
    const field = (facts.tag === "input" && facts.type === "search") || facts.role === "searchbox" || ((facts.tag === "input" && (facts.type === "" || facts.type === "text")) || facts.role === "combobox") && SEARCH_FIELD.test(words.trim());
    if (!field || PRIVATE_FIELD.test(words) || facts.type === "password") return "types into a field that is not a search";
    if (!searchForm(facts.form, hosts)) return "types into a form that does not search on a granted site";
    run.searched = index;
    return undefined;
  }
  if ("select" in step) return facts.tag === "select" && searchForm(facts.form, hosts) ? undefined : "chooses in something that is not a filter";
  if (facts.form && facts.form.method !== "get") return "presses a control of a form that sends, not searches";
  // The page's own name for it, read on the page: a control that says it pays, signs in or sends is never navigation.
  if (NOT_NAVIGATION.test(name)) return `presses something the page calls “${name.slice(0, 40)}”`;
  if (facts.href) return grantAllows(facts.href, hosts) && name ? undefined : grantAllows(facts.href, hosts) ? "presses a link the page left unnamed" : "follows a link off the grant's sites";
  if (!name) return "presses a control the page left unnamed";
  // A filter's tick or toggle only inside a search form on a granted host; a tab or a list's option on its own.
  const filter = facts.form !== undefined && facts.form.search && searchForm(facts.form, hosts);
  if (STANDALONE_ROLES.has(facts.role)) return undefined;
  if (FILTER_ROLES.has(facts.role) || facts.type === "checkbox" || facts.type === "radio" || facts.toggles) return filter ? undefined : "presses a toggle outside a search form on a granted site";
  if (PAGER.test(name)) return undefined;
  const submits = (facts.tag === "button" && (facts.type === "" || facts.type === "submit")) || (facts.tag === "input" && (facts.type === "submit" || facts.type === "image"));
  if (submits && filter) return undefined;
  return "presses a control that is not a link, a tab, a page of results, a filter or a search's own button";
}
