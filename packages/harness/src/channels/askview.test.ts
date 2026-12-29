import { describe, expect, it } from "vitest";

import { askLabel } from "@kos/shared";

import { barOf } from "../risk/beyondauto.js";
import { shellBeyondAuto } from "../risk/shellauto.js";
import { cardOf, type ToolRequest } from "./askview.js";

const req = (over: Partial<ToolRequest>): ToolRequest => ({ id: "7", text: "", tool: "files.write", args: { path: "menus/new-year.md" }, reason: "writes a file", ...over });
const lines = (over: Partial<ToolRequest>): string[] => (cardOf(req(over)).must ?? []).map((m) => `${m.id}: ${m.text}`);

describe("the lines a card must show", () => {
  it("leads with what a yes must weigh, says one reason", () => {
    expect(lines({ tool: "browser.act", args: { actions: [{ click: "@e1" }] }, reason: "acts on a checkout or payment page", barred: { reason: "acts on a checkout or payment page", category: "money" }, taint: [{ kind: "page", where: "portal.example.com" }], detached: "stopped", expiresAt: 5 })).toEqual([
      "bar: It may spend money: acts on a checkout or payment page.",
      expect.stringMatching(/^after: After reading/),
      "detached: The chat that asked has stopped; approving runs it now and the result goes to its chat.",
    ]);
    expect(lines({ tool: "mcp.mail.send_email", args: { to: "a@b.example" }, reason: "may send or publish something others see", barred: { reason: "may send or publish something others see", category: "sends" } })).toEqual(["bar: It sends or publishes something others see."]);
  });

  it("warns only of what is deleted, sent, paid or the like, and says one reason", () => {
    const run = { tool: "shell.run", args: { command: "git push --force" }, reason: "a command that may write" };
    const forced = { ...run, barred: { reason: "force-pushes", category: "deletes" as const } };
    expect(lines(forced)).toEqual(["bar: It deletes or cancels something: force-pushes."]);
    expect(cardOf(req(forced)).detail).toBe("A command that may write.");
    // How far it reaches is no second reason.
    expect(lines({ ...forced, reason: "a command that may write, outside this project, in the workspace root" })).toEqual(["bar: It deletes or cancels something: force-pushes.", "notice: Outside this project, in the workspace root."]);
    expect(lines({ ...run, args: { command: "git status" }, barred: { reason: "runs a command on KOS's machine", category: "other", plain: true } })).toEqual(["notice: A command that may write."]);
    // Only the general words are cut: any other reason stays whole.
    expect(lines({ ...forced, reason: "outside this project, in the bakery project" })).toEqual(["bar: It deletes or cancels something: force-pushes.", "notice: Outside this project, in the bakery project."]);
    const unread = { reason: "KOS can't tell what it changes", category: "unknown" as const };
    expect(lines({ tool: "python.run", args: { code: "x" }, reason: "a script that may write", barred: unread })).toEqual(["notice: A script that may write."]);
    expect(cardOf(req({ tool: "ovens.light", args: {}, reason: "risky tool", barred: unread })).must).toEqual([{ id: "bar", role: "weigh", tone: "quiet", text: "KOS can't tell what it changes." }]);
  });

  it.each([
    ["cp x/*.txt sub", "warn", "May write over files in “sub”."],
    ["cp -r x/sub docs", "warn", "May write over files in “docs/sub”."],
    ["mv old.md b.md", "warn", "Moves away “old.md”."],
    ["echo x > old.md", "warn", "It deletes or cancels something: overwrites “old.md”."],
    ["echo x > /etc/hosts", "warn", "Writes “/etc/hosts”, outside the workspace."],
    ["rm old.md", "warn", "It deletes or cancels something: runs rm."],
    ["git push", "warn", "It sends or publishes something others see: git push needs the network."],
    ["echo x >> old.md", "quiet", "Adds to “old.md”."],
    ["cp /etc/hosts new.md", "quiet", "Copies “/etc/hosts”, from outside the workspace."],
    ["PATH=x ls", "quiet", "Sets PATH."],
    ["git stash", "quiet", "Runs git stash that moves changes."],
    ["cp $A sub", "warn", "May write over files: cp with a word only the shell knows, which may be an option."],
    ["tsc --outDir /x", "warn", "Tsc pointed at “/x”, outside the workspace."],
    ["curl https://a.example", "general", "A command that may write."],
    ["echo x > new.md", "general", "A command that may write."],
    ["git status", "general", "A command that may write."],
  ])("says what KOS found of %s", (command, tone, text) => {
    const folders = ["sub", "docs", "docs/sub", "x", "x/sub"];
    const found = shellBeyondAuto(command, (p) => p === "old.md", ".", (p) => folders.includes(p)) || null;
    const card = cardOf(req({ tool: "shell.run", args: { command }, reason: "a command that may write", barred: barOf("shell.run", { command }, { judged: { beyond: found, reached: false, checkout: null } }) }));
    expect(card.must).toEqual([tone === "general" ? { id: "notice", role: "why", tone: "quiet", text } : { id: "bar", role: "weigh", tone, text }]);
    // The general words are never lost, nor said twice.
    expect(card.detail).toBe(tone === "general" ? undefined : "A command that may write.");
  });

  it.each([
    ["git checkout -- .", "warn", "It deletes or cancels something: git checkout, which can throw work away."],
    ["git checkout main", "warn", "It deletes or cancels something: git checkout, which can throw work away."],
    ["echo x > /t/checkout.md", "warn", "Writes “/t/checkout.md”, outside the workspace."],
    ["cp /t/invoice.md payment.md", "quiet", "Copies “/t/invoice.md”, from outside the workspace."],
    ["./checkout", "quiet", "Runs “./checkout”, a program by its path."],
    ["cat checkout.md", "quiet", "Names a payment or an amount."],
  ])("does not say that %s pays", (command, tone, text) => {
    const barred = barOf("shell.run", { command }, { judged: { beyond: shellBeyondAuto(command, () => false) || null, reached: false, checkout: null } });
    expect(cardOf(req({ tool: "shell.run", args: { command }, reason: "a command that may write", barred })).must).toEqual([{ id: "bar", role: "weigh", tone, text }]);
    expect(askLabel({ tool: "shell.run", args: { command }, barred })).toMatch(/^Run /);
  });

  it("still says that a page's checkout pays", () => {
    const args = { actions: [{ click: "@e1" }], open: "https://shop.example/checkout" };
    const barred = barOf("browser.act", args);
    expect(lines({ tool: "browser.act", args, reason: "clicks on the page", barred })[0]).toBe("bar: It may spend money: acts on a checkout or payment page.");
    expect(askLabel({ tool: "browser.act", args, barred })).toMatch(/^Pay on /);
  });

  it.each([
    ["may write anywhere in the workspace", { writes: "workspace" }, "a command that may write, may write anywhere in the workspace"],
    ["outside this project, in the bakery project", {}, "outside this project, in the bakery project"],
  ])("does not take a path for its own words: %s", (words, more, reason) => {
    const command = `echo x > '/t/${words}'`;
    const barred = barOf("shell.run", { command }, { judged: { beyond: shellBeyondAuto(command, () => false) || null, reached: false, checkout: null } });
    const card = cardOf(req({ tool: "shell.run", args: { command, ...more }, reason, barred }));
    expect(card.must?.map((m) => m.text.replace(/\.$/, "").toLowerCase())).toEqual([`writes “/t/${words}”, outside the workspace`, words]);
  });

  it("keeps every warning, note and tail the view holds, for any ask", () => {
    const secret = { handle: "mill", label: "Mill portal", kind: "login" as const, fields: ["password" as const], origin: "http://xn--mll-hoa.example", frameOrigins: [], surface: "kos-browser" as const, warnings: ["The page is not encrypted."], remember: [] };
    const asks: Partial<ToolRequest>[] = [
      { heldByTaint: true, taint: [{ kind: "page", where: "a.example" }], tool: "http.fetch", args: { url: "https://b.example" } },
      { tool: "browser.act", args: { actions: [{ click: "@e1" }] }, targets: { e1: { role: "button", name: "Cancel" } }, reason: "clicks on the page", barred: { reason: "clicks on the page", category: "other" } },
      { tool: "secrets.fill", args: { handle: "mill" }, secret, barred: { reason: "places a secret or shows your private data", category: "secret" } },
      { againAt: 5, timeZone: "UTC", detached: "unwaited" },
      { fullAccess: true, reason: "as good as full access" },
    ];
    for (const ask of asks) {
      const card = cardOf(req(ask));
      const said = (card.must ?? []).map((m) => m.text).join("\n");
      for (const line of [card.warns ? card.notice : undefined, card.after, card.detached, ...(card.secret?.warnings ?? [])]) if (line) expect(said).toContain(line);
    }
    expect(lines({ tool: "secrets.fill", secret })).toEqual(expect.arrayContaining(["bar: It places a secret or shows your private data.", "warn:0: The page is not encrypted.", expect.stringMatching(/^warn:1: .*look-alike letters/)]));
  });

  it("says what an Always keeps only where one is offered", () => {
    const rule = { tool: "files.write", scope: "dir:menus", project: null };
    expect(lines({ rule })).toContain("scope: Writing a file in menus, and in the folders under it, stops asking.");
    expect(lines({ rule, heldByTaint: true }).some((l) => l.startsWith("scope"))).toBe(false);
    expect(cardOf(req({ rule }))).not.toHaveProperty("alwaysKeeps");
  });
});

describe("how it is answered", () => {
  it("lets a key approve only where the host judged it, and says why where it may not", () => {
    expect(cardOf(req({ barred: null }))).toMatchObject({ barred: null });
    expect(cardOf(req({ barred: null }))).not.toHaveProperty("buttonNote");
    expect(cardOf(req({}))).not.toHaveProperty("barred");
    expect(cardOf(req({ barred: { reason: "deletes a file", category: "deletes" } })).buttonNote).toBe("Press Approve to approve.");
  });

  it("names yes and no by the ask, and remembers none that is its own each time", () => {
    expect(cardOf(req({ tool: "browser.handoff", args: { reason: "sign in" } })).answer).toEqual({ kind: "done", yes: "Done", no: "Can't", remember: false });
    expect(cardOf(req({ tool: "secrets.request", args: { kind: "login" } })).answer?.kind).toBe("add-secret");
    expect(cardOf(req({ rule: { tool: "files.write", scope: "dir:menus", project: null } })).answer).toEqual({ kind: "decide", yes: "Approve", no: "Deny", remember: true });
  });
});

it("sends a browser's keys as both keyboards have them, and a Mac's as the Mac's", () => {
  const keys = (tool: string, args: Record<string, unknown>): unknown[] => (cardOf(req({ tool, args })).steps ?? []).flat().filter((p) => "key" in p);
  expect(keys("browser.act", { actions: [{ press: "Meta+Shift+t" }] })).toEqual([{ key: expect.any(String), caps: { mac: "⇧⌘T", other: "Shift+Ctrl+T" } }]);
  expect(keys("computer.act", { actions: [{ action: "key", text: "cmd+q" }] })).toEqual([{ key: "⌘Q" }]);
});
