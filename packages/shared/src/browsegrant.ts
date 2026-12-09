import { isPublicSuffix, registrableDomain } from "./domain.js";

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
  /** Registrable domains: each covers its subdomains. */
  sites: string[];
  /** The task, in the model's words, as the owner approved it. */
  purpose: string;
  /** When it ends, in ms. */
  until: number;
}

/**
 * The site a grant names for what the model wrote: the registrable domain of
 * a host or an address, or why it cannot be one (an address on this machine
 * or the LAN, a bare suffix anyone registers under, not a name at all).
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
  const site = registrableDomain(host);
  if (isPublicSuffix(site) || isPublicSuffix(host)) return { refused: `${host} is a suffix anyone registers under, not one site` };
  return { site };
}

/** Whether a host is on a grant's sites: the site itself or a subdomain of it, by registrable domain. */
export function onGrantSite(host: string, sites: readonly string[]): boolean {
  const name = host.toLowerCase().replace(/\.$/, "");
  if (!name || /^[\d.]+$/.test(name) || name.includes(":")) return false;
  return sites.includes(registrableDomain(name));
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
  "Clicking links, search buttons, pages and filters",
  "Typing a search drawn from your words, the task or the sites' own pages",
];

/** What a grant never covers, as every card says it. */
export const GRANT_NEVER =
  "Still asks for any other site, typing anything else, signing in, checkout or any other form, downloads and uploads, and words from your private data.";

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
