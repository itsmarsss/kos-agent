import type { Conversation } from "./api.js";
import type { Route } from "./routes.js";

/**
 * The shape of the conversation list.
 *
 * KOS routes work to project chats, and a project chat spawns conversations
 * for the work: a three-level tree. The store keeps it flat, each conversation
 * stamped with its project, and the list used to show it flat too, so an
 * agent a project made sat beside the chats you began with nothing saying
 * whose it was. This groups them back under their project.
 */

const BUSY = new Set(["working", "needs-you"]);

export function isBusy(c: Conversation): boolean {
  return c.activity !== undefined && BUSY.has(c.activity);
}

/** Busy first, then newest first: the one you want is the one doing something. */
export function byAttention(a: Conversation, b: Conversation): number {
  const ab = isBusy(a);
  const bb = isBusy(b);
  if (ab !== bb) return ab ? -1 : 1;
  return b.updatedAt - a.updatedAt;
}

export interface ChatTree {
  /** Chats with no project: yours, at the root. */
  roots: Conversation[];
  /** A project's agents, keyed by slug. */
  byProject: Map<string, Conversation[]>;
}

export function groupChats(conversations: Conversation[]): ChatTree {
  const roots: Conversation[] = [];
  const byProject = new Map<string, Conversation[]>();
  for (const c of conversations) {
    // A blob's work for a project is the blob's, listed on its page.
    if (c.kind !== "chat" || c.blob) continue;
    if (c.projectSlug) {
      const list = byProject.get(c.projectSlug) ?? [];
      list.push(c);
      byProject.set(c.projectSlug, list);
    } else {
      roots.push(c);
    }
  }
  for (const list of byProject.values()) list.sort(byAttention);
  return { roots, byProject };
}

/**
 * Where a conversation opens.
 *
 * A project's threads, its orchestrator and the agents under it, open inside
 * the project, beside its files and the rest of its agents; a blob's, its
 * own and its work for projects, on the blob's page; everything else opens
 * in Chats. An orchestrator just made is not in the list yet, but its
 * id names its project, so that is enough to place it.
 */
export function placeOf(id: string, c?: Conversation): Route {
  if (c?.blob) return { name: "blobs", blob: c.blob, id };
  if (c?.kind === "project" && c.projectSlug) return { name: "project", slug: c.projectSlug, id };
  if (c?.kind === "chat" && c.projectSlug) return { name: "project", slug: c.projectSlug, id };
  if (!c && id.startsWith("project:")) return { name: "project", slug: id.slice("project:".length), id };
  // A blob's thread opens on the agent's own page, beside its
  // file, never in the Chats tab.
  if (c?.kind === "agent" && c.role) return { name: "blobs", blob: c.role };
  if (!c && id.startsWith("agent:")) return { name: "blobs", blob: id.slice("agent:".length) };
  return { name: "chats", id };
}

/**
 * The thread a blob's page shows: the one its address names when that is
 * this blob's work, else the blob's own. An address naming another blob's
 * thread, or a chat that is no blob's, shows the blob's own rather than a
 * stranger on its page. Until the list is read the address is taken at its word.
 */
export function blobThread(name: string, id: string | undefined, conversations: readonly Conversation[] | undefined): string {
  const own = `agent:${name}`;
  if (!id) return own;
  if (!conversations) return id;
  return conversations.find((c) => c.id === id)?.blob === name ? id : own;
}

/** One line under a project row: how many agents, and whether any is busy. */
export function projectSummary(agents: Conversation[]): string {
  if (agents.length === 0) return "No agents yet";
  const busy = agents.filter(isBusy).length;
  const n = `${agents.length} ${agents.length === 1 ? "agent" : "agents"}`;
  return busy > 0 ? `${n} · ${busy} working` : n;
}
