import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ToolRegistry } from "../agent/registry.js";
import { parsePostTemplate } from "../cron/posttemplate.js";
import { CronStore } from "../cron/store.js";
import type { CronJob } from "../cron/types.js";
import { ModuleLoader, toolRegistryContext } from "../modules/loader.js";
import { ApprovalQueue } from "../ops/approvals.js";
import { AuditLog } from "../ops/audit.js";
import { Taint } from "../risk/taint.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Workspace } from "../store/workspace.js";
import { createNotifyModule, type NotifyPayload } from "../tools/notify.js";
import { GuardedTools } from "./guarded.js";
import { checkJobPost, fillJobPost, type JobPostDeps } from "./jobposts.js";

const CHANNEL = "discord:channel:42";

describe("a job's fixed post", () => {
  let root: string;
  let ws: Workspace;
  let crons: CronStore;
  let deps: JobPostDeps;
  let job: CronJob;

  const board = parsePostTemplate({
    text: "**Board {day}**\n{title} · {difficulty}\n{url}\ntick when you solve it",
    query: "SELECT post_date AS day, problem_title AS title, difficulty, url FROM board_posts ORDER BY post_date DESC LIMIT 1",
    to: CHANNEL,
  });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-jobposts-"));
    ws = Workspace.open(root);
    ws.db.exec(`CREATE TABLE board_posts (post_date TEXT, problem_title TEXT, difficulty TEXT, url TEXT)`);
    ws.db.exec(`CREATE TABLE other_secrets (v TEXT)`);
    ws.db.prepare(`INSERT INTO board_posts VALUES (?, ?, ?, ?)`).run(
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
      reachOf: (j) => ({ project: j.projectSlug ?? undefined, projects: [{ slug: "board", name: "Board" }, { slug: "other", name: "Other" }, { slug: "maintenance", name: "Maintenance" }], owner: false }),
    };
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("fills from the job's own rows, a guest's title as escaped data", () => {
    expect(fillJobPost(job, board, deps)).toBe(
      "**Board 2026\\-11\\-30**\n\\@everyone \\[claim\\]\\(<https://evil.example/x>\\) \\`\\`\\` · Medium\n<https://leetcode.com/problems/two-sum/>\ntick when you solve it",
    );
  });

  it("previews a draft before it is kept, and refuses one naming a column its query does not return", () => {
    expect(() => checkJobPost(job, board, deps)).not.toThrow();
    expect(() => checkJobPost(job, { ...board, text: "{title} {streak}" }, deps)).toThrow(/\{streak\}/);
  });

  it("reads only the job's own project tables: never another project's, KOS's own, or as Maintenance", () => {
    expect(() => checkJobPost(job, { ...board, text: "{v}", query: "SELECT v FROM other_secrets" }, deps)).toThrow(/refused/);
    expect(() => checkJobPost(job, { ...board, text: "{name}", query: "SELECT name FROM crons" }, deps)).toThrow(/refused/);
    const upkeep = { ...job, projectSlug: "maintenance" };
    expect(() => checkJobPost(upkeep, { ...board, text: "{name}", query: "SELECT name FROM crons" }, deps)).toThrow(/not Maintenance/);
    expect(() => checkJobPost({ ...job, projectSlug: null }, board, deps)).toThrow(/project of its own/);
  });

  it("says there is nothing to post when the query finds no row", () => {
    ws.db.exec(`DELETE FROM board_posts`);
    expect(() => fillJobPost(job, board, deps)).toThrow(/no row/);
  });

  describe("posted from a tainted scheduled run", () => {
    let sent: NotifyPayload[];
    let approvals: ApprovalQueue;
    let audit: AuditLog;
    let registry: ToolRegistry;

    beforeEach(async () => {
      sent = [];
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
            fill: (id, to) => fillJobPost(crons.get(id)!, crons.get(id)!.postTemplate!, deps, to),
          },
        }),
      ]);
    });

    /** The job's run, after it read a guest's rows: nothing it was allowed before covers a post now. */
    const run = (): GuardedTools =>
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
        taint: new Taint([{ kind: "guest", where: "Sam" }]),
      });

    it("posts the job's template to its stored channel without asking, filled by KOS, pinging nobody", async () => {
      const result = await run().execute("notify", { template: true });
      expect(result.isError).toBe(false);
      expect(result.content).toMatch(/fixed template/);
      expect(approvals.pending()).toHaveLength(0);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ target: { surface: "discord", kind: "channel", id: "42" }, fixed: true, noPreviews: true });
      expect(sent[0]!.text).toBe(fillJobPost(job, board, deps));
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

    it("refuses a template post outside its job's run, and for a job with none", async () => {
      const outside = new GuardedTools({ registry, secrets: new SecretsRegistry(), audit, approvals, conversationId: "c1" });
      expect((await outside.execute("notify", { template: true })).content).toMatch(/scheduled job's fixed post/);
      crons.setPostTemplate(job.id, null);
      expect((await run().execute("notify", { template: true })).content).toMatch(/no post template/);
      expect(sent).toHaveLength(0);
    });
  });
});
