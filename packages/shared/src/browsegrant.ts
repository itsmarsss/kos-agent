import { isPublicSuffix } from "./domain.js";

/**
 * A browsing grant: the owner's one yes for a browsing task in one chat.
 *
 * A research or shopping task visits a handful of sites, searches them and
 * follows their links; asked step by step, it asked fourteen times in six
 * minutes. The model names the hosts and the exact searches once, the owner
 * reads both lists and approves once, and for that chat and that window the
 * grant covers going to those hosts' front pages, following their links by
 * the page's own refs, and typing one of those searches, exactly, into a
 * host's own search form. No other text goes anywhere under it: free text
 * could not be judged soundly (three audits), so none is free. The purpose
 * is a label for the owner and authorises nothing (risk/browsegrant.ts).
 */

/** The tool that asks for a grant. */
export const BROWSE_GRANT_TOOL = "browser.grant";

/** How long a grant lasts when the model does not say. */
export const GRANT_MINUTES_DEFAULT = 20;
/** The longest a grant may last. */
export const GRANT_MINUTES_MAX = 60;
/** The most sites one grant names. */
export const GRANT_SITES_MAX = 10;
/** The longest purpose a card shows whole. */
export const GRANT_PURPOSE_MAX = 200;
/** The most searches one grant names. */
export const GRANT_SEARCHES_MAX = 10;
/** The longest search one grant names. */
export const GRANT_SEARCH_MAX = 120;

/** A chat's live grant, as every surface shows it. */
export interface BrowsingGrant {
  id: number;
  /** Exact hosts: each covers itself with or without "www.". */
  sites: string[];
  /** The task, in the model's words: a label, authorising nothing. */
  purpose: string;
  /** The exact searches the owner approved: the only text a step may carry. */
  searches: string[];
  /** When it ends, in ms. */
  until: number;
}

/**
 * Hosts a grant never names: where the owner signs in, reads mail or files,
 * studies, talks to people, pays, banks or runs things. Kept narrow, since a
 * research task reaches many hosts (plato.stanford.edu, learn.microsoft.com,
 * data.worldbank.org): any label (www. aside) naming a sign-in, mail, admin,
 * billing, payment or online-banking place or a portal; on a university's or
 * .edu host, a learning system's label too; workspace apps on a few
 * providers; and sites and hosts by name, each covering its subdomains, for
 * banks, identity providers, messaging, government and school portals. A host
 * not caught here is still held to front pages, links and approved searches.
 */
const ACCOUNT_LABELS = /^(accounts?|myaccount|login|signin|sign-in|logon|auth|sso|identity|mail|webmail|inbox|console|admin|billing|payments?|checkout|wallet|banking|onlinebanking|online-banking|ebanking|netbanking|easyweb|secure|portal|monportail|myportal|d2l|myworkday)$/;
/** A learning system's or a student portal's label, refused on a university's or .edu host. */
const SCHOOL_LABELS = /^(learn|lms|moodle|canvas|brightspace|blackboard|quest|quercus|acorn|q|onq|my|mylearn|mylearningspace|student|students|registrar|webadvisor|sis|ole|courses)$/;
/** Providers whose subdomains are the owner's workspace apps: drive, docs, calendar and so on. */
const WORKSPACE = /^(drive|docs|sheets|slides|calendar|messages|meet|chat|contacts|photos|keep|app|web|teams|outlook|onedrive|files|classroom|gemini)\.(google|microsoft|live|office|office365|slack|whatsapp|zoom|icloud|dropbox|openai)\.com$/;
/** Sites and hosts that are an account through and through; each covers its subdomains. */
const ACCOUNT_SITES = [
  "github.com", "gitlab.com", "x.com", "twitter.com", "facebook.com", "instagram.com", "linkedin.com", "notion.so", "chatgpt.com", "chat.openai.com", "claude.ai",
  "dropbox.com", "whatsapp.com", "slack.com", "icloud.com", "paypal.com", "paypal.me", "venmo.com", "wise.com", "stripe.com", "messenger.com", "discord.com",
  "outlook.com", "outlook.live.com", "outlook.office.com", "outlook.office365.com", "teams.live.com", "appleid.apple.com", "id.apple.com", "login.gov", "id.me", "okta.com", "auth0.com",
  "portal.azure.com", "gemini.google.com", "classroom.google.com",
  "chase.com", "bankofamerica.com", "wellsfargo.com", "citi.com", "citibank.com", "capitalone.com", "americanexpress.com", "hsbc.com", "hsbc.ca", "hsbc.co.uk", "barclays.co.uk", "barclays.com",
  "tdbank.com", "usbank.com", "pnc.com", "ally.com", "schwab.com", "fidelity.com", "vanguard.com", "navyfederal.org", "discover.com", "sofi.com", "chime.com", "coinbase.com", "robinhood.com",
  "eqbank.ca", "koho.ca", "pcfinancial.ca", "mbna.ca", "atb.com", "laurentianbank.ca", "pay.google.com", "id.atlassian.com",
  "td.com", "rbc.com", "rbcroyalbank.com", "bmo.com", "cibc.com", "scotiabank.com", "tangerine.ca", "simplii.com", "desjardins.com", "nbc.ca", "interac.ca", "wealthsimple.com", "questrade.com", "sunlife.ca", "manulife.ca",
  "canada.ca", "osap.gov.on.ca", "brightspace.com", "instructure.com", "myworkday.com", "piazza.com", "mylaurier.ca",
];
/** Universities' sites known here beside .edu and .ac.*: a learning system's label on them is a portal. */
const UNIVERSITIES = ["uwaterloo.ca", "utoronto.ca", "wlu.ca", "queensu.ca", "mcmaster.ca", "yorku.ca", "uottawa.ca", "ubc.ca", "mcgill.ca", "ualberta.ca", "westernu.ca", "uwo.ca", "torontomu.ca", "ryerson.ca", "carleton.ca", "concordia.ca", "dal.ca", "usask.ca", "umanitoba.ca", "uvic.ca", "sfu.ca", "ucalgary.ca", "uoguelph.ca", "brocku.ca", "trentu.ca", "lakeheadu.ca", "laurentian.ca", "nipissingu.ca", "ontariotechu.ca", "uwindsor.ca"];

/** Research sites whose names hold "bank" or begin with "id" or "pay": public pages, never an account. */
const RESEARCH = ["worldbank.org", "data.worldbank.org", "bankstreetbooks.com", "id.wikipedia.org", "id.loc.gov"];

/** A host's first label that names an identity or a payment place: id.example.com, pay.example.com. */
const LEADING = /^(id|pay)$/;

/** Whether a host is under a site: the site itself or one of its subdomains. */
function under(host: string, site: string): boolean {
  return host === site || host.endsWith(`.${site}`);
}

/** Whether a host is one where the owner signs in, reads mail, studies, pays or works: refused as a grant's host. */
function accountHost(host: string): boolean {
  const bare = host.startsWith("www.") ? host.slice(4) : host;
  const labels = bare.split(".").slice(0, -1);
  if (RESEARCH.some((site) => under(bare, site))) return false;
  if (WORKSPACE.test(bare) || ACCOUNT_SITES.some((site) => under(bare, site))) return true;
  if (LEADING.test(labels[0] ?? "")) return true;
  // A bank in a name: rbcroyalbank.com, examplebank.co.uk, bank.example.ca.
  if (labels.some((l) => /bank/.test(l))) return true;
  // Every label below the top level: secure.example.com, onlinebanking.examplecu.ca, d2l.example.ca, monportail.example.ca.
  if (labels.some((l) => ACCOUNT_LABELS.test(l))) return true;
  // On a university's or .edu host, a learning system or a student portal: learn.uwaterloo.ca, q.utoronto.ca.
  const school = UNIVERSITIES.some((site) => under(bare, site)) || /\.(edu|edu\.[a-z]{2}|ac\.[a-z]{2})$/.test(bare);
  return school && labels.some((l) => SCHOOL_LABELS.test(l));
}

/**
 * The host a grant names for what the model wrote, exactly, or why it cannot
 * be one: an address on this machine or the LAN, a bare suffix anyone
 * registers under, a place where the owner signs in or reads mail. A grant
 * for indigo.ca covers indigo.ca and www.indigo.ca, nothing else of the site:
 * shop.indigo.ca is another host, asked about and added on its own.
 */
export function grantSite(raw: string): { site: string } | { refused: string } {
  const text = raw.trim().toLowerCase();
  let host = text;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(text) ? text : `https://${text}`).hostname;
  } catch {
    return { refused: `${raw.slice(0, 60)} is not a site` };
  }
  host = host.replace(/\.$/, "");
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes(".") || /^[\d.]+$/.test(host) || host.endsWith(".local") || host.endsWith(".localhost") || host.endsWith(".internal")) {
    return { refused: `${host || raw.slice(0, 60)} is not a public site` };
  }
  if (isPublicSuffix(host)) return { refused: `${host} is a suffix anyone registers under, not one site` };
  if (accountHost(host)) return { refused: `${host} is where you sign in, read mail or pay, which a browsing grant never covers` };
  return { site: host };
}

/** Whether a host is one a grant names: the host itself, or it with or without "www.". */
export function onGrantSite(host: string, sites: readonly string[]): boolean {
  const name = host.toLowerCase().replace(/\.$/, "");
  if (!name || /^[\d.]+$/.test(name) || name.includes(":")) return false;
  const bare = name.startsWith("www.") ? name.slice(4) : name;
  return sites.includes(name) || sites.includes(bare) || sites.includes(`www.${bare}`);
}

/** A list of names as a sentence: "a, b and c". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** A grant's card title: "Browse indigo.ca and bookcity.ca for 20 minutes". */
export function grantTitle(sites: readonly string[], minutes: number): string {
  return `Browse ${listWords(sites)} for ${minutes} minute${minutes === 1 ? "" : "s"}`;
}

/** What a grant covers, as every card says it. */
export const GRANT_COVERS =
  "Covers their front pages, clicking their own links, tabs, pages of results and search filters, and typing one of these searches, exactly, into their search box. It types nothing else.";

/** What a grant never covers, as every card says it. */
export const GRANT_NEVER =
  "Still asks for any other site or subdomain, any other text, an address KOS did not get from the page, a link that changes something (a cart, a sign-out, an unsubscribe), signing in, checkout, any form but a search or filter form that says it reads, other buttons, downloads and uploads; once it has run 60 steps, every step asks.";

/** A search as a grant keeps and compares it: NFC, trimmed, whitespace one space. */
export function grantSearch(raw: string): string {
  return raw.normalize("NFC").replace(/\s+/g, " ").trim();
}

/** The approved search a text is, compared without case, as KOS writes it; undefined when it is none of them. */
export function approvedSearch(text: string, searches: readonly string[]): string | undefined {
  const want = grantSearch(text).toLowerCase();
  return want ? searches.find((s) => grantSearch(s).toLowerCase() === want) : undefined;
}

/** The minutes a grant asked for, held to its bounds. */
export function grantMinutes(asked: unknown): number {
  const n = typeof asked === "number" && Number.isFinite(asked) ? Math.round(asked) : GRANT_MINUTES_DEFAULT;
  return Math.min(GRANT_MINUTES_MAX, Math.max(1, n));
}

/** A grant's flag, short enough for a side panel: "Browsing indigo.ca +3 until 1:50 AM". `until` is its end as the surface says a time. */
export function browsingLabel(sites: readonly string[], until: string): string {
  const named = sites.length <= 2 ? listWords(sites) : `${sites[0]} +${sites.length - 1}`;
  return `Browsing ${named} until ${until}`;
}

/** A grant's flag, said whole on its tooltip. */
export function browsingTip(grant: Pick<BrowsingGrant, "sites" | "purpose">, until: string): string {
  return `KOS may browse ${listWords(grant.sites)} in this chat without asking each step until ${until}, for: ${grant.purpose}. It types only the searches you approved; any other site or text, signing in, checkout, downloads and uploads still ask.`;
}

/**
 * The "Read outside text" flag, said whole: what the chat read, from the
 * host's "After reading: ..." line (up to three sources), and what that
 * changes; with a live grant, what still runs.
 */
export function outsideTextTip(line: string, browsing?: { sites: readonly string[]; until: string }): string {
  const read = line.replace(/^After reading:\s*/, "").trim();
  const grant = browsing ? ` Browsing steps on ${listWords(browsing.sites)} still run under the browsing grant until ${browsing.until}.` : "";
  return `This chat read text KOS did not write${read ? ` (${read})` : ""}, so risky actions here check with you even in Auto, and saved yeses do not cover them.${grant}`;
}

/** Said once the owner trusts a chat again. */
export const TRUSTED_AGAIN = "Trusted again. Auto and saved yeses apply here until this chat reads outside text again.";
