/**
 * A Google sign-in address as KOS will open or link it: https on
 * accounts.google.com and nothing else, whatever the host or server said.
 * Used by the host before it keeps one, and by every surface before it
 * opens one, so a planted address never reaches the owner's browser.
 */
export function googleSignInUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "accounts.google.com" && !url.username && !url.password ? value : undefined;
  } catch {
    return undefined;
  }
}
