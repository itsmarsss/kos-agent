import { isPublicSuffix } from "./domain.js";

/**
 * A browsing grant: the owner's one yes for a browsing task in one chat.
 *
 * A research or shopping task visits a handful of sites, searches them and
 * follows their links; asked step by step, it asked fourteen times in six
 * minutes. The model names the sites and the task's purpose once, the owner
 * approves once, and for that chat and that window the grant covers visits
 * to those sites (paths and search queries included), following links on
 * them, and steps that only navigate. It never covers typing anything but a
 * search, signing in, a checkout or a form that is not a search, downloads
 * or uploads, another site, or a value that carries what the owner did not
 * write and the sites did not show (risk/browsegrant.ts judges each call).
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

/** A chat's live grant, as every surface shows it. */
export interface BrowsingGrant {
  id: number;
  /** Exact hosts: each covers itself with or without "www.". */
  sites: string[];
  /** The task, in the model's words, as the owner approved it. */
  purpose: string;
  /** When it ends, in ms. */
  until: number;
}

/**
 * Hosts a grant never names: where the owner signs in, reads mail or files,
 * talks to people, pays or banks, or runs things. Kept as patterns rather
 * than a long list: any label of the host (www. aside) that names such a
 * place; a workspace app's label on a few providers' domains; a bank in the
 * site's own name; and a few sites that are an account through and through.
 * A host not caught here is still held to navigation only; this keeps the
 * obvious ones off the card altogether.
 */
const ACCOUNT_LABELS = /^(accounts?|myaccount|login|signin|sign-in|auth|sso|id|identity|mail|webmail|inbox|console|admin|dashboard|billing|pay|payments?|checkout|wallet|bank|banking|onlinebanking|online-banking|ebanking|netbanking|secure|portal)$/;
/** Providers whose subdomains are the owner's workspace apps: drive, docs, calendar and so on. */
const WORKSPACE = /^(drive|docs|sheets|slides|calendar|messages|meet|chat|contacts|photos|keep|app|web|teams|outlook|onedrive|files)\.(google|microsoft|live|office|office365|slack|whatsapp|zoom|icloud|dropbox)\.com$/;
/** Sites that are an account through and through, by their own name. */
const ACCOUNT_SITES = new Set([
  "github.com", "gitlab.com", "x.com", "twitter.com", "facebook.com", "instagram.com", "linkedin.com", "notion.so", "chatgpt.com", "claude.ai",
  "dropbox.com", "whatsapp.com", "slack.com", "icloud.com", "paypal.com", "venmo.com", "wise.com", "stripe.com", "chase.com",
  "outlook.live.com", "outlook.office.com", "outlook.office365.com", "appleid.apple.com", "portal.azure.com",
]);

/** Whether a host is one where the owner signs in, reads mail, pays or works: refused as a grant's host. */
function accountHost(host: string): boolean {
  const bare = host.startsWith("www.") ? host.slice(4) : host;
  const labels = bare.split(".");
  const site = labels.slice(-2).join(".");
  if (ACCOUNT_SITES.has(bare) || ACCOUNT_SITES.has(site) || WORKSPACE.test(bare)) return true;
  // Every label below the top level, the site's own name included: secure.chase.com, onlinebanking.examplebank.ca.
  if (labels.slice(0, -1).some((l) => ACCOUNT_LABELS.test(l))) return true;
  // A bank in a name: rbcroyalbank.com, bankofamerica.com, examplebank.co.uk.
  return labels.slice(0, -1).some((l) => /bank/.test(l));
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

/** What a grant covers, as every card lists it. */
export const GRANT_COVERS = [
  "Visits to these sites, their searches and pages, and following their links",
  "Clicking their links, tabs, pages of results and filters, and their search buttons",
  "Typing a search in your words, the task's, or a phrase their pages show",
];

/** What a grant never covers, as every card says it. */
export const GRANT_NEVER =
  "Still asks for any other site or subdomain, typing anything else, signing in, checkout or any other form, other buttons, downloads and uploads, and words from your private data.";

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
  return `KOS may browse ${listWords(grant.sites)} in this chat without asking each step until ${until}, for: ${grant.purpose}. Any other site, typing beyond a search, signing in, checkout, downloads and uploads still ask.`;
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
