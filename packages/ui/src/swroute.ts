/**
 * What the service worker (sw/worker.ts) does with each request, apart so a
 * test can hold it to its one rule: it keeps the app's built files and
 * nothing else. The API, the live socket, an artifact, a site, a file and
 * the page itself (which carries this boot's write key) always go to KOS.
 */

/** `pass`: not touched, straight to the network. `navigate`: the network, and the offline page when KOS can't be reached. `shell`: a built file, from the cache once fetched. */
export type SwRoute = "pass" | "navigate" | "shell";

/** The page KOS shows when it can't be reached, kept with the shell. */
export const OFFLINE_PAGE = "/offline.html";

export interface SwRequest {
  method: string;
  url: string;
  mode: string;
}

export function swRoute(req: SwRequest, origin: string): SwRoute {
  if (req.method !== "GET") return "pass";
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return "pass";
  }
  if (url.origin !== origin) return "pass";
  const path = url.pathname;
  // Never anything of KOS's own data, however it is asked for.
  if (path === "/api" || path.startsWith("/api/")) return "pass";
  if (req.mode === "navigate") return "navigate";
  // Vite's fingerprinted files, the icons, and the offline page: each name is its content.
  if (path.startsWith("/assets/") || path.startsWith("/icons/") || path === OFFLINE_PAGE) return "shell";
  return "pass";
}

/** A dashboard hash route a notification may open, or the dashboard itself. */
export function dashboardRoute(url: unknown): string {
  return typeof url === "string" && /^\/#\/[A-Za-z0-9/_%.:-]*$/.test(url) ? url : "/";
}
