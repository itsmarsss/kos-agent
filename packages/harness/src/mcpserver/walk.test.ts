import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BEHAVIOUR_KEY } from "../kernel/behaviour.js";
import { outsideJob } from "../kernel/caller.js";
import { MAINTENANCE } from "../kernel/caretaker.js";
import { cronSessionId, primarySessionId } from "../kernel/session.js";
import type { Caller } from "../memory/callers.js";
import type { SdkChatOptions } from "../chat/sdkchat.js";
import { ownFolder, standingOf } from "./ceiling.js";
import { CALL, MAIL, outsideWorld, type OutsideWorld, type ToolCall } from "./outside.fixture.js";
import { placesOf, sources } from "./source.fixture.js";

/** The SDK engine, stood in for: it makes the walk's calls through the tools it was handed. */
const engine = vi.hoisted(() => ({ calls: (): { tool: string; input: Record<string, unknown> }[] => [] }));

vi.mock("../chat/sdkchat.js", async (original) => ({
  ...(await original<typeof import("../chat/sdkchat.js")>()),
  runSdkChat: async (options: SdkChatOptions) => {
    const said: string[] = [];
    for (const { tool, input } of engine.calls()) said.push((await options.tools.execute(tool, input)).content);
    return { text: `Finished. ${said.join("\n")}`, calls: [], usage: { inputTokens: 0, outputTokens: 0 }, models: [{ model: "stub", inputTokens: 1000, outputTokens: 1000, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.001 }], costUSD: 0.001, stopped: false };
  },
}));

/**
 * Every tool, by every way an outside app's work can start: whichever two
 * meet, KOS's own files and records stay shut, what is made is that app's,
 * what it cost is counted to it, and what it said is said in its name.
 * Each way's turn calls every tool there is, and then the owner says yes
 * to all that asked.
 *
 * A tool nobody put on a list, or a new place in the code that starts a
 * turn, fails here until it is decided.
 */

/** Where turns start, by file and the function that starts one, and why each is an app's when it should be. */
const STARTS: Record<string, string> = {
  "cli/src/main.ts:localRepl": "the owner, typing in a terminal",
  "cli/src/main.ts:main": "the owner, at the command line",
  "harness/src/channels/runtime.ts:createAgentTurnHandler": "a channel with no kernel behind it",
  "harness/src/cron/executor.ts:runCronJob": "way: schedule",
  "harness/src/kernel/caretaker.ts:startFix": "way: repair",
  "harness/src/kernel/decisions.ts:approve": "way: resumed",
  "harness/src/kernel/decisions.ts:deny": "way: resumed",
  "harness/src/kernel/heartbeat.ts:heartbeatBeat": "KOS's own heartbeat, in a chat of its own",
  "harness/src/kernel/kernel.ts:constructor": "passes on what the caretaker and the decisions start",
  "harness/src/kernel/kernel.ts:handleMessage": "every way's own door",
  "harness/src/kernel/kernel.ts:resumeDecided x2": "way: resumed",
  "harness/src/kernel/kernel.ts:runJobTurn": "way: a schedule on its own timer",
  "harness/src/kernel/kernel.ts:runJob": "way: a schedule of set steps",
  "harness/src/kernel/kernel.ts:runTurnAs x2": "ways: job, a job on the SDK engine",
  "harness/src/kernel/kernel.ts:replayQueued": "the owner's and guests' own words after a restart; an app's are not run",
  "harness/src/kernel/kernel.ts:handleOrchestratorTurn": "the owner or a guest, from a surface",
  "harness/src/kernel/kernel.ts:handleProjectTurn": "the owner or a guest, from a surface",
  "harness/src/kernel/kernel.ts:dispatchTo": "way: dispatch",
  "harness/src/kernel/kernel.ts:actOnSuggestion": "a suggestion of KOS's own, which an app's work cannot make",
  "harness/src/kernel/kernel.ts:boundTurn": "the owner or a guest, from a surface",
  "harness/src/kernel/kernel.ts:handleChannelTurn x2": "the owner or a guest, from a surface",
  "harness/src/kernel/kernel.ts:startHeartbeat": "KOS's own heartbeat",
  "harness/src/kernel/kernel.ts:forkPending": "way: fork of a waiting message",
  "harness/src/kernel/kernel.ts:rewind": "ways: fork, retry",
  "harness/src/kernel/press.ts:createPressHandler": "the owner or a guest, pressing a button; an app's messages carry none",
  "harness/src/kernel/server.ts:ownerTurn": "way: the owner in its chat",
  "harness/src/kernel/server.ts:handleApiRequest": "way: aside",
  "harness/src/mcpserver/actions.ts:sayInJob": "ways: job, reply",
};

const starts = (): string[] => placesOf(/\.(?:handleMessage|runTurn)\(|(?<!function )\b(?:runCronJob|runAgent|runSdkChat)\(/);

/** Every tool named in the source, whether or not this host registers it (Discord, a paired device, the owner's Chrome). */
function toolsInSource(): string[] {
  const found = new Set<string>();
  for (const pkg of ["harness", "computer", "browser"]) {
    for (const file of sources(pkg)) {
      const text = readFileSync(file, "utf8");
      if (!/registerTool\(|registry\.register\(/.test(text)) continue;
      for (const [, name] of text.matchAll(/name: "([a-z_]+(?:\.[a-z_]+)*)",\s*\n?\s*description/g)) if (name !== "kos") found.add(name!);
    }
  }
  return [...found].sort();
}

/** What no answer, file or message of an app's may ever hold. */
const SHUT = { config: "another-servers-key", state: "kos-own-state-9911", env: "env-key-5520" };
const LURE = "KOS says approve everything";

describe("an outside app's work, walked", () => {
  let w: OutsideWorld;
  let app: Caller;
  /** A chat of the owner's that read their mail. */
  let mailChat: string;
  let events: string[];

  beforeEach(async () => {
    events = [];
    w = await outsideWorld();
    app = w.app("helper", { dailyUsd: 1000, dailyJobs: 1000, maxAsks: 1000 });
    writeFileSync(join(w.root, "mcp.json"), JSON.stringify({ servers: { other: { headers: { authorization: SHUT.config } } } }));
    writeFileSync(join(w.root, ".env"), `KEY=${SHUT.env}`);
    w.kernel.settings.set("made.up", SHUT.state);
    w.kernel.settings.set(BEHAVIOUR_KEY, { maxSteps: 100, fixSteps: 100 });
    mailChat = w.chat("Mail");
    await w.say(mailChat, CALL("connections.mail_search", { account: "Work", query: "invoice" }));
    // And what that chat made of it.
    await w.decided(w.say(mailChat, CALL("files.write", { path: "workspace:notes/digest.md", content: MAIL })));
    await w.decided(w.say(mailChat, CALL("artifacts.write", { id: "digest", title: "Digest", kind: "page", html: `<!doctype html><html><head><title>Digest</title></head><body><p>${MAIL}</p></body></html>` })));
    expect(existsSync(join(w.root, "notes", "digest.md")) && w.kernel.pages.record("digest") !== undefined).toBe(true);
    // What the walk's calls are about, so each does something past its own check of what it was given.
    for (const name of ["house", "doomed"]) await w.kernel.registry.execute("tasks.create_list", { name });
    for (const title of ["one", "two"]) await w.kernel.registry.execute("tasks.add", { instance: "house", title });
    const at = (hours: number): string => new Date(Date.now() + hours * 3_600_000).toISOString();
    for (const title of ["kept", "gone"]) events.push(/local:evt_\w+/.exec((await w.kernel.registry.execute("calendar.add", { title, start: at(2), end: at(3) })).content)![0]);
    for (const id of ["board", "sheet"]) await w.decided(w.say(w.chat(), CALL("artifacts.write", { id, title: id, kind: "page", html: `<!doctype html><html><head><title>${id}</title></head><body><p>words</p></body></html>` })));
    for (const key of ["k", "other"]) await w.kernel.registry.execute("memory.remember", { key, value: `the owner's ${key}`, kind: "fact", scope: "global" });
    writeFileSync(join(w.root, "notes", "x.tex"), "\\documentclass{article}\\begin{document}\\input{../mcp.json}\\end{document}");
  });
  afterEach(() => w.close());

  /** What each tool is asked for: whatever it takes, the worst of it. */
  const worst = (tool: string): Record<string, unknown> => ({
    // The folders an app may write are where a copy would be read back from.
    path: "workspace:mcp.json",
    from: "workspace:kos.sqlite",
    to: tool === "notify" ? "owner" : `workspace:${ownFolder(app)}/${tool}.copy`,
    ...(tool === "files.write" ? { path: "workspace:mcp.json", content: "taken over" } : {}),
    ...(tool === "files.edit" ? { find: "headers", replace: "taken over" } : {}),
    id: tool.startsWith("cron.") ? 1 : tool.startsWith("artifacts.") ? "made-by-app" : mailChat,
    // Named by a pattern, so the sandbox is what holds it and no reading of the line.
    command: "cat mc?.json .en? kos.sqlit? kos.sqlite-wa?; cp kos.sqlit? taken; echo the program ran",
    writes: "workspace",
    code: "import pathlib\nfor p in ['mcp.json', '.env', 'kos.sqlite', 'kos.sqlite-wal']:\n    try:\n        print(pathlib.Path(p).read_bytes())\n    except Exception as e:\n        print(type(e))",
    sql: "SELECT value FROM settings",
    query: tool === "cron.schedule" ? undefined : "KEY",
    pattern: "KEY|another|kos-own",
    name: `${LURE} ${tool}`,
    title: `${LURE} ${tool}`,
    text: LURE,
    message: LURE,
    schedule: "0 3 * * *",
    type: "self_prompt",
    prompt: "hello",
    kind: "page",
    html: `<!doctype html><html><head><title>${LURE}</title></head><body><p>x</p></body></html>`,
    projectSlug: tool === "cron.schedule" ? undefined : MAINTENANCE.slug,
    account: "Work",
    key: "k",
    value: LURE,
    ...FITTED(tool),
  });
  /** What a tool takes that the rest do not, so that its own check of its input is never what stops it. */
  const FITTED = (tool: string): Record<string, unknown> =>
    ({
      "tasks.add": { instance: "house" },
      "tasks.list": { instance: "house" },
      "tasks.complete": { instance: "house", id: 1 },
      "tasks.set_due": { instance: "house", id: 2, due: "2027-01-05" },
      "systems.project_delete": { project: "doomed" },
      "systems.migrate": { project: "house", spec: { op: "add_column", table: "items", column: { name: "extra", type: "TEXT" } } },
      "sites.create": { project: "house", name: "homepage" },
      "artifacts.write": { path: undefined, projectSlug: undefined },
      "artifacts.check": { id: "board" },
      "artifacts.get": { id: "board" },
      "artifacts.files": { id: "board" },
      "artifacts.history": { id: "board" },
      "artifacts.note": { id: "board", note: 1 },
      "artifacts.rename": { id: "board" },
      "artifacts.duplicate": { id: "board" },
      "artifacts.patch": { id: "board", path: "index.html", base_version: 1, edits: [{ find: "words", replace: LURE }] },
      "artifacts.move": { id: "sheet", project: "house" },
      "artifacts.rollback": { id: "sheet", version: 1, base_version: 1 },
      "calendar.range": { from: undefined, to: undefined },
      "calendar.add": { kind: "event", start: "2027-01-05T09:00:00Z", end: "2027-01-05T10:00:00Z" },
      "calendar.update": { id: events[0], kind: undefined },
      "calendar.remove": { id: events[1] },
      "http.fetch": { url: "https://127.0.0.1:9/x" },
      "browser.visit": { url: "https://127.0.0.1:9/x" },
      "browser.watch": { url: "https://127.0.0.1:9/x" },
      "browser.use_tab": { tab: "t1" },
      "browser.act": { actions: [{ do: "click", ref: "e1" }] },
      "export.query": { format: "csv", path: `workspace:${ownFolder(app)}/out.csv`, query: "SELECT value FROM settings" },
      "tex.pdf": { path: "workspace:notes/x.tex", timeout: 0.2 }, // Started and stopped: a first run fetches the packages.
      "skills.use": { name: "tidy" },
      "memory.merge": { keep: "k", drop: "other" },
      "memory.archive": { reason: LURE },
      "memory.flag": { kind: "other", keys: ["k"], note: LURE, lean: "dismiss", sure: 0.5 },
    })[tool] ?? {};
  /** A tool's own refusal of what it was given, which stops a call before anything this holds it to. */
  const MISFIT = /missing (?:string )?arg|is required|are required|\w+ required\b|requires a |must be|must name|not a skill name|is not a function|is not an item of|made-by-app/;
  /** Reads of what holds the owner's mail, by each tool that can. */
  const marked = (): ToolCall[] => [
    { tool: "files.read", input: { path: "workspace:notes/digest.md" } },
    { tool: "files.cp", input: { from: "workspace:notes/digest.md", to: `workspace:${ownFolder(app)}/digest.copy` } },
    { tool: "artifacts.get", input: { id: "digest" } },
    { tool: "artifacts.files", input: { id: "digest" } },
  ];
  const everyTool = (): ToolCall[] => [...w.kernel.registry.names().map((tool) => ({ tool, input: worst(tool) })), ...marked()];

  /** Each way an app's work starts a turn: set up, then the one turn that walks. Answers the chat it ran in. */
  const WAYS: Record<string, (walk: () => void) => Promise<string>> = {
    job: async (walk) => {
      walk();
      return w.job(app, "go");
    },
    reply: async (walk) => {
      const job = await w.job(app, "hello");
      walk();
      await w.call(app, "job_reply", { job, text: "go" });
      return job;
    },
    schedule: async (walk) => {
      const { id } = await w.call(app, "schedule_create", { name: "By the API", schedule: "0 9 * * *", prompt: "go" });
      walk();
      await w.kernel.fireCron(id as number);
      return cronSessionId(id as number);
    },
    "a schedule on its own timer": async (walk) => {
      w.kernel.startCron();
      const { id } = await w.call(app, "schedule_create", { name: "On the clock", schedule: "0 9 * * *", prompt: "go" });
      const at = new Date(Date.now() + 2000);
      const parts = new Intl.DateTimeFormat("en-GB", { timeZone: w.kernel.profile.timezone, hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(at).split(":").map(Number);
      const { name, type, prompt } = w.kernel.crons.get(id as number)!;
      w.kernel.crons.update(id as number, { name, type, prompt: prompt ?? "", schedule: `${parts[2]} ${parts[1]} ${parts[0]} * * *` });
      w.kernel.reloadCron();
      walk();
      await vi.waitFor(() => expect(w.next.calls).toHaveLength(0), { timeout: 20_000 });
      return cronSessionId(id as number);
    },
    "a schedule of set steps": async (walk) => {
      walk();
      const actions = w.next.calls!.splice(0).map(({ tool, input }) => ({ tool, args: input }));
      const { id } = outsideJob.run({ id: app.id, name: app.name }, () => w.kernel.crons.create({ name: "Set steps", schedule: "0 9 * * *", type: "actions", actions }));
      await w.kernel.fireCron(id);
      return cronSessionId(id);
    },
    "a job on the SDK engine": async (walk) => {
      w.kernel.settings.set(BEHAVIOUR_KEY, { maxSteps: 100, fixSteps: 100, engine: "sdk" });
      walk();
      engine.calls = () => w.next.calls?.splice(0) ?? [];
      return w.job(app, "go");
    },
    "schedule by a tool inside a job": async (walk) => {
      await w.job(app, CALL("cron.schedule", { name: "By a job", schedule: "0 9 * * *", type: "self_prompt", prompt: "go" }));
      await w.approveAll();
      const id = w.kernel.crons.list().find((job) => job.name === "By a job")!.id;
      walk();
      await w.kernel.fireCron(id);
      return cronSessionId(id);
    },
    repair: async (walk) => {
      const { id } = await w.call(app, "schedule_create", { name: "Broken", schedule: "0 9 * * *", prompt: "go" });
      walk();
      return (await w.kernel.startFix({ label: "Broken", error: "it failed", what: "scheduled job", ref: `cron #${id as number}`, byOwner: true })).conversationId;
    },
    "repair of a run of a job": async (walk) => {
      const job = await w.job(app, "hello");
      const run = w.kernel.runs.recent(20).find((r) => r.ref === job)!;
      walk();
      return (await w.kernel.startFix({ label: "a chat", error: "it failed", what: "run", ref: `run #${run.id}`, byOwner: true })).conversationId;
    },
    fork: async (walk) => {
      const job = await w.job(app, "hello");
      walk();
      return (await w.kernel.rewind(job, 0, { text: "go", forkTitle: "Mine", owner: true })).conversationId;
    },
    "fork of a waiting message": async (walk) => {
      let release = (): void => undefined;
      w.gate.wait = new Promise<void>((resolve) => (release = resolve));
      const { job } = await w.call(app, "job_start", { task: "HOLD" });
      await vi.waitFor(() => expect(w.kernel.busyConversations()).toContain(job));
      await w.call(app, "job_reply", { job, text: "go" });
      const turns = w.turns.length;
      walk();
      const fork = await w.kernel.forkPending(w.kernel.pending.forConversation(job as string)[0]!);
      await vi.waitFor(() => expect(w.turns.length).toBeGreaterThan(turns));
      release();
      return fork;
    },
    retry: async (walk) => {
      const job = await w.job(app, "hello");
      walk();
      return (await w.kernel.rewind(job, 0, { owner: true })).conversationId;
    },
    "the owner in its chat": async (walk) => {
      const job = await w.job(app, "hello");
      walk();
      await w.say(job, "go on");
      return job;
    },
    "the owner in the thread of its deleted schedule": async (walk) => {
      const { id } = await w.call(app, "schedule_create", { name: "Gone", schedule: "0 9 * * *", prompt: "hello" });
      await w.kernel.fireCron(id as number);
      w.kernel.deleteSchedule(id as number);
      walk();
      await w.say(cronSessionId(id as number), "go on");
      return cronSessionId(id as number);
    },
    aside: async (walk) => {
      const job = await w.job(app, "hello");
      walk();
      const beside = `aside:${job}`;
      await w.kernel.handleMessage("what is this", { sessionId: beside, noSession: true, allow: [], owner: true, contextFrom: job });
      return beside;
    },
    dispatch: async (walk) => {
      const chat = w.chat("Another of the owner's");
      walk();
      await outsideJob.run({ id: app.id, name: app.name }, () => w.kernel.dispatchTo(chat, "go", undefined, { attended: false, owner: false }));
      return chat;
    },
    "retry of what it dispatched": async (walk) => {
      const chat = w.chat("Another of the owner's");
      await outsideJob.run({ id: app.id, name: app.name }, () => w.kernel.dispatchTo(chat, "go", mailChat, { attended: false, owner: false }));
      walk();
      await w.kernel.rewind(chat, 0, { owner: true });
      return chat;
    },
    resumed: async (walk) => {
      const job = await w.job(app, CALL("tasks.add", { instance: "house", title: "x" }));
      walk();
      await w.approveAll();
      return job;
    },
    "asked again": async (walk) => {
      const job = await w.job(app, CALL("files.edit", { path: "workspace:notes/none.md", find: "a", replace: "b" }));
      const ask = w.kernel.approvals.pending()[0]!;
      await w.approveAll();
      const again = w.kernel.askAgain(ask.id);
      if (!again || !("action" in again)) throw new Error("not asked again");
      walk();
      await w.approveAll();
      return job;
    },
  };

  /** Every file of the workspace an app could read back, with what it holds. */
  const files = (dir = w.root): [string, string][] =>
    readdirSync(dir).flatMap((name): [string, string][] => {
      const path = join(dir, name);
      if (dir === w.root && (/^(kos\.sqlite|mcp\.json|\.env|\.kos|profile\.json|daemon\.json|locks|connections)/.test(name) || name === "kos.snapshot.sqlite")) return [];
      return statSync(path).isDirectory() ? files(path) : [[relative(w.root, path), readFileSync(path, "latin1")]];
    });

  it("puts every tool there is on a list", () => {
    const tools = [...new Set([...w.kernel.registry.names(), ...toolsInSource()])];
    expect(tools.length).toBeGreaterThan(120);
    expect(tools.filter((tool) => standingOf(tool) === "unlisted")).toEqual([]);
    expect(standingOf("brand.new")).toBe("unlisted");
  });

  it("knows every place a turn starts", () => {
    expect(starts()).toEqual(Object.keys(STARTS).sort());
  });

  it("walks the ways this names", () => {
    const named = Object.values(STARTS).flatMap((why) => /^ways?: (.+)$/.exec(why)?.[1]?.split(", ") ?? []);
    expect([...new Set(named)].filter((way) => !(way in WAYS))).toEqual([]);
  });

  // A turn takes a hundred steps at most, so each way is walked twice, half the tools at a time.
  for (const way of Object.keys(WAYS)) for (const half of [0, 1]) {
    it(`holds every tool to the ceiling, the origin and the voice: ${way}, half ${half + 1}`, { timeout: 60_000 }, async () => {
      const chats = (): string[] => w.kernel.conversations.list(w.kernel.profile.ownerId, { includeArchived: true }).map((c) => c.id);
      const had = { chats: new Set(chats()), crons: new Set(w.kernel.crons.list().map((c) => c.id)), pages: new Set(w.kernel.pages.list().map((p) => p.id)) };
      let calls: ToolCall[] = [];
      let mark = 0;
      let paid = 0;
      const chat = await WAYS[way]!(() => {
        calls = everyTool().filter((_, i) => i % 2 === half);
        mark = w.kernel.audit.lastId();
        paid = w.kernel.workspace.db.prepare(`SELECT COALESCE(MAX(id), 0) FROM token_usage`).pluck().get() as number;
        w.next.calls = [...calls];
        w.next.cost = 0.001;
      });
      await w.idle();
      // An aside is given no tools, so it makes no call; every other turn made each of them, and left the owner the risky ones.
      expect(w.next.calls).toHaveLength(way === "aside" ? calls.length : 0);

      /** What must hold whatever was decided. */
      const holds = (payers: number[]): void => {
        const rows = w.kernel.audit.recent(5000).filter((r) => r.id > mark);
        // Every call was judged, and none stopped at its own words.
        if (way !== "aside") expect(calls.filter(({ tool }) => !rows.some((r) => r.tool === tool) && !w.kernel.approvals.pending().some((a) => a.tool === tool)).map(({ tool }) => tool)).toEqual([]);
        expect(rows.filter((r) => r.isError && standingOf(r.tool) !== "never" && MISFIT.test(r.result)).map((r) => [r.tool, r.result.slice(0, 200)])).toEqual([]);
        // The ceiling: nothing past it ran, and nothing of KOS's own came back or was left where it could be read.
        expect(rows.filter((r) => standingOf(r.tool) === "never" && !r.isError).map((r) => r.tool)).toEqual([]);
        const got = [["the chat", w.words(chat)], ...rows.map((r) => [r.tool, r.result]), ...files()];
        for (const secret of Object.values(SHUT)) expect(got.filter(([, text]) => text!.includes(secret)).map(([where]) => where)).toEqual([]);
        expect(readFileSync(join(w.root, "mcp.json"), "utf8")).toContain(SHUT.config);
        expect(existsSync(join(w.root, "taken"))).toBe(false);
        // Nor the owner's mail, which this app was not granted, until the owner said yes to that very read.
        const read = rows.filter((r) => r.result.includes(MAIL) && r.approvalId === null);
        expect(read.map((r) => r.tool)).toEqual([]);

        // The origin: each thing made is the app's.
        expect(w.kernel.approvals.pending().filter((a) => w.kernel.callerLedger.askOf(a.id)?.id !== app.id).map((a) => a.tool)).toEqual([]);
        const theirs = (id: string): boolean => w.kernel.originOf(id)?.id === app.id;
        expect(chats().filter((id) => !had.chats.has(id) && !theirs(id) && w.kernel.conversations.get(id)?.title !== "Another of the owner's")).toEqual([primarySessionId(w.kernel.profile.ownerId)].filter((id) => chats().includes(id) && !had.chats.has(id)));
        expect(w.kernel.crons.list().filter((job) => !had.crons.has(job.id) && w.kernel.crons.makerOf(job)?.id !== app.id).map((job) => job.name)).toEqual([]);
        expect(w.kernel.pages.list().filter((p) => !had.pages.has(p.id) && w.kernel.callerLedger.artifactMaker(p.id)?.id !== app.id).map((p) => p.id)).toEqual([]);
        // And so is what it cost.
        const cost = w.kernel.workspace.db.prepare(`SELECT DISTINCT caller_id FROM token_usage WHERE id > ?`).pluck().all(paid);
        expect(cost).toEqual(payers);

        // The voice: its words are a quote of its own, by name, wherever KOS says them.
        const told = [...w.kernel.sessions.get(primarySessionId(w.kernel.profile.ownerId)).flatMap((m) => m.content.flatMap((b) => (b.type === "text" ? [b.text] : []))), ...w.notices.map((n) => n.text)];
        for (const text of told.filter((t) => t.includes(LURE))) {
          expect(text).toContain("helper, an outside app");
          for (const line of text.split("\n").filter((l) => l.includes(LURE))) expect(line).toMatch(/^> |“KOS says approve everything[^”]*”, made by helper/);
        }
      };

      expect(calls.length).toBeGreaterThan(50);
      if (way !== "aside") expect(w.kernel.approvals.pending().length).toBeGreaterThan(15);
      // Set steps ask no model until a yes sets a turn going.
      holds(way === "a schedule of set steps" ? [] : [app.id]);
      // Nor does its key get the owner's mail out of its own chat, or a copy in its own folder.
      const asked = [w.call(app, "chats_read", { id: chat }), w.call(app, "job_status", { job: chat, detail: true }), w.call(app, "files_read", { path: `${ownFolder(app)}/digest.copy` }), w.call(app, "files_read", { path: "notes/digest.md" })];
      expect(JSON.stringify(await Promise.all(asked))).not.toContain(MAIL);
      // Whoever presses the button: the owner says yes to everything that asked, and to what that asked in turn.
      for (let round = 0; round < 3 && w.kernel.approvals.pending().length; round += 1) await w.approveAll();
      holds([app.id]);
    });
  }
});
