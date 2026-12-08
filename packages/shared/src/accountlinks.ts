/**
 * The outside addresses KOS opens or links for a connected account, each
 * its provider's own page and nothing else, whatever the host or a server
 * said (docs/connections.md, docs/security.md). Used by the host before it
 * keeps one, and by every surface before it opens one, so a planted address
 * never reaches the owner's browser. Each answers the address as parsed
 * (`URL.href`), never the text it was given, so what is opened is what was
 * checked.
 */

/** An https address on one of these hosts, with no user, password or port; undefined for anything else. */
function httpsOn(value: unknown, hosts: readonly string[], path?: RegExp): URL | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !hosts.includes(url.hostname) || url.username || url.password || url.port) return undefined;
    return path && !path.test(url.pathname) ? undefined : url;
  } catch {
    return undefined;
  }
}

/** Google's consent page: https on accounts.google.com. */
export function googleSignInUrl(value: unknown): string | undefined {
  return httpsOn(value, ["accounts.google.com"])?.href;
}

/** Microsoft's device-login page, where the owner types the code KOS shows. */
export function deviceLoginUrl(value: unknown): string | undefined {
  return (httpsOn(value, ["microsoft.com", "www.microsoft.com"], /^\/devicelogin$/) ?? httpsOn(value, ["login.microsoft.com"], /^\/device$/))?.href;
}

/** A sign-in address as its provider's own page: Google's consent page, or Microsoft's device login. */
export function signInUrlOf(provider: "google" | "microsoft", value: unknown): string | undefined {
  return provider === "google" ? googleSignInUrl(value) : deviceLoginUrl(value);
}

/** The four delegated read scopes KOS asks a tenant's admin to approve, and nothing else. */
export const ADMIN_CONSENT_SCOPES: readonly string[] = ["User.Read", "Mail.Read", "Calendars.Read", "Files.Read"].map((s) => `https://graph.microsoft.com/${s}`);
/** Where Microsoft sends the admin once they have approved: the app registration's native-client address. */
export const ADMIN_CONSENT_REDIRECT = "https://login.microsoftonline.com/common/oauth2/nativeclient";
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The address a work or school tenant's admin approves KOS at: Microsoft's
 * own admin-consent page, for this app registration (`clientId`, when
 * known), asking the four read scopes and sending the admin back to the
 * native-client address; any other parameter, scope or client is refused.
 */
export function adminConsentUrl(value: unknown, clientId?: string): string | undefined {
  const url = httpsOn(value, ["login.microsoftonline.com"], /^\/[A-Za-z0-9.-]+\/v2\.0\/adminconsent$/);
  if (!url) return undefined;
  const q = url.searchParams;
  if ([...q.keys()].some((k) => !["client_id", "scope", "redirect_uri", "state"].includes(k)) || q.getAll("client_id").length !== 1 || q.getAll("scope").length !== 1) return undefined;
  const id = q.get("client_id") ?? "";
  if (!GUID.test(id) || (clientId !== undefined && id.toLowerCase() !== clientId.toLowerCase())) return undefined;
  const scopes = (q.get("scope") ?? "").split(" ").filter(Boolean);
  if (scopes.length !== ADMIN_CONSENT_SCOPES.length || !ADMIN_CONSENT_SCOPES.every((s) => scopes.includes(s))) return undefined;
  if (q.has("redirect_uri") && q.get("redirect_uri") !== ADMIN_CONSENT_REDIRECT) return undefined;
  return url.href;
}

/** An Outlook calendar event's own page on the web: outlook.live.com, outlook.office.com or outlook.office365.com. */
export function outlookEventUrl(value: unknown): string | undefined {
  return httpsOn(value, ["outlook.live.com", "outlook.office.com", "outlook.office365.com"])?.href;
}

/** Text from the host said in a terminal: control characters (escapes, line breaks, bidi turns) become spaces. */
export function terminalLine(text: string): string {
  const hidden = (c: number): boolean => c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x200e || c === 0x200f || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069);
  return [...text].map((ch) => (hidden(ch.codePointAt(0)!) ? " " : ch)).join("");
}
