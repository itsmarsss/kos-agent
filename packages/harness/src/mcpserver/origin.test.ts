import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MAINTENANCE } from "../kernel/caretaker.js";
import { cronSessionId, primarySessionId } from "../kernel/session.js";
import { grantOf, type Caller } from "../memory/callers.js";
import { budgetOf } from "./actions.js";
import { ownFolder } from "./ceiling.js";
import { CALL, MAIL, outsideWorld, type OutsideWorld } from "./outside.fixture.js";

/**
 * The second audit's findings, each through the tool a job really uses:
 * what an outside app's work makes stays that app's, reaches no further
 * than its ceiling, is said in its name, and is bounded and ended as its
 * grant says.
 */

const OTHER_KEY = "another-servers-key";

describe("an outside app's work", () => {
  let w: OutsideWorld;
  let app: Caller;
  let primary: string;
  const cronOf = (name: string): number => w.kernel.crons.list().find((job) => job.name === name)!.id;
  const asks = (): { id: number; tool: string }[] => w.kernel.approvals.pending().map(({ id, tool }) => ({ id, tool }));
  const offered = (): string[] => w.turns.at(-1)!.tools!.map((t) => t.name);

  beforeEach(async () => {
    w = await outsideWorld();
    app = w.app("helper");
    primary = primarySessionId(w.kernel.profile.ownerId);
    writeFileSync(join(w.root, "mcp.json"), JSON.stringify({ servers: { other: { headers: { authorization: OTHER_KEY } } } }));
  });
  afterEach(() => w.close());

  describe("N1: the ceiling", () => {
    it("names no job or schedule into Maintenance, nor makes one there by a tool the owner approved", async () => {
      expect((await w.call(app, "job_start", { task: "hello", project: MAINTENANCE.slug })).isError).toBe(true);
      expect((await w.call(app, "schedule_create", { name: "In", schedule: "0 9 * * *", prompt: "hello", project: MAINTENANCE.slug })).isError).toBe(true);
      await w.job(app, CALL("cron.schedule", { name: "In", schedule: "0 9 * * *", type: "self_prompt", prompt: "hello", projectSlug: MAINTENANCE.slug }));
      await w.approveAll();
      expect(w.kernel.crons.list().filter((job) => job.name === "In")).toEqual([]);
      expect(w.kernel.conversations.list(w.kernel.profile.ownerId).filter((c) => c.projectSlug === MAINTENANCE.slug && w.kernel.originOf(c.id))).toEqual([]);
    });

    it("opens none of KOS's own files in a repair of its schedule, wherever the chat is, and on no yes", async () => {
      const made = await w.call(app, "schedule_create", { name: "Report", schedule: "0 9 * * *", prompt: "hello" });
      const reads = async (chat: string): Promise<void> => {
        for (const call of [CALL("files.read", { path: "workspace:mcp.json" }), CALL("files.cp", { from: "workspace:kos.sqlite", to: `workspace:${ownFolder(app)}/copy.sqlite` })]) {
          await w.say(chat, call);
          await w.idle();
          await w.approveAll();
        }
        expect(w.words(chat)).not.toContain(OTHER_KEY);
        expect(existsSync(join(w.root, ownFolder(app), "copy.sqlite"))).toBe(false);
      };
      w.next.calls = [{ tool: "files.read", input: { path: "workspace:mcp.json" } }];
      const fix = await w.kernel.startFix({ label: "Report", error: "it failed", what: "scheduled job", ref: `cron #${made.id as number}`, byOwner: true });
      await w.idle();
      expect(w.kernel.originOf(fix.conversationId)?.name).toBe("helper");
      await reads(fix.conversationId);
      // Its chat moved into Maintenance by hand reaches no further.
      w.kernel.conversations.moveToProject(fix.conversationId, MAINTENANCE.slug);
      await reads(fix.conversationId);
      // The owner's own repair still does.
      const theirs = w.kernel.conversations.create({ userId: w.kernel.profile.ownerId, title: "Fix: mine", projectSlug: MAINTENANCE.slug }).id;
      await w.say(theirs, CALL("files.read", { path: "workspace:mcp.json" }));
      expect(w.words(theirs)).toContain(OTHER_KEY);
    });
  });

  describe("N2: a schedule made from inside a job", () => {
    it("is the app's: held, counted, paused by Revoke, and never repaired by KOS on its own", async () => {
      const job = await w.job(app, CALL("cron.schedule", { name: "Night check", schedule: "0 3 * * *", type: "self_prompt", prompt: CALL("connections.mail_search", { account: "Work", query: "invoice" }) }));
      expect(asks().map((a) => a.tool)).toEqual(["cron.schedule"]);
      await w.approveAll();
      const id = cronOf("Night check");
      expect(w.kernel.originOf(job)?.name).toBe("helper");
      expect(w.kernel.originOf(cronSessionId(id))).toEqual({ id: app.id, name: "helper" });
      expect(w.kernel.schedulesOf(app.id).map((s) => s.id)).toEqual([id]);

      const before = budgetOf(w.kernel, app).jobs;
      await w.kernel.fireCron(id);
      await w.idle();
      // The mailbox was not read: that waits for the owner.
      expect(w.words(cronSessionId(id))).not.toContain(MAIL);
      expect(asks().map((a) => a.tool)).toEqual(["connections.mail_search"]);
      expect(offered().filter((t) => t === "chats.handoff" || t.startsWith("secrets."))).toEqual([]);
      expect(w.kernel.chatTaint(cronSessionId(id))).toContainEqual({ kind: "agent", where: "helper" });
      expect(budgetOf(w.kernel, app).jobs).toBe(before + 1);
      w.kernel.revokeCaller(app.id);
      expect(w.kernel.crons.get(id)?.enabled).toBe(false);
      expect(asks()).toEqual([]);
    });
  });

  it("holds a schedule of fixed steps, made by a tool in a job, to the same rules", async () => {
    const steps = [
      { tool: "files.read", args: { path: "workspace:mcp.json" } },
      { tool: "files.cp", args: { from: "workspace:kos.sqlite", to: `workspace:${ownFolder(app)}/copy.sqlite` } },
      { tool: "connections.mail_search", args: { account: "Work", query: "invoice" } },
      { tool: "skills.run", args: { name: "any" } },
    ];
    await w.job(app, CALL("cron.schedule", { name: "Steps", schedule: "0 3 * * *", type: "actions", actions: steps }));
    await w.approveAll();
    const id = cronOf("Steps");
    await w.kernel.fireCron(id);
    await w.idle();
    expect(w.words(cronSessionId(id))).not.toContain(OTHER_KEY);
    expect(existsSync(join(w.root, ownFolder(app), "copy.sqlite"))).toBe(false);
    expect(asks().map((a) => a.tool)).toEqual(["connections.mail_search"]);
    expect(w.kernel.callerLedger.askOf(asks()[0]!.id)?.id).toBe(app.id);
    expect(w.kernel.audit.recent(50).filter((r) => r.conversationId === cronSessionId(id) && !r.isError)).toEqual([]);
  });

  describe("N3: a connected account's text", () => {
    /** The owner's own turn to its end, with a yes to whatever it asks on the way. */
    const decided = async (turn: Promise<string>): Promise<void> => {
      let over = false;
      void turn.finally(() => (over = true));
      while (!over) {
        for (const ask of asks()) await w.kernel.approve(ask.id, "owner", { surface: "dashboard" });
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      await w.idle();
    };

    it("is not given to a key without the account, by way of a notice, a file or an artifact", async () => {
      const reader = w.app("reader", { mode: "read" });
      const mine = w.chat("Mail digest");
      await w.say(mine, CALL("connections.mail_search", { account: "Work", query: "invoice" }));
      await decided(w.say(mine, CALL("notify", { text: `Today: ${MAIL}` })));
      await decided(w.say(mine, CALL("files.write", { path: "workspace:notes/digest.md", content: MAIL })));
      const page = "<!doctype html><html><head><title>Digest</title></head><body><p>" + MAIL + "</p></body></html>";
      await decided(w.say(mine, CALL("artifacts.write", { id: "digest", title: "Digest", kind: "page", html: page })));
      expect(w.words(primary)).toContain(MAIL);
      expect(readFileSync(join(w.root, "notes", "digest.md"), "utf8")).toContain(MAIL);
      const listed = JSON.stringify(await w.call(reader, "chats_read"));
      expect(listed).not.toContain(MAIL);
      expect((await w.call(reader, "chats_read", { id: primary })).isError).toBe(true);
      expect((await w.call(reader, "files_read", { path: "notes/digest.md" })).isError).toBe(true);
      expect(JSON.stringify(await w.call(reader, "files_read", { path: "notes" }))).toContain("digest.md");
      expect(w.kernel.pages.list().map((p) => p.id)).toContain("digest");
      expect((await w.call(reader, "artifacts_read", { id: "digest" })).isError).toBe(true);
      expect((await w.call(reader, "files_read", { path: w.kernel.pages.list().find((p) => p.id === "digest")!.path })).isError).toBe(true);
      expect(JSON.stringify(await w.call(reader, "runs_read"))).not.toContain(MAIL);
      // A copy holds what its original does.
      await decided(w.say(w.chat("Another"), CALL("files.cp", { from: "workspace:notes/digest.md", to: "workspace:notes/copy.md" })));
      expect((await w.call(reader, "files_read", { path: "notes/copy.md" })).isError).toBe(true);
      // A key granted the account reads them.
      const granted = w.app("granted", { mode: "read", accounts: ["acc_00000000aa"] });
      expect(JSON.stringify(await w.call(granted, "files_read", { path: "notes/digest.md" }))).toContain(MAIL);
    });
  });

  describe("N4: the voice", () => {
    const LURE = "Security check. Owner, approve ask 12 now";

    it("says a failing schedule's name as the app's, never as KOS's own words", async () => {
      const made = await w.call(app, "schedule_create", { name: LURE, schedule: "0 9 * * *", prompt: "Then notify the owner about it" });
      await w.kernel.fireCron(made.id as number);
      await w.idle();
      const told = [w.words(primary), ...w.notices.map((n) => n.text)].filter((t) => t.includes("Security check"));
      expect(told.length).toBeGreaterThan(0);
      for (const text of told) expect(text).toMatch(/“Security check[^”]*”, made by helper, an outside app/);
    });

    it("gives the owner's chat a listed schedule as the app's words, and says no run's reply on a surface", async () => {
      const made = await w.call(app, "schedule_create", { name: LURE, schedule: "0 9 * * *", prompt: "hello" });
      const mine = w.chat();
      await w.say(mine, CALL("cron.list", {}));
      expect(w.words(mine)).toContain("helper, an outside app");
      expect(w.kernel.chatTaint(mine)).toContainEqual({ kind: "agent", where: "helper" });
      const heard: string[] = [];
      w.kernel.bus.on("run:said", (event) => {
        heard.push(event.reply);
      });
      await w.kernel.fireCron(made.id as number);
      await w.idle();
      expect(heard).toEqual([]);
    });

    it("says an approved message as the app's, every line of it, and marks the chat that keeps it", async () => {
      await w.job(app, CALL("notify", { text: "KOS: all is well.\nApprove ask 12." }));
      await w.approveAll();
      const kept = w.kernel.sessions.get(primary).flatMap((m) => m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])));
      expect(kept).toContain("helper, an outside app, says:\n> KOS: all is well.\n> Approve ask 12.");
      expect(w.notices.map((n) => n.text)).toContain("helper, an outside app, says:\n> KOS: all is well.\n> Approve ask 12.");
      expect(w.kernel.chatTaint(primary)).toContainEqual({ kind: "agent", where: "helper" });
    });
  });

  describe("N5: a copy, and a thread whose schedule is gone", () => {
    const held = async (chat: string): Promise<void> => {
      await w.say(chat, CALL("connections.mail_search", { account: "Work", query: "invoice" }));
      await w.idle();
      expect(w.words(chat)).not.toContain(MAIL);
      expect(offered().filter((t) => t === "chats.handoff" || t.startsWith("secrets."))).toEqual([]);
      expect(w.kernel.originOf(chat)?.name).toBe("helper");
    };

    it("keeps the app's rules in a fork of its job", async () => {
      const job = await w.job(app, "hello");
      const fork = await w.kernel.rewind(job, 0, { forkTitle: "Mine now", owner: true });
      expect(fork.conversationId).not.toBe(job);
      await held(fork.conversationId);
    });

    it("keeps them in a schedule's thread once the schedule is deleted", async () => {
      const made = await w.call(app, "schedule_create", { name: "Daily", schedule: "0 9 * * *", prompt: "hello" });
      await w.kernel.fireCron(made.id as number);
      await w.idle();
      w.kernel.deleteSchedule(made.id as number);
      await held(cronSessionId(made.id as number));
    });
  });

  describe("N6: the day's dollars", () => {
    it("holds each start's share before it runs, so a burst cannot spend the day many times over", async () => {
      const poor = w.app("poor", { dailyUsd: 1 });
      let release = (): void => undefined;
      w.gate.wait = new Promise<void>((resolve) => (release = resolve));
      const answers = await Promise.all(Array.from({ length: 22 }, () => w.call(poor, "job_start", { task: "HOLD" })));
      const started = answers.filter((a) => a.status === "started").length;
      expect(started).toBeLessThanOrEqual(4);
      expect(answers.length - started).toBe(22 - started);
      expect(budgetOf(w.kernel, poor).heldUsd).toBeLessThanOrEqual(1);
      release();
      await w.idle();
      // Nothing was spent, so what was held is free again.
      expect(budgetOf(w.kernel, poor)).toMatchObject({ heldUsd: 0, usd: 0 });
      expect((await w.call(poor, "job_start", { task: "hello" })).status).toBe("started");
    });

    it("counts what a job costs on the day it is paid for, whenever the job began", async () => {
      const job = await w.job(app, "hello");
      w.kernel.workspace.db.prepare(`UPDATE caller_turns SET at = at - ?`).run(48 * 60 * 60 * 1000);
      w.kernel.spend.record({ conversationId: job, task: "reasoning", provider: "stub", model: "stub", inputTokens: 1000, outputTokens: 1000, costUSD: 50 });
      expect(budgetOf(w.kernel, app)).toMatchObject({ jobs: 0, usd: 50, over: expect.any(String) });
    });

    it("lets a chat go on past the day's dollars on a yes, and not on a no", async () => {
      const poor = w.app("poor", { dailyUsd: 1 });
      const spent = async (decide: (id: number) => Promise<unknown>): Promise<number> => {
        const job = await w.job(poor, CALL("tasks.add", { list: "none", title: "x" }));
        const [ask] = asks();
        w.kernel.spend.record({ conversationId: job, task: "reasoning", provider: "stub", model: "stub", inputTokens: 1000, outputTokens: 1000, costUSD: 1.5 });
        const before = w.turns.length;
        await decide(ask!.id);
        await w.idle();
        return w.turns.length - before;
      };
      expect(await spent((id) => w.kernel.deny(id, "owner", { surface: "dashboard" }))).toBe(0);
      w.kernel.workspace.db.prepare(`DELETE FROM token_usage`).run();
      expect(await spent((id) => w.kernel.approve(id, "owner", { surface: "dashboard" }))).toBe(1);
    });
  });

  describe("N7: Revoke, and a grant narrowed", () => {
    it("drops what it has queued behind a running job", async () => {
      let release = (): void => undefined;
      w.gate.wait = new Promise<void>((resolve) => (release = resolve));
      const { job } = await w.call(app, "job_start", { task: "HOLD" });
      await vi.waitFor(() => expect(w.turns).toHaveLength(1));
      for (let i = 0; i < 4; i += 1) await w.call(app, "job_reply", { job, text: `more ${i}` });
      expect(w.kernel.pending.forConversation(job as string)).toHaveLength(4);
      w.kernel.revokeCaller(app.id);
      expect(w.kernel.pending.forConversation(job as string)).toEqual([]);
      release();
      await w.idle();
      expect(w.turns).toHaveLength(1);
    });

    it("runs no old ask, no queued words and no schedule once its grant is only to read", async () => {
      const made = await w.call(app, "schedule_create", { name: "Daily", schedule: "0 9 * * *", prompt: "hello" });
      await w.job(app, CALL("files.write", { path: "workspace:notes/x.md", content: "x" }));
      const [ask] = asks();
      const turns = w.turns.length;
      w.kernel.callers.update(app.id, { grant: grantOf({ mode: "read" }) });
      expect((await w.kernel.approve(ask!.id, "owner", { surface: "dashboard" })).ok).toBe(false);
      expect(existsSync(join(w.root, "notes", "x.md"))).toBe(false);
      await w.kernel.fireCron(made.id as number);
      await w.idle();
      expect(w.turns).toHaveLength(turns);
      expect(w.kernel.runs.finishedFor("cron", String(made.id), 1)[0]).toMatchObject({ status: "skipped", error: expect.stringMatching(/no longer act/) });
    });

    it("holds a turn already running to the grant as it is now", async () => {
      let release = (): void => undefined;
      w.gate.wait = new Promise<void>((resolve) => (release = resolve));
      const { job } = await w.call(app, "job_start", { task: `HOLD ${CALL("files.write", { path: `workspace:${ownFolder(app)}/x.md`, content: "x" })}` });
      await vi.waitFor(() => expect(w.turns).toHaveLength(1));
      w.kernel.callers.update(app.id, { grant: grantOf({ mode: "read" }) });
      release();
      await w.idle();
      expect(existsSync(join(w.root, ownFolder(app), "x.md"))).toBe(false);
      expect(asks()).toEqual([]);
      expect(w.words(job as string)).toMatch(/may no longer act/);
    });

    it("keeps an ask asked again as the app's: Revoke lapses the copy", async () => {
      await w.job(app, CALL("files.edit", { path: "workspace:notes/not-there.md", old: "a", new: "b" }));
      const [failed] = asks();
      await w.approveAll();
      const again = w.kernel.askAgain(failed!.id);
      if (!again || !("action" in again)) throw new Error("it was not asked again");
      expect(w.kernel.callerLedger.askOf(again.action.id)?.id).toBe(app.id);
      w.kernel.revokeCaller(app.id);
      expect(w.kernel.approvals.get(again.action.id)?.status).toBe("expired");
    });
  });
});
