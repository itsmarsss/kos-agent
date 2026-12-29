import { errorWords } from "./errorwords.js";
import { STATE_WORDS, stateOfRun } from "./states.js";
import { kindWord, scheduleName } from "./words.js";

/**
 * Where a run belongs, as Runs reads it on the dashboard and the host pages
 * it by: what kind of work it was (a chat's reply, a schedule's run, a
 * blob's, KOS's own upkeep), its name in the owner's words, and its project.
 * One function, so a filter the host applies and the rows the page draws
 * never disagree.
 */

export type RunKind = "chat" | "schedule" | "blob" | "upkeep";

/** The kind as a row's meta says it. */
export const RUN_KIND_WORDS: Readonly<Record<RunKind, string>> = {
  chat: "Chat reply",
  schedule: "Schedule",
  blob: "Blob",
  upkeep: "KOS's upkeep",
};

/** KOS's own work as runs say it, what it did: one voice for every upkeep row. */
const UPKEEP_RUN_WORDS: Readonly<Record<string, string>> = {
  heartbeat: "Looked around",
  "memory.events": "Logged the turn",
  "memory.facts": "Noted claims from the turn",
  "memory.extract": "Read the turn for memory",
  "memory.backfill": "Read older chats for memory",
  "kos.backup": "Backed up the workspace",
  "kos.memory": "Read chats for memory",
  "kos.dream": "Tidied memory",
  "kos.observe": "Condensed long chats",
  "kos.improve": "Looked for work worth reusing",
  "kos.face": "Drew faces",
};

export interface RunLike {
  kind: string;
  ref?: string | null;
  status: string;
  error?: string | null;
  inner?: readonly { kind: string; ref?: string | null }[];
}

export interface JobLike {
  name: string;
  projectSlug?: string | null;
  conversationId?: string | null;
}

export interface ChatLike {
  title: string;
  projectSlug?: string | null;
  kind?: string;
  role?: string | null;
  blob?: string;
}

/** What a run is read against: its schedule by id, a chat by id, a project's name by slug. */
export interface RunLookup<J extends JobLike, C extends ChatLike> {
  job: (id: string) => J | undefined;
  chat: (id: string) => C | undefined;
  projectName: (slug: string) => string | undefined;
}

export interface RunPlace<J, C> {
  kind: RunKind;
  /** In words, never an id: a chat's title, a schedule's name, what KOS did. */
  name: string;
  projectSlug: string | undefined;
  job: J | undefined;
  /** The chat its words are in, while it is still there, and that chat. */
  chat: { id: string; is: C } | undefined;
  /** A blob's name, for its face. */
  blob: string | undefined;
}

export function placeRun<J extends JobLike, C extends ChatLike>(run: RunLike, find: RunLookup<J, C>): RunPlace<J, C> {
  const chatOf = (id: string | null | undefined): { id: string; is: C } | undefined => {
    const is = id ? find.chat(id) : undefined;
    return id && is ? { id, is } : undefined;
  };
  if (run.kind === "cron") {
    const job = run.ref ? find.job(run.ref) : undefined;
    const chat = chatOf(run.inner?.find((r) => r.kind === "chat")?.ref) ?? chatOf(job?.conversationId);
    const blob = job?.name.startsWith("blob.") ? job.name.slice(5) : undefined;
    const upkeep = job?.name.startsWith("kos.") === true;
    return {
      kind: upkeep ? "upkeep" : blob ? "blob" : "schedule",
      name: job ? (upkeep ? (UPKEEP_RUN_WORDS[job.name] ?? scheduleName(job.name)) : scheduleName(job.name)) : "A schedule since removed",
      projectSlug: job?.projectSlug ?? undefined,
      job,
      chat,
      blob,
    };
  }
  if (run.kind === "chat") {
    const conv = run.ref ? find.chat(run.ref) : undefined;
    const job = run.ref?.startsWith("cron:") ? find.job(run.ref.slice(5)) : undefined;
    const projectSlug = conv?.projectSlug ?? (run.ref?.startsWith("project:") ? run.ref.slice(8) : undefined) ?? undefined;
    const blob = conv?.role ?? conv?.blob ?? undefined;
    const kind: RunKind = run.ref?.startsWith("heartbeat:") ? "upkeep" : blob ? "blob" : job ? "schedule" : "chat";
    const name = job
      ? scheduleName(job.name)
      : kind === "upkeep"
        ? UPKEEP_RUN_WORDS.heartbeat!
        : conv
          ? conv.kind === "orchestrator"
            ? "KOS"
            : conv.title || "Untitled chat"
          : run.ref?.startsWith("project:")
            ? ((projectSlug ? find.projectName(projectSlug) : undefined) ?? "A project's chat")
            : "An archived or deleted chat";
    return { kind, name, projectSlug, job, chat: chatOf(run.ref), blob };
  }
  return { kind: "upkeep", name: UPKEEP_RUN_WORDS[run.kind] ?? kindWord(run.kind), projectSlug: undefined, job: undefined, chat: undefined, blob: undefined };
}

export type RunFilter = "all" | "chats" | "schedules" | "blobs" | "failed";

/** In place of a project's slug, runs in no project: "~" is never in a slug (slugify keeps letters, digits and underscores). */
export const NO_PROJECT = "~none";

/** Whether a run passes a filter and a project ("" for any, NO_PROJECT for none). */
export function runPasses(place: Pick<RunPlace<unknown, unknown>, "kind" | "projectSlug">, status: string, filter: RunFilter, project: string): boolean {
  if (project === NO_PROJECT ? place.projectSlug !== undefined : project && place.projectSlug !== project) return false;
  if (filter === "chats") return place.kind === "chat";
  if (filter === "schedules") return place.kind === "schedule";
  if (filter === "blobs") return place.kind === "blob";
  if (filter === "failed") return stateOfRun(status) === "failed";
  return true;
}

/** Whether the words searched for are in a run: its name, kind, project, error, state, or one of its steps. */
export function runHasWords(place: Pick<RunPlace<unknown, unknown>, "kind" | "name">, run: RunLike, projectName: string | undefined, query: string, steps: readonly string[] = []): boolean {
  const words = query.trim().toLowerCase();
  if (!words) return true;
  return [place.name, RUN_KIND_WORDS[place.kind], projectName ?? "", run.error ? errorWords(run.error) : "", STATE_WORDS[stateOfRun(run.status, run.error)].word, ...steps].join("\n").toLowerCase().includes(words);
}
