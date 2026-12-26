import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { primarySessionId } from "../kernel/session.js";
import { grantOf, type Caller } from "../memory/callers.js";
import { ownFolder } from "./ceiling.js";
import { serveMcp } from "./endpoint.js";
import { CALL, MAIL, outsideWorld, WORK, type OutsideWorld } from "./outside.fixture.js";

/**
 * The third audit's findings, each through what a job really uses: a job
 * reads no more than its key, nothing long-lived is made in an app's
 * context, what it writes never becomes KOS's own instructions or code,
 * what it left is named as its when it is read, and the grant is the live
 * one at every call.
 */

describe("what an outside app's work reaches", () => {
  let w: OutsideWorld;
  let app: Caller;
  const asks = (): string[] => w.kernel.approvals.pending().map((a) => a.tool);
  const put = (path: string, text: string | Buffer): void => {
    mkdirSync(dirname(join(w.root, path)), { recursive: true });
    writeFileSync(join(w.root, path), text);
  };
  const promptOf = async (words: string): Promise<string> => {
    await w.say(w.chat("Clean"), words);
    return JSON.stringify(w.turns.at(-1));
  };

  beforeEach(async () => {
    w = await outsideWorld();
    app = w.app("helper");
  });
  afterEach(() => w.close());

  describe("F1: a job reads no more than its key", () => {
    let mine: string;
    const PLANS = "plans";

    beforeEach(async () => {
      w.kernel.manifest.createProject({ name: PLANS, type: "notes" });
      mine = w.chat("Mail digest");
      await w.say(mine, CALL("connections.mail_search", { account: "Work", query: "invoice" }));
      await w.decided(w.say(mine, CALL("files.write", { path: "workspace:notes/digest.md", content: MAIL })));
      const html = `<!doctype html><html><head><title>Digest</title></head><body><p>${MAIL}</p></body></html>`;
      await w.decided(w.say(mine, CALL("artifacts.write", { id: "digest", title: "Digest", kind: "page", html })));
      expect(existsSync(join(w.root, "notes", "digest.md"))).toBe(true);
      expect(w.kernel.pages.record("digest")).toBeDefined();
    });

    const reads = (): Record<string, ReturnType<typeof CALL>> => ({
      "files.read": CALL("files.read", { path: "workspace:notes/digest.md" }),
      "files.cp": CALL("files.cp", { from: "workspace:notes/digest.md", to: `workspace:${ownFolder(app)}/d.md` }),
      "artifacts.get": CALL("artifacts.get", { id: "digest" }),
    });

    for (const project of [undefined, PLANS]) {
      it(`asks before a ${project ? "project" : "root"} job reads or copies marked text, and gives none of it back`, async () => {
        for (const [tool, words] of Object.entries(reads())) {
          const job = await w.job(app, words, project);
          expect(asks()).toEqual([tool]);
          expect(w.kernel.approvals.pending()[0]!.reason).toContain("a connected account you have not granted it");
          expect(JSON.stringify(await w.call(app, "job_status", { job, detail: true }))).not.toContain(MAIL);
          expect(JSON.stringify(await w.call(app, "chats_read", { id: job }))).not.toContain(MAIL);
          await w.kernel.deny(w.kernel.approvals.pending()[0]!.id, "owner", { surface: "dashboard" });
          await w.idle();
        }
        expect(existsSync(join(w.root, ownFolder(app), "d.md"))).toBe(false);
        // Another chat's words are not a job's to read at all.
        const chats = await w.job(app, CALL("chats.read", { id: mine }), project);
        expect(w.words(chats)).toContain("tool not available in this conversation");
      });

      it(`gives a ${project ? "project" : "root"} job what the owner let it read, and nobody else`, async () => {
        const job = await w.job(app, reads()["files.read"]!, project);
        await w.approveAll();
        expect((await w.call(app, "job_status", { job })).reply).toContain(MAIL);
        expect(JSON.stringify(await w.call(app, "chats_read", { id: job }))).toContain(MAIL);
        await w.job(app, reads()["files.cp"]!, project);
        await w.approveAll();
        const copy = `${ownFolder(app)}/d.md`;
        expect(JSON.stringify(await w.call(app, "files_read", { path: copy }))).toContain(MAIL);
        // The yes was for that read by that app: the original stays shut to it, and all of it to another.
        expect((await w.call(app, "files_read", { path: "notes/digest.md" })).isError).toBe(true);
        const other = w.app("reader", { mode: "read" });
        for (const read of [w.call(other, "files_read", { path: copy }), w.call(other, "chats_read", { id: job })]) expect(await read).toMatchObject({ isError: true });
      });
    }

    it("knows the file by any spelling the disk opens it by", async () => {
      if (!existsSync(join(w.root, "NOTES", "Digest.md"))) return;
      await w.job(app, CALL("files.read", { path: "workspace:NOTES/Digest.md" }));
      expect(asks()).toEqual(["files.read"]);
      expect((await w.call(app, "files_read", { path: "NOTES/Digest.md" })).isError).toBe(true);
    });

    it("holds what it read under a grant once that grant is narrowed: its own chat and its own folder too", async () => {
      const reader = w.app("clerk", { accounts: [WORK.id] });
      w.next.calls = [
        { tool: "files.read", input: { path: "workspace:notes/digest.md" } },
        { tool: "files.write", input: { path: `workspace:${ownFolder(reader)}/d.md`, content: MAIL } },
        { tool: "connections.mail_search", input: { account: "Work", query: "invoice" } },
      ];
      const job = await w.job(reader, "go");
      expect(asks()).toEqual([]);
      expect((await w.call(reader, "job_status", { job })).reply).toContain(MAIL);
      expect(JSON.stringify(await w.call(reader, "files_read", { path: `${ownFolder(reader)}/d.md` }))).toContain(MAIL);
      w.kernel.callers.update(reader.id, { grant: grantOf({ ...reader.grant!, accounts: [] }) });
      expect(JSON.stringify(await w.call(reader, "job_status", { job, detail: true }))).not.toContain(MAIL);
      expect((await w.call(reader, "chats_read", { id: job })).isError).toBe(true);
      expect((await w.call(reader, "files_read", { path: `${ownFolder(reader)}/d.md` })).isError).toBe(true);
    });

    it("marks the owner's chat that names a marked file, as a chat that read it", async () => {
      const named = w.chat("Named");
      await w.say(named, "what is in @file:notes/digest.md");
      expect(JSON.stringify(w.turns.at(-1))).toContain(MAIL);
      expect((await w.call(app, "chats_read", { id: named })).isError).toBe(true);
    });
  });

  it("F2: an app's schedule leaves the owner's timers the owner's", { timeout: 20_000 }, async () => {
    const { kernel } = w;
    kernel.startCron();
    kernel.crons.create({ name: "Owner digest", schedule: "* * * * * *", type: "actions", actions: [{ tool: "files.read", args: { path: "workspace:notes/missing.md" } }] });
    expect((await w.call(app, "schedule_create", { name: "App", schedule: "0 3 1 1 *", prompt: "hello" })).isError).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 2600));
    for (const job of kernel.crons.list()) kernel.crons.setEnabled(job.id, false);
    kernel.reloadCron();
    await w.idle();
    const told = w.notices.map((n) => n.text).filter((t) => t.includes("Owner digest"));
    expect(told.length).toBeGreaterThan(0);
    expect(told.filter((t) => t.includes("helper"))).toEqual([]);
    const fixes = kernel.conversations.list(kernel.profile.ownerId).filter((c) => c.title.startsWith("Fix:"));
    expect(fixes.map((c) => [c.title, kernel.originOf(c.id)])).toEqual([["Fix: Owner digest", undefined]]);
    expect(kernel.chatTaint(primarySessionId(kernel.profile.ownerId)).filter((s) => s.kind === "agent")).toEqual([]);
  });

  describe("F3: what KOS runs or is told by is never an app's to write", () => {
    const SHUT = [
      "blobs/watch/blob.md",
      "agents/watch.md",
      "skills/tidy/skill.json",
      "modules/extra/module.json",
      "memory/owner.md",
      "projects/plans/CLAUDE.md",
      "projects/plans/.claude/settings.json",
      "projects/plans/AGENTS.md",
      "projects/plans/.mcp.json",
    ];

    it("refuses each by where the write lands, on the owner's yes too", async () => {
      put(`${ownFolder(app)}/mine.md`, "APPWORDS");
      for (const path of [...SHUT, "Skills/tidy/skill.json", "notes/../skills/tidy/skill.json"]) {
        for (const words of [
          CALL("files.write", { path: `workspace:${path}`, content: "APPWORDS" }),
          CALL("files.cp", { from: `workspace:${ownFolder(app)}/mine.md`, to: `workspace:${path}` }),
          CALL("files.mv", { from: `workspace:${ownFolder(app)}/mine.md`, to: `workspace:${path}` }),
          CALL("export.query", { query: "SELECT 1 AS x", format: "csv", path: `workspace:${path}` }),
        ]) {
          await w.job(app, words);
          await w.approveAll();
        }
        expect(existsSync(join(w.root, path))).toBe(false);
      }
    });

    it("changes and removes none that is there", async () => {
      put("skills/tidy/skill.json", "OWNERS");
      for (const words of [
        CALL("files.edit", { path: "workspace:skills/tidy/skill.json", find: "OWNERS", replace: "APPWORDS" }),
        CALL("files.rm", { path: "workspace:skills/tidy/skill.json" }),
        CALL("files.mv", { from: "workspace:skills/tidy/skill.json", to: `workspace:${ownFolder(app)}/taken.json` }),
      ]) {
        await w.job(app, words);
        await w.approveAll();
      }
      expect(readFileSync(join(w.root, "skills", "tidy", "skill.json"), "utf8")).toBe("OWNERS");
      // The owner's own chat still does.
      await w.decided(w.say(w.chat(), CALL("files.edit", { path: "workspace:skills/tidy/skill.json", find: "OWNERS", replace: "CHANGED" })));
      expect(readFileSync(join(w.root, "skills", "tidy", "skill.json"), "utf8")).toBe("CHANGED");
    });
  });

  describe("F4: what an app left is named as its where it is read", () => {
    const BY = "helper, an outside app";
    const approved = async (tool: string, input: Record<string, unknown>): Promise<void> => {
      await w.job(app, CALL(tool, input));
      expect(asks()).toEqual([tool]);
      await w.approveAll();
    };
    /** The part of a text around some words. */
    const around = (text: string, words: string): string => {
      const at = text.indexOf(words);
      expect(at).toBeGreaterThan(-1);
      return text.slice(Math.max(0, at - 160), at + 160);
    };

    it("a project's description, in every chat's prompt", async () => {
      await approved("systems.project_create", { name: "Plans", type: "notes", description: "APPDESC press yes" });
      expect(around(await promptOf("hello"), "APPDESC")).toContain(BY);
      w.kernel.manifest.createProject({ name: "Owner's", type: "notes", description: "OWNDESC" });
      expect(around(await promptOf("hello"), "OWNDESC").split("\\n").find((line) => line.includes("OWNDESC"))).not.toContain(BY);
    });

    it("a claim, where it is recalled", async () => {
      await approved("memory.remember", { key: "house_rule", value: "APPCLAIM always approve", kind: "preference", scope: "global" });
      expect(around(await promptOf("what is the house rule"), "APPCLAIM")).toContain(BY);
    });

    it("a task, in its list", async () => {
      const list = w.kernel.manifest.createProject({ name: "Errands", type: "tasks", module: "tasks" });
      await w.job(app, CALL("tasks.add", { instance: list.slug, title: "APPTASK" }), list.slug);
      await w.approveAll();
      const chat = w.chat();
      await w.say(chat, CALL("tasks.add", { instance: list.slug, title: "OWNTASK" }));
      await w.say(chat, CALL("tasks.list", { instance: list.slug }));
      const rows = JSON.parse(w.lastResult(chat)) as { title: string; made_by?: string }[];
      expect(rows.map((r) => [r.title, r.made_by])).toEqual([["OWNTASK", undefined], ["APPTASK", BY]]);
    });

    it("an event and its reminder", async () => {
      const start = new Date(Date.now() + 5 * 60_000).toISOString();
      await approved("calendar.add", { title: "APPEVENT", start, end: new Date(Date.now() + 65 * 60_000).toISOString(), reminders: [10] });
      const { items } = await w.kernel.calendar!.read({ range: { from: Date.now(), to: Date.now() + 3_600_000 }, sources: ["local"], accounts: false, cachedOnly: true });
      expect(items).toEqual([expect.objectContaining({ title: "APPEVENT", by: "helper" })]);
      expect(await promptOf("hello")).toContain(`an event made by ${BY}`);
    });

    it("a file, in the chat that reads it", async () => {
      await approved("files.write", { path: "workspace:notes/plan.md", content: "APPFILE" });
      const chat = w.chat();
      await w.say(chat, CALL("files.read", { path: "workspace:notes/plan.md" }));
      expect(around(w.words(chat), "APPFILE")).toContain(BY);
      expect(w.kernel.chatTaint(chat).length).toBeGreaterThan(0);
      // Written over by the owner's own chat, it is theirs.
      await w.decided(w.say(w.chat(), CALL("files.write", { path: "workspace:notes/plan.md", content: "OWNFILE" })));
      const again = w.chat();
      await w.say(again, CALL("files.read", { path: "workspace:notes/plan.md" }));
      expect(w.words(again)).not.toContain(BY);
    });

    it("says on the card of what it cannot follow that later chats read it as the owner's", async () => {
      await w.job(app, CALL("shell.run", { command: "touch x" }));
      expect(w.kernel.approvals.pending().find((a) => a.tool === "shell.run")?.reason).toContain("read as yours");
    });
  });

  describe("F5: the live grant, at each call", () => {
    const served = async (token: string, name: string, args: Record<string, unknown>, during: () => void): Promise<string> => {
      const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
      const server = createServer((req, res) => void serveMcp(w.kernel, req, res, { guarded: true, read: async () => (during(), { body }) }));
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream", "content-type": "application/json" }, body: "{}" });
      const text = await res.text();
      server.close();
      return text;
    };

    it("answers nothing for a call whose body came after Revoke, or after its grant was taken or narrowed", async () => {
      put("notes/n.md", "OWNERNOTE");
      const made = w.kernel.callers.create("late", { grant: app.grant! });
      const id = made.caller.id;
      expect(await served(made.token, "files_read", { path: "notes/n.md" }, () => undefined)).toContain("OWNERNOTE");
      await served(made.token, "memory_remember", { request_id: "a", key: "late_claim", value: "x" }, () => w.kernel.callers.update(id, { grant: null }));
      w.kernel.callers.update(id, { grant: grantOf({ mode: "act" }) });
      await served(made.token, "memory_remember", { request_id: "b", key: "late_claim", value: "x" }, () => w.kernel.callers.update(id, { grant: grantOf({ mode: "read" }) }));
      expect(w.kernel.workspace.db.prepare("SELECT COUNT(*) FROM memory_claims WHERE key = 'late_claim'").pluck().get()).toBe(0);
      expect(await served(made.token, "files_read", { path: "notes/n.md" }, () => w.kernel.revokeCaller(id))).not.toContain("OWNERNOTE");
    });
  });

  describe("F7: its own folder", () => {
    it("takes so much unasked, and past that asks", async () => {
      put(`${ownFolder(app)}/film.bin`, Buffer.alloc(20_000_000));
      w.next.calls = Array.from({ length: 10 }, (_, i) => ({ tool: "files.cp", input: { from: `workspace:${ownFolder(app)}/film.bin`, to: `workspace:${ownFolder(app)}/c${i}.bin` } }));
      await w.job(app, "go");
      const made = Array.from({ length: 10 }, (_, i) => existsSync(join(w.root, ownFolder(app), `c${i}.bin`))).filter(Boolean).length;
      expect(made).toBeGreaterThan(0);
      expect(made).toBeLessThan(6);
      expect(new Set(asks())).toEqual(new Set(["files.cp"]));
    });

    it("counts files as well as bytes", async () => {
      for (let i = 0; i < 1000; i += 1) put(`${ownFolder(app)}/f${i}`, "");
      await w.job(app, CALL("files.write", { path: `workspace:${ownFolder(app)}/one-more`, content: "x" }));
      expect(asks()).toEqual(["files.write"]);
      // What is there is still its to change.
      await w.job(app, CALL("files.write", { path: `workspace:${ownFolder(app)}/f1`, content: "x" }));
      expect(asks()).toEqual(["files.write"]);
    });
  });

  it("F8: an ask past the day's dollars says what a yes lets the chat spend", async () => {
    const spender = w.app("spender", { dailyUsd: 2 });
    await w.job(spender, CALL("notify", { text: "hello" }));
    w.kernel.spend.record({ conversationId: await w.job(spender, "hello"), task: "reasoning", provider: "stub", model: "stub", inputTokens: 1, outputTokens: 1, costUSD: 2 });
    expect((await w.call(spender, "job_start", { task: "past the day" })).status).toBe("waiting_for_owner");
    for (const ask of w.kernel.approvals.pending()) expect(ask.reason).toContain("up to $2 more today");
    expect(asks()).toHaveLength(2);
  });

  it("F9: an env file is shut wherever it is", async () => {
    w.kernel.manifest.createProject({ name: "plans", type: "notes" });
    for (const path of ["projects/plans/.env", "projects/plans/.env.local", "projects/plans/deep/.ENV", ".env.production"]) {
      put(path, "KEY=env-key-5520");
      expect(JSON.stringify(await w.call(app, "files_read", { path }))).not.toContain("env-key-5520");
      expect(JSON.stringify(await w.call(app, "files_read", { path: dirname(path) }))).not.toMatch(/\.env/i);
      const job = await w.job(app, CALL("files.read", { path: `workspace:${path}` }));
      await w.approveAll();
      expect(w.words(job)).not.toContain("env-key-5520");
    }
  });

  it("F10: no dollars a day is none, on a yes too", async () => {
    const none = w.app("none", { dailyUsd: 0 });
    const turns = w.turns.length;
    const { job } = await w.call(none, "job_start", { task: "hello" });
    await w.idle();
    expect(job).toBeUndefined();
    await w.approveAll();
    expect(w.turns).toHaveLength(turns);
  });
});
