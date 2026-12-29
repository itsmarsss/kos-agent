import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { summarizeAction, usesSecret } from "@kos/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Inference } from "../agent/loop.js";
import { approvalCard } from "../channels/askcard.js";
import { cardOf } from "../channels/askview.js";
import { approvalLines } from "../channels/imessage.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { approvalRequest, barredFor } from "./askrequest.js";
import { Kernel } from "./kernel.js";
import { cronSessionId } from "./session.js";
import { handleApiRequest } from "./server.js";

let dir: string;
let kernel: Kernel;
let chat: string;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kos-askrequest-"));
  const never = { complete: () => Promise.reject(new Error("no model here")) } as unknown as Inference;
  kernel = await Kernel.boot({ rootDir: dir, secrets: new SecretsRegistry(), inference: never, chrome: { exists: () => false } });
  chat = kernel.ensureProjectConversation(kernel.manifest.createProject({ name: "Bakery", type: "tracker" }).slug).id;
});
afterAll(() => {
  kernel.close();
  rmSync(dir, { recursive: true, force: true });
});

/** The check the dashboard made for itself before the host's covered it, word for word: what it stopped is still stopped. */
function pageStopped(a: { tool: string; args: string; title: string; summary: string; reason: string | null; notice?: string; detail?: string; always?: string }): boolean {
  const byName = /(^|[^a-z])(pay|payment|purchase|checkout|charge|buy|order|transfer|send_money|refund|donate|subscribe)(?![a-z])/;
  const inWords = /\b(check ?out|place (?:your |the )?order|buy(?: now)?|purchase|pay(?:s|ing|ment|ments)?|billing|subscribe|donate|refund|spends? money|card (?:field|number))\b|[$€£¥]\s?\d|\b\d+(?:[.,]\d+)?\s?(?:usd|eur|gbp|cad|aud)\b/i;
  if (usesSecret(a.tool, JSON.parse(a.args)) || a.tool === "browser.handoff") return true;
  return byName.test(a.tool.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()) || inWords.test([a.args, a.title, a.summary, a.reason, a.notice, a.detail, a.always].filter(Boolean).join("\n"));
}

type Case = [name: string, tool: string, args: Record<string, unknown>, reason?: string];
const CASES: Case[] = [
  // Every kind of ask the cards are tested with (packages/ui/src/askact.test.tsx).
  ["one click", "browser.act", { actions: [{ click: "@e12" }], url: "https://portal.example.com/checkout" }],
  ["a run of steps", "browser.act", { actions: [{ click: "@e1" }, { open: "https://portal.example.com/pay" }] }],
  ["script in a page", "browser.eval", { code: "document.forms[0].submit()" }],
  ["a handoff", "browser.handoff", { reason: "sign in to the portal" }],
  ["keys on the Mac", "computer.act", { actions: [{ action: "type", text: "hello there" }, { action: "key", text: "cmd+q" }] }],
  ["a long command", "shell.run", { command: `echo ${"flour ".repeat(12)}; rm -rf invoices` }],
  ["a script", "shell.run", { command: "cd menus\nrm old.md" }],
  ["python", "python.run", { code: "print(open('till.csv').read())" }],
  ["a file written", "files.write", { path: "menus/new-year.md", content: "Rye" }],
  ["a file deleted", "files.rm", { path: "invoices/2026-11" }],
  ["a request", "http.fetch", { url: "https://supplier.example.com/order?sacks=20" }],
  ["a table changed", "sql", { sql: "DELETE FROM orders" }],
  ["an email", "mcp.mail.send_email", { to: "orders@mill.example", subject: "Saturday" }],
  ["a server's tool", "mcp.shop.buy_now", { sku: "flour", qty: 2 }],
  ["a message", "notify", { to: "discord:channel:12", text: "Rolls are out" }],
  ["a fixed post", "notify", { template: true, post: "Open 8 to 2 this weekend." }],
  ["a schedule", "cron.schedule", { name: "Morning count", cron: "0 9 * * *" }],
  ["a build", "builds.run", { task: "Rewrite the till export", dir: "till" }],
  ["a secret filled", "secrets.fill", { handle: "mill-login", ref: "e7" }],
  ["a secret asked for", "secrets.request", { kind: "apikey", label: "Stripe", why: "to read the balance" }],
  ["a clipboard read", "clipboard.read", { preview: "Sourdough, 2 loaves", length: 19 }],
  // The asks the dashboard's own check was tested with (packages/ui/src/inboxstate.test.ts, as it was).
  ["a payment by its name", "mcp.stripe.createPayment", {}],
  ["a page of paying", "browser.act", { open: "https://portal.example.com/checkout" }],
  ["a button of paying", "browser.act", { intent: "Click “Place order” on portal.example.com", actions: [{ click: "e4" }] }],
  ["an amount in its words", "browser.act", { intent: "Order 20 kg of flour for $34.80", actions: [{ click: "e4" }] }],
  ["a reason of money", "shell.run", { command: "ls" }, "asked though the chat is in Auto: may spend money"],
  ["a secret in a step", "browser.act", { actions: [{ fill: "{{secret:visa}}" }] }],
  ["a plain command", "shell.run", { command: "ls" }],
  // The two a key may approve, with the words wherever they can stand.
  ["a plain file", "files.write", { path: "menus/weekend.md" }],
  ["a plain folder", "files.mkdir", { path: "menus/old" }],
  ["an amount in a file", "files.write", { path: "a.md", content: "Flour, $34.80" }],
  ["paying at the start of a later line", "files.write", { path: "b.md", content: "Notes\nPay the mill" }],
  ["paying after a tab", "files.write", { path: "c.md", content: "1\tbuy flour" }],
  ["a file named for it", "files.write", { path: "payments/list.md", content: "Rye" }],
  ["a folder named for it", "files.mkdir", { path: "notes/billing" }],
  ["a write asked for a reason of money", "files.write", { path: "d.md", content: "Rye" }, "it may spend money"],
  ["a folder whose reason names an amount", "files.mkdir", { path: "menus/new" }, "the plan costs 40 usd"],
];

describe("what a key may approve", () => {
  const judge = ([, tool, args, reason]: Case): { stopped: boolean; barred: boolean } => {
    const a = kernel.approvals.enqueue({ tool, args, riskTier: "risky", conversationId: chat, assessed: { beyond: null, reached: false, checkout: null }, ...(reason ? { reason } : {}) });
    const req = approvalRequest(kernel, a, false);
    const card = cardOf(req);
    return { stopped: pageStopped({ ...card, tool, args: a.args, reason: a.reason, summary: summarizeAction(tool, a.args, req.names, req.where) }), barred: barredFor(kernel, a) !== null };
  };

  it("is nothing the dashboard's own check stopped", () => {
    const letThrough = CASES.filter((c) => {
      const { stopped, barred } = judge(c);
      return stopped && !barred;
    }).map(([name]) => name);
    expect(letThrough).toEqual([]);
  });

  it("is a new file or folder whose card names no payment, and nothing else of these", () => {
    expect(CASES.filter((c) => !judge(c).barred).map(([name]) => name)).toEqual(["a file written", "a plain file", "a plain folder"]);
  });
});

describe("what a press away from the card may approve, of what is barred from a key", () => {
  it("is a command the chat's Auto would have run, whose card names no payment, and nothing else of these", () => {
    const plain = ([, tool, args, reason]: Case): boolean => {
      const a = kernel.approvals.enqueue({ tool, args, riskTier: "risky", conversationId: chat, assessed: { beyond: null, reached: false, checkout: null }, ...(reason ? { reason } : {}) });
      return barredFor(kernel, a)?.plain === true;
    };
    expect(CASES.filter(plain).map(([name]) => name)).toEqual(["a plain command"]);
  });
});

describe("a yes given off the card: a row, a menu, a notification", () => {
  const judged = { beyond: null, reached: false, checkout: null };
  const ask = (tool: string, args: Record<string, unknown>, more: Record<string, unknown> = {}) => kernel.approvals.enqueue({ tool, args, riskTier: "risky", conversationId: chat, waits: true, assessed: judged, ...more });
  const post = (id: number, from: string) => handleApiRequest(kernel, { method: "POST", path: "/api/approve", body: { id, keyed: false, from } });

  it("is taken only for an ask nothing bars, or a plain command, whatever place it names", async () => {
    for (const from of ["row", "menu", "push", "a place no KOS knows"]) {
      const barred = [ask("files.rm", { path: "invoices/2026-11" }), ask("shell.run", { command: "ls" }, { taint: [{ kind: "page", where: "example.com" }] }), ask("shell.run", { command: "curl https://example.com/x" }), ask("mcp.mail.send", { to: "a@example.com" }), ask("files.write", { path: `menus/told-${from.length}.md`, content: "Rye" })];
      for (const { id } of barred) {
        const res = (await post(id, from)).body as { ok: boolean; refused?: string };
        expect(res.ok, `${from} #${id}`).toBe(false);
        expect(res.refused).toMatch(/^Not approved yet: .+[^.]\.$/);
        expect(kernel.approvals.get(id)?.status).toBe("pending");
      }
      for (const { id } of [ask("shell.run", { command: "git status" }), ask("files.mkdir", { path: `menus/${from.length}` })]) {
        const waiting = kernel.approvals.waitFor(id, 60_000);
        expect((await post(id, from)).body).toMatchObject({ ok: true });
        expect(await waiting).toBe("approved");
        // The turn that waits runs it held, and reads that once.
        expect([kernel.approvals.takeHeld(id), kernel.approvals.takeHeld(id)]).toEqual([true, false]);
      }
    }
  });

  it("is not taken for a command onto a file that came to be there in the asking chat's own folder", async () => {
    const folder = join(kernel.workspace.root, kernel.fileHome(chat).folder);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "rye.txt"), "rye");
    // From the project's chat, and from the thread a job of that project runs in.
    const thread = kernel.conversations.create({ id: cronSessionId(7), userId: kernel.profile.ownerId, title: "Morning count", projectSlug: kernel.conversations.get(chat)!.projectSlug! }).id;
    for (const [n, more] of [{}, { conversationId: thread, job: 7 }].entries()) {
      for (const [command, from] of [[`cp rye.txt copy-${n}.md`, "row"], [`echo hello > out-${n}.md`, "push"]] as const) {
        const a = ask("shell.run", { command }, more);
        expect(barredFor(kernel, a)?.plain, command).toBe(true);
        const onto = command.split(" ").at(-1)!;
        writeFileSync(join(folder, onto), "kept");
        expect((await post(a.id, from)).body, command).toMatchObject({ ok: false, refused: `Not approved yet: overwrites “${onto}”.` });
        expect(kernel.approvals.get(a.id)?.status).toBe("pending");
      }
    }
  });

  it("is taken for no more than a few lines hold, though nothing bars it from a key", async () => {
    const written = ask("files.write", { path: "menus/lines.md", content: "Rye" });
    const long = ask("files.write", { path: "menus/long.md", content: "x".repeat(150_000) });
    for (const from of ["row", "menu", "push"]) {
      for (const a of [written, long]) {
        expect(barredFor(kernel, a)).toBeNull();
        expect(cardOf(approvalRequest(kernel, a, false)).whole).toBeUndefined();
        expect((await post(a.id, from)).body).toMatchObject({ ok: false, refused: "Not approved yet: only the card shows the whole ask." });
        expect(kernel.approvals.get(a.id)?.status).toBe("pending");
      }
    }
    // A server's tool with nothing in it names no act: nothing KOS knows says what it does.
    const bare = ask("mcp.shop.sync", {});
    expect(cardOf(approvalRequest(kernel, bare, false)).whole).toBeUndefined();
    expect((await post(bare.id, "row")).body).toMatchObject({ ok: false, refused: expect.stringMatching(/^Not approved yet: /) });
  });

  it("is drawn with the folder the call runs in: a project's, the workspace, or none said for a job's", () => {
    const lines = (conversationId: string | null) => {
      const a = kernel.approvals.enqueue({ tool: "shell.run", args: { command: "git status" }, riskTier: "risky", waits: true, assessed: judged, ...(conversationId ? { conversationId } : {}) });
      return { folder: kernel.fileHome(conversationId ?? undefined).folder, whole: cardOf(approvalRequest(kernel, a, false)).whole };
    };
    const project = lines(chat);
    expect(project.folder).toMatch(/^projects\/bakery/);
    expect(project.whole).toEqual(["Run: git status", `In ${project.folder}`]);
    for (const other of [lines(kernel.conversations.create({ userId: kernel.profile.ownerId, title: "Loose" }).id), lines("cron:1")]) {
      expect(other.folder).toBe("");
      expect(other.whole).toEqual(["Run: git status", "In the workspace"]);
    }
  });

  it("is judged as it is given: a file that appeared since is the card's, and the card's own yes is not held", async () => {
    const { id } = ask("files.write", { path: "menus/since.md", content: "Rye" });
    expect(barredFor(kernel, kernel.approvals.get(id)!)).toBeNull();
    // A row that drew all of it, which was a key's to approve then.
    const folder = ask("files.mkdir", { path: "since-made" });
    expect(cardOf(approvalRequest(kernel, folder, false)).whole).toBeDefined();
    mkdirSync(join(kernel.workspace.root, kernel.fileHome(chat).folder, "since-made"), { recursive: true });
    for (const from of ["row", "menu", "push"]) {
      expect((await post(folder.id, from)).body, from).toMatchObject({ ok: false, refused: expect.stringMatching(/^Not approved yet: /) });
      expect(kernel.approvals.get(folder.id)?.status).toBe("pending");
    }
    const home = join(kernel.workspace.root, kernel.fileHome(chat).folder, "menus");
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "since.md"), "Spelt");
    for (const from of ["row", "menu", "push"]) expect(((await post(id, from)).body as { refused?: string }).refused, from).toMatch(/replaces a file/);
    const waiting = kernel.approvals.waitFor(id, 60_000);
    await kernel.approve(id, undefined, { surface: "dashboard" });
    await waiting;
    expect(kernel.approvals.takeHeld(id)).toBe(false);
  });

  it("is never kept as an Always", async () => {
    const { id } = ask("shell.run", { command: "git status" }, { rule: { tool: "shell.run", scope: "git status", project: null } });
    void kernel.approvals.waitFor(id, 60_000);
    expect((await kernel.approve(id, undefined, { surface: "dashboard", from: "row", remember: true })).remembered).not.toBe(true);
  });

  it("leaves a command its hold stopped to the card when it is asked again, in that chat alone", async () => {
    const first = ask("shell.run", { command: "npm test", timeoutSeconds: 60 });
    expect(barredFor(kernel, first)?.plain).toBe(true);
    kernel.approvals.noteStopped(first.id);
    const again = ask("shell.run", { command: "npm test", timeoutSeconds: 120 });
    expect(barredFor(kernel, again)?.plain).toBeUndefined();
    expect(((await post(again.id, "row")).body as { refused?: string }).refused).toMatch(/^Not approved yet: was stopped before/);
    expect(barredFor(kernel, ask("shell.run", { command: "npm run lint" }))?.plain).toBe(true);
  });
});

describe("a yes to an ask only its button approves", () => {
  const judged = { beyond: null, reached: false, checkout: null };
  const barred = () => kernel.approvals.enqueue({ tool: "files.rm", args: { path: "invoices/2026-11" }, riskTier: "risky", conversationId: chat, assessed: judged });

  it("is refused from an app or a page too old to mark a key's, says what to do, and stays asked; a no is taken", async () => {
    for (const [surface, words] of [["chrome", /reload KOS for Chrome/], ["mac", /update KOS for Mac/], ["dashboard", /reload the page/]] as const) {
      const { id } = barred();
      const res = await kernel.approve(id, undefined, { surface, unmarked: true });
      expect(res.ok).toBe(false);
      expect(res.message).toMatch(words);
      expect(kernel.approvals.get(id)?.status).toBe("pending");
      await kernel.deny(id, undefined, { surface });
      expect(kernel.approvals.get(id)?.status).toBe("denied");
    }
  });

  it("is refused through the API with no word of what gave it, and taken as a press or from the command line", async () => {
    const post = (body: Record<string, unknown>) => handleApiRequest(kernel, { method: "POST", path: "/api/approve", body });
    const { id } = barred();
    expect((await post({ id })).body).toMatchObject({ ok: false });
    expect(kernel.approvals.get(id)?.status).toBe("pending");
    // An ask nobody waits on lapses at a yes, where one refused stays asked.
    await post({ id, keyed: false });
    expect(kernel.approvals.get(id)?.status).not.toBe("pending");
    const typed = barred();
    await post({ id: typed.id, via: "cli" });
    expect(kernel.approvals.get(typed.id)?.status).not.toBe("pending");
  });

  it("is never kept as an Always by a key, though a press keeps it", async () => {
    for (const [keyed, kept] of [[true, false], [false, true]] as const) {
      const a = kernel.approvals.enqueue({ tool: "files.write", args: { path: `menus/kept-${keyed}.md`, content: "Rye" }, riskTier: "risky", conversationId: chat, waits: true, assessed: judged, rule: { tool: "files.write", scope: `menus/kept-${keyed}.md`, project: null } });
      const waiting = kernel.approvals.waitFor(a.id, 60_000);
      const res = await kernel.approve(a.id, undefined, { surface: "dashboard", keyed, remember: true });
      expect(res.ok).toBe(true);
      expect(await waiting).toBe("approved");
      expect((res as { remembered?: boolean }).remembered === true, String(keyed)).toBe(kept);
    }
  });

  it("says what it must weigh on a Discord card and in a text too", () => {
    const req = approvalRequest(kernel, barred(), false);
    expect(approvalCard(req).content.split("\n")[0]).toMatch(/^⚠ It deletes or cancels something/);
    expect(approvalLines(req)[0]).toMatch(/^It deletes or cancels something/);
  });
});
