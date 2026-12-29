import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ToolRegistry } from "../agent/registry.js";
import { RISKY } from "../risk/tiers.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Workspace } from "../store/workspace.js";
import { ApprovalQueue, approvalExpiry, gateToolCall } from "./approvals.js";

describe("ApprovalQueue", () => {
  let root: string;
  let ws: Workspace;
  let queue: ApprovalQueue;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-appr-"));
    ws = Workspace.open(root);
    queue = new ApprovalQueue(ws.db);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("enqueues and lists pending actions", () => {
    queue.enqueue({ tool: "shell", args: { cmd: "rm x" }, riskTier: "risky" });
    const pending = queue.pending();
    expect(pending).toHaveLength(1);
    expect(pending[0]?.tool).toBe("shell");
    expect(pending[0]?.status).toBe("pending");
  });

  it("keeps the rule and the picture a call was queued with, and adds the columns to an older table", () => {
    const action = queue.enqueue({ tool: "browser.act", args: { steps: [{ click: "@e5" }] }, riskTier: "risky", rule: { tool: "browser.*", scope: "site:shop.example", project: null }, picture: "UElD", why: "  I'll add it to the cart now. " });
    expect(action.rule).toEqual({ tool: "browser.*", scope: "site:shop.example", project: null });
    expect(action.picture).toBe(true);
    expect(action.why).toBe("I'll add it to the cart now.");
    expect(queue.pictureOf(action.id)).toBe("UElD");
    const plain = queue.enqueue({ tool: "shell", args: { cmd: "ls" }, riskTier: "risky", why: "   " });
    expect(plain.rule).toBeNull();
    expect(plain.picture).toBe(false);
    expect(plain.why).toBeNull();
    expect(queue.pictureOf(plain.id)).toBeUndefined();
    // Listing says there is a picture without carrying it.
    expect(queue.pending().map((a) => a.picture)).toEqual([true, false]);

    // A workspace from before: the table without the two columns.
    ws.db.exec(`DROP TABLE pending_actions`);
    ws.db.exec(`CREATE TABLE pending_actions (id INTEGER PRIMARY KEY, tool TEXT NOT NULL, args TEXT NOT NULL, risk_tier TEXT NOT NULL, reason TEXT, status TEXT NOT NULL DEFAULT 'pending', user_id TEXT, conversation_id TEXT, requested_at INTEGER NOT NULL, decided_at INTEGER, decided_by TEXT)`);
    ws.db.exec(`INSERT INTO pending_actions (tool, args, risk_tier, requested_at) VALUES ('shell', '{}', 'risky', 1)`);
    const older = new ApprovalQueue(ws.db);
    expect(older.pending()).toHaveLength(1);
    expect(older.pending()[0]).toMatchObject({ tool: "shell", rule: null, picture: false, why: null, owner: false, attended: false, runId: null });
  });

  it("asks an approved ask again as a copy waiting on the owner, its taint, bar, run and fate carried over", () => {
    const taint = [{ kind: "page" as const, where: "portal.example.com" }];
    const asked = queue.enqueue({ tool: "shell", args: { command: "rm -rf build" }, riskTier: "risky", conversationId: "c1", owner: true, attended: true, runId: 41, waits: true, taint, heldByTaint: true, assessed: { beyond: "deletes", reached: true, checkout: null } });
    queue.approve(asked.id, "owner", { via: "dashboard" });
    expect(queue.copyOf(asked.id)).toBeUndefined();
    const again = queue.again(asked.id)!;
    expect(again).toMatchObject({ status: "pending", tool: "shell", conversationId: "c1", owner: true, attended: true, runId: 41, waits: true, taint, heldByTaint: true, assessed: { beyond: "deletes", reached: true, checkout: null }, againOf: asked.id, decidedAt: null });
    // A turn held for the first; none holds the copy.
    expect(again.detachedAt).not.toBeNull();
    expect(queue.copyOf(asked.id)?.id).toBe(again.id);
    expect(queue.firstAskedAt(again.id)).toBe(asked.requestedAt);
    // Said yes to, the copy still counts: the first is not asked again.
    queue.approve(again.id, "owner", { via: "dashboard" });
    expect(queue.copyOf(asked.id)?.id).toBe(again.id);
    const unwaited = queue.enqueue({ tool: "shell", args: {}, riskTier: "risky" });
    queue.approve(unwaited.id, "owner", { via: "dashboard" });
    expect(queue.again(unwaited.id)).toMatchObject({ waits: false, detachedAt: null });
    expect(queue.again(999)).toBeUndefined();
  });

  it("keeps the run whose call asked, and none for an ask outside a run", () => {
    expect(queue.enqueue({ tool: "shell", args: {}, riskTier: "risky", runId: 41 }).runId).toBe(41);
    expect(queue.enqueue({ tool: "shell", args: {}, riskTier: "risky" }).runId).toBeNull();
  });

  it("keeps the asking turn's judgment of a call whatever the chat's mode, and reads a row from before as unjudged", () => {
    const judged = queue.enqueue({ tool: "files.mv", args: { from: "a.md", to: "menus/weekend.md" }, riskTier: "risky", assessed: { beyond: "replaces a file that is there", reached: false, checkout: null } });
    expect(queue.get(judged.id)?.assessed).toEqual({ beyond: "replaces a file that is there", reached: false, checkout: null });
    expect(queue.enqueue({ tool: "shell.run", args: { command: "ls" }, riskTier: "risky" }).assessed).toBeNull();
    ws.db.exec(`DROP TABLE pending_actions`);
    ws.db.exec(`CREATE TABLE pending_actions (id INTEGER PRIMARY KEY, tool TEXT NOT NULL, args TEXT NOT NULL, risk_tier TEXT NOT NULL, reason TEXT, status TEXT NOT NULL DEFAULT 'pending', user_id TEXT, conversation_id TEXT, requested_at INTEGER NOT NULL, decided_at INTEGER, decided_by TEXT)`);
    ws.db.exec(`INSERT INTO pending_actions (tool, args, risk_tier, requested_at) VALUES ('shell.run', '{}', 'risky', 1)`);
    expect(new ApprovalQueue(ws.db).pending()[0]?.assessed).toBeNull();
    // A judgment stored in a shape it never has is read as one that could not be read, never as one that found nothing.
    ws.db.exec(`UPDATE pending_actions SET assessed = '{"beyond":7,"reached":false,"checkout":null}'`);
    expect(new ApprovalQueue(ws.db).pending()[0]?.assessed).toEqual({ beyond: "its judgment could not be read", reached: false, checkout: null });
    // A taint kept but unreadable, or of kinds no longer known, is still a taint.
    ws.db.exec(`UPDATE pending_actions SET taint = 'not json'`);
    expect(new ApprovalQueue(ws.db).pending()[0]?.taint?.length).toBe(1);
    ws.db.exec(`UPDATE pending_actions SET taint = '[{"kind":"gone-kind"}]'`);
    expect(new ApprovalQueue(ws.db).pending()[0]?.taint?.length).toBe(1);
  });

  it("keeps who the asking turn was, and reads a row from before as nobody's", () => {
    const mine = queue.enqueue({ tool: "files.rm", args: { path: "x" }, riskTier: "risky", owner: true, attended: true });
    const theirs = queue.enqueue({ tool: "files.rm", args: { path: "y" }, riskTier: "risky", attended: true });
    expect(queue.get(mine.id)).toMatchObject({ owner: true, attended: true });
    expect(queue.get(theirs.id)).toMatchObject({ owner: false, attended: true });

    // A table from before the two columns, with a row waiting in it.
    ws.db.exec(`DROP TABLE pending_actions`);
    ws.db.exec(`CREATE TABLE pending_actions (id INTEGER PRIMARY KEY, tool TEXT NOT NULL, args TEXT NOT NULL, risk_tier TEXT NOT NULL, reason TEXT, status TEXT NOT NULL DEFAULT 'pending', user_id TEXT, conversation_id TEXT, requested_at INTEGER NOT NULL, decided_at INTEGER, decided_by TEXT, rule TEXT, picture TEXT, why TEXT)`);
    ws.db.exec(`INSERT INTO pending_actions (tool, args, risk_tier, requested_at) VALUES ('files.rm', '{}', 'risky', 1)`);
    const older = new ApprovalQueue(ws.db);
    expect(older.pending()[0]).toMatchObject({ tool: "files.rm", owner: false, attended: false, waits: false, yours: false });
    // Migrated once: opening it again neither fails nor changes the row.
    const again = new ApprovalQueue(ws.db);
    expect(again.pending()[0]).toMatchObject({ owner: false, attended: false });
    expect(again.enqueue({ tool: "shell", args: {}, riskTier: "risky", owner: true, attended: true })).toMatchObject({ owner: true, attended: true });
  });

  it("adds where decisions come from to a table from before, and reads its decided rows as unknown", () => {
    // The live table's shape before these were kept: every column but the three.
    ws.db.exec(`DROP TABLE pending_actions`);
    ws.db.exec(`CREATE TABLE pending_actions (id INTEGER PRIMARY KEY, tool TEXT NOT NULL, args TEXT NOT NULL, risk_tier TEXT NOT NULL, reason TEXT, status TEXT NOT NULL DEFAULT 'pending', user_id TEXT, requested_at INTEGER NOT NULL, decided_at INTEGER, decided_by TEXT, conversation_id TEXT, rule TEXT, picture TEXT, why TEXT, owner INTEGER NOT NULL DEFAULT 0, attended INTEGER NOT NULL DEFAULT 0, waits INTEGER NOT NULL DEFAULT 0, guest TEXT, yours INTEGER NOT NULL DEFAULT 0, reached INTEGER NOT NULL DEFAULT 0, beyond_auto INTEGER NOT NULL DEFAULT 0, secret TEXT)`);
    ws.db.exec(`INSERT INTO pending_actions (tool, args, risk_tier, status, requested_at, decided_at, decided_by, waits) VALUES ('sql', '{}', 'risky', 'approved', 1, 2, 'owner', 1)`);
    const older = new ApprovalQueue(ws.db);
    const columns = (ws.db.prepare(`PRAGMA table_info(pending_actions)`).all() as { name: string }[]).map((c) => c.name);
    expect(columns).toEqual(expect.arrayContaining(["decided_via", "decided_device", "detached_at"]));
    expect(older.decided()[0]).toMatchObject({ tool: "sql", decidedBy: "owner", decidedVia: null, decidedDevice: null, detachedAt: null });
    // Migrated once: opening it again neither fails nor changes the row, and a new decision says where.
    const again = new ApprovalQueue(ws.db);
    expect(again.decided()[0]?.decidedVia).toBeNull();
    const fresh = again.enqueue({ tool: "shell", args: {}, riskTier: "risky" });
    expect(again.deny(fresh.id, "owner", { via: "sms" })).toMatchObject({ status: "denied", decidedVia: "sms", decidedDevice: null });
  });

  it("keeps what held an ask and the elements it names, and adds both to a table from before", () => {
    const targets = { e370: { role: "button", name: "Create key" } };
    const held = queue.enqueue({ tool: "browser.act", args: { actions: [{ click: "@e370" }] }, riskTier: "risky", heldByTaint: true, targets });
    expect(queue.get(held.id)).toMatchObject({ heldByTaint: true, targets });
    expect(queue.enqueue({ tool: "shell", args: {}, riskTier: "risky" })).toMatchObject({ heldByTaint: false, targets: null });
    // Stored targets not of their shape are dropped, not trusted.
    ws.db.prepare(`UPDATE pending_actions SET targets = ? WHERE id = ?`).run(JSON.stringify({ e1: { role: 5 }, x: { role: "button" }, e2: { role: "link", name: "Docs" } }), held.id);
    expect(queue.get(held.id)?.targets).toEqual({ e2: { role: "link", name: "Docs" } });

    // A table from before the two columns, with a row waiting in it.
    ws.db.exec(`DROP TABLE pending_actions`);
    ws.db.exec(`CREATE TABLE pending_actions (id INTEGER PRIMARY KEY, tool TEXT NOT NULL, args TEXT NOT NULL, risk_tier TEXT NOT NULL, reason TEXT, status TEXT NOT NULL DEFAULT 'pending', user_id TEXT, conversation_id TEXT, requested_at INTEGER NOT NULL, decided_at INTEGER, decided_by TEXT, taint TEXT)`);
    ws.db.exec(`INSERT INTO pending_actions (tool, args, risk_tier, requested_at) VALUES ('browser.act', '{}', 'risky', 1)`);
    const older = new ApprovalQueue(ws.db);
    expect(older.pending()[0]).toMatchObject({ tool: "browser.act", heldByTaint: false, targets: null });
    // Migrated once: opening it again neither fails nor changes the row.
    expect(new ApprovalQueue(ws.db).pending()[0]).toMatchObject({ heldByTaint: false, targets: null });
  });

  it("keeps that a yes is as good as full access, and marks one waiting from before by its reason", () => {
    expect(queue.enqueue({ tool: "shell.run", args: {}, riskTier: "risky", fullAccess: true }).fullAccess).toBe(true);
    const add = (reason: string): number => queue.enqueue({ tool: "shell.run", args: {}, riskTier: "risky", reason }).id;
    const [full, plain, done] = [add("can reach Docker, as good as full access to this Mac"), add("a command that may write"), add("as good as full access")];
    expect(queue.get(full)?.fullAccess).toBe(false);
    queue.deny(done, "owner", { via: "dashboard" });
    ws.db.exec(`ALTER TABLE pending_actions DROP COLUMN full_access`);
    const older = new ApprovalQueue(ws.db);
    expect([full, plain, done].map((id) => older.get(id)?.fullAccess)).toEqual([true, false, false]);
  });

  it("says where every decision came from: a press and its device, Auto, the clock", async () => {
    const pressed = queue.enqueue({ tool: "files.rm", args: {}, riskTier: "risky" });
    expect(queue.approve(pressed.id, "owner", { via: "phone", device: "iphone-1" })).toMatchObject({ decidedVia: "phone", decidedDevice: "iphone-1" });
    expect(queue.settled({ tool: "files.rm", args: {}, riskTier: "risky" }, "auto mode", "auto")).toMatchObject({ status: "approved", decidedBy: "auto mode", decidedVia: "auto" });
    const waited = queue.enqueue({ tool: "files.rm", args: {}, riskTier: "risky", waits: true });
    expect(await queue.waitFor(waited.id, 5)).toBe("expired");
    expect(queue.get(waited.id)).toMatchObject({ decidedVia: "timeout", decidedBy: "timeout" });
    const old = queue.enqueue({ tool: "files.rm", args: {}, riskTier: "risky" });
    ws.db.prepare(`UPDATE pending_actions SET requested_at = 0 WHERE id = ?`).run(old.id);
    expect(queue.expire(1_000).map((a) => [a.id, a.decidedVia])).toEqual([[old.id, "timeout"]]);
  });

  it("finds the asks a turn held for that no turn of this process waits on, and keeps one to run detached", () => {
    const held = queue.enqueue({ tool: "sql", args: {}, riskTier: "risky", waits: true });
    const awaited = queue.enqueue({ tool: "sql", args: {}, riskTier: "risky", waits: true });
    queue.enqueue({ tool: "sql", args: {}, riskTier: "risky" });
    void queue.waitFor(awaited.id, 60_000);
    expect(queue.orphaned().map((a) => a.id)).toEqual([held.id]);
    expect(queue.awaited()).toEqual([awaited.id]);
    expect(queue.detach(held.id)?.detachedAt).toEqual(expect.any(Number));
    // Kept once: not found again, and not detached twice.
    expect(queue.orphaned()).toEqual([]);
    expect(queue.detach(held.id)).toBeUndefined();
    queue.lapse(awaited.id, "stopped");
  });

  it("keeps a browser ask in the owner's Chrome as raised there", () => {
    const there = queue.enqueue({ tool: "browser.handoff", args: {}, riskTier: "risky", yours: true });
    const here = queue.enqueue({ tool: "browser.handoff", args: {}, riskTier: "risky" });
    expect(queue.get(there.id)?.yours).toBe(true);
    expect(queue.get(here.id)?.yours).toBe(false);
    // Whether it reached past its turn's folder is kept too, so a yes to it is never remembered later.
    const reached = queue.enqueue({ tool: "files.write", args: {}, riskTier: "risky", reached: true });
    expect(queue.get(reached.id)?.reached).toBe(true);
    expect(queue.get(here.id)?.reached).toBe(false);
  });

  it("lapses a held turn's ask with the approval window and an ask nothing waits on with the inbox's hours", () => {
    const windows = { approvalMinutes: 30, approvalExpiryHours: 24 };
    // An unattended turn that waits (a resumed chat, a dispatch) is still a turn holding for the answer.
    const held = queue.enqueue({ tool: "files.rm", args: { path: "x" }, riskTier: "risky", attended: false, waits: true });
    // A schedule that only queues, though the owner may be watching its thread.
    const queued = queue.enqueue({ tool: "files.rm", args: { path: "y" }, riskTier: "risky", attended: true });
    expect(queue.get(held.id)?.waits).toBe(true);
    expect(approvalExpiry(queue.get(held.id)!, windows)).toBe(held.requestedAt + 30 * 60_000);
    expect(approvalExpiry(queue.get(queued.id)!, windows)).toBe(queued.requestedAt + 24 * 3_600_000);
    // Its turn stopped holding for the answer: the ask keeps the inbox's hours.
    expect(approvalExpiry(queue.get(held.id)!, windows, false)).toBe(held.requestedAt + 24 * 3_600_000);
  });

  it("keeps what was decided, newest first", () => {
    const a = queue.enqueue({ tool: "cron.run", args: { id: 1 }, riskTier: "risky", reason: "runs it" });
    const b = queue.enqueue({ tool: "files.rm", args: { path: "x" }, riskTier: "risky", reason: "outside" });
    queue.enqueue({ tool: "shell", args: {}, riskTier: "risky", reason: "waits" });
    queue.deny(a.id, "owner", { via: "dashboard" });
    queue.approve(b.id, "owner", { via: "dashboard" });
    expect(queue.decided().map((r) => [r.id, r.status])).toEqual([
      [b.id, "approved"],
      [a.id, "denied"],
    ]);
    expect(queue.decided({ limit: 1 }).map((r) => r.id)).toEqual([b.id]);
  });

  describe("the decided history, a page at a time", () => {
    let clock = 1_000;
    beforeEach(() => {
      clock = 1_000;
      queue = new ApprovalQueue(ws.db, undefined, () => (clock += 1_000));
    });

    function decideMany(): number[] {
      const ids: number[] = [];
      for (let i = 0; i < 7; i++) {
        const a = queue.enqueue({ tool: i % 2 ? "files.rm" : "cron.run", args: { path: `file-${i}.txt` }, riskTier: "risky", ...(i === 3 ? { reason: "outside the scratch folder" } : {}), picture: "A".repeat(100) });
        if (i % 3 === 2) queue.deny(a.id, "owner", { via: "dashboard" });
        else if (i === 6) queue.lapse(a.id, "timeout");
        else queue.approve(a.id, "owner", { via: "dashboard" });
        ids.push(a.id);
      }
      queue.enqueue({ tool: "still.waiting", args: {}, riskTier: "risky" });
      return ids.reverse();
    }

    it("continues after the last row of the page before, newest first", () => {
      const ids = decideMany();
      const first = queue.decided({ limit: 3 });
      expect(first.map((r) => r.id)).toEqual(ids.slice(0, 3));
      const last = first.at(-1)!;
      const next = queue.decided({ limit: 3, before: { decidedAt: last.decidedAt!, id: last.id } });
      expect(next.map((r) => r.id)).toEqual(ids.slice(3, 6));
      expect(queue.decided({ limit: 10 }).map((r) => r.id)).toEqual(ids);
    });

    it("holds a page to one outcome or a few words, and never reads the picture", () => {
      decideMany();
      expect(queue.decided({ status: "denied" }).every((r) => r.status === "denied")).toBe(true);
      expect(queue.decided({ status: "denied" })).toHaveLength(2);
      expect(queue.decided({ q: "file-4" }).map((r) => r.args)).toEqual([JSON.stringify({ path: "file-4.txt" })]);
      expect(queue.decided({ q: "scratch folder" })).toHaveLength(1);
      // A LIKE wildcard is a character to look for, not a wildcard.
      expect(queue.decided({ q: "%" })).toHaveLength(0);
      const row = queue.decided({ limit: 1 })[0]!;
      expect(row.picture).toBe(true);
      expect(Object.values(row)).not.toContain("A".repeat(100));
    });

    it("counts by outcome and marks the latest, so a reader knows when to look again", () => {
      const ids = decideMany();
      expect(queue.decidedCounts()).toEqual({ approved: 4, denied: 2, expired: 1 });
      expect(queue.decidedMark()).toEqual({ total: 7, latest: ids[0] });
    });
  });

  it("pages through asks decided in the same millisecond without losing or repeating one", () => {
    const same = new ApprovalQueue(ws.db, undefined, () => 5_000);
    const ids = [0, 1, 2, 3, 4].map((i) => same.enqueue({ tool: "t", args: { i }, riskTier: "risky" }).id);
    for (const id of ids) same.approve(id, "owner", { via: "dashboard" });
    const seen: number[] = [];
    let before: { decidedAt: number; id: number } | undefined;
    for (;;) {
      const page = same.decided({ limit: 2, ...(before ? { before } : {}) });
      if (page.length === 0) break;
      seen.push(...page.map((r) => r.id));
      const last = page.at(-1)!;
      before = { decidedAt: last.decidedAt!, id: last.id };
    }
    expect(seen).toEqual([...ids].reverse());
    expect(same.decided({ limit: 10, status: "approved", before: { decidedAt: 5_000, id: ids[2]! } }).map((r) => r.id)).toEqual([ids[1], ids[0]]);
  });

  it("indexes the decided history, on a workspace from before too", () => {
    ws.db.exec(`DROP INDEX IF EXISTS pending_actions_status_decided; DROP INDEX IF EXISTS pending_actions_decided`);
    new ApprovalQueue(ws.db);
    const index = ws.db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'pending_actions_status_decided'`).get() as { sql: string } | undefined;
    expect(index?.sql).toContain("(status, decided_at, id)");
    const plan = (sql: string): string => (ws.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((p) => p.detail).join(" ");
    expect(plan(`SELECT id FROM pending_actions WHERE status = 'denied' ORDER BY decided_at DESC, id DESC LIMIT 5`)).toContain("pending_actions_status_decided");
    // Every outcome at once, the default page and the mark: the partial index of what was decided, in order, no sort.
    const all = plan(`SELECT id FROM pending_actions WHERE status != 'pending' ORDER BY decided_at DESC, id DESC LIMIT 5`);
    expect(all).toContain("pending_actions_decided");
    expect(all).not.toContain("TEMP B-TREE");
    // The mark's count reads an index, never the rows and their pictures.
    expect(plan(`SELECT COUNT(*) AS n FROM pending_actions WHERE status != 'pending'`)).toContain("USING COVERING INDEX");
  });

  it("approves and denies, leaving the queue clear", () => {
    const a = queue.enqueue({ tool: "t", args: {}, riskTier: "risky" });
    const approved = queue.approve(a.id, "owner", { via: "dashboard" });
    expect(approved?.status).toBe("approved");
    expect(approved?.decidedBy).toBe("owner");
    expect(queue.pending()).toHaveLength(0);
  });

  it("lapses an awaited ask when the wait runs out, so the row and every prompt settle", async () => {
    const told: string[] = [];
    queue.onDecided((a) => told.push(`${a.id}:${a.status}:${a.decidedBy ?? ""}`));
    const a = queue.enqueue({ tool: "shell", args: { cmd: "rm x" }, riskTier: "risky" });
    expect(await queue.waitFor(a.id, 5)).toBe("expired");
    expect(queue.get(a.id)?.status).toBe("expired");
    expect(queue.pending()).toHaveLength(0);
    expect(told).toEqual([`${a.id}:expired:timeout`]);
    // Lapsed is decided: the owner's late click lands on nothing.
    expect(queue.approve(a.id, "owner", { via: "dashboard" })).toBeUndefined();
    // A decision that lands first stands, and the waiter hears it.
    const b = queue.enqueue({ tool: "shell", args: { cmd: "rm y" }, riskTier: "risky" });
    const waited = queue.waitFor(b.id, 50);
    queue.approve(b.id, "owner", { via: "dashboard" });
    expect(await waited).toBe("approved");
  });

  it("expires the asks nobody is waiting on once they are old enough", () => {
    let clock = 1_000_000;
    const q = new ApprovalQueue(ws.db, undefined, () => clock);
    const old = q.enqueue({ tool: "shell", args: { cmd: "a" }, riskTier: "risky" });
    clock += 2 * 3_600_000;
    const fresh = q.enqueue({ tool: "shell", args: { cmd: "b" }, riskTier: "risky" });
    clock += 30 * 60_000;
    expect(q.expire(3_600_000).map((x) => x.id)).toEqual([old.id]);
    expect(q.get(old.id)).toMatchObject({ status: "expired", decidedBy: "timeout" });
    expect(q.pending().map((x) => x.id)).toEqual([fresh.id]);
    expect(q.expire(3_600_000)).toEqual([]);
  });

  it("does not re-decide an already-decided action", () => {
    const a = queue.enqueue({ tool: "t", args: {}, riskTier: "risky" });
    expect(queue.approve(a.id, "owner", { via: "dashboard" })?.status).toBe("approved");
    expect(queue.deny(a.id, "owner", { via: "dashboard" })).toBeUndefined();
    expect(queue.get(a.id)?.status).toBe("approved");
  });

  it("redacts secret values in stored args", () => {
    const secrets = new SecretsRegistry({ stripe: "sk-live-xyz" });
    const q = new ApprovalQueue(ws.db, secrets);
    const a = q.enqueue({
      tool: "http.fetch",
      args: { auth: "sk-live-xyz" },
      riskTier: "risky",
    });
    expect(a.args).not.toContain("sk-live-xyz");
    expect(a.args).toContain("{{secret:stripe}}");
  });
});

describe("gateToolCall", () => {
  let root: string;
  let ws: Workspace;
  let registry: ToolRegistry;
  let queue: ApprovalQueue;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-gate-"));
    ws = Workspace.open(root);
    registry = new ToolRegistry();
    queue = new ApprovalQueue(ws.db);
    registry.register(
      { name: "read", description: "safe", inputSchema: { type: "object" } },
      () => "ok",
    );
    registry.register(
      { name: "shell", description: "risky", inputSchema: { type: "object" } },
      () => "ran",
      RISKY,
    );
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("runs a safe tool immediately", () => {
    const decision = gateToolCall(registry, queue, "read", {});
    expect(decision).toEqual({ decision: "run", riskTier: "safe" });
    expect(queue.pending()).toHaveLength(0);
  });

  it("queues a risky tool for approval", () => {
    const decision = gateToolCall(registry, queue, "shell", { cmd: "x" });
    expect(decision.decision).toBe("queued");
    expect(queue.pending()).toHaveLength(1);
  });
});
