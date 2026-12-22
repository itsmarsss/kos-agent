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

/** Steps that only move about: they carry nothing the model wrote. */
const MOVES = new Set(["go"]);

/**
 * Words that change something wherever they stand in a control's name, link
 * or button: a cart, an order, a payment, a subscription, a sign-out, a delete.
 */
const DESTRUCTIVE =
  /(^|[^\p{L}])(add\s+to\s+(cart|bag|basket|wish\s*list)|delete|remove\s+from|unsubscribe|log\s*out|sign\s*out|buy|subscribe|place\s+(your\s+)?order|checkout|check\s*out|pay\s+now|empty\s+(cart|bag|basket)|ajouter\s+au\s+panier|supprimer|retirer|se\s+d[ée]connecter|d[ée]connexion|payer|paiement|commander|s['’]abonner|se\s+d[ée]sabonner)(?![\p{L}])/iu;

/**
 * Paths a GET can change something at: a cart, a sign-out, an unsubscribe, a
 * delete. A link to one is refused whatever it says.
 */
const STATE_PATHS =
  /\/(cart\/(add|change|clear|update)|cart\.js|wishlist\/add|logout|log-out|logoff|log-off|signout|sign-out|sign_out|unsubscribe(-all)?|delete(-account|-all)?|remove(-account|-all)?|destroy|panier\/ajouter|supprimer|deconnexion|d%c3%a9connexion|paiement)(?![a-z])/i;

/** A query value that names an action, camelCase split first: ?action=delete, ?do=logout, ?action=deleteItem. */
const STATE_QUERY = /^(delete|remove|destroy|logout|log-out|logoff|signout|sign-out|sign_out|unsubscribe|unsubscribe-all|empty|clear)(?![a-z])/;

/** A query key that is itself an action: WooCommerce's ?add-to-cart=123 and ?remove_item=abc. */
const STATE_KEYS = /^(add[-_]to[-_]cart|remove[-_]item|empty[-_]cart|logout|delete|unsubscribe)(?![a-z])/;

/** A word as an address carries it, its camelCase split and lowercased: deleteItem is delete-item. */
function wordsOf(text: string): string {
  return text.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

/** Whether an address can change something by a GET: its path, or a query that names an action. */
export function changesByGet(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return true;
  }
  if (STATE_PATHS.test(u.pathname)) return true;
  return [...u.searchParams].some(([k, v]) => STATE_KEYS.test(wordsOf(k)) || (/^(action|do|cmd|op|method)$/i.test(k) && STATE_QUERY.test(wordsOf(v))));
}

/**
 * A button whose words begin with an action beyond navigating, read from the
 * page's name for it, before the run and on the page. Leading words only, and
 * buttons only: these are the words that also start what a link merely names
 * ("Save 15%", "Like new", "Follow the series").
 */
const NOT_NAVIGATION =
  /^(buy|purchase|checkout|check\s*out|pay|place\s+(your\s+)?order|order\s+now|add\s+to|bid|place\s+bid|sign\s*in|sign\s*up|log\s*in|log\s*out|register|create\s+account|subscribe|unsubscribe|submit|send|post|publish|share|comment|reply|delete|remove|archive|cancel|download|upload|attach|install|book\s+now|reserve|donate|confirm|agree|accept|allow|star|fork|follow|join|like|vote|save|apply|redeem|claim|enroll|transfer)\b/i;

/** A search or filter form's own buttons, whole: inside a read form they search again, nothing more. */
const FILTER_OK = /^(apply|apply filters?|update results|filter|filter results|search|go|show results|see results|clear filters|clear all filters|remove filter)$/i;

/** A field the page marks as holding what a search is not, by its type or its autocomplete: credentials, contact, address, payment. */
const PRIVATE_TYPES = new Set(["password", "email", "tel"]);
const PRIVATE_AUTOCOMPLETE = /(^|\s)(username|current-password|new-password|one-time-code|email|tel|name|given-name|family-name|street-address|address-line\d|address-level\d|postal-code|country|cc-[a-z-]+|bday[a-z-]*)(\s|$)/;

/** Whether a field's own type or autocomplete says it holds private data, whatever its label says. */
function privateField(facts: TargetFacts): boolean {
  return PRIVATE_TYPES.has(facts.type) || PRIVATE_AUTOCOMPLETE.test(facts.autocomplete ?? "");
}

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

/** Browser tools whose steps the page sees: what counts against a grant's cap. */
export const GRANT_COUNTED = new Set(["browser.visit", "browser.act", "browser.new_tab"]);

/** Whether a wait is for time alone, a number of milliseconds or a sleep: it names nothing on the page. */
function timeWait(wait: unknown): boolean {
  return typeof wait === "number" || (typeof wait === "object" && wait !== null && Object.keys(wait).length === 1 && typeof (wait as { sleep?: unknown }).sleep === "number");
}

/** Whether a browser call chooses something the page sees: anything but a look, a tab list, or an act of time waits alone. */
export function grantChooses(tool: string, input: Record<string, unknown>): boolean {
  if (!GRANT_COUNTED.has(tool)) return false;
  if (tool !== "browser.act") return true;
  const list = Array.isArray(input["actions"]) ? input["actions"] : Array.isArray(input["steps"]) ? input["steps"] : [];
  return list.some((step) => !(step && typeof step === "object" && timeWait((step as { wait?: unknown }).wait)));
}

/** How many steps a browser call counts against a grant's cap: each step of an act, each address of a visit, one for anything else. */
export function grantSteps(tool: string, input: Record<string, unknown>): number {
  if (tool === "browser.act") {
    const list = Array.isArray(input["actions"]) ? input["actions"] : Array.isArray(input["steps"]) ? input["steps"] : [];
    return Math.max(1, list.length);
  }
  return Math.max(1, opens(tool, input).length);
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
  // Moving about carries nothing only when it aims at what a look listed, or at no element at all.
  if (kind === "scroll") return value === "up" || value === "down" || value === "top" || value === "bottom" || refOf(value) ? { step } : { why: "scrolls to a selector; under the grant a step aims at a ref from the last look" };
  if (kind === "hover") return refOf(value) ? { step } : { why: "hovers a selector; under the grant a step aims at a ref from the last look" };
  if (kind === "wait") {
    if (timeWait(value)) return { step };
    const text = value && typeof value === "object" && typeof (value as { text?: unknown }).text === "string" ? (value as { text: string }).text : undefined;
    const search = text !== undefined ? approvedSearch(text, scope.searches) : undefined;
    return search ? { step: { wait: { text: search } } } : { why: "waits for words or a selector; under the grant only a time, or one of the searches you approved" };
  }
  // The page's text as `then: "read"` gives it; a part named by a selector is not a ref from a look.
  if (kind === "read") return value === true ? { step } : { why: "reads by a selector; under the grant a step aims at a ref from the last look" };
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
  const role = targets?.[ref.slice(1)]?.role;
  if (name && !FILTER_OK.test(name.trim()) && (DESTRUCTIVE.test(name) || (role !== "link" && NOT_NAVIGATION.test(name.trim())))) return { why: `presses something the page calls “${name.slice(0, 40)}”` };
  if (kind === "fill" || kind === "type") {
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
  // A scope is a selector the model wrote, evaluated on the page: under the grant, none.
  if (input["scope"] !== undefined) return { covers: false, why: "reads by a selector; under the grant a page is read whole" };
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

/**
 * Whether a form only reads: its own method="get", to an https granted
 * host, at an address that is not the page's own (or is a search's), and a
 * search or a filter form. A form with no method may be a script's.
 */
function readForm(form: TargetFacts["form"], hosts: readonly string[], frame: string): boolean {
  if (form === undefined || form.method !== "get" || !grantAllows(form.action, hosts) || !(form.search || form.filters) || changesByGet(form.action)) return false;
  const path = (url: string): string => {
    try {
      return new URL(url).pathname.replace(/\/+$/, "");
    } catch {
      return "";
    }
  };
  // Back to the page's own address only as a search's results or a listing's filters: a form with no action of its own is often a script's.
  return path(form.action) !== path(frame) || /search|results|find|query/i.test(path(form.action)) || form.filters;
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
  // Setting a control or dragging is more than navigating, whatever it aims at.
  if ("set" in step || "drag" in step) return "does more than navigate";
  if (!("click" in step || "check" in step || "uncheck" in step || "fill" in step || "type" in step || "select" in step)) return undefined;
  if (!facts) return "aims at something the page could not show";
  // The frame the target is in is the grant's too: a frame of another site inside a granted page is not.
  if (!grantAllows(facts.frame, hosts)) return "aims at something in a frame off the grant's sites";
  const name = facts.name.trim();
  if ("fill" in step || "type" in step) {
    const words = `${name} ${facts.field}`;
    const field = (facts.tag === "input" && facts.type === "search") || facts.role === "searchbox" || ((facts.tag === "input" && (facts.type === "" || facts.type === "text")) || facts.role === "combobox") && SEARCH_FIELD.test(words.trim());
    if (!field || privateField(facts)) return "types into a field that is not a search";
    // A script's search form (no method, as many live searches are) takes an approved search when that field is all it sends; its buttons still ask.
    // Its action is still the grant's: on a granted host over https, and not an address that changes something.
    const lone = facts.form !== undefined && facts.form.method === "" && facts.form.fields === 1 && grantAllows(facts.form.action, hosts) && !changesByGet(facts.form.action);
    if (facts.form !== undefined && !lone && !readForm(facts.form, hosts, facts.frame)) return "types into a form that does not search on a granted site";
    run.searched = index;
    return undefined;
  }
  if ("select" in step) {
    if (facts.tag !== "select" || !readForm(facts.form, hosts, facts.frame)) return "chooses in something that is not a search or filter form's";
    return step.select.values.every((v) => (facts.options ?? []).includes(v)) ? undefined : "chooses something that is not one of the page's options";
  }
  // A form's own control (not a link inside one) acts only in a form that reads.
  if (!facts.href && facts.form && !readForm(facts.form, hosts, facts.frame)) return "presses a control of a form that is not a search or filter form on a granted site";
  const filter = readForm(facts.form, hosts, facts.frame);
  const ok = filter && FILTER_OK.test(name);
  // The page's own name, read on the page: words that change something, anywhere in a link's or a button's name; a button's leading verb.
  if (!ok && DESTRUCTIVE.test(name)) return `presses something the page calls “${name.slice(0, 40)}”`;
  if (!facts.href && !ok && NOT_NAVIGATION.test(name)) return `presses something the page calls “${name.slice(0, 40)}”`;
  if (facts.scripted) return "presses a control a script acts for";
  if (facts.href) {
    if (facts.inPage) return "follows a link that stays on the page, which a script acts for";
    if (!grantAllows(facts.href, hosts)) return "follows a link off the grant's sites";
    if (changesByGet(facts.href)) return "follows a link to an address that changes something (a cart, a sign-out, an unsubscribe)";
    return name ? undefined : "presses a link the page left unnamed";
  }
  if (!name) return "presses a control the page left unnamed";
  if (STANDALONE_ROLES.has(facts.role)) return undefined;
  if (FILTER_ROLES.has(facts.role) || facts.type === "checkbox" || facts.type === "radio" || facts.toggles) return filter ? undefined : "presses a toggle outside a search or filter form on a granted site";
  if (PAGER.test(name)) return undefined;
  const submits = (facts.tag === "button" && (facts.type === "" || facts.type === "submit")) || (facts.tag === "input" && (facts.type === "submit" || facts.type === "image"));
  if (submits && filter && FILTER_OK.test(name)) return undefined;
  return "presses a control that is not a link, a tab, a page of results, a filter or a search's own button";
}
