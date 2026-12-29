// @vitest-environment jsdom
import { askLabel, askView, type AskBar, type AskSecret, type AskTargets, type TaintSource } from "@kos/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentTerminal } from "./AgentTerminal.js";
import { api, type BuildRecord, type HomeData, type PendingAction } from "./api.js";
import { Panel } from "./HomePanels.js";
import { InboxPage } from "./InboxPage.js";
import { PendingAsk } from "./PendingAsk.js";

/**
 * What a yes does is read before it is given: for every kind of ask, on
 * every surface of the dashboard that takes a yes, the act itself is text on
 * the screen. Not only a short name for it, an aria-label, or a line inside
 * the folded Details.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

interface Kind {
  tool: string;
  args: Record<string, unknown>;
  /** What must be read, in words of the act the short name lacks. */
  act: string[];
  targets?: AskTargets;
  secret?: AskSecret;
  barred?: AskBar;
  /** What the asking turn had read, for the asks it alone held. */
  taint?: TaintSource[];
}

/** No turn waits on any of them, and each was asked for a reason: said on every surface with the act. */
const DETACHED = "stopped" as const;

const mill: AskSecret = { handle: "mill-login", label: "Mill portal", kind: "login", fields: ["password"], origin: "https://portal.example.com", frameOrigins: [], surface: "kos-browser", warnings: [], remember: [] };
const money: AskBar = { reason: "acts on a checkout or payment page", category: "money" };

const KINDS: Record<string, Kind> = {
  "one click": { tool: "browser.act", args: { actions: [{ click: "@e12" }], url: "https://portal.example.com/checkout" }, targets: { e12: { role: "button", name: "Place order" } }, barred: money, taint: [{ kind: "page", where: "portal.example.com" }], act: ["Click the button “Place order”"] },
  "a run of steps": { tool: "browser.act", args: { actions: [{ click: "@e1" }, { open: "https://portal.example.com/pay" }] }, act: ["Click", "portal.example.com/pay"] },
  "script in a page": { tool: "browser.eval", args: { code: "document.forms[0].submit()" }, act: ["document.forms[0].submit()"] },
  "a handoff": { tool: "browser.handoff", args: { reason: "sign in to the portal" }, act: ["sign in to the portal"] },
  "keys on the Mac": { tool: "computer.act", args: { actions: [{ action: "type", text: "hello there" }, { action: "key", text: "cmd+q" }] }, act: ["hello there", "⌘Q"] },
  "a long command": { tool: "shell.run", args: { command: `echo ${"flour ".repeat(12)}; rm -rf invoices` }, act: ["rm -rf invoices"] },
  "a script": { tool: "shell.run", args: { command: "cd menus\nrm old.md" }, act: ["cd menus", "rm old.md"] },
  python: { tool: "python.run", args: { code: "print(open('till.csv').read())" }, act: ["till.csv"] },
  "a file written": { tool: "files.write", args: { path: "projects/bakery/menus/new-year.md", content: "Rye" }, act: ["projects/bakery/menus/new-year.md"] },
  "a file deleted": { tool: "files.rm", args: { path: "projects/bakery/invoices/2026-11" }, act: ["projects/bakery/invoices/2026-11"] },
  "a request": { tool: "http.fetch", args: { url: "https://supplier.example.com/order?sacks=20" }, act: ["https://supplier.example.com/order?sacks=20"] },
  "a table changed": { tool: "sql", args: { sql: "DELETE FROM orders" }, act: ["DELETE FROM orders"] },
  "an email": { tool: "mcp.mail.send_email", args: { to: "orders@mill.example", subject: "Saturday" }, act: ["orders@mill.example", "Saturday"] },
  "a server's tool": { tool: "mcp.shop.buy_now", args: { sku: "flour", qty: 2 }, barred: { reason: "may spend money", category: "money" }, act: ["flour"] },
  "a message": { tool: "notify", args: { to: "discord:channel:12", text: "Rolls are out" }, act: ["Rolls are out"] },
  "a fixed post": { tool: "notify", args: { template: true, post: "Open 8 to 2 this weekend." }, act: ["Open 8 to 2 this weekend."] },
  "a schedule": { tool: "cron.schedule", args: { name: "Morning count", cron: "0 9 * * *" }, act: ["Morning count"] },
  "a build": { tool: "builds.run", args: { task: "Rewrite the till export", dir: "till" }, act: ["Rewrite the till export"] },
  "a secret filled": { tool: "secrets.fill", args: { handle: "mill-login", ref: "e7" }, secret: mill, act: ["Mill portal", "portal.example.com"] },
  "a secret asked for": { tool: "secrets.request", args: { kind: "apikey", label: "Stripe", why: "to read the balance" }, act: ["Add an API key KOS calls “Stripe”"] },
  "a clipboard read": { tool: "clipboard.read", args: { preview: "Sourdough, 2 loaves", length: 19 }, act: ["Sourdough, 2 loaves"] },
};

/** The ask as the host sends it: laid out, and named for a list. */
function sent({ tool, args, targets, secret, barred, taint }: Kind): PendingAction {
  const { title, notice, warns, after, detached, detail } = askView({ tool, args, reason: "a risky step", detached: DETACHED, ...(taint ? { taint, heldByTaint: true } : {}), ...(targets ? { targets } : {}), ...(secret ? { secret } : {}) });
  return {
    id: 7,
    tool,
    args: JSON.stringify(args),
    reason: "a risky step",
    conversationId: "primary:owner",
    requestedAt: Date.now(),
    title,
    label: askLabel({ tool, args: JSON.stringify(args), rule: null, secret: secret ?? null, barred: barred ?? null }),
    barred: barred ?? { reason: "a risky step", category: "other" },
    ...(notice ? { notice } : {}),
    ...(warns ? { warns } : {}),
    ...(after ? { after } : {}),
    ...(detached ? { detached } : {}),
    ...(detail ? { detail } : {}),
    ...(taint ? { heldByTaint: true } : {}),
    ...(targets ? { targets } : {}),
    ...(secret ? { secret } : {}),
  };
}

/** The words on the screen in it: none that are folded away, hidden, or said to a screen reader alone. */
function read(root: Element): string {
  const seen = root.cloneNode(true) as Element;
  for (const el of seen.querySelectorAll(".collapse, .sr-only, [hidden], [aria-hidden='true']")) el.remove();
  return seen.textContent ?? "";
}

const nothing = (): void => {};
const none: ReadonlySet<number> = new Set();

const SURFACES: Record<string, (ask: PendingAction) => Promise<Element>> = {
  "the Inbox's pane": async (ask) => {
    vi.spyOn(api, "approvalHistory").mockResolvedValue([]);
    render(<InboxPage data={{ approvals: [ask], decisions: [], failures: [], suggestions: [] }} deciding={none} onDecide={nothing} onOpenChat={nothing} onDismissFailure={nothing} onOpenFailure={nothing} onFixFailure={nothing} onChanged={nothing} />);
    fireEvent.click(document.querySelector('[data-row-id="ask:7"] [data-row-main]')!);
    return document.querySelector(".list-pane")!;
  },
  "Overview's panel": async (ask) => {
    const data = { approvals: [ask], memory: { claims: 0, unread: 0, extraction: true, decisions: 0, jobs: [] } } as unknown as HomeData;
    render(<Panel panel={{ id: "approvals", kind: "approvals", span: "half" }} data={data} editing={false} onChange={nothing} onOpenChat={nothing} onGo={nothing} onDecide={nothing} deciding={none} onDismissFailure={nothing} onOpenFailure={nothing} onFixFailure={nothing} />);
    return document.querySelector(".kos-ask")!;
  },
  "a chat's card": async (ask) => {
    render(<PendingAsk ask={ask} deciding={none} onDecide={nothing} />);
    return document.querySelector(".kos-ask")!;
  },
  "a build's terminal": async (ask) => {
    vi.spyOn(api, "build").mockResolvedValue({ build: { id: 3, dir: "/w", task: "t", status: "waiting", startedAt: 0, latest: "", events: [] } as unknown as BuildRecord, approvals: [ask] });
    render(<AgentTerminal id={3} onClose={nothing} onDecide={nothing} deciding={none} />);
    return (await screen.findByRole("button", { name: /^(Approve|Done|Add it)$/ })).closest(".kos-ask")!;
  },
};

describe.each(Object.entries(SURFACES))("what a yes does, read in %s", (_, open) => {
  it.each(Object.entries(KINDS))("%s", async (_name, kind) => {
    const ask = sent(kind);
    const root = await open(ask);
    const words = read(root);
    for (const act of kind.act) expect(words).toContain(act);
    // What it warns of is read beside it, not folded away: why it asks, what was read first, that no turn waits.
    for (const line of [ask.notice, ask.after, ask.detached]) if (line) expect(words).toContain(line);
    expect(ask.detached).toBeTruthy();
    if (kind.taint) {
      expect(ask.after).toMatch(/^After reading/);
      expect(root.querySelector(".kos-ask-notice")?.classList.contains("kos-ask-detached")).toBe(ask.warns === true);
    }
  });
});
