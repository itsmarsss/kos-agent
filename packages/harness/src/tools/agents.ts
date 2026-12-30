import cron from "node-cron";

import { givenScope } from "../agent/toolscope.js";
import { agentConversationId, parseFaceLook, ROLE_NAME, type Role, type RoleRecord, type RoleStore } from "../agents/roles.js";
import { guestCannot } from "../kernel/caller.js";
import { reachesAll } from "../kernel/caretaker.js";
import type { RunStatus } from "../ops/runs.js";
import type { Conversation } from "../kernel/conversations.js";
import { whenWords } from "../kernel/when.js";
import type { KosModule, ModuleContext } from "../modules/loader.js";
import { askedLine } from "./blobnotes.js";
import { delegate, dispatchAsker, type Dispatch, type DispatchAsker, type DispatchEnd, type HandedTo } from "./chats.js";

/**
 * The `blobs` tool module: the standing helpers KOS makes from a sentence.
 *
 * A one-off goes to a chat; a responsibility ("keep an eye on", "every
 * Saturday", "handle my travel") needs somewhere to live between asks. These
 * tools make that place: a role file the owner can read and edit, a standing
 * thread for it, and a schedule when it has one. Nothing here is written for
 * any particular job; the shopper, the researcher and the planner are all
 * the same four calls with different briefs.
 *
 * Kept to the orchestrators, as the chats tools are, so an agent cannot
 * spawn more of itself.
 */

export const BLOB_TOOLS = ["blobs.list", "blobs.create", "blobs.dispatch", "blobs.pause", "blobs.resume", "blobs.remove"] as const;

/** A blob's schedule as the scheduler holds it: whether it will fire, and when it did and will. */
export interface BlobJob {
  id: number;
  schedule: string;
  enabled: boolean;
  lastRunAt: number | null;
  /** Null while paused: nothing is coming. */
  nextRunAt: number | null;
  /** How its last finished run went, judged by its steps; absent before it has run. */
  lastOutcome?: { status: RunStatus; error: string | null };
}

export interface AgentToolDeps {
  roles: RoleStore;
  ownerId: string;
  /** The project the calling conversation belongs to, read at call time. */
  scope?: () => string | undefined;
  /** Which conversation is dispatching, for routing the answer back to it. */
  currentConversationId?: () => string | undefined;
  /** A role's standing thread, made if it is not there. */
  ensureAgent: (name: string) => Conversation;
  /** An instance of a role inside a project: an ordinary chat there, under the role's brief. */
  spawnAgent: (name: string, projectSlug: string) => Conversation;
  /** The role's schedule as a job, in step with the file; undefined removes it. */
  bindSchedule: (name: string, role: Role | undefined) => { id: number; schedule: string } | undefined;
  /** The owner's timezone, for saying when a blob ran and will run. */
  timezone: () => string;
  /** The role's job as the scheduler sees it, when the file gave it one. */
  jobOf: (name: string) => BlobJob | undefined;
  /** Pause or resume the role's job; undefined when it has none. */
  setJobEnabled: (name: string, enabled: boolean) => BlobJob | undefined;
  /** Run a turn inside a conversation and return its reply. The kernel owns the queue. */
  dispatch: Dispatch;
  /** Whether the calling turn is the owner's own, live: they are waiting on this chat. Read at call time. */
  ownerWaiting?: () => boolean;
  /** Start the task and land the blob's answer in the asking chat as a card, as the kernel reports every handed-over answer. */
  handOver?: (to: HandedTo, text: string, asker: DispatchAsker | undefined, task: string) => void;
  /** Land what a waited-on blob held on an approval ends with in the asking chat, as its card, once the owner decides. */
  followUp?: (to: HandedTo, ended: Promise<DispatchEnd>, asker: DispatchAsker | undefined, task: string) => void;
  /** A line kept in a chat's transcript: how the chat that asked shows the blob's work. */
  note?: (conversationId: string, text: string) => void;
}

function str(input: Record<string, unknown>, key: string): string {
  const v = input[key];
  if (typeof v !== "string" || v.trim() === "") throw new Error(`missing arg: ${key}`);
  return v.trim();
}

function optional(input: Record<string, unknown>, key: string): string | undefined {
  const v = input[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** The families given; an empty list is none, and undefined is every tool. Not given, it is what the blob had. */
function toolsOf(raw: unknown, was: RoleRecord | undefined): string[] | undefined {
  if (Array.isArray(raw) && raw.length === 1 && raw[0] === "all") return undefined;
  if (raw === undefined) return was?.tools;
  return givenScope(raw);
}

/**
 * Whether a blob will run on its own, in the dashboard's words. A schedule
 * in the file says what was asked; only the job says whether it fires.
 */
function stateOf(job: BlobJob | undefined): "scheduled" | "paused" | "on request" {
  return job ? (job.enabled ? "scheduled" : "paused") : "on request";
}

/**
 * The job, as a reader of the list needs it: when it last ran and when it
 * next will, in the owner's words ("today 18:00") with the exact moment
 * beside each, so the model quotes the words and never does the arithmetic.
 */
function runs(job: BlobJob | undefined, timezone: string): Record<string, unknown> {
  if (!job) return {};
  const at = (ms: number): Record<string, string> => ({ words: whenWords(ms, timezone), at: new Date(ms).toISOString() });
  return {
    schedule: job.schedule,
    ...(job.lastRunAt !== null ? { lastRun: at(job.lastRunAt) } : {}),
    ...(job.nextRunAt !== null ? { nextRun: at(job.nextRunAt) } : {}),
  };
}

/** What a role looks like in a list: enough to choose one, not its whole brief. */
function summary(r: RoleRecord, job: BlobJob | undefined, timezone: string, scope: string | undefined): Record<string, unknown> {
  return {
    name: r.name,
    description: r.description,
    tools: r.tools ?? "all",
    memory: r.memory,
    // Whose it is: the project that made it, or KOS's at the root; and
    // whether the caller may change it, so a refusal is never a surprise.
    owner: r.project ?? "kos",
    yours: reachesAll(scope) || r.project === scope,
    ...(r.task ? { task: r.task } : {}),
    state: stateOf(job),
    ...runs(job, timezone),
    conversationId: agentConversationId(r.name),
    path: r.path,
    folder: r.folder,
  };
}

function defineAgentTools(deps: AgentToolDeps, ctx: ModuleContext): void {
  const from = (): string | undefined => deps.currentConversationId?.();

  /**
   * The blob, when the caller may change it: its owner is the project that
   * made it, or KOS at the root, which may change any. Seeing and dispatching
   * are everyone's; this guards the rest.
   */
  const owned = (name: string, verb: string): RoleRecord => {
    const record = deps.roles.get(name);
    if (!record) throw new Error(`no blob called ${name}; blobs.list says which exist`);
    const scope = deps.scope?.();
    if (!reachesAll(scope) && record.project !== scope) {
      throw new Error(`${name} is ${record.project ? `the ${record.project} project's` : "KOS's own"} blob, not yours to ${verb}; you can still dispatch to it, or ask the owner`);
    }
    return record;
  };

  ctx.registerTool(
    {
      name: "blobs.list",
      description:
        "The blobs that exist: name, what each is for, what it may reach, whose it is (owner: the project that made it, or kos at the root) and its state: scheduled (it runs on its own, with when it last ran and next will, in the owner's timezone as words to quote), paused (its schedule is off until resumed), or on request (no schedule; it works when dispatched or spoken to). " +
        "Every blob can be seen and dispatched to; only its owner (and KOS at the root) may rewrite, pause, resume or remove it, and yours says whether that is you. Read this before making one, since the responsibility may already have a home.",
      inputSchema: { type: "object", properties: {} },
    },
    () => {
      const { roles, invalid } = deps.roles.list();
      const timezone = deps.timezone();
      const scope = deps.scope?.();
      return JSON.stringify({ blobs: roles.map((r) => summary(r, deps.jobOf(r.name), timezone, scope)), ...(invalid.length ? { invalid } : {}) });
    },
    { floor: "safe" },
    { restricted: true },
  );

  ctx.registerTool(
    {
      name: "blobs.create",
      description:
        "Make a blob for a responsibility the owner wants kept: a folder of its own (blobs/<name>/, with blob.md in it, which the owner can read and edit) and a thread of its own. " +
        "Give it a brief in the second person saying what it is for, how to do the work, and when to tell the owner. " +
        "A schedule makes it run unattended with the prompt on each run; without one it works only when dispatched or spoken to. " +
        "One that watches or compares, and mostly finds nothing, should have a script check first, so no model turn is spent on that: once made, a chat with the skills tools gives its job one (cron.set_check). " +
        "Leave tools unset unless the owner asked to limit them. Say what you made afterwards, in a line.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "short and plain, like research, shopper or saturdays" },
          description: { type: "string", description: "one line: what it is for, as a list would show it" },
          brief: { type: "string", description: "its standing instructions" },
          tools: {
            type: "array",
            items: { type: "string" },
            description: "ONLY when the owner asked to limit it: tool families it may reach, like browser, memory, files. An empty list is no tools at all. Omit for the full toolkit; when replacing, omit to leave its reach as it is, or pass [\"all\"] for the full toolkit.",
          },
          memory: {
            type: "string",
            enum: ["own", "shared"],
            description: "own (default): it remembers in a scope of its own, read in its turns beside the global claims. shared: the ordinary rule.",
          },
          task: { type: "string", enum: ["reasoning", "cheap"], description: "which model class answers it; the reasoning route unless the work is routine" },
          schedule: { type: "string", description: "a cron expression, when it should run on its own" },
          prompt: { type: "string", description: "what it is told on each scheduled run; required with a schedule" },
          report: {
            type: "string",
            enum: ["always"],
            description: "always: after each scheduled run, its answer is sent to the owner on their surface. Omit when the brief says when to tell them.",
          },
          face: {
            type: "object",
            description: "its face, only if the owner asked for a look: hue 0-359, colour #rrggbb, eyes round|half|sparkle, gait 0-3, shape (any word; its outline grows from that word instead of the name). Otherwise omit; the name decides.",
            properties: {
              hue: { type: "number" },
              colour: { type: "string" },
              eyes: { type: "string", enum: ["round", "half", "sparkle"] },
              gait: { type: "number" },
              shape: { type: "string" },
            },
          },
          replace: { type: "boolean", description: "rewrite a blob that already exists; otherwise an existing name is refused" },
        },
        required: ["name", "description", "brief"],
      },
    },
    (input) => {
      const name = str(input, "name").toLowerCase();
      if (!ROLE_NAME.test(name)) throw new Error(`name must be short and plain, like research or shopper (${ROLE_NAME})`);
      if (deps.roles.exists(name) && input.replace !== true) {
        throw new Error(`there is already a blob called ${name}. Read it with blobs.list; pass replace: true to rewrite it.`);
      }
      // Rewriting is changing: only the owner's to do.
      if (deps.roles.exists(name)) owned(name, "rewrite");
      const scope = deps.scope?.();
      const schedule = optional(input, "schedule");
      if (schedule && !cron.validate(schedule)) throw new Error(`not a cron schedule: ${schedule}`);
      const prompt = optional(input, "prompt");
      if (schedule && !prompt) throw new Error("a schedule needs a prompt: what to do on each run");
      const was = deps.roles.get(name);
      const tools = toolsOf(input.tools, was);
      // Made from inside a project, it is that project's; rewritten, it stays whose it was.
      const project = was ? was.project : scope;
      const face = parseFaceLook(input.face);
      const role: Role = {
        name,
        description: str(input, "description"),
        brief: str(input, "brief"),
        memory: input.memory === "shared" ? "shared" : "own",
        ...(tools ? { tools } : {}),
        ...(input.task === "cheap" || input.task === "reasoning" ? { task: input.task } : {}),
        ...(schedule ? { schedule } : {}),
        ...(prompt ? { prompt } : {}),
        ...(input.report === "always" ? { report: "always" as const } : {}),
        ...(Object.keys(face).length ? { face } : {}),
        ...(project ? { project } : {}),
      };
      const record = deps.roles.write(role);
      const thread = deps.ensureAgent(name);
      const job = deps.bindSchedule(name, record);
      return JSON.stringify({
        name,
        path: record.path,
        conversationId: thread.id,
        ...(job ? { job } : {}),
        note: job
          ? `Made. It runs on ${job.schedule} in its own thread; dispatch work to it with blobs.dispatch. The owner can edit ${record.path}.`
          : `Made. Dispatch work to it with blobs.dispatch. The owner can edit ${record.path}.`,
      });
    },
    { floor: "safe", refuse: () => guestCannot("A blob") },
    { restricted: true },
  );

  ctx.registerTool(
    {
      name: "blobs.dispatch",
      description:
        "Give a task to a blob. At the root it goes to the blob's own thread; from inside a project, or with a project named, it works in a thread of its own for that project, reading the project's tables and files, so what it makes lands there. " +
        "That thread is the blob's, listed under the blob, not among the project's chats; the chat that asked gets a line linking to it, and a short card when it answers. " +
        "While the owner is talking to you it returns as soon as the work is handed over: say what you delegated and end your turn. Otherwise it waits and returns the blob's reply.",
      inputSchema: {
        type: "object",
        properties: {
          agent: { type: "string", description: "the blob's name, from blobs.list" },
          task: { type: "string", description: "the instruction, written the way the owner would say it TO the blob" },
          project: { type: "string", description: "a project slug: the blob works for that project, reading its tables and files, rather than in its own thread" },
        },
        required: ["agent", "task"],
      },
    },
    async (input) => {
      const name = str(input, "agent").toLowerCase();
      if (!deps.roles.get(name)) throw new Error(`no blob called ${name}; blobs.list says which exist`);
      const task = str(input, "task");
      const here = deps.scope?.();
      const project = optional(input, "project") ?? here;
      // A project orchestrator sends blobs into its own project and no other.
      if (here !== undefined && project !== here) throw new Error(`from this project a blob can only be sent into ${here}`);
      const target = project ? deps.spawnAgent(name, project) : deps.ensureAgent(name);
      // Read now, not when the answer lands: by then another chat may be calling.
      const asking = from();
      const asker = dispatchAsker(asking);
      const { handOver: hand, followUp: follow } = deps;
      // Handed over while the owner waits on this chat, with a line here linking to the blob's thread and a card when it answers; waited on otherwise.
      const res = await delegate(
        {
          dispatch: deps.dispatch,
          ...(deps.ownerWaiting ? { ownerWaiting: deps.ownerWaiting } : {}),
          ...(hand
            ? {
                handOver: (to: HandedTo, text: string) => {
                  if (asking) deps.note?.(asking, askedLine(target.title, target.id, task));
                  hand(to, text, asker, task);
                },
              }
            : {}),
          ...(follow ? { followUp: (to: HandedTo, ended: Promise<DispatchEnd>) => follow(to, ended, asker, task) } : {}),
        },
        { id: target.id, title: target.title },
        task,
      );
      return JSON.stringify({ conversationId: target.id, title: target.title, ...(project ? { project } : {}), started: true, ...res });
    },
    // The dispatched turn is governed by its own conversation's risk tiers.
    { floor: "safe" },
    { restricted: true },
  );

  // Pausing and resuming are the dashboard's Pause button, for when the
  // owner says it in a chat instead. A blob with no schedule has nothing to
  // pause, and a schedule comes from its file, so that is where to add one.
  const toggle = (tool: "blobs.pause" | "blobs.resume", enabled: boolean, description: string): void => {
    ctx.registerTool(
      {
        name: tool,
        description,
        inputSchema: { type: "object", properties: { name: { type: "string", description: "the blob's name, from blobs.list" } }, required: ["name"] },
      },
      (input) => {
        const name = str(input, "name").toLowerCase();
        owned(name, enabled ? "resume" : "pause");
        const job = deps.setJobEnabled(name, enabled);
        if (!job) {
          throw new Error(
            enabled
              ? `${name} has no schedule to resume; it works when asked. To give it one, rewrite it with blobs.create (replace: true) with a schedule and a prompt.`
              : `${name} has no schedule to pause; it only works when asked.`,
          );
        }
        return JSON.stringify({
          name,
          state: stateOf(job),
          ...runs(job, deps.timezone()),
          note: enabled ? `Resumed: it runs on ${job.schedule} again.` : "Paused: its schedule is off until resumed. Dispatching to it still works.",
        });
      },
      { floor: "safe", refuse: () => guestCannot(enabled ? "Resuming a blob" : "Pausing a blob") },
      { restricted: true },
    );
  };
  toggle("blobs.pause", false, "Pause a blob's schedule: it stops running on its own until resumed. It can still be dispatched to or spoken to.");
  toggle("blobs.resume", true, "Resume a paused blob's schedule, so it runs on its own again.");

  ctx.registerTool(
    {
      name: "blobs.remove",
      description: "Remove a blob: its file and its schedule. Its thread stays, as an ordinary chat the owner can keep or delete.",
      inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    },
    (input) => {
      const name = str(input, "name").toLowerCase();
      owned(name, "remove");
      if (!deps.roles.remove(name)) throw new Error(`no blob called ${name}`);
      deps.bindSchedule(name, undefined);
      return JSON.stringify({ removed: name, note: "Its file and schedule are gone; its thread stays as an ordinary chat." });
    },
    // A file of the owner's goes with it, so it asks.
    { floor: "risky", why: "removes the blob and its file for good", refuse: () => guestCannot("Removing a blob") },
    { restricted: true },
  );
}

export function createAgentsModule(deps: AgentToolDeps): KosModule {
  return {
    manifest: {
      name: "blobs",
      version: "1.0.0",
      provides: BLOB_TOOLS.map((name) => ({ kind: "tool" as const, name, version: "1.0.0" })),
      riskTier: "safe",
    },
    activate(ctx) {
      defineAgentTools(deps, ctx);
    },
  };
}
