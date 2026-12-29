import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, chromePage, leap } from "./chromepage.js";

/**
 * A turn's steps in the dashboard's chat, in a real Chrome over a KOS played
 * by the page: the chip opens and closes on the kit's spring with the words
 * under it going along, never jumping; it neither moves nor shuts as its turn
 * ends and the kept one takes its place; a call that waits on the owner is on
 * its card alone until it is decided, there and with no toast; a finger finds
 * 44 px. KOS_SNAPSHOT_DIR keeps a picture of each state, dark and light, on a
 * desk and a phone. Skipped without a Chrome.
 */

const CHAT = "primary:owner";
const MESSAGES = "/api/conversations/primary%3Aowner/messages";

const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, MotionConfig, domMax } from "motion/react";
import { App } from "./App.js";
import { startHistory } from "./navhistory.js";
import kitCss from "@kos/kit/kit.css";
import barsCss from "@kos/kit/scrollbars.css";
import appCss from "./styles.css";
import touchCss from "./touch.css";
const style = document.createElement("style");
style.textContent = kitCss + barsCss + appCss + touchCss;
document.head.append(style);
document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") ?? "dark";
if (new URLSearchParams(location.search).has("token")) sessionStorage.setItem("kos.dashboardToken", "s3cret");
else sessionStorage.clear();
const answers = window.ANSWERS;
const byPath = {};
for (const [key, value] of Object.entries(answers)) byPath[key.split("?")[0]] ??= value;
const chat = answers["/api/conversations"].find((c) => c.id === ${JSON.stringify(CHAT)});
const kept = { id: chat.id, messages: [], events: window.OPENS.events, earlier: 0, ownerAbove: 0, pending: [] };
chat.activity = window.OPENS.activity;
chat.updatedAt = Date.now();
const asks = window.OPENS.asks;
window.posted = [];
window.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input), location.href);
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (init?.method === "POST") {
    window.posted.push(url.pathname);
    if (url.pathname === "/api/deny" || url.pathname === "/api/approve") asks.length = 0;
    return json({ ok: true, message: "" });
  }
  if (url.pathname === ${JSON.stringify(MESSAGES)}) return json(kept);
  if (url.pathname === "/api/sign") return json({ url: url.searchParams.get("url") + "?signed", expiresAt: Date.now() + 900_000 });
  if (url.pathname === "/api/approvals") return json(asks);
  const body = answers[url.pathname + url.search] ?? byPath[url.pathname];
  return body === undefined ? json({ error: "not found" }, 404) : json(body);
};
const sockets = [];
window.WebSocket = class { static OPEN = 1; readyState = 1; constructor() { sockets.push(this); setTimeout(() => this.onopen?.(), 0); } send() {} close() {} addEventListener() {} };
window.EventSource = class { close() {} addEventListener() {} };
window.push = (...events) => { for (const event of events) for (const s of sockets) s.onmessage?.({ data: JSON.stringify({ channel: "events", event: { conversationId: chat.id, at: Date.now(), ...event } }) }); };
/** What the chat holds from here on, and whether a turn runs in it. */
window.keep = (events, activity = "idle") => { kept.events = events; chat.activity = activity; chat.updatedAt = Date.now(); };
startHistory();
createRoot(document.getElementById("root")).render(h(MotionConfig, { reducedMotion: "user" }, h(LazyMotion, { features: domMax, strict: true }, h(App))));
`;

/** What the chat holds as the page opens. */
let opens: { events: unknown[]; activity: string; asks: unknown[] } = { events: [], activity: "idle", asks: [] };

const page = chromePage({
  prefix: "kos-steps-chrome-",
  entry: ENTRY,
  root: (at) => `data-theme="${at.searchParams.get("theme") ?? "dark"}"`,
  head: () => {
    const base = JSON.parse(readFileSync(join(import.meta.dirname, "phonetaps.fixture.json"), "utf8")) as Record<string, unknown>;
    const chats = (base["/api/conversations"] as Record<string, unknown>[]).map((c) => (c["id"] === CHAT ? { ...c, title: "Friday launch checklist" } : c));
    return `<script>window.ANSWERS = ${JSON.stringify({ ...base, "/api/conversations": chats })}; window.OPENS = ${JSON.stringify(opens)};</script>`;
  },
  args: ["--hide-scrollbars"],
});
const { raw, value, until, during, pass } = page;

const tool = (name: string, summary: string, over: Record<string, unknown> = {}): { summary: string; args: object } & Record<string, unknown> => ({ kind: "tool", name, summary, args: {}, result: "ok", ms: 4, ...over });
const you = (text: string) => ({ kind: "message", role: "you", text });
const kos = (text: string) => ({ kind: "message", role: "kos", text });
const READ = tool("files.read", "Read notes/plan.md", { args: { path: "notes/plan.md" } });
const LIST = tool("files.list", "List notes", { args: { path: "notes" } });
const CHECK = tool("shell.run", "Run the release checks", { args: { command: "./checks.sh" }, ms: 41_000 });
const FAILED = { ...CHECK, ms: 12_000, isError: true, result: "checks.sh: line 8: no such box: spare" };
const ROLL = tool("shell.run", "Run: ./rollback.sh --box spare --release v2.3", { args: { command: "./rollback.sh --box spare --release v2.3" }, result: "The owner denied this: Run: ./rollback.sh --box spare --release v2.3. It was not done.", outcome: "denied", ms: undefined });
const Q = you("What is still open for Friday?");
const OPEN = kos("Two things are open:\n\n1. **Release notes**: Ana has the draft\n2. **Rollback test**: not run since `v2.3`");

const j = JSON.stringify;
const starts = (tool: string, summary: string, toolUseId: string, input: object, ago = 0) => `{ kind: "tool-start", input: ${j(input)}, tool: ${j(tool)}, summary: ${j(summary)}, toolUseId: ${j(toolUseId)}, at: Date.now() - ${ago} }`;
const ends = (tool: string, toolUseId: string) => `{ kind: "tool-end", tool: ${j(tool)}, isError: false, result: "ok", ms: 4, toolUseId: ${j(toolUseId)} }`;
/** A turn on `Q` with two steps done and the third at work. */
const RUNNING = `push({ kind: "turn-start", said: ${j(Q.text)}, from: "dashboard", at: Date.now() - 12000 }, ${starts("files.read", READ.summary, "a", READ.args)}, ${ends("files.read", "a")}, ${starts("files.list", LIST.summary, "b", LIST.args)}, ${ends("files.list", "b")}, ${starts("shell.run", CHECK.summary, "c", CHECK.args, 9_000)})`;

/** What a call waits on. */
const ASKS = [{ id: 7, tool: "shell.run", args: '{"command":"./rollback.sh --box spare --release v2.3"}', reason: null, summary: ROLL.summary, conversationId: CHAT, requestedAt: Date.now() }];

/** The chat, opened on `events`; `also` runs once it is drawn. */
async function open(events: unknown[], { width = 1280, touch = width <= 640, theme = "dark", still = false, token = false, also = "", asks = [] }: { width?: number; touch?: boolean; theme?: string; still?: boolean; token?: boolean; also?: string; asks?: unknown[] } = {}): Promise<void> {
  opens = { events, activity: also ? "working" : "idle", asks };
  await raw("Emulation.setDeviceMetricsOverride", { width, height: touch ? 760 : 560, deviceScaleFactor: process.env["KOS_SNAPSHOT_DIR"] ? 2 : 1, mobile: touch });
  await raw("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
  await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: touch ? "coarse" : "fine" }, { name: "hover", value: touch ? "none" : "hover" }, { name: "prefers-reduced-motion", value: still ? "reduce" : "no-preference" }] });
  await raw("Page.navigate", { url: `${page.base()}/?n=${Math.random()}&theme=${theme}${token ? "&token" : ""}#/chats/primary%3Aowner` });
  await until("!!window.push && !!document.querySelector('.chats-composer textarea')");
  await until("!!document.querySelector('.chats-thread .bubble')");
  if (also) await value(`(() => { ${also}; return true; })()`);
  await until("!!document.querySelector('.steps-chip')");
  await pass(600);
}

const CHIP = "document.querySelector('.steps-chip')";
const says = (): Promise<string[]> => value(`[...document.querySelectorAll('.steps-chip')].map((c) => c.getAttribute('aria-label'))`);
const rows = (): Promise<string[]> => value(`[...document.querySelectorAll('.steps-row')].map((r) => r.innerText.replace(/\\s+/g, ' ').trim())`);
const key = async (k: string, text: string): Promise<void> => {
  await raw("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k === " " ? "Space" : k, text, windowsVirtualKeyCode: k === " " ? 32 : 13 });
  await raw("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k === " " ? "Space" : k, windowsVirtualKeyCode: k === " " ? 32 : 13 });
};

/** Where the words of each row and of KOS's answer start. */
const LEFTS = `[...document.querySelectorAll('.steps-row-words, .bubble--kos')].map((e) => { const t = document.createTreeWalker(e, NodeFilter.SHOW_TEXT).nextNode(), r = document.createRange(); r.selectNodeContents(t); return Math.round(r.getBoundingClientRect().left * 10) / 10; })`;

describe.skipIf(!CHROME)("a turn's steps on the dashboard, in a real Chrome", { timeout: 60_000 }, () => {
  beforeAll(() => page.start(), 60_000);
  afterAll(() => page.stop());

  it("opens and closes on its spring, the chip where it was and the words under it going along", async () => {
    await open([Q, READ, LIST, CHECK, OPEN]);
    expect(await says()).toEqual(["3 steps"]);
    const at = `(() => { const c = ${CHIP}.getBoundingClientRect(), w = document.querySelector('.bubble--kos').getBoundingClientRect(); return [c.top, w.top, document.querySelector('.steps .collapse')?.getBoundingClientRect().height ?? 0]; })()`;
    for (const way of ["opens", "closes"]) {
      const seen = await during<[number, number, number]>(`${CHIP}.click()`, at);
      expect(new Set(seen.map(([top]) => top)).size, `${way}: the chip stays`).toBe(1);
      expect(leap(seen.map(([, words]) => words)), `${way}: the words`).toBeLessThan(0.25);
      // Never apart: the words are as far down as the rows are tall, at every step.
      const [first] = seen;
      for (const [, words, height] of seen) expect(Math.abs(words - first![1] - (height - first![2]))).toBeLessThan(1);
    }
    expect(await value(`document.querySelector('.steps-rows')`)).toBeNull();
  });

  it("opens at once where motion is reduced, by Enter and by Space, and reads as a list", async () => {
    await open([Q, READ, LIST, CHECK, OPEN], { still: true });
    await value(`(${CHIP}.focus(), true)`);
    await key("Enter", "\r");
    await until("document.querySelectorAll('.steps-row').length === 3");
    expect(await value(`document.querySelector('.steps .collapse').getBoundingClientRect().height`)).toBe(await value(`document.querySelector('.steps .collapse-body').getBoundingClientRect().height`));
    expect(await rows()).toEqual(["Read notes/plan.md", "List notes", "Run the release checks 41s"]);
    const { nodes } = (await raw("Accessibility.getFullAXTree")) as { nodes: { role?: { value: string }; name?: { value: string } }[] };
    expect(nodes.some((n) => n.role?.value === "list" && n.name?.value === "Steps")).toBe(true);
    await key(" ", " ");
    await until("!document.querySelector('.steps-row')");
  });

  it("neither moves nor shuts as the turn ends and its kept steps take its place, its rows and an open one the same", async () => {
    await open([Q], { also: RUNNING });
    expect(await says()).toEqual(["Steps, now: Run the release checks"]);
    await value(`(${CHIP}.click(), true)`);
    await until("document.querySelectorAll('.steps-row').length === 3");
    await value(`(document.querySelector('.steps-row').click(), true)`);
    await pass(600);
    expect(await says()).toEqual(["3 steps"]);
    expect(await value(`${CHIP}.hasAttribute('data-lit') && document.querySelector('.live-what').textContent`)).toBe("Working");
    const at = `(() => { const c = ${CHIP}, r = c.getBoundingClientRect(); return [r.top, r.left, c.getAttribute('aria-expanded'), document.querySelectorAll('.steps-row').length, document.querySelector('.steps').getBoundingClientRect().height]; })()`;
    const kept = [Q, READ, LIST, CHECK, OPEN];
    const seen = await during<unknown[]>(`push({ kind: "tool-end", tool: "shell.run", isError: false, result: "ok", ms: 41000, toolUseId: "c" }, { kind: "delta", of: "text", text: "Two things are open." }); keep(${j(kept)}); push({ kind: "turn-end" })`, at, `!document.querySelector('.live-head')`);
    expect([...new Set(seen.map((s) => j(s)))]).toHaveLength(1);
    await until("!document.querySelector('.turn-steps') && document.querySelectorAll('.bubble--kos').length === 1", "the kept turn in its place");
    expect(j(await value(at))).toBe(j(seen[0]));
    expect(await value(`document.querySelector('.step-detail')?.innerText.includes('files.read')`)).toBe(true);
  });

  it("leaves a call that waits on the owner to its card, and says once decided that it did not run, with no toast", async () => {
    const waits = `${RUNNING}; push(${ends("shell.run", "c")}, ${starts("shell.run", ROLL.summary, "d", ROLL.args)}, { kind: "tool-held", tool: "shell.run", held: true, toolUseId: "d" })`;
    await open([Q], { also: waits, asks: ASKS });
    await until("!!document.querySelector('.kos-ask')", "its card");
    expect(await says()).toEqual(["3 steps"]);
    expect(await value(`document.querySelector('.live-head') === null && document.querySelectorAll('.kos-ask').length`)).toBe(1);
    await pass(1_000);
    await value(`([...document.querySelectorAll('.kos-ask button')].find((b) => b.textContent === 'Deny').click(), true)`);
    await until("window.posted.includes('/api/deny') && !document.querySelector('.kos-ask')");
    await value(`(push({ kind: "tool-held", tool: "shell.run", held: false, toolUseId: "d" }, { kind: "tool-end", tool: "shell.run", isError: false, result: ${j(ROLL.result)}, outcome: "denied", toolUseId: "d" }), true)`);
    await until(`${CHIP}.getAttribute('aria-label') === '4 steps, 1 denied'`);
    expect(await value(`document.querySelectorAll('.toast').length`)).toBe(0);
  });

  it("is a finger's on a phone: 44 px of chip and of row, flush, nothing past the edge", async () => {
    const long = tool("shell.run", `Run: ./rollback.sh ${"--release v2.3 ".repeat(12)}`, { isError: true });
    await open([Q, long, OPEN], { width: 380 });
    const taps = `(() => { const r = ${CHIP}.getBoundingClientRect(), x = r.left + r.width / 2; let n = 0; for (let y = r.top - 30; y < r.bottom + 30; y++) if (document.elementFromPoint(x, y)?.closest('.steps-chip')) n++; return [r.height, n]; })()`;
    expect(await value(taps)).toEqual([28, 44]);
    await value(`(${CHIP}.click(), true)`);
    await pass(600);
    expect(await value(`(() => { const r = document.querySelector('.steps-row').getBoundingClientRect(), l = getComputedStyle(document.querySelector('.steps-rows')); return [r.height, l.borderTopWidth, document.documentElement.scrollWidth]; })()`)).toEqual([44, "0px", 380]);
    // The rows' words and KOS's under them, the chip and the pane's own edge: one line down the left.
    expect(await value(`(() => { const x = ${CHIP}.getBoundingClientRect().left; return ${LEFTS}.map((l) => l - x); })()`)).toEqual([0, 0]);
    // The word for how it ended is never cut with the step's own.
    expect(await value(`(() => { const e = document.querySelector('.steps-row-end').getBoundingClientRect(); return e.width > 0 && e.right <= 380; })()`)).toBe(true);
  });

  it("reads how a step failed at 4.5:1 or better on the chip, under a pointer and in its row, dark and light", async () => {
    for (const theme of ["dark", "light"]) {
      await open([Q, READ, FAILED, OPEN], { theme, still: true });
      // Colours as Chrome draws them, through a canvas, whatever a stylesheet mixed them from.
      const ratio = (over: string, under: string): Promise<number> =>
        value(`(() => {
          const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
          const lum = (colour) => { c.clearRect(0, 0, 1, 1); c.fillStyle = colour; c.fillRect(0, 0, 1, 1); const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
          const [a, b] = [lum(getComputedStyle(${over}).color), lum(getComputedStyle(document.documentElement).getPropertyValue(${j(under)}))];
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        })()`);
      const said = `document.querySelector('.steps-chip [data-tone="danger"]')`;
      for (const under of ["--panel-2", "--line"]) expect(await ratio(said, under), `the chip on ${under}, ${theme}`).toBeGreaterThanOrEqual(4.5);
      await value(`(${CHIP}.click(), true)`);
      await until("!!document.querySelector('.steps-row-end')");
      for (const under of ["--panel", "--panel-2"]) expect(await ratio("document.querySelector('.steps-row-end')", under), `the row on ${under}, ${theme}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  // With no token its address is Chrome's to fetch as it comes near; with one it is signed first, as the page sees it come.
  it.each([["no token", false], ["a token", true]])("asks for a step's picture only as it comes near, in room kept for it, and a jump to it finds it, with %s held", async (_, token) => {
    const shots = Array.from({ length: 24 }, (_, i) => [you(`Look ${i}`), tool("browser.open", `Open page ${i}`, { frameId: i + 1 }), kos("Line.\n\n".repeat(30))]).flat();
    await open(shots, { still: true, token });
    const asked = `[...new Set(performance.getEntriesByType("resource").filter((r) => r.name.includes("/api/frames/")).map((r) => Number(new URL(r.name).pathname.split("/").pop())))]`;
    expect(await value(`document.querySelectorAll(".step-picture").length`)).toBeGreaterThan(5);
    const first = await value<number>(`Number(document.querySelector(".step-picture").dataset.address.split("/").pop())`);
    expect(await value<number[]>(asked)).not.toContain(first);
    expect(await value(`[...new Set([...document.querySelectorAll(".step-picture")].map((p) => { const r = p.getBoundingClientRect(); return (r.width / r.height).toFixed(2); }))]`)).toEqual(["1.60"]);
    await value(`(document.querySelector(".step-picture").scrollIntoView({ block: "center" }), true)`);
    await until(`${asked}.includes(${first})`, "the picture asked for");
    await until(`document.querySelector(".step-picture img")?.naturalWidth > 0`, "the picture drawn");
  });

  it("lays a phone's pictures in one row three across, the rest past its edge, and leaves the page its width", async () => {
    const seen = (n: number): unknown[] => [Q, ...Array.from({ length: n }, (_, i) => tool("browser.open", `Open page ${i}`, { frameId: i + 1 })), OPEN];
    const row = (): Promise<{ tops: number; within: number; ratio: string[]; high: number; page: number; more: string | null }> =>
      value(`(() => { const r = document.querySelector(".step-pictures"), all = [...r.children].map((p) => p.getBoundingClientRect()); return { tops: new Set(all.map((b) => b.top)).size, within: all.filter((b) => b.right <= r.getBoundingClientRect().right + 0.5).length, ratio: [...new Set(all.map((b) => (b.width / b.height).toFixed(1)))], high: Math.round(all[0].height), page: document.documentElement.scrollWidth, more: r.dataset.more ?? null }; })()`);
    for (const width of [380, 320]) {
      await open(seen(3), { width });
      const three = await row();
      expect(three, `three at ${width}`).toMatchObject({ tops: 1, within: 3, ratio: ["1.6"], page: width, more: null });
      expect(three.high).toBeGreaterThanOrEqual(44);
      await open(seen(7), { width });
      expect(await row(), `seven at ${width}`).toMatchObject({ tops: 1, within: 3, ratio: ["1.6"], page: width, more: "end" });
      await value(`(() => { const r = document.querySelector(".step-pictures"); r.scrollLeft = r.scrollWidth; return true; })()`);
      await until(`document.querySelector(".step-pictures").dataset.more === "start"`, "the row at its end");
    }
    await open(seen(7));
    expect((await row()).tops, "a desk's wrap").toBeGreaterThan(1);
  });

  it.skipIf(!process.env["KOS_SNAPSHOT_DIR"])("keeps a picture of each state", async () => {
    const out = process.env["KOS_SNAPSHOT_DIR"]!;
    mkdirSync(out, { recursive: true });
    const failed = [Q, READ, LIST, FAILED, kos("The checks stopped: there is no box named spare.")];
    const denied = [Q, READ, LIST, OPEN, you("Run the rollback test"), ROLL, kos("I left the rollback test alone.")];
    const waits = `push({ kind: "turn-start", said: "Run the rollback test", from: "dashboard", at: Date.now() - 16000 }, ${starts("files.read", READ.summary, "a", READ.args)}, ${ends("files.read", "a")}, ${starts("files.list", LIST.summary, "b", LIST.args)}, ${ends("files.list", "b")}, ${starts("shell.run", ROLL.summary, "d", ROLL.args)}, { kind: "tool-held", tool: "shell.run", held: true, toolUseId: "d" })`;
    const states: [string, unknown[], { also?: string; opens?: boolean; asks?: unknown[] }][] = [
      ["running", [Q], { also: RUNNING }],
      ["running-open", [Q], { also: RUNNING, opens: true }],
      ["done", [Q, READ, LIST, CHECK, OPEN], {}],
      ["done-open", [Q, READ, { kind: "reasoning", text: "The plan names two files, so the notes folder next." }, LIST, CHECK, OPEN], { opens: true }],
      ["failed", failed, {}],
      ["failed-open", failed, { opens: true }],
      ["pictures", [Q, READ, ...[1, 2, 3].map((n) => tool("browser.open", `Open page ${n}`, { frameId: n })), OPEN], {}],
      ["pictures-seven", [Q, ...[1, 2, 3, 4, 5, 6, 7].map((n) => tool("browser.open", `Open page ${n}`, { frameId: n })), OPEN], {}],
      ["denied", denied, {}],
      ["denied-open", denied, { opens: true }],
      ["asking", [you("Run the rollback test")], { also: waits, asks: ASKS }],
    ];
    for (const theme of ["dark", "light"])
      for (const width of [1280, 380])
        for (const [name, events, { also = "", opens: opened = false, asks = [] }] of states) {
          await open(events, { width, theme, also, asks });
          if (opened) {
            await value(`([...document.querySelectorAll('.steps-chip')].at(-1).click(), true)`);
            await pass(600);
          }
          if (name.startsWith("pictures")) {
            // A wide page, a tall one and a square, drawn here: the KOS played here keeps no pictures.
            await value(`([...document.querySelectorAll('.step-picture img')].forEach((img, i) => { const c = document.createElement("canvas"), g = c.getContext("2d"); [c.width, c.height] = [[640, 360], [390, 780], [500, 500]][i % 3]; g.fillStyle = "#dfe7ff"; g.fillRect(0, 0, c.width, c.height); g.fillStyle = "#3558d6"; g.fillRect(0, 0, c.width, 60); for (let y = 100; y < c.height; y += 60) g.fillRect(30, y, c.width - 60, 14); img.src = c.toDataURL(); }), true)`);
            await pass(400);
          }
          if (name === "failed-open") {
            await value(`([...document.querySelectorAll('.steps-row')].at(-1).click(), true)`);
            await pass(600);
          }
          const { data } = (await raw("Page.captureScreenshot", { format: "png" })) as { data: string };
          writeFileSync(join(out, `dash-${width}-${name}-${theme}.png`), Buffer.from(data, "base64"));
        }
  }, 300_000);
});
