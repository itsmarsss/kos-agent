import type { Conversation, Project } from "./api.js";
import { threadsOf } from "./projectstate.js";
import type { ChatShow } from "./routes.js";

/**
 * What a phone's one list of chats holds, and in what order: KOS first, then
 * what needs the owner, then the newest, the projects among the chats by the
 * last word in them. A schedule's thread stays out of the whole list, which it
 * would crowd, until it asks for the owner: a decision it waits on, or a run
 * that failed and has not been seen.
 */

export type ListedKind = "kos" | "surface" | "chat" | "project" | "schedule";

export interface ListedChat extends Pick<Conversation, "activity" | "unread" | "updatedAt"> {
  /** The row's: a chat's id, or a project's (`projectRowId`). */
  id: string;
  kind: ListedKind;
  name: string;
  queued?: number;
  /** The thread it opens; a project's own, where it has one yet. */
  chat?: Conversation;
  /** The project, where the manifest has it still. */
  project?: Project;
  slug?: string;
  /** What else a search finds it by: the chats inside a project. */
  holds?: readonly string[];
}

/** A project's row is kept apart from its own thread, a chat with an id of its own. */
export const projectRowId = (slug: string): string => `proj:${slug}`;

export const needsOwner = (row: Pick<ListedChat, "kind" | "activity" | "unread">): boolean => row.activity === "needs-you" || (row.kind === "schedule" && row.activity === "error" && row.unread === true);

/** What each chip shows. */
const KINDS: Record<Exclude<ChatShow, "all">, readonly ListedKind[]> = { projects: ["project"], chats: ["kos", "surface", "chat"], schedules: ["schedule"] };

/** The rows of the kind chosen, in their order; searched, all of that kind that match, the schedules in the whole list too. */
export function listedChats(rows: readonly ListedChat[], show: ChatShow, query: string): ListedChat[] {
  const q = query.trim().toLowerCase();
  const found = (row: ListedChat): boolean => [row.name, ...(row.holds ?? [])].some((words) => words.toLowerCase().includes(q));
  const shown = (row: ListedChat): boolean => (show === "all" ? row.kind !== "schedule" || q !== "" || needsOwner(row) : KINDS[show].includes(row.kind));
  const rank = (row: ListedChat): number => (row.kind === "kos" ? 0 : needsOwner(row) ? 1 : 2);
  return rows.filter((row) => shown(row) && (q === "" || found(row))).sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
}

const WANTS = ["needs-you", "error", "working"] as const;

/**
 * A project as a row: what the thread in it that most wants the owner is at,
 * and when a chat of its own last moved. Its schedules move it no more than
 * they do the list. `at` says what a thread is at, as this page sees it.
 */
export function projectListed(slug: string, name: string, conversations: readonly Conversation[], at: (c: Conversation) => Conversation["activity"], project?: Project): ListedChat {
  const threads = threadsOf(conversations, slug);
  const own = threads.filter((c) => c.kind !== "schedule");
  const states = new Set(threads.map(at));
  const chat = threads.find((c) => c.kind === "project");
  return {
    id: projectRowId(slug),
    kind: "project",
    name,
    slug,
    activity: WANTS.find((state) => states.has(state)) ?? "idle",
    unread: own.some((c) => c.unread === true),
    updatedAt: own.length > 0 ? Math.max(...own.map((c) => c.updatedAt)) : (project?.lastTouchedAt ?? 0),
    holds: own.filter((c) => c !== chat).map((c) => c.title),
    ...(chat ? { chat } : {}),
    ...(project ? { project } : {}),
  };
}

/** The archived chats a search leaves, the last put away or spoken in first. */
export function shownArchive(archived: readonly Conversation[], query: string): Conversation[] {
  const q = query.trim().toLowerCase();
  return archived.filter((c) => q === "" || c.title.toLowerCase().includes(q)).sort((a, b) => b.updatedAt - a.updatedAt);
}
