import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";

import { chromePage } from "./chromepage.js";

/**
 * What the suites of the list pages' and Settings' widths share: the
 * dashboard as main.tsx draws it, over phonetaps' made-up answers with many
 * rows laid over them, and where things are on it.
 */

export const SHOTS = process.env["KOS_SNAPSHOT_DIR"];

/** The dashboard as main.tsx draws it, its reads answered from the fixture. */
const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, domMax } from "motion/react";
import { App } from "./App.js";
import { startHistory } from "./navhistory.js";
import kitCss from "@kos/kit/kit.css";
import barsCss from "@kos/kit/scrollbars.css";
import appCss from "./styles.css";
import touchCss from "./touch.css";
const style = document.createElement("style");
style.textContent = kitCss + barsCss + appCss + touchCss;
document.head.append(style);
const theme = new URLSearchParams(location.search).get("theme") ?? "dark";
localStorage.setItem("kos.theme", theme);
document.documentElement.dataset.theme = theme;
const answers = { ...window.ANSWERS, ...window.FEW?.[new URLSearchParams(location.search).get("rows")] };
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const key = url.pathname + url.search;
  const known = key in answers || url.pathname in byPath;
  if (!known && (init?.method ?? "GET") === "GET") return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
  const body = key in answers ? answers[key] : url.pathname in byPath ? byPath[url.pathname] : {};
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
};
window.EventSource = class { close() {} addEventListener() {} };
window.WebSocket = class { close() {} addEventListener() {} send() {} };
startHistory(window);
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax, strict: true }, h(App)));
`;

/** The fixture's day, so times read the same on every run. */
const OPENED = "2026-12-17T01:00:00Z";

type Rec = Record<string, unknown>;
type Answers = Record<string, unknown>;
const AT = 1797467887000;
const DAY = 86_400_000;

/** `n` of these, each as `more` says it differs. */
const many = (from: readonly Rec[], n: number, more: (i: number, of: Rec) => Rec): Rec[] => Array.from({ length: n }, (_, i) => ({ ...from[i % from.length]!, ...more(i, from[i % from.length]!) }));

/** Phonetaps' answers with enough rows on every page to scroll, and projects of every shape. */
function answersOf(base: Answers): Answers {
  const list = (path: string, key?: string): Rec[] => (key ? (base[path] as Rec)[key] : base[path]) as Rec[];
  const project = (id: number, name: string, type: string, description: string | null, more: Rec = {}): Rec => ({ id, name, slug: name.toLowerCase().replace(/\W+/g, "-"), type, status: "active", description, colour: null, module: null, createdAt: AT - 40 * DAY, lastTouchedAt: AT - id * 3_600_000, tableCount: id % 3, ...more });
  const projects = [
    project(2, "Bakery", "tracker", "Orders, suppliers and the weekend menu, with what each order costs and who is waiting on an answer."),
    project(3, "Garden", "notes", null),
    project(4, "Home reno", "budget", "Quotes and the budget.", { colour: "#e0a23c" }),
    project(5, "Reading list", "list", null),
    project(6, "Taxes", "tracker", "Receipts by month."),
    project(7, "A very long project name that has to end in dots on its card", "notes", null),
    // Enough that the cards run past the window's foot, and one whose column goes is on another line.
    ...many([project(8, "Orchard", "notes", "What was planted, and when.")], 24, (i) => ({ id: 8 + i, name: `Orchard ${i + 1}`, slug: `orchard-${i + 1}` })),
    list("/api/projects").find((p) => p["type"] === "system")!,
  ];
  const pages = list("/api/pages").map((p, i) => (i === 0 ? { ...p, projectSlug: "home-reno", headline: { value: "$1,240", label: "spent this month" } } : p));
  const chats = list("/api/conversations");
  const claims = ["supplier.flour", "bakery.hours", "owner.coffee", "bakery.oven", "supplier.eggs"];
  const inbox = base["/api/inbox"] as Rec;
  const agents = base["/api/agents"] as Rec;
  const servers = ["ledger", "calendar", "shop"].map((name) => ({ ...list("/api/mcp", "servers")[0]!, name, transport: "http", at: `https://${name}.example.com` }));
  const secrets = many(list("/api/secrets", "secrets"), 24, (i, s) => ({ handle: `${String(s["handle"])}-${i}`, label: `${String(s["label"])} ${i + 1}`, ...(s["kind"] === "apikey" ? { source: "vault", createdAt: AT - 9 * DAY, updatedAt: AT - DAY } : {}) }));
  return {
    ...base,
    ...Object.fromEntries(secrets.map((s) => [`/api/secrets/${String(s["handle"])}/uses`, { uses: [] }])),
    "/api/projects": projects,
    "/api/pages": pages,
    "/api/runs/timeline": { ...(base["/api/runs/timeline"] as Rec), runs: many(list("/api/runs/timeline", "runs"), 40, (i) => ({ id: 200 - i, startedAt: AT - i * 5_000_000, finishedAt: AT - i * 5_000_000 + 4_200, inner: [] })) },
    "/api/memory?limit=300": { facts: many(list("/api/memory?limit=300", "facts"), 40, (i) => ({ id: 100 + i, key: `${claims[i % claims.length]!}_${i}` })), tags: [] },
    "/api/memory/log": { events: many([{ role: "user", trust: "owner", caller: null, conversationId: "primary:owner", projectSlug: null, shadowed: false }], 40, (i) => ({ id: 500 - i, ts: AT - i * 900_000, text: `Move the flour order to Tuesday, and tell Rogers Mill (${i}).`, role: i % 2 ? "assistant" : "user", trust: i % 2 ? "kos" : "owner" })) },
    "/api/memory/review": { pending: [], recent: [], pages: many([{}], 30, (i) => ({ name: `note-${i}`, path: `memory/note-${i}.md`, updatedAt: AT - i * DAY })), edited: ["note-0"] },
    "/api/memory/page": { name: "note-2", markdown: "# Note 2\n\nThe bakery opens at 7.\n" },
    "/api/secrets": { secrets },
    "/api/mcp": { servers },
    "/api/agents": { ...agents, agents: many(agents["agents"] as Rec[], 24, (i, a) => ({ name: `${String(a["name"])}-${i}`, conversationId: `agent:${String(a["name"])}-${i}`, path: `blobs/${String(a["name"])}-${i}/blob.md`, thread: { ...(a["thread"] as Rec), id: `agent:${String(a["name"])}-${i}` } })) },
    "/api/crons": many(list("/api/crons"), 30, (i, c) => ({ id: i + 1, name: i < 9 ? c["name"] : `Bakery check ${i}`, ...(i < 9 ? {} : { projectSlug: "bakery" }) })),
    "/api/inbox": { ...inbox, approvals: many(inbox["approvals"] as Rec[], 24, (i) => ({ id: 300 + i, requestedAt: AT - i * 60_000 })) },
    "/api/approvals/history": many(list("/api/approvals/history"), 40, (i) => ({ id: 400 - i, requestedAt: AT - i * 4_000_000, decidedAt: AT - i * 4_000_000 + 60_000 })),
    "/api/conversations": chats,
    "/api/connections": {
      ...(base["/api/connections"] as Rec),
      accounts: [
        { id: "acc_1", provider: "google", kind: "personal", address: "ada@example.com", label: "Personal", color: "blue", capabilities: { mail: true, calendar: true, files: true }, primary: true, status: "connected", scopes: [], server: { connected: true }, jail: "kos", createdAt: "2026-12-01T00:00:00Z", connectedAt: "2026-12-01T00:01:00Z" },
        { id: "acc_2", provider: "google", kind: "work", address: null, label: "Bakery", color: "green", capabilities: { mail: true, calendar: true, files: true }, primary: false, status: "signing_in", signInUrl: "https://accounts.google.com/o/oauth2/v2/auth?client_id=made-up", scopes: [], server: null, jail: "kos", createdAt: "2026-12-01T00:00:00Z", connectedAt: null },
      ],
    },
    "/api/modules": {
      builtins: [{ name: "calendar", description: "Reads calendars and holds times.", enabled: true }],
      modules: [
        { name: "ledger", description: "Keeps the bakery's books.", dir: "modules/ledger", enabled: true, connected: true, tools: ["ledger.read"], origin: "https://git.example.com/ada/ledger" },
        { name: "household", description: "A home's jobs and bills.", dir: "modules/household", enabled: true, blueprint: { type: "tracker", instancing: "multi", schema: 2, pages: 1, jobs: 1, instances: [{ slug: "home-reno", name: "Home reno", status: "active" }] } },
      ],
      invalid: [],
    },
  };
}

/** The same with one of each, and none. */
function fewOf(all: Answers): Record<string, Answers> {
  const cut = (n: number): Answers => {
    const rec = (path: string, key: string): Rec => ({ ...(all[path] as Rec), [key]: ((all[path] as Rec)[key] as Rec[]).slice(0, n) });
    const system = (all["/api/projects"] as Rec[]).filter((p) => p["type"] === "system");
    return {
      "/api/projects": [...(all["/api/projects"] as Rec[]).slice(0, n), ...system],
      "/api/runs/timeline": { ...rec("/api/runs/timeline", "runs"), loose: [] },
      "/api/memory?limit=300": rec("/api/memory?limit=300", "facts"),
      "/api/memory/log": rec("/api/memory/log", "events"),
      "/api/memory/review": rec("/api/memory/review", "pages"),
      "/api/secrets": rec("/api/secrets", "secrets"),
      "/api/agents": rec("/api/agents", "agents"),
      "/api/crons": (all["/api/crons"] as Rec[]).slice(0, n),
      "/api/inbox": { ...rec("/api/inbox", "approvals"), decisions: [], suggestions: [], failures: [] },
      "/api/approvals/history": (all["/api/approvals/history"] as Rec[]).slice(0, n),
    };
  };
  return { one: cut(1), none: cut(0) };
}

const answers = answersOf(JSON.parse(readFileSync(join(import.meta.dirname, "phonetaps.fixture.json"), "utf8")) as Answers);
export const page = chromePage({
  prefix: "kos-listwidth-chrome-",
  entry: ENTRY,
  head: () => `<script>window.ANSWERS = ${JSON.stringify(answers)}; window.FEW = ${JSON.stringify(fewOf(answers))};</script>`,
  time: { at: OPENED },
});
const { raw, value, pass, until } = page;

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** A page in a window this wide, its rows drawn and nothing moving. */
export const open = async (width: number, route: string, query = "", height = 900): Promise<void> => {
  await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: SHOTS ? 2 : 1, mobile: false });
  // A page with words typed in it can keep its address: asked again until it has gone.
  const n = String(Math.random());
  do await raw("Page.navigate", { url: `${page.base()}/?n=${n}${query}#${route}` });
  while (!(await value<boolean>(`location.search.includes(${JSON.stringify(n)})`)));
  await until(`!!document.querySelector(".list-layout .page-bar") && !document.querySelector(".list-rows--loading, .usage-loading, .empty[aria-busy='true']")`, `${route} at ${width}`);
  await still();
};
export const still = (): Promise<void> => pass(180);
export const shoot = async (name: string): Promise<void> => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = (await raw("Page.captureScreenshot", { format: "png" })) as { data: string };
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
};
export const boxes = (): Promise<{ bar: Box; filter: Box | null; list: Box; first: Box | null; pane: Box | null; room: Box; scroll: number }> =>
  value(`(() => {
    const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
    const q = (s) => box(document.querySelector(s));
    return { bar: q(".list-layout .page-bar"), filter: q(".list-layout > .list-filter-bar, .list-layout > .inbox-filters"), list: q(".list-col"), first: q(".list-col .list-rows, .list-col .project-card, .list-col .usage-figures"), pane: q(".list-pane--beside"), room: q(".ops"), scroll: document.documentElement.scrollWidth - innerWidth };
  })()`);

export const near = (a: number, b: number, what: string): void => expect(Math.abs(a - b), `${what}: ${a} for ${b}`).toBeLessThanOrEqual(0.6);
/** Where a row is in the window; the row stays named by what it is, not where. */
export const rowTop = (id: string): Promise<number> => value(`document.querySelector('.list-col [data-row-id=${JSON.stringify(id)}]').getBoundingClientRect().top`);
export const nameOf = (press: string): Promise<string> => value(`${press}.closest("[data-row-id]")?.dataset.rowId ?? ""`);
export const press = (expression: string): Promise<boolean> => value(`(${expression}.click(), true)`);
/** Every frame's reading of `expression` as it is painted, for the length of the move, after `act` runs in the page. */
export const during = <T>(act: string, expression: string): Promise<T[]> =>
  value(`new Promise((done) => { const out = []; const from = performance.now(); ${act}; const step = () => setTimeout(() => { out.push(${expression}); performance.now() - from < 400 ? requestAnimationFrame(step) : done(out); }); requestAnimationFrame(step); })`);
export const GUTTER = 24;
export const ROOM = 1400;
