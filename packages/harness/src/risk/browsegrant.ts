import { approvedSearch, onGrantSite, type AskTargets } from "@kos/shared";
import type { Step, TargetFacts } from "@kos/browser";

/**
 * What a browsing grant covers, call by call (see @kos/shared browsegrant).
 *
 * Three audits showed free text cannot be judged soundly: any test of which
 * words a step carries left a way to spell data out in how it strung them.
 * So under a grant no free text goes anywhere. A step may:
 *
 * - open a granted host's front page (https, the default port, no path,
 *   query or fragment): the only address the model writes;
 * - follow a page's own link by clicking its ref, the address read from the
 *   page in KOS's isolated world, never typed by the model;
 * - type one of the searches the owner approved on the card, exactly, into
 *   a host's own search field, KOS writing the text as approved, and submit
 *   that GET form; the browser builds the address from the form;
 * - move about, tick a filter or choose an option of that search form, page
 *   through results, open a tab.
 *
 * Anything else asks. What is left is which link, filter or option a step
 * picks: about log2 of the page's choices a step, times the grant's cap of
 * steps. `grantCovers` judges a call before it runs; `grantStep` judges each
 * step on the page just before it runs.
 */

/** What the grant says of one call. */
export type GrantVerdict =
  | {
      covers: true;
      /** The call as it runs: each search typed as the owner approved it, written by KOS. */
      input: Record<string, unknown>;
      /** How many steps it counts against the grant's cap: each step of an act, each address of a visit. */
      steps: number;
    }
  | {
      covers: false;
      /** Why it still asks, in the card's words. */
      why: string;
      /** The hosts off the grant that alone kept it from covering the call: approving the ask adds them. */
      add?: string[];
    };

/** What a call is judged against: the grant's hosts and searches, and which hosts may be added in one tap. */
export interface GrantScope {
  hosts: readonly string[];
  searches: readonly string[];
  /** A host the owner named in the chat or a page linked: a front page of it is one tap to add. */
  knownHost(host: string): boolean;
}

/** Browser tools a grant can cover. Scripts, handoffs, watches and the rest ask as ever. */
const COVERED_TOOLS = new Set(["browser.visit", "browser.act", "browser.new_tab"]);

/** Steps that only move about or wait: they carry nothing. */
const MOVES = new Set(["hover", "scroll", "wait", "go"]);

/**
 * A control whose words say it does more than navigate, read from the page's
 * name for it, before the run and on the page.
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

/** Whether a grant holds a run at this address: https, the default port, a granted host. */
export function grantAllows(url: string, hosts: readonly string[]): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.port === "" && !u.username && !u.password && onGrantSite(u.hostname, hosts);
  } catch {
    return false;
  }
}

/** The addresses a call names for a page to open: a visit's url and urls, a new tab's url, an act's opens. */
function opens(tool: string, input: Record<string, unknown>): unknown[] {
  if (tool === "browser.act") {
    const list = Array.isArray(input["actions"]) ? input["actions"] : Array.isArray(input["steps"]) ? input["steps"] : [];
    return list.flatMap((s) => (s && typeof s === "object" && "open" in s ? [(s as { open: unknown }).open] : []));
  }
  return [...(input["url"] !== undefined ? [input["url"]] : []), ...(Array.isArray(input["urls"]) ? input["urls"] : [])];
}

/**
 * Why an address a call opens asks under the grant, or false: only a front
 * page is the model's to write. `off` collects a known host off the grant.
 */
function openAsks(raw: unknown, scope: GrantScope, off: Set<string>): string | false {
  if (typeof raw !== "string") return "opens something that is not an address";
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return `opens ${raw.slice(0, 60)}, which is not an address`;
  }
  if (url.protocol !== "https:") return `opens a ${url.protocol.replace(/:$/, "")} address; a grant covers https alone`;
  if (url.port !== "" || url.username || url.password) return "opens an address with a port or a sign-in in it";
  if (url.pathname.replace(/\/+$/, "") !== "" || url.search || url.hash) return "opens an address KOS did not get from the page; under the grant a page's links are followed by clicking them";
  const host = url.hostname.toLowerCase();
  if (onGrantSite(host, scope.hosts)) return false;
  if (!scope.knownHost(host)) return `opens ${host}, a host nobody here named`;
  off.add(host);
  return false;
}

/** The ref a step aims at, or undefined when it aims by a selector or at nothing. */
function refOf(target: unknown): string | undefined {
  return typeof target === "string" && /^@e\d+$/.test(target) ? target : undefined;
}

/** The page's name for a ref, when a look listed it. */
function seenName(ref: string, targets: AskTargets | undefined): string | undefined {
  const id = ref.slice(1);
  return targets && Object.hasOwn(targets, id) ? (targets[id]!.name ?? "") : undefined;
}

/**
 * A step under the grant, as it will run, or why it asks: a typed search is
 * rewritten to the approved string as KOS writes it.
 */
function stepUnder(step: Record<string, unknown>, previous: string | undefined, scope: GrantScope, targets: AskTargets | undefined): { step: Record<string, unknown> } | { why: string } {
  const kind = Object.keys(step)[0] ?? "";
  const value = step[kind];
  if (Object.keys(step).length !== 1) return { why: "does more than one thing in a step" };
  if (MOVES.has(kind) || kind === "open") return { step };
  if (kind === "dialog") return value === "dismiss" || (value && typeof value === "object" && (value as { accept?: unknown }).accept === false) ? { step } : { why: "answers a page's dialog" };
  if (kind === "press") {
    const key = typeof value === "string" ? value.trim() : "";
    if (key === "Escape") return { step };
    if (key === "Enter") return previous === "fill" || previous === "type" ? { step } : { why: "presses Enter other than right after typing a search" };
    return { why: "presses keys that can press a control" };
  }
  if (!["click", "check", "uncheck", "fill", "type", "select"].includes(kind)) return { why: "does more than navigate" };
  const o = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const ref = refOf(kind === "fill" || kind === "type" || kind === "select" ? o["target"] : value);
  if (!ref) return { why: "aims by a selector; under the grant a step aims at a ref from the last look" };
  const name = seenName(ref, targets);
  if (name !== undefined && !name.trim()) return { why: "presses a control the page left unnamed" };
  if (name && NOT_NAVIGATION.test(name)) return { why: `presses something the page calls “${name.slice(0, 40)}”` };
  if (kind === "fill" || kind === "type") {
    if (name && PRIVATE_FIELD.test(name)) return { why: "types into a field that is not a search" };
    const text = typeof o["text"] === "string" ? o["text"] : "";
    const search = approvedSearch(text, scope.searches);
    if (!search) return { why: "types text that is not one of the searches you approved" };
    // KOS writes the approved search itself, and fills (never adds to) the field.
    return { step: { fill: { target: ref, text: search } } };
  }
  if (kind === "select") {
    const values = Array.isArray(o["values"]) ? o["values"] : [o["values"]];
    if (!values.length || values.some((v) => typeof v !== "string")) return { why: "chooses something that is not one of the page's options" };
    return { step: { select: { target: ref, values } } };
  }
  return { step };
}

/**
 * What a live grant says of a browser call before it runs: it covers it (and
 * how it runs, and how many steps it counts), or why it asks. `site` is the
 * tab's host before the call. Judged alone: the caller still checks what
 * never runs under any yes (a secret, a script, a checkout on the page, what
 * Auto never covers), the cap, and holds a covered run to `grantStep`.
 */
export function grantCovers(call: { tool: string; input: Record<string, unknown>; site?: string; targets?: AskTargets }, scope: GrantScope): GrantVerdict {
  const { tool, input } = call;
  if (!COVERED_TOOLS.has(tool)) return { covers: false, why: `the browsing grant does not cover ${tool}` };
  const off = new Set<string>();
  const addresses = opens(tool, input);
  for (const raw of addresses) {
    const why = openAsks(raw, scope, off);
    if (why) return { covers: false, why };
  }
  if (tool !== "browser.act") {
    if (tool === "browser.visit" && !addresses.length) return { covers: false, why: "opens nothing" };
    if (off.size) return { covers: false, why: `goes to ${[...off].join(", ")}, not on this chat's browsing list`, add: [...off] };
    return { covers: true, input, steps: Math.max(1, addresses.length) };
  }
  if (!call.site) return { covers: false, why: "acts on a page whose site is not known" };
  if (!onGrantSite(call.site, scope.hosts)) {
    if (!scope.knownHost(call.site)) return { covers: false, why: `acts on ${call.site}, a host nobody here named` };
    off.add(call.site.toLowerCase());
  }
  const list = Array.isArray(input["actions"]) ? input["actions"] : Array.isArray(input["steps"]) ? input["steps"] : [];
  if (!list.length) return { covers: false, why: "does nothing" };
  const steps: Record<string, unknown>[] = [];
  let previous: string | undefined;
  for (const raw of list) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { covers: false, why: "does more than navigate" };
    const judged = stepUnder(raw as Record<string, unknown>, previous, scope, call.targets);
    if ("why" in judged) return { covers: false, why: judged.why };
    steps.push(judged.step);
    previous = Object.keys(raw)[0];
  }
  if (off.size) return { covers: false, why: `goes to ${[...off].join(", ")}, not on this chat's browsing list`, add: [...off] };
  const { steps: _old, ...rest } = input;
  return { covers: true, input: { ...rest, actions: steps }, steps: steps.length };
}

/** What a run under a grant remembers from step to step: the index of the last search typed, verified. */
export interface GrantRun {
  searched?: number;
}

/** Whether a form is a search that stays on the grant: GET, to an https granted host, holding a search field. */
function searchForm(form: TargetFacts["form"], hosts: readonly string[]): boolean {
  return form !== undefined && form.method === "get" && form.search && grantAllows(form.action, hosts);
}

/**
 * Why a step of a covered run must not run, judged on the page just before it
 * runs from what its target really is, or undefined. An allow-list of
 * navigation: a named link to a granted host, a tab or a list's option, a
 * page of results; a filter's tick, toggle or option, and the button, of a
 * search form that is a GET to a granted host; typing only into a search
 * field of such a form (or of none); Enter only right after it.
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
    if (facts.form !== undefined && !searchForm(facts.form, hosts)) return "types into a form that does not search on a granted site";
    run.searched = index;
    return undefined;
  }
  if ("select" in step) {
    if (facts.tag !== "select" || !searchForm(facts.form, hosts)) return "chooses in something that is not a search form's filter";
    return step.select.values.every((v) => (facts.options ?? []).includes(v)) ? undefined : "chooses something that is not one of the page's options";
  }
  if (facts.form && facts.form.method !== "get") return "presses a control of a form that sends, not searches";
  // The page's own name for it, read on the page: a control that says it pays, signs in or sends is never navigation.
  if (NOT_NAVIGATION.test(name)) return `presses something the page calls “${name.slice(0, 40)}”`;
  if (facts.href) return grantAllows(facts.href, hosts) && name ? undefined : grantAllows(facts.href, hosts) ? "presses a link the page left unnamed" : "follows a link off the grant's sites";
  if (!name) return "presses a control the page left unnamed";
  const filter = searchForm(facts.form, hosts);
  if (STANDALONE_ROLES.has(facts.role)) return undefined;
  if (FILTER_ROLES.has(facts.role) || facts.type === "checkbox" || facts.type === "radio" || facts.toggles) return filter ? undefined : "presses a toggle outside a search form on a granted site";
  if (PAGER.test(name)) return undefined;
  const submits = (facts.tag === "button" && (facts.type === "" || facts.type === "submit")) || (facts.tag === "input" && (facts.type === "submit" || facts.type === "image"));
  if (submits && filter) return undefined;
  return "presses a control that is not a link, a tab, a page of results, a filter or a search's own button";
}
