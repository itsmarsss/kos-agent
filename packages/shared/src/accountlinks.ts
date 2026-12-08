/**
 * The outside addresses KOS opens or links for a connected account, each
 * its provider's own page and nothing else, whatever the host or a server
 * said (docs/connections.md, docs/security.md). Used by the host before it
 * keeps one, and by every surface before it opens one, so a planted address
 * never reaches the owner's browser.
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
  return httpsOn(value, ["accounts.google.com"]) ? (value as string) : undefined;
}

/** Microsoft's device-login page, where the owner types the code KOS shows. */
export function deviceLoginUrl(value: unknown): string | undefined {
  return (httpsOn(value, ["microsoft.com", "www.microsoft.com"], /^\/devicelogin$/) ?? httpsOn(value, ["login.microsoft.com"], /^\/device$/)) ? (value as string) : undefined;
}

/** A sign-in address as its provider's own page: Google's consent page, or Microsoft's device login. */
export function signInUrlOf(provider: "google" | "microsoft", value: unknown): string | undefined {
  return provider === "google" ? googleSignInUrl(value) : deviceLoginUrl(value);
}

/** The address a work or school tenant's admin approves KOS at: Microsoft's own admin-consent page. */
export function adminConsentUrl(value: unknown): string | undefined {
  return httpsOn(value, ["login.microsoftonline.com"], /^\/[A-Za-z0-9.-]+\/(v2\.0\/)?adminconsent$/) ? (value as string) : undefined;
}

/** An Outlook calendar event's own page on the web: outlook.live.com, outlook.office.com or outlook.office365.com. */
export function outlookEventUrl(value: unknown): string | undefined {
  return httpsOn(value, ["outlook.live.com", "outlook.office.com", "outlook.office365.com"])?.href;
}
