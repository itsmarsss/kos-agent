import { z } from "zod";

import type { Kernel } from "../kernel/kernel.js";
import type { Caller } from "../memory/callers.js";
import { budgetOf } from "./actions.js";
import { ownFolder } from "./ceiling.js";
import * as reads from "./reads.js";
import * as writes from "./writes.js";

/**
 * The tools KOS serves to a caller over MCP: twenty, each a whole job.
 * Reads are open to any grant; actions need an act grant and a request_id,
 * so a repeat does nothing twice (call.ts). Left out on purpose: deciding
 * approvals, sign-in and sessions, secrets, settings, callers themselves,
 * trust and Auto, devices, installers, the browser and direct posts to a
 * channel. A job may reach some of those through KOS's own rules; no tool
 * here does.
 */

export interface ToolSpec {
  name: string;
  kind: "read" | "action";
  description: string;
  input: z.ZodRawShape;
  /** Its answer carries no words but KOS's own, numbers and what the caller itself sent. Every other tool's says it may hold outside text (call.ts). */
  ownWords?: true;
  /** What the audit keeps of an answer, in a few words. */
  summary: (result: Record<string, unknown>) => string;
  run: (kernel: Kernel, caller: Caller, input: never) => Record<string, unknown> | Promise<Record<string, unknown>>;
}

const more = z.string().max(32).optional().describe("The cursor an earlier answer gave, for the next page.");
const requestId = z.string().min(1).max(128).describe("Your own id for this request. Sending it again with the same input returns the first answer and does nothing twice; with other input it is refused.");
const words = (max: number): z.ZodString => z.string().trim().min(1).max(max);

const counted = (noun: string) => (r: Record<string, unknown>): string => `${Array.isArray(r.items) ? r.items.length : 1} ${noun}${r.more !== undefined ? ", more to read" : ""}`;
const stood = (r: Record<string, unknown>): string => (r.status === "waiting_for_owner" ? `waiting for the owner, ask #${String(r.approval)}` : String(r.status ?? "done"));

function spec<S extends z.ZodRawShape>(tool: Omit<ToolSpec, "input" | "run"> & { input: S; run: (kernel: Kernel, caller: Caller, input: z.infer<z.ZodObject<S>>) => Record<string, unknown> | Promise<Record<string, unknown>> }): ToolSpec {
  return tool as unknown as ToolSpec;
}

export const TOOLS: readonly ToolSpec[] = [
  spec({
    name: "kos_health",
    kind: "read",
    description: "Whether KOS is running or halted, how many chats are working, how many asks wait on the owner and how many jobs are failing.",
    input: {},
    ownWords: true,
    summary: (r) => (r.halted ? "halted" : r.ok ? "ok" : "running, with failures"),
    run: (kernel) => reads.health(kernel),
  }),
  spec({
    name: "kos_capabilities",
    kind: "read",
    description: "What this key may do: read only or act, the connected accounts granted to it, today's budget and how much is used, and each tool with whether it is open to you. Read this first.",
    input: {},
    ownWords: true,
    summary: (r) => `${String(r.mode)} grant`,
    run: (kernel, caller) => capabilities(kernel, caller),
  }),
  spec({
    name: "chats_read",
    kind: "read",
    description: "The owner's chats, newest first: title, project, what each is doing and its last line. With id, that one chat's words in full, a page at a time (logged; one chat per call). A chat that used a connected account not granted to you is given by title only.",
    input: { id: z.string().max(200).optional().describe("One chat, for its full text."), query: z.string().max(200).optional().describe("Words a title must contain."), more },
    summary: (r) => (r.messages !== undefined ? `full text of chat ${String(r.id)}` : counted("chats")(r)),
    run: (kernel, caller, input) => reads.chats(kernel, caller, input),
  }),
  spec({
    name: "inbox_read",
    kind: "read",
    description: "What waits on the owner: how many approvals, your own asks in words, failing jobs, and how many memory questions and suggestions wait. Another's ask is only counted. You cannot decide any of them.",
    input: {},
    summary: (r) => `${String(r.waiting_on_owner)} asks waiting, ${Array.isArray(r.approvals) ? r.approvals.length : 0} of them this caller's`,
    run: (kernel, caller) => reads.inbox(kernel, caller),
  }),
  spec({
    name: "projects_read",
    kind: "read",
    description: "The owner's projects with their status. With project, that one's description, artifacts, schedules and chats.",
    input: { project: z.string().max(200).optional().describe("A project's slug."), more },
    summary: (r) => (r.slug !== undefined ? `project ${String(r.slug)}` : counted("projects")(r)),
    run: (kernel, caller, input) => reads.projects(kernel, caller, input),
  }),
  spec({
    name: "artifacts_read",
    kind: "read",
    description: "Artifacts (pages, docs, decks, sheets) by title, newest first. With id, that artifact's words, a part at a time; detail gives its HTML source instead.",
    input: { id: z.string().max(200).optional(), project: z.string().max(200).optional().describe("List one project's only."), detail: z.boolean().optional(), more },
    summary: (r) => (r.text !== undefined ? `artifact ${String(r.id)}` : counted("artifacts")(r)),
    run: (kernel, caller, input) => reads.artifacts(kernel, caller, input),
  }),
  spec({
    name: "files_read",
    kind: "read",
    description: "A workspace folder's entries (the root when no path), or a file as text, a part at a time. PDFs and Office files are read as their words.",
    input: { path: z.string().max(1000).optional().describe("Workspace-relative path."), more },
    summary: (r) => (r.text !== undefined ? `file ${String(r.path)}` : counted("entries")(r)),
    run: (kernel, caller, input) => reads.files(kernel, caller, input),
  }),
  spec({
    name: "memory_recall",
    kind: "read",
    description: "What KOS remembers that you may see: your own claims, and the owner's under the tags granted to this key. Words to match, or nothing for all.",
    input: { query: z.string().max(500).optional(), more },
    summary: counted("claims"),
    run: (kernel, caller, input) => reads.memory(kernel, caller, input),
  }),
  spec({
    name: "schedules_read",
    kind: "read",
    description: "Schedules with when each runs next and which you made. With calendar_days, KOS's own calendar over that many days from now (its events, schedule runs and due tasks; never a connected account's).",
    input: { calendar_days: z.number().int().min(1).max(31).optional(), more },
    summary: counted("schedules"),
    run: (kernel, caller, input) => reads.schedules(kernel, caller, input),
  }),
  spec({
    name: "runs_read",
    kind: "read",
    description: "Recent runs (turns, schedule runs), newest first, with how each ended. With id, that run's steps in words.",
    input: { id: z.number().int().positive().optional(), more },
    summary: (r) => (r.steps !== undefined ? `run ${String(r.id)}` : counted("runs")(r)),
    run: (kernel, caller, input) => reads.runs(kernel, caller, input),
  }),
  spec({
    name: "usage_read",
    kind: "read",
    description: "What KOS spent over the last days (7 unless said), by model and by day, and where this key's own budget stands today.",
    input: { days: z.number().int().min(1).max(90).optional() },
    ownWords: true,
    summary: (r) => `${String(r.days)} days, $${String(r.spent_usd)}`,
    run: (kernel, caller, input) => reads.usage(kernel, caller, input),
  }),
  spec({
    name: "schedule_create",
    kind: "action",
    description: "Make a schedule that runs your prompt on a timer, up to as many as your grant allows. Each run is a turn of yours: one of your daily budget, under the same rules as job_start, left out once the budget is spent. Its name may not start with kos.",
    input: { request_id: requestId, name: words(80), schedule: words(120).describe("A cron line: minute hour day-of-month month day-of-week."), prompt: words(8000).describe("What KOS should do each time."), project: z.string().max(200).optional(), enabled: z.boolean().optional() },
    ownWords: true,
    summary: (r) => `schedule ${String(r.id)} made`,
    run: (kernel, caller, input) => writes.createSchedule(kernel, caller, input),
  }),
  spec({
    name: "schedule_change",
    kind: "action",
    description: "Rename, retime, reword, pause or resume a schedule you made. Any other schedule is changed only by a job, where the owner is asked.",
    input: { request_id: requestId, id: z.number().int().positive(), name: words(80).optional(), schedule: words(120).optional(), prompt: words(8000).optional(), enabled: z.boolean().optional() },
    ownWords: true,
    summary: (r) => `schedule ${String(r.id)} ${r.enabled ? "on" : "paused"}`,
    run: (kernel, caller, input) => writes.changeSchedule(kernel, caller, input),
  }),
  spec({
    name: "memory_remember",
    kind: "action",
    description: "Keep a claim under a stable snake_case key, in your own scope; scope global only if this key may add to what KOS knows, and never over a claim you did not write. Kept as outside text, never as the owner's own words.",
    input: { request_id: requestId, key: words(200), value: words(4000), kind: z.enum(["fact", "preference"]).optional(), tags: z.array(z.string().max(64)).max(20).optional(), scope: z.enum(["global"]).optional() },
    ownWords: true,
    summary: (r) => `kept ${String(r.key)}`,
    run: (kernel, caller, input) => writes.remember(kernel, caller, input),
  }),
  spec({
    name: "delete_request",
    kind: "action",
    description: "Ask the owner to delete one thing: a schedule (id), a memory claim you can see (key), or a workspace file or folder (path, moved to the trash). Returns what would go and an approval id; nothing is deleted until the owner approves it in KOS, and nothing if it changed meanwhile. Poll approval_status.",
    input: { request_id: requestId, kind: z.enum(["schedule", "memory", "file"]), id: z.number().int().positive().optional(), key: z.string().max(200).optional(), path: z.string().max(1000).optional() },
    summary: stood,
    run: (kernel, caller, input) => ({ ...writes.requestDelete(kernel, caller, input) }),
  }),
  spec({
    name: "approval_status",
    kind: "read",
    description: "Where an ask of yours stands (from delete_request, a job past budget, or a job's own asks): pending, approved, denied or expired, and what was done once approved. Only the owner decides, inside KOS.",
    input: { id: z.number().int().positive() },
    summary: (r) => `ask #${String(r.id)} ${String(r.status)}`,
    run: (kernel, caller, input) => writes.approvalStatus(kernel, caller, input),
  }),
  spec({
    name: "job_start",
    kind: "action",
    description: "Hand KOS a whole job in words. It runs in a chat of its own, as your request and not the owner's. Unasked it reads the workspace, writes in your own folder, manages schedules you made and reads connected accounts granted to you; anything else waits for the owner in KOS. Returns a job id at once; poll job_status. Past your daily budget, starting waits for the owner.",
    input: { request_id: requestId, task: words(16000), project: z.string().max(200).optional().describe("Run it in this project.") },
    ownWords: true,
    summary: (r) => (r.job !== undefined ? `job ${String(r.job)} started` : stood(r)),
    run: (kernel, caller, input) => writes.jobStart(kernel, caller, input),
  }),
  spec({
    name: "job_status",
    kind: "read",
    description: "A job of yours: working, waiting_for_owner, failed or done; what KOS last said (short unless detail), what it asks the owner, and its cost so far.",
    input: { job: z.string().min(1).max(200), detail: z.boolean().optional() },
    summary: (r) => `job ${String(r.job)} ${String(r.state)}`,
    run: (kernel, caller, input) => writes.jobStatus(kernel, caller, input),
  }),
  spec({
    name: "job_reply",
    kind: "action",
    description: "Say more in a job of yours: the answer to a question it asked, or a follow-up. Same rules as job_start, and one more turn of your daily budget.",
    input: { request_id: requestId, job: z.string().min(1).max(200), text: words(16000) },
    ownWords: true,
    summary: (r) => (r.status === "sent" ? `said in job ${String(r.job)}` : stood(r)),
    run: (kernel, caller, input) => writes.jobReply(kernel, caller, input),
  }),
  spec({
    name: "job_stop",
    kind: "action",
    description: "Stop a job of yours now. What it was waiting to ask the owner lapses.",
    input: { request_id: requestId, job: z.string().min(1).max(200) },
    ownWords: true,
    summary: (r) => (r.stopped ? `job ${String(r.job)} stopped` : `job ${String(r.job)} was not running`),
    run: (kernel, caller, input) => writes.jobStop(kernel, caller, input),
  }),
];

/** What this key may do, in its own terms: the summary a caller reads first. */
function capabilities(kernel: Kernel, caller: Caller): Record<string, unknown> {
  const grant = caller.grant!;
  return {
    caller: caller.name,
    mode: grant.mode,
    connected_accounts: grant.accounts,
    budget_today: budgetOf(kernel, caller),
    limits: { schedules: grant.maxSchedules, asks_waiting: grant.maxAsks, calls_a_minute: grant.perMinute },
    your_folder: ownFolder(caller),
    folders_open: ["projects", "uploads", ...grant.folders],
    memory: { read_tags: caller.readTags, may_add_global: caller.writeGlobal },
    tools: TOOLS.map((t) => ({ name: t.name, kind: t.kind, open: t.kind === "read" || grant.mode === "act" })),
    rules: [
      "Every call is logged.",
      "Deletes, and turns past the daily budget, wait for the owner's approval inside KOS; you cannot approve.",
      "A job is your request, not the owner's. Unasked it reads the workspace, writes in your_folder, manages schedules you made and reads connected accounts granted to you. Every other call waits for the owner.",
      "What you make stays yours: your jobs' chats and your schedules run under these rules whoever speaks in them.",
      "Revoking this key stops your jobs, pauses your schedules and lapses your asks.",
      "Secrets, settings, sign-in and devices are out of reach.",
    ],
  };
}
