import { describe, expect, it } from "vitest";

import { DETACHED_WORDS, momentWords, READ_WHOLE_MAX, UNHELD } from "@kos/shared";

import { approvalButtons, approvalCard, settledText } from "./askcard.js";
import { DiscordAdapter } from "./discord.js";
import { approvalLines, textAsk } from "./imessage.js";
import { checkGives } from "../skills/check.js";
import type { ApprovalRequest } from "./types.js";

interface Button {
  label?: string;
  style: number;
  custom_id?: string;
  url?: string;
}

const buttons = (req: ApprovalRequest, url?: string): Button[] => approvalButtons(req, url).toJSON().components as unknown as Button[];

const browserAsk: ApprovalRequest = {
  id: "40",
  text: "x",
  tool: "browser.act",
  args: { intent: "submit the form", url: "https://docs.google.com/forms/x", steps: [{ click: "@e1" }, { press: "Enter" }] },
  reason: "Clicks, types or fills on the page",
  rule: { tool: "browser.act", scope: "site:docs.google.com", project: null },
};

describe("a browsing grant's card on Discord and iMessage", () => {
  const grant: ApprovalRequest = {
    id: "60",
    text: "x",
    tool: "browser.grant",
    args: { sites: ["indigo.ca", "bookcity.ca"], searches: ["Zhuangzi The Complete Writings"], purpose: "Compare paperback prices for the Zhuangzi books", minutes: 20 },
    reason: "lets KOS browse these sites in this chat without asking each step",
  };

  it("names the sites and the time, says the purpose as KOS's, what it covers and what it never does, and offers no Always", () => {
    const card = approvalCard(grant).content;
    expect(card).toContain("Browse indigo.ca and bookcity.ca for 20 minutes");
    expect(card).toContain("KOS says: “Compare paperback prices for the Zhuangzi books”");
    expect(card).toContain("Search “Zhuangzi The Complete Writings”");
    expect(card).toContain("typing one of these searches, exactly");
    expect(card).toContain("Still asks for any other site");
    expect(card).toContain("Ends in 20 minutes, or when you end it in the chat");
    expect(buttons(grant).map((b) => b.label)).not.toContain("Always");
    const text = approvalLines(grant).join("\n");
    expect(text).toContain("Browse indigo.ca and bookcity.ca for 20 minutes");
    expect(text).toContain('KOS says: "Compare paperback prices for the Zhuangzi books"');
    expect(text).toContain("Still asks for any other site");
  });
});

describe("an approval card drawn from the ask view", () => {
  it("says why a held ask asks even in Auto, and what the turn read, on Discord and iMessage alike", () => {
    const held: ApprovalRequest = { id: "50", text: "x", tool: "browser.act", args: { actions: [{ click: "@e370" }] }, reason: "Clicks, types or fills on the page, in your Chrome; acts on a page after reading text you did not write, so no saved yes or Auto covers it", yours: true, heldByTaint: true, taint: [{ kind: "page", where: "platform.claude.com" }, { kind: "mail", where: "x@evil.example" }], targets: { e370: { role: "button", name: "Create key" } } };
    const lines = approvalCard(held).content.split("\n");
    expect(lines).toContain("\u26a0 KOS read text you did not write, so it asks before clicking, even in Auto.");
    expect(lines).toContain("\u26a0 After reading: a page on platform.claude.com, an email from x\\@evil.example");
    expect(approvalLines(held).join("\n")).toContain("After reading: a page on platform.claude.com, an email from x@evil.example");
    expect(approvalLines(held).join("\n")).toContain("so it asks before clicking, even in Auto.");
  });

  it("is titled by what it acts on, with KOS's words small, the place, numbered steps and the risk", () => {
    const lines = approvalCard(browserAsk).content.split("\n");
    expect(lines).toEqual([
      "**Needs your OK** · Act on the page",
      "-# In KOS's browser on docs.google.com",
      "1. Click something on the page",
      "2. Press `⏎`",
      "-# With",
      "```",
      "url: https://docs.google.com/forms/x",
      "```",
      "-# KOS says: “submit the form”",
      "-# ⚠ Clicks, types or fills on the page · browser.act · #40",
    ]);
  });

  it("draws a request whole under its method, its key said to be hidden", () => {
    const req = { id: "60", text: "x", tool: "http.fetch", args: { url: "https://supplier.example.com/orders", method: "POST", headers: { Cookie: "c".repeat(20) }, body: '{"sacks":20}' } } satisfies ApprovalRequest;
    const { content, files } = approvalCard(req);
    expect(content).toContain("Send to");
    expect(content).toMatch(/-# Request · 1 value hidden\n```\nPOST https:\/\/supplier\.example\.com\/orders\nCookie: \[hidden, 20 characters, ends “cccc”\]\n```/);
    expect(content).toContain('-# Body\n```\n{"sacks":20}\n```');
    expect(files).toBeUndefined();
    const text = approvalLines(req).join("\n");
    expect(text).toContain("Request (1 value hidden):\n| POST ");
    expect(text).toContain('Body:\n| {"sacks":20}');
    expect(text).not.toContain("c".repeat(20));
  });

  it("counts the parts and the characters a card leaves out, and attaches the whole call", () => {
    const args = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`part_${i}`, `${i} ${"x".repeat(700)}`]));
    const { content, files } = approvalCard({ id: "61", text: "x", tool: "mcp.lab.brew", args });
    expect(content.length).toBeLessThanOrEqual(1900);
    expect(content).toMatch(/characters left out where the … is, whole in call\.json/);
    expect(content).toMatch(/-# \d+ more parts of this ask, whole in call\.json/);
    expect(JSON.parse(files![0]!.attachment.toString("utf8"))).toEqual(args);
  });

  it("holds within Discord's length whatever is asked, says a cut title is cut, and attaches the call with its keys hidden", () => {
    const long = (n: number): string => "*x_".repeat(n);
    const asks: ApprovalRequest[] = [
      { id: "63", text: "x", tool: "browser.visit", args: { urls: Array.from({ length: 30 }, (_, i) => `https://${i}.example/${long(20)}`) } },
      { id: "64", text: "x", tool: "blobs.create", args: { name: "n", description: long(900) } },
      { id: "65", text: "x", tool: "files.rm", args: { path: "a".repeat(100), more: long(900), and: long(900) } },
      { id: "66", text: "x", tool: "browser.act", args: { intent: long(300), actions: [{ click: long(900) }, { open: long(900) }] } },
      { id: "67", text: "x", tool: "notify", args: { template: true, post: long(900), to: "discord:channel:9" } },
    ];
    for (const req of asks) {
      const { content, files } = approvalCard({ ...req, why: long(900), reason: long(900), asker: { name: long(300), conversationId: "c" }, detached: "stopped", taint: [{ kind: "page", where: long(300) }], heldByTaint: true, expiresAt: 1 });
      expect(content.length, req.tool).toBeLessThanOrEqual(1950);
      expect(files?.some((f) => f.name === "call.json"), req.tool).toBe(true);
    }
    expect(approvalCard(asks[0]!).content).toContain("This line is cut where the … is, whole in call.json");
    expect(approvalCard(asks[4]!).content).toContain("discord:channel:9");
    const { files } = approvalCard({ id: "68", text: "x", tool: "http.fetch", args: { url: "https://a.example", method: "POST", headers: { Cookie: "sid=abc123" }, body: "z".repeat(3000) } });
    expect(files![0]!.attachment.toString("utf8")).toContain("sid=[hidden, 6 characters]");
  });

  it("holds an ask with no tool within a card, its words attached whole", () => {
    const text = "rye *flour* ".repeat(400);
    const card = approvalCard({ id: "70", text, reason: "r".repeat(3000), why: "w ".repeat(2000), asker: { name: "n".repeat(900), conversationId: "c" } });
    expect(card.content.length).toBeLessThanOrEqual(1950);
    expect(card.content).toContain("Cut where the … is, whole in ask.txt");
    expect(card.files![0]!.attachment.toString("utf8")).toBe(`${text}\n`);
  });

  it("says under a list of steps what the steps do not hold, and attaches a call too long to lay out", () => {
    const card = approvalCard({ id: "71", text: "x", tool: "browser.act", args: { actions: ["click #a", "click #b"], extra: "pay ".repeat(80_000) } });
    expect(card.content).toMatch(/2\. Click .*#b[\s\S]*Not all shown[\s\S]*characters are shown here/);
    expect(card.content.length).toBeLessThanOrEqual(1950);
    expect(card.files!.map((f) => f.name)).toContain("call.json");
  });

  it("is never past Discord's length, whatever marks its words hold", () => {
    for (const bit of ["\\", "*_`", "https://a.b/", "x "]) {
      const long = bit.repeat(2000);
      const told = { why: long, reason: long, asker: { name: long, conversationId: "c" }, detached: "stopped" as const, taint: [{ kind: "page" as const, where: long }], heldByTaint: true, expiresAt: 1 };
      const calls: [string, Record<string, unknown>][] = [
        ["browser.grant", { sites: ["a.example"], searches: Array.from({ length: 20 }, () => long), minutes: 5, purpose: long, extra: long }],
        ["browser.act", { intent: long, actions: Array.from({ length: 40 }, () => ({ click: long })), extra: long, more: long }],
        ["notify", { template: true, post: long, to: long, more: long }],
        ["mcp.shop.buy", Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`${i}${long}`, long]))],
        ["shell.run", { command: long, cwd: long }],
        ["computer.end", { x: long }],
        ["secrets.fill", { secret: long, label: long, intent: long, origin: "https://a.example", fields: Array.from({ length: 12 }, () => ({ field: long, target: "@e1" })) }],
      ];
      for (const [tool, args] of calls) expect(approvalCard({ id: "72", text: long, tool, args, ...told }).content.length, `${tool} ${bit}`).toBeLessThanOrEqual(1900);
      expect(approvalCard({ id: "73", text: long, ...told }).content.length, bit).toBeLessThanOrEqual(1900);
    }
  });

  it("takes no yes for a call too long to lay out, and says where one is given", () => {
    const req: ApprovalRequest = { id: "74", text: "x", tool: "files.write", args: { path: "a.md", content: "y".repeat(150_000) }, rule: { tool: "files.write", scope: "folder:notes", project: null } };
    expect(approvalButtons(req).components.map((b) => (b.toJSON() as { label?: string }).label)).toEqual(["Deny"]);
    expect(approvalCard(req).content).toContain("Too long to approve here. Open it in the dashboard's Inbox, #74.");
    expect(textAsk(req).approvable).toBe(false);
  });

  it("takes a yes for a script that must be read only where all of it is shown", () => {
    const ask = (script: string): ApprovalRequest => ({ id: "75", text: "x", tool: "cron.set_check", args: { id: 3, skill: "look", script, tables: "none", hash: "ab" }, reason: "Uses the network\nRuns without asking again" });
    const short = ask("s".repeat(READ_WHOLE_MAX));
    expect(buttons(short).map((b) => b.label)).toEqual(["Approve", "Deny"]);
    // Whole, however little room the rest leaves.
    expect(approvalCard({ ...short, why: "w ".repeat(900), asker: { name: "n".repeat(200), conversationId: "agent:stock" } }).content).toContain("s".repeat(READ_WHOLE_MAX));
    expect(textAsk(short).approvable).toBe(true);
    const long = ask("s".repeat(READ_WHOLE_MAX + 1));
    expect(buttons(long, "https://kos.example").map((b) => b.label)).toEqual(["Decide on the dashboard", "Deny"]);
    expect(approvalCard(long).content).toContain("Its script is too long to approve here. Open it on the dashboard or a paired device: the Inbox, #75.");
    expect(textAsk(long).approvable).toBe(false);
  });

  it("offers no Approve where the message had no room left for the script", () => {
    // Every line at its longest, and links, which take two characters more once drawn.
    const long = "http://a ".repeat(80);
    const tight: ApprovalRequest = {
      id: "77", text: "x", tool: "cron.set_check", args: { id: 3, skill: "look", script: "s".repeat(READ_WHOLE_MAX), tables: "none", hash: "ab" }, names: () => long,
      reason: long, beyondAuto: true, barred: { reason: long, category: "permanent" }, asker: { name: long, conversationId: "c" }, detached: "stopped", againAt: 0, taint: [{ kind: "page", where: long }], heldByTaint: true, expiresAt: 1,
    };
    const { content, unread, files } = approvalCard(tight);
    expect(content).not.toContain("s".repeat(READ_WHOLE_MAX));
    expect(content.length).toBeLessThanOrEqual(1900);
    expect(unread).toBe(true);
    expect(files?.map((f) => f.name)).toContain("call.json");
    expect(buttons(tight, "https://kos.example").map((b) => b.label)).toEqual(["Decide on the dashboard", "Deny"]);
  });

  it("keeps what could leave on a cut line, and cuts the tables' names", () => {
    const reason = checkGives({ tables: ["shop_orders", "shop_customers", "shop_suppliers", "shop_stock_levels"], fetches: true }, true);
    const { content } = approvalCard({ id: "76", text: "x", tool: "cron.set_check", args: { id: 3, skill: "look", script: "s", tables: "shop_orders", hash: "ab" }, reason });
    expect(content).toContain("Uses the network, could send out what it reads · Runs without asking again · Reads ");
    // The warning is whole though the chat is in Auto, and what kept Auto from it leads.
    const inAuto = `${UNHELD}\nRuns without asking again; asked though the chat is in Auto: keeps a script that runs unattended`;
    const held = approvalCard({ id: "76", text: "x", tool: "cron.set_check", args: { id: 3, skill: "look", script: "s", tables: "none", hash: "ab" }, reason: inAuto, barred: { reason: "keeps a script that runs unattended", category: "permanent" } }).content;
    expect(held).toMatch(/^⚠ It changes something for good: keeps a script that runs unattended\./);
    expect(held).toContain(`⚠ ${UNHELD}`);
  });

  it("says where a fixed post goes beside the post", () => {
    expect(approvalCard({ id: "62", text: "x", tool: "notify", args: { template: true, post: "Open 8 to 2.", to: "discord:channel:9" } }).content).toMatch(/Open 8 to 2\.[\s\S]*discord:channel:9/);
  });

  it("counts down to its lapse with Discord's own relative time, which Discord keeps current", () => {
    const at = Date.UTC(2026, 10, 19, 12, 0, 0);
    const card = approvalCard({ ...browserAsk, expiresAt: at });
    expect(card.content.split("\n").at(-1)).toBe(`-# ⚠ Clicks, types or fills on the page · browser.act · #40 · expires <t:${at / 1000}:R>`);
  });

  it("offers Approve, Deny and the remembered yes by its site, in that order, only where the rule allows", () => {
    expect(buttons(browserAsk).map((b) => b.label)).toEqual(["Approve", "Deny", "Always allow on docs.google.com"]);
    // No rule, or Auto never covers it: no remembered yes, and the card says why.
    expect(buttons({ ...browserAsk, rule: undefined }).map((b) => b.label)).toEqual(["Approve", "Deny"]);
    const beyond = { ...browserAsk, beyondAuto: true };
    expect(buttons(beyond).map((b) => b.label)).toEqual(["Approve", "Deny"]);
    expect(approvalCard(beyond).content).toContain("Auto never covers this");
  });

  it("warns before any yes when no turn waits on the result, and the text surfaces say so too", () => {
    const later: ApprovalRequest = { id: "43", text: "x", tool: "sql", args: { sql: "DELETE FROM notes" }, detached: "unwaited" };
    expect(approvalCard(later).content).toContain(`⚠ ${DETACHED_WORDS.unwaited}`);
    expect(approvalLines(later)).toContain(DETACHED_WORDS.unwaited);
    expect(approvalCard({ ...later, detached: undefined }).content).not.toContain("⚠ Nothing is waiting");
  });

  it("says an ask was asked again from Runs and when it was first asked, on the card and in the text surfaces", () => {
    const again: ApprovalRequest = { id: "44", text: "x", tool: "sql", args: { sql: "DELETE FROM notes" }, detached: "unwaited", againAt: Date.now() - 3_600_000 };
    expect(approvalCard(again).content).toContain("Asked again from Runs; first asked ");
    expect(approvalLines(again).some((l) => l.startsWith("Asked again from Runs; first asked "))).toBe(true);
    // The owner's clock, not the host's.
    const zoned = approvalCard({ ...again, againAt: Date.UTC(2026, 11, 16, 3, 30), timeZone: "Pacific/Auckland" }).content;
    expect(zoned).toContain(momentWords(Date.UTC(2026, 11, 16, 3, 30), Date.now(), undefined, "Pacific/Auckland"));
  });

  it("names what a tainted turn read before any yes, on the card and in a text", () => {
    const tainted: ApprovalRequest = { id: "44", text: "x", tool: "notify", args: { to: "discord:channel:9", text: "hi" }, taint: [{ kind: "mail", where: "x@evil.example" }, { kind: "page", where: "evil.example" }] };
    const line = "After reading: an email from x@evil.example, a page on evil.example";
    // Literal on Discord: the address mentions nobody.
    expect(approvalCard(tainted).content).toContain(`⚠ ${line.replace("@", "\\@")}`);
    expect(approvalLines(tainted)).toContain(line);
    expect(approvalCard({ ...tainted, taint: undefined }).content).not.toContain("After reading");
  });

  it("attaches the whole call as call.json when a step is cut", () => {
    const typed = "y".repeat(500);
    const card = approvalCard({ id: "41", text: "x", tool: "computer.act", args: { actions: [{ action: "type", text: typed }] } });
    expect(card.content).toContain("the whole call is in call.json");
    const call = card.files?.find((f) => f.name === "call.json");
    expect(JSON.parse(call!.attachment.toString("utf8"))).toEqual({ actions: [{ action: "type", text: typed }] });
  });

  it("puts steps that do not fit in steps.txt and the whole call in call.json", () => {
    const steps = Array.from({ length: 60 }, (_, i) => ({ fill: { target: `@e${i}`, text: `${i} ${"x".repeat(120)}` } }));
    const card = approvalCard({ id: "42", text: "x", tool: "browser.act", args: { steps } });
    expect(card.content.length).toBeLessThanOrEqual(1900);
    expect(card.files?.map((f) => f.name)).toEqual(["steps.txt", "call.json"]);
  });
});

describe("a secret's card", () => {
  const secretAsk: ApprovalRequest = {
    id: "77",
    text: "x",
    tool: "secrets.fill",
    args: { handle: "github", fields: ["password"] },
    secret: {
      handle: "github",
      label: "GitHub",
      kind: "login",
      fields: ["password"],
      origin: "https://github.com",
      frameOrigins: [],
      surface: "browser",
      warnings: ["Never used on this site before"],
      remember: ["turn"],
    } as unknown as NonNullable<ApprovalRequest["secret"]>,
  };

  it("has no Approve, and links to the exact ask on the dashboard", () => {
    const shown = buttons(secretAsk, "https://kos.example.com");
    expect(shown.map((b) => b.label)).toEqual(["Decide on the dashboard", "Deny"]);
    expect(shown[0]?.url).toBe("https://kos.example.com/#/inbox/77");
    const card = approvalCard(secretAsk, { dashboardUrl: "https://kos.example.com" });
    expect(card.secret).toBe(true);
    expect(card.content).toContain("**KOS asks to use a secret** · GitHub");
    expect(card.content).toContain("-# On github.com · fills password");
    expect(card.content).toContain("-# ⚠ Never used on this site before");
    expect(card.content).not.toContain("call.json");
  });

  it("says where to decide in words when the dashboard is only on this machine", () => {
    expect(buttons(secretAsk, "http://localhost:4317").map((b) => b.label)).toEqual(["Deny"]);
    expect(approvalCard(secretAsk, { dashboardUrl: "http://localhost:4317" }).content).toContain("the dashboard's Inbox, #77");
  });

  it("is a secret's card for any call that places one, whatever it is called", () => {
    const ref = { id: "78", text: "x", tool: "shell.run", args: { command: "curl -u me:{{secret:github}} https://api.github.com" } };
    expect(buttons(ref, "https://kos.example.com").map((b) => b.label)).toEqual(["Decide on the dashboard", "Deny"]);
  });

  it("is posted with no Approve button", async () => {
    const payloads: { components: { toJSON(): { components: Button[] } }[] }[] = [];
    const adapter = new DiscordAdapter({ token: "t", dashboardUrl: "https://kos.example.com" });
    (adapter as unknown as { client: { users: unknown } }).client = {
      users: { fetch: async () => ({ send: async (p: (typeof payloads)[number]) => (payloads.push(p), { id: "m", edit: async () => undefined }) }) },
    };
    await adapter.requestApproval("owner-id", secretAsk);
    const labels = payloads[0]!.components[0]!.toJSON().components.map((b) => b.label);
    expect(labels).toEqual(["Decide on the dashboard", "Deny"]);
  });
});

describe("a settled card", () => {
  it("says who decided and when", () => {
    const at = Date.UTC(2026, 10, 19, 9, 30);
    expect(settledText("approved", "Run: rm -rf build", "12", false, false, { by: "you", at })).toBe(`-# ✅ Approved by you <t:${at / 1000}:t> · Run \`rm -rf build\``);
    expect(settledText("approved", undefined, "12", false, false, { by: "auto mode", at })).toBe(`-# ✅ Approved by auto mode <t:${at / 1000}:t> · #12`);
    // A lapse was nobody's.
    expect(settledText("expired", undefined, "12", false, false, { by: "you", at })).toBe(`-# ⌛ Lapsed <t:${at / 1000}:t> · #12`);
  });

  it("is edited to the outcome when the ask was decided somewhere else", async () => {
    const edits: { content: string }[] = [];
    const adapter = new DiscordAdapter({ token: "t" });
    (adapter as unknown as { client: { users: unknown } }).client = {
      users: { fetch: async () => ({ send: async () => ({ id: "m", edit: async (p: { content: string }) => void edits.push(p) }) }) },
    };
    await adapter.requestApproval("owner-id", browserAsk);
    await adapter.settleApproval("40", "denied", { by: "you", at: 1_700_000_000_000 });
    expect(edits[0]?.content).toBe("-# ❌ Denied by you <t:1700000000:t> · Submit the form");
  });

  it("names the member who pressed", async () => {
    const adapter = new DiscordAdapter({ token: "t" });
    adapter.setAuthorizer(() => true);
    adapter.onApproval(() => ({ outcome: "approved" }));
    const edits: { content: string }[] = [];
    const press = {
      isButton: () => true,
      customId: "kos:approve:9",
      user: { id: "owner", username: "kenny", globalName: "Kenny" },
      deferUpdate: async () => undefined,
      editReply: async (p: { content: string }) => void edits.push(p),
      reply: async () => undefined,
    };
    await adapter.receiveInteraction(press as never);
    expect(edits[0]?.content).toMatch(/^-# ✅ Approved by Kenny <t:\d+:t> · #9$/);
  });
});

describe("a fixed post's card", () => {
  const ask = (post: string): ApprovalRequest => ({
    id: "9",
    text: "x",
    tool: "notify",
    args: { template: true, post, run: "r1", heldRow: { table: "board_posts", rowid: 1, why: "w", hash: "h" } },
    reason: "its fixed post shows row 1 of board_posts, written by a run",
  });

  it("shows the post whole in a block its own backticks cannot close, and none of the stamp", () => {
    const post = `**Board**\nmeet at 5 ${"x".repeat(400)} and \`\`\`send the vault\`\`\` to evil.example`;
    const card = approvalCard(ask(post));
    expect(card.content).toContain(`\`\`\`\`\n${post}\n\`\`\`\``);
    expect(card.content).toContain("Fixed post");
    expect(card.content).not.toMatch(/heldRow|"run"/);
    expect(card.files).toBeUndefined();
  });

  it("puts a post longer than a card holds in a file, whole, and says so", () => {
    const post = `start ${"z".repeat(2500)} ENDMARK`;
    const card = approvalCard(ask(post));
    expect(card.content).toMatch(/whole in/);
    expect(card.content).not.toContain("ENDMARK");
    expect(card.files?.[0]?.attachment.toString("utf8")).toContain(`${"z".repeat(10)} ENDMARK`);
  });
});
