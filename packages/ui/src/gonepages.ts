import { passOver } from "./navhistory.js";
import { hrefFor, parseRoute, type Route } from "./routes.js";

/**
 * Pages whose thing is gone: a chat deleted or archived, a project, an
 * artifact, a file in the trash, by whoever did it. Back steps past one
 * (navhistory's `passOver`), as there is nothing there to go back to.
 */

type Kind = "chat" | "project" | "artifact" | "job";

/** What each list last held, and what it has held since the dashboard opened and no longer does. */
const lists = new Map<Kind, ReadonlySet<string>>();
const gone = new Set<string>();

/** A list as just read. What it held before and does not now is gone; what is back in it is not. */
export function listRead(kind: Kind, ids: readonly string[]): void {
  const now = new Set(ids);
  for (const id of lists.get(kind) ?? []) if (!now.has(id)) gone.add(`${kind}:${id}`);
  for (const id of now) gone.delete(`${kind}:${id}`);
  lists.set(kind, now);
}

/** Opened, though its list has it no more: an archived chat. */
export function stillThere(kind: Kind, id: string): void {
  gone.delete(`${kind}:${id}`);
}

/** A file or a folder moved to the trash, or put back. Nothing lists them all. */
export function fileGone(path: string, is = true): void {
  if (is) gone.add(`file:${path}`);
  else gone.delete(`file:${path}`);
}

/** The things a page shows: any one gone, and so is the page. */
function thingsOf(route: Route): string[] {
  switch (route.name) {
    case "chats":
      return route.id ? [`chat:${route.id}`] : [];
    case "project":
      return [`project:${route.slug}`, ...(route.id ? [`chat:${route.id}`] : [])];
    case "blobs":
      return route.blob ? [`chat:agent:${route.blob}`, ...(route.id ? [`chat:${route.id}`] : [])] : [];
    case "artifacts":
      return route.id ? [`artifact:${route.id}`] : [];
    case "crons":
      return route.job ? [`job:${route.job}`] : [];
    case "files": {
      // A folder in the trash took what is in it along.
      const parts = (route.path ?? "").split("/");
      return parts.map((_, i) => `file:${parts.slice(0, i + 1).join("/")}`);
    }
    default:
      return [];
  }
}

/** Whether Back goes past the page at `hash` from the one at `here`: its thing is gone, or it is the same file, not opened yet. */
export function passed(hash: string, here: string): boolean {
  const route = parseRoute(hash);
  if (thingsOf(route).some((t) => gone.has(t))) return true;
  return route.name === "files" && route.path !== undefined && hrefFor(route) === hrefFor(parseRoute(here));
}

passOver(passed);
