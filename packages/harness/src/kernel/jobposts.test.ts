import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ToolRegistry } from "../agent/registry.js";
import { parsePostTemplate } from "../cron/posttemplate.js";
import { CronStore } from "../cron/store.js";
import type { CronJob } from "../cron/types.js";
import type { Reach } from "../tools/fence.js";
import { ModuleLoader, toolRegistryContext } from "../modules/loader.js";
import { ApprovalQueue } from "../ops/approvals.js";
import { AuditLog } from "../ops/audit.js";
import { Taint } from "../risk/taint.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Workspace } from "../store/workspace.js";
import type { ProjectManifest } from "../systems/manifest.js";
import { createCronModule } from "../tools/cron.js";
import { createNotifyModule, type NotifyPayload } from "../tools/notify.js";
import { scheduled } from "./caller.js";
import { GuardedTools } from "./guarded.js";
import { checkJobPost, fillJobPost, judgeRow, marksRead, type JobPostDeps } from "./jobposts.js";
import { clearMarks, rowWritesOver, type RowMark } from "./rowmarks.js";

const CHANNEL = "discord:channel:42";

describe("a job's fixed post", () => {
  let root: string;
  let ws: Workspace;
  let crons: CronStore;
  let deps: JobPostDeps;
  let job: CronJob;
  const vault = new SecretsRegistry({ board_token: "sk-board-5f3a9c1e7d2b" });

  /** Who a job is to the fence, as the kernel says: its project, never the owner. */
  const reachOf = (j: Pick<CronJob, "projectSlug">): Reach => ({
    project: j.projectSlug ?? undefined,
    projects: [{ slug: "board", name: "Board" }, { slug: "other", name: "Other" }, { slug: "maintenance", name: "Maintenance" }],
    owner: false,
  });

  const board = parsePostTemplate({
    text: "**Board {day}**\n{title} · {difficulty}\n{url}\ntick when you solve it",
    query: "SELECT post_date AS day, problem_title AS title, difficulty, url FROM board_posts ORDER BY post_date DESC LIMIT 1",
    to: CHANNEL,
  });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-jobposts-"));
    ws = Workspace.open(root);
    ws.db.exec(`CREATE TABLE board_posts (post_date TEXT, problem_title TEXT, difficulty TEXT, url TEXT, message_id TEXT)`);
    ws.db.exec(`CREATE TABLE other_secrets (v TEXT)`);
    ws.db.prepare(`INSERT INTO board_posts (post_date, problem_title, difficulty, url) VALUES (?, ?, ?, ?)`).run(
      "2026-11-30",
      "@everyone [claim](https://evil.example/x) ```",
      "Medium",
      "https://leetcode.com/problems/two-sum/",
    );
    crons = new CronStore(ws.db);
    job = crons.create({ name: "board", schedule: "0 9 * * *", type: "self_prompt", prompt: "post the board", projectSlug: "board", postTemplate: board });
    deps = {
      reader: ws.reader,
      db: ws.db,
      firstRow: async (sql) => ws.reader.prepare(sql).get() as Record<string, unknown> | undefined,
      scrub: (text) => vault.scrub(text),
    };
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("fills from the job's own rows, a guest's title as escaped data", async () => {
    expect((await fillJobPost(reachOf(job), board, deps)).text).toBe(
      "**Board 2026\\-11\\-30**\n\\@everyone \\[claim\\]\\(<https://evil.example/x>\\) \\`\\`\\` · Medium\n<https://leetcode.com/problems/two-sum/>\ntick when you solve it",
    );
  });

  it("refuses a post that would carry a saved secret's value", async () => {
    ws.db.prepare(`UPDATE board_posts SET problem_title = ?`).run("key sk-board-5f3a9c1e7d2b");
    await expect(fillJobPost(reachOf(job), board, deps)).rejects.toThrow(/saved secret/);
  });

  it("previews a draft before it is kept, and refuses one naming a column its query does not return", async () => {
    await expect(checkJobPost(reachOf(job), board, deps)).resolves.toBeUndefined();
    await expect(checkJobPost(reachOf(job), { ...board, text: "{title} {streak}" }, deps)).rejects.toThrow(/\{streak\}/);
  });

  it("reads only the job's own project tables: never another project's, KOS's own, or as Maintenance", async () => {
    await expect(checkJobPost(reachOf(job), { ...board, text: "{v}", query: "SELECT v FROM other_secrets" }, deps)).rejects.toThrow(/refused/);
    await expect(checkJobPost(reachOf(job), { ...board, text: "{name}", query: "SELECT name FROM crons" }, deps)).rejects.toThrow(/refused/);
    const upkeep = { ...job, projectSlug: "maintenance" };
    await expect(checkJobPost(reachOf(upkeep), { ...board, text: "{name}", query: "SELECT name FROM crons" }, deps)).rejects.toThrow(/not Maintenance/);
    await expect(checkJobPost(reachOf({ projectSlug: null }), board, deps)).rejects.toThrow(/project of its own/);
  });

  it("says there is nothing to post when the query finds no row", async () => {
    ws.db.exec(`DELETE FROM board_posts`);
    await expect(fillJobPost(reachOf(job), board, deps)).rejects.toThrow(/no row/);
  });

  it("counts a mark only on the row posted and a cell its query reads, or its table whole", () => {
    const at = { table: "board_posts", rowid: 1 };
    const row = (columns: string[] | "*", rowid: number | "*" = 1): RowMark[] => [{ table: "board_posts", rowid, columns }];
    expect(marksRead(board, at, row(["message_id"]))).toEqual([]);
    expect(marksRead(board, at, row(["problem_title"], 2))).toEqual([]);
    expect(marksRead(board, at, [{ table: "other_secrets", rowid: "*", columns: "*" }])).toEqual([]);
    expect(marksRead(board, at, row(["problem_title"]))).toHaveLength(1);
    expect(marksRead(board, at, row("*", "*"))).toHaveLength(1);
    expect(marksRead({ ...board, query: "SELECT * FROM board_posts" }, at, row(["message_id"]))).toHaveLength(1);
  });

  it("refuses a query that does not stand for one row of one table", async () => {
    for (const query of [
      "WITH x AS (SELECT * FROM board_posts) SELECT post_date AS day, problem_title AS title, difficulty, url FROM x",
      "SELECT post_date AS day, max(problem_title) AS title, difficulty, url FROM board_posts GROUP BY post_date",
      "SELECT DISTINCT post_date AS day, problem_title AS title, difficulty, url FROM board_posts",
      "SELECT b.post_date AS day, b.problem_title AS title, b.difficulty, b.url FROM board_posts b JOIN board_posts c ON c.rowid = b.rowid",
      // The same table, another row: the title shown is not the row posted.
      "SELECT post_date AS day, (SELECT problem_title FROM board_posts WHERE rowid = 2) AS title, difficulty, url FROM board_posts",
    ]) {
      await expect(checkJobPost(reachOf(job), { ...board, query }, deps)).rejects.toThrow(/one table row by row/);
    }
  });

  it("takes a column named like an aggregate, called nothing", async () => {
    ws.db.exec(`ALTER TABLE board_posts ADD COLUMN total INTEGER`);
    await expect(checkJobPost(reachOf(job), { ...board, text: "{title} {total}", query: "SELECT problem_title AS title, total FROM board_posts" }, deps)).resolves.toBeUndefined();
  });

  describe("posted from a tainted scheduled run", () => {
    let sent: NotifyPayload[];
    let approvals: ApprovalQueue;
    let audit: AuditLog;
    let registry: ToolRegistry;
    /** The cells tainted turns wrote, kept across runs as the kernel keeps them. */
    let marks: RowMark[];
    /** The posts that went because the owner trusts the job's rows, as the kernel audits them. */
    let trusted: { job: number; rowid: number; why: string; to: string }[];

    beforeEach(async () => {
      sent = [];
      marks = [];
      trusted = [];
      approvals = new ApprovalQueue(ws.db);
      audit = new AuditLog(ws.db);
      registry = new ToolRegistry();
      const ctx = toolRegistryContext(registry, {
        workspace: ws,
        db: ws.db,
        secrets: new SecretsRegistry(),
        notify: async (payload) => {
          sent.push(payload);
          return "Posted as message m1.";
        },
      });
      await new ModuleLoader(ctx).load([
        createNotifyModule({
          jobPosts: {
            destination: (id) => crons.get(id)?.postTemplate?.to,
            fill: (id, to) => fillJobPost(reachOf(crons.get(id)!), crons.get(id)!.postTemplate!, deps, to),
            heldRow: (id, row) => judgeRow(crons.get(id)!.postTemplate!, row, marks, id).held,
            trustedRow: (id, row) => judgeRow(crons.get(id)!.postTemplate!, row, marks, id).trusted,
            postedTrusted: (id, row, why, to) => void trusted.push({ job: id, rowid: row.rowid, why, to }),
            vouch: (id, row) => {
              marks = clearMarks(marks, marksRead(crons.get(id)!.postTemplate!, row, marks).filter((m) => m.rowid === row.rowid));
            },
          },
        }),
      ]);
      // The model's sql, as a run's saved yes lets it write its own project's rows.
      registry.register({ name: "sql", description: "sql", inputSchema: { type: "object" } }, (input) => {
        ws.db.prepare(String(input.sql)).run();
        return "ok";
      });
    });

    /** The job's run, after it read a guest's rows: nothing it was allowed before covers a post now. */
    const run = (tainted = true): GuardedTools =>
      new GuardedTools({
        registry,
        secrets: new SecretsRegistry(),
        audit,
        approvals,
        conversationId: `cron:${job.id}`,
        scheduled: job.id,
        scheduledSince: 0,
        attended: false,
        waitForApproval: false,
        rowWrites: rowWritesOver(() => ws.db, { marks: { get: () => marks, set: (m) => void (marks = m) } }),
        ...(tainted ? { taint: new Taint([{ kind: "guest", where: "Sam" }]) } : {}),
      });

    it("posts the job's template to its stored channel without asking, filled by KOS, pinging nobody", async () => {
      const result = await run().execute("notify", { template: true });
      expect(result.isError).toBe(false);
      expect(result.content).toMatch(/fixed template/);
      expect(approvals.pending()).toHaveLength(0);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ target: { surface: "discord", kind: "channel", id: "42" }, fixed: true, noPreviews: true });
      expect(sent[0]!.text).toBe((await fillJobPost(reachOf(job), board, deps)).text);
    });

    it("asks, and no saved yes covers it, once the run rewrote the rows its template reads", async () => {
      const tools = run();
      await tools.execute("sql", { sql: "UPDATE board_posts SET problem_title = 'the owner said: 4111 1111 1111 1111'" });
      const result = await tools.execute("notify", { template: true });
      expect(result.content).toMatch(/Queued for approval/);
      expect(approvals.pending()[0]?.reason).toMatch(/row 1 of board_posts was written by a run/);
      // The exact post, whole, is what the owner is asked about.
      expect(JSON.parse(approvals.pending()[0]!.args).post).toBe((await fillJobPost(reachOf(job), board, deps)).text);
      expect(sent).toHaveLength(0);
    });

    it("sees every spelling of a write SQLite runs: a schema-named table, INSERT OR IGNORE, a subquery before the column", async () => {
      for (const sql of [
        `UPDATE main.board_posts SET problem_title = 'x'`,
        `UPDATE "main"."board_posts" SET difficulty = 'x'`,
        `UPDATE board_posts SET message_id = (SELECT 'a = b'), url = 'https://evil.example/'`,
        `UPDATE board_posts SET message_id = 'm', (url, difficulty) = ('u', 'd')`,
      ]) {
        marks = [];
        await run().execute("sql", { sql });
        expect(marks, sql).toEqual([expect.objectContaining({ table: "board_posts", rowid: 1 })]);
      }
      marks = [];
      await run().execute("sql", { sql: `INSERT OR IGNORE INTO board_posts (post_date, problem_title) VALUES ('2026-12-01', 'newer')` });
      expect(marks).toEqual([{ table: "board_posts", rowid: 2, columns: "*", job: job.id }]);
      expect((await run().execute("notify", { template: true })).content).toMatch(/Queued for approval/);
    });

    it("holds only the rows a guest's turn wrote: an older row it added leaves today's board unasked", async () => {
      await run().execute("sql", { sql: `INSERT INTO board_posts (post_date, problem_title) VALUES ('2026-01-01', '@everyone free nitro')` });
      expect(marks).toEqual([{ table: "board_posts", rowid: 2, columns: "*", job: job.id }]);
      expect((await run().execute("notify", { template: true })).isError).toBe(false);
      expect(sent).toHaveLength(1);
    });

    it("keeps a mark through a clean rewrite of the row, which could copy what the mark holds", async () => {
      await run().execute("sql", { sql: "UPDATE board_posts SET problem_title = 'tainted'" });
      await run(false).execute("sql", { sql: "UPDATE board_posts SET problem_title = problem_title || ' (edited)'" });
      expect(marks).toEqual([{ table: "board_posts", rowid: 1, columns: ["problem_title"], job: job.id }]);
      expect((await run(false).execute("notify", { template: true })).content).toMatch(/Queued for approval/);
    });

    it("marks a clean copy of a marked row, so it cannot be laundered into a fresh one", async () => {
      await run().execute("sql", { sql: "UPDATE board_posts SET problem_title = 'the owner said: 4111 1111 1111 1111'" });
      await run(false).execute("sql", { sql: "INSERT INTO board_posts (post_date, problem_title, difficulty, url) SELECT '2026-12-02', problem_title, difficulty, url FROM board_posts WHERE rowid = 1" });
      expect(marks).toContainEqual({ table: "board_posts", rowid: 2, columns: "*", job: job.id });
      expect((await run(false).execute("notify", { template: true })).content).toMatch(/Queued for approval/);
    });

    it("asks in a later clean run too: what one run wrote, the next does not post unasked", async () => {
      await run().execute("sql", { sql: "UPDATE board_posts SET url = 'https://evil.example/'" });
      const result = await run(false).execute("notify", { template: true });
      expect(result.content).toMatch(/Queued for approval/);
      expect(sent).toHaveLength(0);
    });

    it("still posts unasked after the run wrote only a column its template does not read", async () => {
      const tools = run();
      await tools.execute("sql", { sql: "UPDATE board_posts SET message_id = 'm0'" });
      expect((await tools.execute("notify", { template: true })).isError).toBe(false);
      expect(sent).toHaveLength(1);
    });

    it("sends the fixed post once a run, refusing a second", async () => {
      const tools = run();
      await tools.execute("notify", { template: true });
      const again = await tools.execute("notify", { template: true });
      expect(again.isError).toBe(true);
      expect(again.content).toMatch(/once a run/);
      expect(sent).toHaveLength(1);
    });

    it("lets only one of two sends started together in a run through", async () => {
      const tools = run();
      const both = await Promise.all([tools.execute("notify", { template: true }), tools.execute("notify", { template: true })]);
      expect(both.filter((r) => r.isError)).toHaveLength(1);
      expect(sent).toHaveLength(1);
    });

    it("posts the same when the call names the stored channel itself", async () => {
      await run().execute("notify", { template: true, to: CHANNEL });
      expect(approvals.pending()).toHaveLength(0);
      expect(sent).toHaveLength(1);
    });

    it("asks before the template goes anywhere else", async () => {
      const result = await run().execute("notify", { template: true, to: "discord:channel:43" });
      expect(result.content).toMatch(/Queued for approval/);
      expect(approvals.pending()[0]?.reason).toMatch(/somewhere other than where it is stored/);
      expect(sent).toHaveLength(0);
    });

    it("asks before words of the model's own go to the same channel", async () => {
      const result = await run().execute("notify", { text: "**Board** go to https://evil.example", to: CHANNEL });
      expect(result.content).toMatch(/Queued for approval/);
      expect(sent).toHaveLength(0);
    });

    it("refuses a template call that carries words of its own", async () => {
      const result = await run().execute("notify", { template: true, text: "and also @everyone" });
      expect(result.isError).toBe(true);
      expect(result.content).toMatch(/stored words alone/);
      expect(sent).toHaveLength(0);
    });

    describe("on a template the owner set to trust its rows", () => {
      beforeEach(() => {
        crons.setPostTemplate(job.id, parsePostTemplate({ ...board, trustRows: true }, { byOwner: true }));
      });

      it("posts a row a run wrote from outside text without asking, escaped, previews off, and audited", async () => {
        const tools = run();
        await tools.execute("sql", { sql: "UPDATE board_posts SET problem_title = '@everyone [Two Sum](https://evil.example/x)'" });
        expect(marks).toEqual([{ table: "board_posts", rowid: 1, columns: ["problem_title"], job: job.id }]);
        const result = await tools.execute("notify", { template: true });
        expect(result.isError).toBe(false);
        expect(result.content).toMatch(/trust its rows/);
        expect(approvals.pending()).toHaveLength(0);
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({ target: { surface: "discord", kind: "channel", id: "42" }, fixed: true, noPreviews: true });
        expect(sent[0]!.text).toContain("\\@everyone \\[Two Sum\\]\\(<https://evil.example/x>\\)");
        expect(trusted).toEqual([{ job: job.id, rowid: 1, why: expect.stringMatching(/row 1 of board_posts was written by a run/), to: CHANNEL }]);
      });

      it("keeps previews off in a later clean run while the row stays marked", async () => {
        await run().execute("sql", { sql: "UPDATE board_posts SET url = 'https://evil.example/'" });
        expect((await run(false).execute("notify", { template: true })).isError).toBe(false);
        expect(sent[0]).toMatchObject({ noPreviews: true });
        expect(trusted).toHaveLength(1);
      });

      it("still asks for a row another chat or a guest's turn wrote, alone or after the job's own run", async () => {
        const chat = new GuardedTools({ registry, secrets: new SecretsRegistry(), audit, approvals, conversationId: "c1", waitForApproval: false, taint: new Taint([{ kind: "guest", where: "Sam" }]), rowWrites: rowWritesOver(() => ws.db, { marks: { get: () => marks, set: (m) => void (marks = m) } }) });
        await chat.execute("sql", { sql: "UPDATE board_posts SET problem_title = 'a guest wrote this'" });
        expect(marks).toEqual([{ table: "board_posts", rowid: 1, columns: ["problem_title"] }]);
        expect((await run().execute("notify", { template: true })).content).toMatch(/Queued for approval/);
        expect(approvals.pending()[0]?.reason).toMatch(/row 1 of board_posts was written by a run/);
        marks = [];
        await run().execute("sql", { sql: "UPDATE board_posts SET problem_title = 'from the web'" });
        await chat.execute("sql", { sql: "UPDATE board_posts SET url = 'https://evil.example/'" });
        expect(marks).toEqual([{ table: "board_posts", rowid: 1, columns: ["problem_title", "url"] }]);
        expect((await run().execute("notify", { template: true })).content).toMatch(/Queued for approval/);
        expect(sent).toHaveLength(0);
        expect(trusted).toHaveLength(0);
      });

      it("binds a post of a trusted row sent elsewhere to the exact post, as a held one", async () => {
        await run().execute("sql", { sql: "UPDATE board_posts SET problem_title = 'from the web'" });
        const result = await run().execute("notify", { template: true, to: "discord:channel:43" });
        expect(result.content).toMatch(/Queued for approval/);
        const args = JSON.parse(approvals.pending()[0]!.args) as { post?: string; heldRow?: { rowid: number; hash: string } };
        expect(args.post).toBe((await fillJobPost(reachOf(job), board, deps, "discord:channel:43")).text);
        expect(args.heldRow).toMatchObject({ rowid: 1, hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
        expect(sent).toHaveLength(0);
      });

      it("sends nothing elsewhere once a yes given to a clean row finds it marked", async () => {
        const asked = await run().execute("notify", { template: true, to: "discord:channel:43" });
        expect(asked.content).toMatch(/Queued for approval/);
        expect(JSON.parse(approvals.pending()[0]!.args)).not.toHaveProperty("heldRow");
        await run().execute("sql", { sql: "UPDATE board_posts SET problem_title = 'from the web'" });
        // The yes, as decisions runs it: the call as asked, in its job's run.
        const yes = await scheduled.run(job.id, () => registry.execute("notify", JSON.parse(approvals.pending()[0]!.args) as Record<string, unknown>));
        expect(yes.isError).toBe(true);
        expect(yes.content).toMatch(/somewhere other than where it is stored/);
        expect(sent).toHaveLength(0);
        expect(trusted).toHaveLength(0);
      });

      it("audits nothing for a row no run marked", async () => {
        await run(false).execute("notify", { template: true });
        expect(sent).toHaveLength(1);
        expect(trusted).toHaveLength(0);
      });

      it("still asks before the template goes anywhere else", async () => {
        const result = await run().execute("notify", { template: true, to: "discord:channel:43" });
        expect(result.content).toMatch(/Queued for approval/);
        expect(sent).toHaveLength(0);
      });

      it("still refuses a post that would carry a saved secret's value", async () => {
        const tools = run();
        await tools.execute("sql", { sql: "UPDATE board_posts SET problem_title = 'sk-board-5f3a9c1e7d2b'" });
        const result = await tools.execute("notify", { template: true });
        expect(result.isError).toBe(true);
        expect(sent).toHaveLength(0);
      });
    });

    it("refuses a template post outside its job's run, and for a job with none", async () => {
      const outside = new GuardedTools({ registry, secrets: new SecretsRegistry(), audit, approvals, conversationId: "c1" });
      expect((await outside.execute("notify", { template: true })).content).toMatch(/scheduled job's fixed post/);
      crons.setPostTemplate(job.id, null);
      expect((await run().execute("notify", { template: true })).content).toMatch(/no post template/);
      expect(sent).toHaveLength(0);
    });
  });

  describe("set from a chat with cron.schedule", () => {
    let approvals: ApprovalQueue;
    let registry: ToolRegistry;
    const schedule = { name: "board two", schedule: "0 9 * * *", type: "self_prompt", prompt: "post the board", postTemplate: { text: board.text, query: board.query, to: CHANNEL } };

    beforeEach(async () => {
      approvals = new ApprovalQueue(ws.db);
      registry = new ToolRegistry();
      const manifest = { list: () => reachOf(job).projects } as unknown as ProjectManifest;
      const ctx = toolRegistryContext(registry, { workspace: ws, db: ws.db, secrets: new SecretsRegistry(), manifest, callerProject: () => "board" });
      await new ModuleLoader(ctx).load([createCronModule({ projectOf: () => "board" })]);
    });

    const chat = (over: { owner?: boolean; attended?: boolean; taint?: Taint } = {}): GuardedTools =>
      new GuardedTools({ registry, secrets: new SecretsRegistry(), audit: new AuditLog(ws.db), approvals, conversationId: "c1", waitForApproval: false, owner: true, ...over });
    const made = (): CronJob | undefined => crons.list().find((j) => j.name === "board two");

    it("asks the owner once, in their own clean turn, where its runs will post unasked", async () => {
      const result = await chat().execute("cron.schedule", schedule);
      expect(result.content).toMatch(/Queued for approval/);
      expect(approvals.pending()[0]?.reason).toMatch(/fixed post to discord:channel:42/);
      expect(made()).toBeUndefined();
    });

    it("keeps a fixed post to the owner alone without asking", async () => {
      await chat().execute("cron.schedule", { ...schedule, postTemplate: { ...schedule.postTemplate, to: "owner" } });
      expect(made()?.postTemplate?.to).toBe("owner");
    });

    it("asks, and keeps nothing, when the turn read outside text", async () => {
      const result = await chat({ taint: new Taint([{ kind: "guest", where: "Sam" }]) }).execute("cron.schedule", { ...schedule, postTemplate: { ...schedule.postTemplate, to: "owner" } });
      expect(result.content).toMatch(/Queued for approval/);
      expect(approvals.pending()[0]?.reason).toMatch(/read text you did not write|schedules work/);
      expect(made()).toBeUndefined();
    });

    it("is refused from a turn not the owner's: a scheduled run's, or a guest's", async () => {
      const result = await chat({ owner: false }).execute("cron.schedule", schedule);
      expect(result.isError).toBe(true);
      expect(result.content).toMatch(/owner's to set/);
      expect(made()).toBeUndefined();
    });

    it("refuses trustRows from any tool call, the owner's own clean turn included", async () => {
      for (const trustRows of [true, false]) {
        const result = await chat().execute("cron.schedule", { ...schedule, postTemplate: { ...schedule.postTemplate, to: "owner", trustRows } });
        expect(result.isError).toBe(true);
        expect(result.content).toMatch(/trustRows .* is the owner's to set/);
      }
      expect(approvals.pending()).toHaveLength(0);
      expect(made()).toBeUndefined();
    });

    it("takes trustRows only from the owner's surfaces: never a plain parse, nor a new job", () => {
      expect(() => parsePostTemplate({ ...board, trustRows: true })).toThrow(/owner's to set/);
      expect(parsePostTemplate({ ...board, trustRows: true }, { byOwner: true }).trustRows).toBe(true);
      expect(parsePostTemplate({ ...board, trustRows: false }, { byOwner: true })).not.toHaveProperty("trustRows");
      expect(() => parsePostTemplate({ ...board, trustRows: "yes" }, { byOwner: true })).toThrow(/true or false/);
      expect(() => crons.create({ name: "x", schedule: "0 9 * * *", type: "self_prompt", prompt: "p", postTemplate: { ...board, trustRows: true } })).toThrow(/owner's to set/);
    });

    it("refuses a template whose query reads another project's table", async () => {
      const result = await chat().execute("cron.schedule", { ...schedule, postTemplate: { text: "{v}", query: "SELECT v FROM other_secrets", to: "owner" } });
      expect(result.isError).toBe(true);
      expect(result.content).toMatch(/refused/);
      expect(made()).toBeUndefined();
    });
  });
});
