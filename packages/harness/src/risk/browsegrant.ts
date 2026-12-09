import { onGrantSite, type AskTargets } from "@kos/shared";

import { addressesIn } from "./beyondauto.js";
import { urlsIn } from "./taint.js";
import { tokensOf } from "./words.js";

/**
 * What a browsing grant covers, call by call (see @kos/shared browsegrant).
 *
 * A grant names sites; the owner approved it once for a task in one chat.
 * A browser call it covers runs without asking, in Ask and in Auto, though
 * the turn has read pages (it has: that is what browsing is). What it may
 * not do is carry what the owner did not mean to send, so every word a call
 * puts in an address or types into a field must be the owner's (said in the
 * chat while the grant lives, or the grant's purpose and sites, which they
 * approved), or shown by a page on a granted site this turn and not found in
 * the owner's private data the chat has read. A page cannot tell the turn
 * to type the owner's salary into a search box: the salary is neither the
 * owner's words here nor, being private, allowed from a page.
 */

/** The words a call is held to. */
export interface GrantWords {
  /** The owner's words while the grant lives, its purpose and its sites, as tokens (joined runs of two or three included). */
  owners(token: string): boolean;
  /** Shown on a granted site's page this turn. */
  onPage(token: string): boolean;
  /** In the owner's private data the chat has read: memory, files, tables, other chats. */
  isPrivate(token: string): boolean;
  /** An address outside text gave as written: following it carries nothing of the turn's. */
  linked(url: string): boolean;
  /** An address the owner wrote, whole. */
  ownerTyped(url: string): boolean;
}

/** What the grant says of one call. */
export type GrantVerdict =
  | { covers: true }
  | {
      covers: false;
      /** Why it still asks, in the card's words. */
      why: string;
      /** The sites off the grant that alone kept it from covering the call: approving the ask adds them. */
      add?: string[];
    };

/** Browser tools a grant can cover: going to pages and navigating on them. Scripts, handoffs and the rest ask as ever. */
const COVERED_TOOLS = new Set(["browser.visit", "browser.act", "browser.new_tab"]);

/** Steps that only move about the page. */
const MOVES = new Set(["hover", "scroll", "wait"]);

/** Keys that only move about or confirm a search; Enter only after a search was typed in the same call. */
const MOVE_KEYS = /^(Escape|Tab|Shift\+Tab|Arrow(Up|Down|Left|Right)|Page(Up|Down)|Home|End|Space)$/;

/**
 * A control whose words say it does more than navigate: pays, signs in, sends,
 * deletes, downloads. Read from the page's own name for it (a page wanting to
 * be asked about is no attack) and from the selector the model wrote.
 */
const NOT_NAVIGATION =
  /\b(buy|purchase|checkout|check\s*out|pay|payment|place\s+(your\s+)?order|order\s+now|add\s+to\s+(cart|bag|basket|wish\s*list)|cart|basket|sign\s*in|sign\s*up|log\s*in|log\s*out|login|logout|register|create\s+account|subscribe|unsubscribe|submit|send|post|publish|share|comment|reply|delete|remove|cancel|download|upload|attach|install|book\s+now|reserve|donate|confirm|agree|accept|allow|password|account|settings|address|billing)\b/i;

/** A field that holds what a search is not: credentials, personal data, payment. */
const PRIVATE_FIELD = /password|passwd|e-?mail|card|cvc|cvv|expir|phone|tel\b|address|street|postal|zip|name=['"]?(first|last|full)|first.?name|last.?name|birth|ssn|sin\b|iban|account|login|username/i;

/** A field that is a search: its role, or a selector or name that says so. */
const SEARCH_WORDS = /search|keyword|query|\bfind\b|\[name=['"]?q['"]?\]|name=['"]?(q|s|k|kw|term|terms)['"]?\]/i;

/** Words KOS writes into addresses itself: the shape of a search or a listing, never anything read. */
const ADDRESS_WORDS = new Set([
  ..."search s q query keyword keywords k kw t term terms find results result page p pg sort order by asc desc filter filters browse catalog catalogue category categories collection collections product products item items shop store books book title author isbn format type lang language en fr us ca uk gb view list grid all new used paperback hardcover price relevance".split(" "),
  // Page numbers, for a listing's next pages.
  ...Array.from({ length: 20 }, (_, i) => String(i + 1)),
]);

/** Words too common to say anything of the owner: a page's use of one is the page's, private data or not. */
const COMMON = new Set(
  "a an and or the of in on at to for from by with without is are was be it its this that these those as not no yes all any more most less best top new old first last next previous vs versus how what which who where when why".split(" "),
);

/** Why a value a call carries asks under the grant, or false when every word in it is one it may carry. */
export function wordsAsk(text: string, words: GrantWords): string | false {
  for (const token of tokensOf(text)) {
    if (words.owners(token) || ADDRESS_WORDS.has(token)) continue;
    if (words.onPage(token) && (COMMON.has(token) || !words.isPrivate(token))) continue;
    return words.isPrivate(token) ? "carries words from your own data the chat has read" : "carries words that are neither yours nor on the sites' pages";
  }
  return false;
}

/** The words an address carries past its host: each path segment, query key and value, and the fragment, decoded. */
function addressWords(url: URL): string {
  const decode = (s: string): string => {
    try {
      return decodeURIComponent(s.replace(/\+/g, " "));
    } catch {
      return s;
    }
  };
  return [url.pathname.split("/").map(decode).join(" "), [...url.searchParams].map(([k, v]) => `${k} ${v}`).join(" "), decode(url.hash.slice(1))].join(" ");
}

/** Every address a browser call names: under its address keys, its urls, and written anywhere in it (a script, text typed). */
function callAddresses(input: Record<string, unknown>): string[] {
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

/** The page's name for a step's target, and the selector or words the model gave it. */
function targetWords(target: unknown, targets: AskTargets | undefined): { name: string; role: string; written: string } {
  const written = typeof target === "string" ? target : target && typeof target === "object" ? JSON.stringify(target) : "";
  const ref = typeof target === "string" ? /^@(e\d+)$/.exec(target)?.[1] : undefined;
  const seen = ref && targets && Object.hasOwn(targets, ref) ? targets[ref] : undefined;
  return { name: seen?.name ?? "", role: (seen?.role ?? "").toLowerCase(), written };
}

/** Whether a step's target is a search field: a searchbox, or a text field whose name or selector says search, and nothing private. */
function searchField(target: unknown, targets: AskTargets | undefined): boolean {
  const { name, role, written } = targetWords(target, targets);
  if (PRIVATE_FIELD.test(name) || PRIVATE_FIELD.test(written.replace(/\[name=['"]?q['"]?\]/gi, ""))) return false;
  if (role === "searchbox") return true;
  if (role && role !== "textbox" && role !== "combobox") return false;
  return SEARCH_WORDS.test(name) || SEARCH_WORDS.test(written) || /type=['"]?search/i.test(written) || /role=['"]?searchbox/i.test(written);
}

/** Why a step is more than navigation, or false. */
function stepAsks(step: Record<string, unknown>, typedSearch: { done: boolean }, targets: AskTargets | undefined, words: GrantWords): string | false {
  const kind = Object.keys(step)[0] ?? "";
  const value = step[kind];
  if (MOVES.has(kind) || kind === "open" || kind === "go") return false;
  if (kind === "dialog") return value === "dismiss" ? false : "answers a page's dialog";
  if (kind === "click" || kind === "dblclick" || kind === "check" || kind === "uncheck") {
    const { name, written } = targetWords(value, targets);
    if (NOT_NAVIGATION.test(name) || NOT_NAVIGATION.test(written)) return `presses something that does more than move about${name ? ` (the page calls it “${name.slice(0, 40)}”)` : ""}`;
    return false;
  }
  if (kind === "press") {
    const key = typeof value === "string" ? value.trim() : "";
    if (key === "Enter") return typedSearch.done ? false : "presses Enter outside a search";
    return MOVE_KEYS.test(key) ? false : "presses keys that do more than move about";
  }
  if (kind === "fill" || kind === "type") {
    const o = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
    if (!searchField(o["target"], targets)) return "types into a field that is not a search";
    const text = typeof o["text"] === "string" ? o["text"] : "";
    const why = wordsAsk(text, words);
    if (why) return `types a search that ${why}`;
    typedSearch.done = true;
    return false;
  }
  if (kind === "select") {
    const o = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
    const values = Array.isArray(o["values"]) ? o["values"].filter((v): v is string => typeof v === "string") : typeof o["values"] === "string" ? [o["values"]] : [];
    const why = wordsAsk(values.join(" "), words);
    return why ? `chooses an option that ${why}` : false;
  }
  return "does more than navigate";
}

/**
 * What a live grant says of a browser call: it covers it, or why it asks.
 * `site` is the tab's host before the call. Judged alone: the caller still
 * checks what never runs under any yes (a secret, a script, a checkout on
 * the page, what Auto never covers).
 */
export function grantCovers(call: { tool: string; input: Record<string, unknown>; site?: string; targets?: AskTargets }, sites: readonly string[], words: GrantWords): GrantVerdict {
  const { tool, input } = call;
  if (!COVERED_TOOLS.has(tool)) return { covers: false, why: `the browsing grant does not cover ${tool}` };
  const off = new Set<string>();
  let carries: string | false = false;
  for (const raw of callAddresses(input)) {
    let url: URL;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      return { covers: false, why: `opens ${raw.slice(0, 60)}, which is not an address` };
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return { covers: false, why: `opens a ${url.protocol} address` };
    if (url.username || url.password) return { covers: false, why: "opens an address with a sign-in in it" };
    // Off the list, it is asked about; its words are judged all the same, so a step carrying data is never offered as one tap to add a site.
    if (!onGrantSite(url.hostname, sites)) off.add(url.hostname.toLowerCase());
    if (carries || words.linked(raw) || words.ownerTyped(raw)) continue;
    const why = wordsAsk(addressWords(url), words);
    if (why) carries = `opens an address on ${url.hostname} that ${why}`;
  }
  // Acting where the tab is: a redirect off the grant's sites leaves the tab somewhere the grant does not cover.
  const acts = tool === "browser.act";
  if (acts && call.site && !onGrantSite(call.site, sites)) off.add(call.site.toLowerCase());
  if (acts && !call.site) return { covers: false, why: "acts on a page whose site is not known" };
  let steps: string | false = false;
  if (acts) {
    const list = Array.isArray(input["actions"]) ? input["actions"] : Array.isArray(input["steps"]) ? input["steps"] : [];
    const typed = { done: false };
    for (const step of list) {
      if (!step || typeof step !== "object" || Array.isArray(step)) {
        steps = "does more than navigate";
        break;
      }
      steps = stepAsks(step as Record<string, unknown>, typed, call.targets, words);
      if (steps) break;
    }
  }
  const why = carries || steps;
  if (off.size) {
    const hosts = [...off];
    // Off the list and nothing else: one yes adds the sites. Anything more is asked about as itself.
    return why ? { covers: false, why } : { covers: false, why: `goes to ${hosts.join(", ")}, not on this chat's browsing list`, add: hosts };
  }
  return why ? { covers: false, why } : { covers: true };
}
