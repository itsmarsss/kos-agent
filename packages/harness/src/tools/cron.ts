import { allowsTool, caller, guestCannot, isOwnerTurn, scopeAllow } from "../kernel/caller.js";
import cron from "node-cron";

import { conditionSql } from "../cron/conditions.js";
import { parsePostTemplate, TRUST_ROWS_OWNER_ONLY } from "../cron/posttemplate.js";
import { CronStore } from "../cron/store.js";
import { saysCheckSaid, UNCHECKED, withAnswer } from "../cron/check.js";
import type { CreateCronInput, CronJob, ToolCall } from "../cron/types.js";
import { reachesAll } from "../kernel/caretaker.js";
import { CHECK_HOW, checkReach, runCheck, skillText } from "../skills/check.js";
import type { KeptSkills } from "../skills/kept.js";
import { skillHash, type SkillRecord } from "../skills/manifest.js";
import { checkJobPost, type JobPostDeps } from "../kernel/jobposts.js";
import type { KosModule, ModuleContext } from "../modules/loader.js";
import { requireServices } from "../modules/loader.js";
import { fence } from "./fence.js";
import { parseTarget } from "./notify.js";
import { reachOf } from "./sql.js";

/**
 * The `cron` tool module: lets the agent schedule, list, run and remove jobs.
 * Jobs are stored data (a schedule plus actions or a self_prompt); the
 * scheduler runs them. Scheduling in a chat's own project and running ask
 * nothing: what a run does is gated when it runs, since an unattended run
 * queues anything risky for the owner and does nothing until they decide.
 * A job is held to what the chat that made it could do: its project's
 * tables through the sql fence for its query and condition (judged now and
 * again on every run), and the chat's allow-list for its actions and its
 * turns. Scheduling as another project asks the owner, and never under Auto.
 */

export interface CronToolDeps {
  /**
   * Fire a job now, through the same path the schedule uses, so the kill
   * switch, the rate limit, the run log and the health report all see it
   * exactly as they would have at 3am.
   */
  fire?: (id: number) => Promise<{ ok: boolean; error?: string }>;
  /**
   * The project a conversation belongs to, if any. A job scheduled from
   * inside a project's thread is that project's job unless it says
   * otherwise, the way an agent started there is the project's agent.
   */
  projectOf?: (conversationId: string) => string | null;
  /** The workspace's scripts, for one to look first for a job. Absent, no chat sets a check. */
  skills?: () => KeptSkills;
  /** The project whose job it is: its own, or its blob's. */
  homeOf?: (job: CronJob) => string | null;
  /** A job's prompt as a chat may read it: secrets' values masked. */
  scrub?: (text: string) => string;
  /** How a fixed post's query is judged and run: the kernel's, under its time limit. Absent, it reads on the module's own handle. */
  postDeps?: () => JobPostDeps;
}

/** The project the calling chat is in, when it is in one. */
function callerProjectOf(deps: CronToolDeps): string | null {
  const from = caller.getStore();
  return from && deps.projectOf ? deps.projectOf(from) : null;
}

function str(input: Record<string, unknown>, key: string): string {
  const v = input[key];
  if (typeof v !== "string" || v === "") throw new Error(`missing arg: ${key}`);
  return v;
}

function parseSchedule(input: Record<string, unknown>): CreateCronInput {
  const schedule = str(input, "schedule");
  if (!cron.validate(schedule)) {
    throw new Error(`invalid cron schedule: ${schedule}`);
  }
  const type = input.type === "self_prompt" ? "self_prompt" : "actions";
  const base: CreateCronInput = { name: str(input, "name"), schedule, type };
  if (typeof input.query === "string") base.query = input.query;
  if (input.condition && typeof input.condition === "object") {
    const test = (input.condition as { test?: unknown }).test;
    if (typeof test === "string") base.condition = { test };
  }
  if (type === "actions") {
    base.actions = parseActions(input.actions);
  } else {
    base.prompt = str(input, "prompt");
  }
  // Either kind can be a project's: a self_prompt runs in its context, and
  // an actions job that works its tables belongs with it just the same.
  if (typeof input.projectSlug === "string" && input.projectSlug) base.projectSlug = input.projectSlug;
  if (hasPostTemplate(input)) base.postTemplate = parsePostTemplate(input.postTemplate);
  return base;
}

/** Whether a schedule call sets a fixed post. */
function hasPostTemplate(input: Record<string, unknown>): boolean {
  return input.postTemplate !== undefined && input.postTemplate !== null;
}

/**
 * Why setting this fixed post asks, or false: its runs will send it where
 * others read without asking, so the owner sees where once, when it is set.
 */
function postTemplateAsks(input: Record<string, unknown>): string | false {
  if (!hasPostTemplate(input)) return false;
  const to = (input.postTemplate as { to?: unknown }).to;
  try {
    return parseTarget(to).kind === "owner" ? false : `sets a fixed post to ${String(to)} that its runs send without asking`;
  } catch {
    // A destination that does not parse is refused in the tool.
    return false;
  }
}

/**
 * Check the action list rather than casting it.
 *
 * An unchecked cast let a job be stored in whatever shape the model imagined,
 * approved by the owner, and then fail every morning at nine with nobody
 * watching. A schedule that cannot run should be refused when it is written.
 */
function parseActions(raw: unknown): ToolCall[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(
      'an actions job needs a non-empty "actions" array of {tool, args}',
    );
  }
  return raw.map((entry, i) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new Error(`actions[${i}] must be an object {tool, args}`);
    }
    const call = entry as Record<string, unknown>;
    if (typeof call["tool"] !== "string" || call["tool"] === "") {
      throw new Error(
        `actions[${i}] needs "tool", the tool name as a string. Got keys: ${
          Object.keys(call).join(", ") || "(none)"
        }`,
      );
    }
    const args = call["args"];
    if (
      args !== undefined &&
      (typeof args !== "object" || args === null || Array.isArray(args))
    ) {
      throw new Error(`actions[${i}]: "args" must be an object of arguments`);
    }
    return {
      tool: call["tool"],
      args: (args as Record<string, unknown> | undefined) ?? {},
    };
  });
}

export const cronModule: KosModule = {
  manifest: {
    name: "cron",
    version: "1.0.0",
    provides: [
      { kind: "tool", name: "cron.schedule", version: "1.0.0" },
      { kind: "tool", name: "cron.list", version: "1.0.0" },
      { kind: "tool", name: "cron.remove", version: "1.0.0" },
    ],
    riskTier: "risky",
  },
  activate(ctx) {
    activate(ctx, {});
  },
};

function activate(ctx: ModuleContext, deps: CronToolDeps): void {
  const { db } = requireServices(ctx);
  const store = new CronStore(db);

  /** The job a call names by id. */
  const jobOf = (input: Record<string, unknown>): CronJob => {
    const job = store.get(Number(input.id));
    if (!job) throw new Error(`no such cron: ${String(input.id)}; cron.list shows what exists`);
    return job;
  };

  const homeOf = deps.homeOf ?? ((job: CronJob): string | null => job.projectSlug);

  /** Why this chat does not read or change a job by id: a project's chat has its own project's alone. */
  const beyond = (input: Record<string, unknown>): string | false => {
    const own = callerProjectOf(deps);
    const job = store.get(Number(input.id));
    return job && own !== null && !reachesAll(own) && homeOf(job) !== own ? `${job.name} is not this project's schedule; ask the owner in KOS's own chat` : false;
  };

  const scrub = deps.scrub ?? ((text: string): string => text);
  /** One job as a chat may read it. */
  const whole = (job: CronJob): Record<string, unknown> => {
    const { lookedAt, foundAt } = store.checkState(job.id);
    const { id, name, schedule, type, enabled, query, condition, actions, prompt, projectSlug, agent, check } = job;
    const said = { query, condition, actions, prompt, projectSlug, agent, ...(check ? { check: { skill: check, lookedAt, foundAt } } : {}) };
    return { id, name, schedule, type, enabled, ...(JSON.parse(scrub(JSON.stringify(said, (_, v: unknown) => v ?? undefined))) as Record<string, unknown>) };
  };

  function registerCheck(skillsOf: () => KeptSkills): void {
    /** The script a call names, or nothing: for judging a call, which must not throw. */
    const named = (input: Record<string, unknown>): SkillRecord | undefined => {
      try {
        return skillsOf().script(str(input, "skill"));
      } catch {
        return undefined;
      }
    };
    ctx.registerTool(
      {
        name: "cron.set_check",
        description:
          "Have a script skill look first for a self_prompt job, a blob's included: its scheduled run starts the model only when the script finds something new, and is told what. Use it when the owner wants a job made cheaper, or makes one that mostly finds nothing; one sentence from them is enough. " +
          "Read the job (cron.list with its id), write the script (skills.create) and call this: it asks the owner once, showing the script; on their yes the script runs once for real, is kept as promoted, and its first reading is the start. The job's own prompt stays as it is. " +
          `${CHECK_HOW} skill null takes the check off.`,
        inputSchema: {
          type: "object",
          properties: { id: { type: "number", description: "the job" }, skill: { type: ["string", "null"], description: "the script skill, or null for none" } },
          required: ["id", "skill"],
        },
      },
      async (input) => {
        const job = jobOf(input);
        if (input.skill === null) {
          store.setCheck(job.id, null);
          return JSON.stringify({ id: job.id, name: job.name, check: null });
        }
        const skills = skillsOf();
        const skill = skills.script(str(input, "skill"));
        const name = skill.manifest.name;
        const hash = skills.assertAsked(skill, input["hash"], "Call cron.set_check again to ask anew.");
        // Another script reads other things: only the same one goes on from its last reading. What waits to be told is told either way.
        const same = job.check === name;
        // Those the card named, and no other.
        const asked = str(input, "tables").split(", ");
        const tables = checkReach(skills.ws, db, skill).tables.filter((t) => asked.includes(t));
        const answer = await runCheck(skills, skill, { hash, tables, seen: same ? store.checkState(job.id).seen : null });
        const news = answer.news === null ? null : scrub(answer.news);
        if (!skills.isPromoted(skill)) {
          await skills.rules.promoter.commit(skill.file);
          skills.rules.markPromoted(name, hash);
        }
        // Read now: the job may have looked by itself, or told what waited, while this ran.
        const now = store.checkState(job.id);
        store.setCheck(job.id, name, withAnswer({ ...(same ? now : { ...UNCHECKED, waiting: now.waiting }), tables }, { ...answer, news }, Date.now()));
        return JSON.stringify({ id: job.id, name: job.name, check: name, first: news ?? "nothing new" });
      },
      {
        floor: "risky",
        asksAlways: true,
        refuse: (input) => {
          const no = guestCannot("A schedule's check") || beyond(input);
          if (no) return no;
          const job = store.get(Number(input.id));
          if (!job) return `no such cron: ${String(input.id)}; cron.list shows what exists`;
          if (/^\s*kos\./i.test(job.name)) return `${job.name} is KOS's own upkeep, which looks first already`;
          if (job.type !== "self_prompt") return `${job.name} runs fixed steps, which start no model turn`;
          // A script's reach is the owner's yes to it, but only a chat with scripts of its own may ask for one.
          if (!allowsTool(scopeAllow(), "skills.promote")) return "this chat has no script skills, so it sets no check; ask the owner in KOS's own chat";
          if (input.skill === null) return false;
          const skills = skillsOf();
          let skill: SkillRecord;
          try {
            skill = skills.script(str(input, "skill"));
            skills.assertOn(skill);
            // Read for the card now, so one too large for it is refused before anyone is asked.
            skillText(skills.ws, skill);
          } catch (err) {
            return err instanceof Error ? err.message : String(err);
          }
          const { projects } = skill.manifest;
          const home = homeOf(job);
          if (projects?.length && !(home !== null && projects.includes(home))) return `${skill.manifest.name} is for ${projects.join(", ")}, and ${job.name} is not theirs`;
          return skills.noKeep(skill);
        },
        // All the owner says yes to: the script's words, the tables it is given, and the hash both are held to.
        stamp: (input) => {
          const { id, skill: name } = input;
          const skill = named(input);
          if (!skill) return { id, skill: name };
          const skills = skillsOf();
          try {
            const { tables } = checkReach(skills.ws, db, skill);
            return { id, skill: name, script: skillText(skills.ws, skill), tables: tables.join(", ") || "none", hash: skillHash(skills.ws, skill) };
          } catch {
            // What cannot be read is refused, with why.
            return { id, skill: name };
          }
        },
        why: (input) => {
          const job = store.get(Number(input.id));
          if (!job) return undefined;
          if (input.skill === null) return `takes the check off ${job.name}, so every run starts the model`;
          const skill = named(input);
          if (!skill) return undefined;
          const skills = skillsOf();
          const { tables, fetches } = checkReach(skills.ws, db, skill);
          return [
            `runs this script before each run of ${job.name}, with the network, and starts the model only when it finds something`,
            ...(skills.isPromoted(skill) ? [] : ["it is code of KOS's own writing, kept to run without asking from now on"]),
            ...(tables.length && fetches ? [`it reads ${tables.join(", ")} and can send what it reads out`] : []),
          ].join("; ");
        },
        untrusted: (input) => (typeof input.skill === "string" ? { kind: "program", where: `skill ${input.skill}` } : undefined),
        detached: "runs",
      },
    );
  }

  ctx.registerTool(
    {
      name: "cron.schedule",
      description:
        "Schedule a job: a cron expression plus either actions (tool calls) or a self_prompt.\n" +
        'actions is a list of literal calls: [{"tool":"notify","args":{"text":"..."}}], run in order. An action cannot see what an earlier one returned. What it can see is the job\'s query: SQL whose first row is the scope, and {column} in any string argument (or in a self_prompt) is replaced by that column, read again before each action; the condition\'s test runs over the same row. ' +
        "So an action can say what an earlier action left in a table.\n" +
        "Anything that has to read data and reason about it is a self_prompt job. " +
        (deps.skills ? "A self_prompt job that mostly finds nothing new (it watches, polls or compares) should not start a model turn to learn that: make it, then give it a script that looks first (cron.set_check). " : "") +
        "A job that needs no judgment should not spend a model turn: write a script skill (skills.create) that leaves what it found in a table (process.env.KOS_DB holds the project tables, never KOS's own; node:sqlite reads and writes it, and what it wrote is kept when it exits 0), promote it once (skills.promote), and schedule one actions job: skills.run with its name, then the action that uses the row through the query, such as notify with {text}. A promoted skill runs without asking, so the run costs nothing but the script.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          schedule: { type: "string" },
          type: { type: "string", enum: ["actions", "self_prompt"] },
          query: { type: "string" },
          condition: { type: "object" },
          actions: {
            type: "array",
            description:
              'literal tool calls, e.g. [{"tool":"notify","args":{"text":"stand up"}}]',
            items: {
              type: "object",
              properties: {
                tool: { type: "string" },
                args: { type: "object" },
              },
              required: ["tool"],
            },
          },
          prompt: { type: "string" },
          projectSlug: { type: "string" },
          postTemplate: {
            type: "object",
            description:
              "only when the owner asks for it in their own words: a fixed post its runs send with notify({template: true}), filled by KOS from the query's first row, each value escaped, and posted without asking even after the run reads outside text. text has {column} placeholders; query is one SELECT over this project's tables; to is where it posts, as notify takes it",
            properties: {
              text: { type: "string" },
              query: { type: "string" },
              to: { type: "string" },
              fieldMax: { type: "number", description: "the most characters one value keeps; 200 when left out" },
            },
            required: ["text", "query", "to"],
          },
        },
        required: ["name", "schedule"],
      },
    },
    async (input) => {
      const parsed = parseSchedule(input);
      // Scheduled from a project's thread, it is the project's job.
      const own = callerProjectOf(deps);
      if (!parsed.projectSlug && own) parsed.projectSlug = own;
      // What the chat may do is all its job may: its actions are tools it has, and the job keeps its list.
      const allow = scopeAllow();
      for (const action of parsed.actions ?? []) {
        if (!allowsTool(allow, action.tool)) throw new Error(`${action.tool} is not a tool this chat has, so a job of its own cannot call it either`);
      }
      if (allow !== undefined) parsed.toolAllow = [...allow];
      // Its reads judged as its runs will be: the sql fence, for the job's project.
      const reach = { ...reachOf(ctx), project: parsed.projectSlug, owner: false, made: [] };
      for (const sql of [parsed.query, parsed.condition ? conditionSql(parsed.condition.test, parsed.query ?? null) : undefined]) {
        if (!sql) continue;
        const verdict = fence(db, sql, reach);
        if (!verdict.ok) throw new Error(`the job's ${sql === parsed.query ? "query" : "condition"} is refused: ${verdict.reason}`);
      }
      if (parsed.postTemplate) {
        const postDeps = deps.postDeps?.() ?? { reader: db, db, firstRow: async (sql: string) => db.prepare(sql).get() as Record<string, unknown> | undefined };
        await checkJobPost(reach, parsed.postTemplate, postDeps);
      }
      const job = store.create(parsed);
      return JSON.stringify({ id: job.id, name: job.name, ...(job.projectSlug ? { projectSlug: job.projectSlug } : {}) });
    },
    {
      floor: "safe",
      // kos.* names KOS's own upkeep, made at boot and held apart (no asks once tainted, kept to itself): never one a turn makes.
      refuse: (input) => guestCannot("A schedule") || (typeof input["name"] === "string" && /^\s*kos\./i.test(input["name"]) ? "names starting with kos. are KOS's own upkeep jobs; choose another name" : false) ||
        // Its runs post it unasked, so only the owner's own turn sets one.
        (hasPostTemplate(input) && !isOwnerTurn() ? "a job's fixed post is the owner's to set, from their own turn or on the schedule in the dashboard" : false) ||
        // Posting rows a run wrote from the web unasked is the owner's word on their own surfaces, never a tool call's, their turn or not.
        (hasPostTemplate(input) && (input.postTemplate as { trustRows?: unknown }).trustRows !== undefined ? TRUST_ROWS_OWNER_ONLY : false),
      // Work set up to run as another project, Maintenance included, is the owner's to allow; never Auto's (beyondauto.ts).
      escalate: (input) => {
        const asked = typeof input.projectSlug === "string" && input.projectSlug ? input.projectSlug : null;
        if (asked !== null && asked !== callerProjectOf(deps)) return `schedules work to run as the ${asked} project, not this chat's own`;
        return postTemplateAsks(input);
      },
      // The schedule is the point: once its chat has stopped, a yes still makes it, its card warning so.
      detached: "runs",
    },
  );

  ctx.registerTool(
    {
      name: "cron.list",
      description: "List scheduled jobs. With id, one job whole: its prompt, query, condition and actions, and what its check last came to.",
      inputSchema: { type: "object", properties: { id: { type: "number" } } },
    },
    (input) => {
      if (input.id !== undefined) return JSON.stringify(whole(jobOf(input)));
      return JSON.stringify(
        store.list().map((j) => ({
          id: j.id,
          name: j.name,
          schedule: j.schedule,
          type: j.type,
          enabled: j.enabled,
          ...(j.check ? { check: j.check } : {}),
        })),
      );
    },
    { floor: "safe", refuse: (input) => (input.id === undefined ? false : guestCannot("A schedule") || beyond(input)) },
  );

  if (deps.skills) registerCheck(deps.skills);

  ctx.registerTool(
    {
      name: "cron.remove",
      description: "Delete a scheduled job by id.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "number" } },
        required: ["id"],
      },
    },
    (input) => {
      const id = typeof input.id === "number" ? input.id : Number(input.id);
      return store.delete(id) ? "removed" : "not found";
    },
    { floor: "safe", refuse: () => guestCannot("Removing a schedule") },
  );

  if (!deps.fire) return;
  const fire = deps.fire;

  ctx.registerTool(
    {
      name: "cron.run",
      description:
        "Run a scheduled job now, without waiting for its schedule. The answer says " +
        "whether it worked, not merely whether it started, so a job whose actions all " +
        "failed reads as a failure. Use it to check a job does what it should rather " +
        "than finding out at 3am.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "number" } },
        required: ["id"],
      },
    },
    async (input) => {
      const id = typeof input.id === "number" ? input.id : Number(input.id);
      const job = store.get(id);
      if (!job) throw new Error(`no such cron: ${id}`);
      const result = await fire(id);
      return result.ok
        ? `ran ${job.name}`
        : `${job.name} did not succeed: ${result.error ?? "unknown error"}`;
    },
    {
      floor: "safe",
      refuse: () => guestCannot("Running a schedule"),
      // Why a check failed may be the words of the page it read.
      untrusted: (input, { content }) => (saysCheckSaid(content) ? { kind: "program", where: `skill ${store.get(Number(input.id))?.check ?? "gone"}` } : undefined),
    },
  );
}

/** The module with a way to fire a job by hand. */
export function createCronModule(deps: CronToolDeps = {}): KosModule {
  return {
    ...cronModule,
    manifest: {
      ...cronModule.manifest,
      provides: [
        ...cronModule.manifest.provides,
        ...(deps.skills ? [{ kind: "tool" as const, name: "cron.set_check", version: "1.0.0" }] : []),
        ...(deps.fire
          ? [{ kind: "tool" as const, name: "cron.run", version: "1.0.0" }]
          : []),
      ],
    },
    activate: (ctx) => activate(ctx, deps),
  };
}
