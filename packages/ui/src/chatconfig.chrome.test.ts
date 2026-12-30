import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchChrome, type TestChrome } from "./chrometest.js";

/**
 * A chat's Configure sheet in a real Chrome with the dashboard's own
 * stylesheets and a stand-in KOS behind `fetch`. At a desk it is a drawer at
 * the window's right edge: rows that say what is in force, one open at a
 * time, a foot only once something is changed, which names what a save lets
 * the chat do and is written only by a press on it; Escape and Back each
 * shut one layer, a changed draft asked about first. At 390 and 320 it is a
 * sheet from the foot: no field focused unasked, every control a 44 px box,
 * nothing wider than the window, and a pull shuts it only while nothing
 * has changed. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const TEST_MS = 60_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h, Fragment, useState } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion } from "motion/react";
import { Announcer, ToastHost } from "@kos/kit";
import { ChatConfig } from "./ChatConfig.js";
import { startHistory } from "./navhistory.js";
const tools = ["files.read", "files.write", "search.grep", "http.fetch", "browser.open", "memory.recall", "cron.create", "sql.query", "tasks.add", "notify.send", "chats.handoff", "shell.run", "python.run", "secrets.use", "computer.click", "weather.today"].map((name) => ({ name, description: "" }));
const engine = { engine: "sdk", name: "Engine One", fallback: { model: "atlas-large", effort: "medium" }, models: [{ value: "atlas-large", label: "Atlas Large", efforts: ["low", "medium", "high"] }, { value: "swift-mini", label: "Swift Mini with a long name that has to be cut somewhere" }] };
const chat = { id: "c:flour", userId: "owner", title: "Flour order follow-up", channel: "dashboard", createdAt: 1, updatedAt: 1, archived: false, brief: "Say the delivery date first.", toolAllow: ["files", "search", "http", "browser", "memory"], projectSlug: null, kind: "chat", settingsVersion: 3, renamable: true };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
window.posts = [];
window.staleNext = null;
window.fetch = async (path, init) => {
  const url = String(path);
  if (init && init.method === "POST") {
    const body = JSON.parse(init.body);
    window.posts.push([url, body]);
    const now = () => ({ version: chat.settingsVersion, title: chat.title, brief: chat.brief, toolAllow: chat.toolAllow, modelPick: null, mode: chat.mode ?? { mode: "ask" }, renamable: true });
    // Written elsewhere since the sheet read it: the next save is over an older version.
    if (window.staleNext) { Object.assign(chat, window.staleNext, { settingsVersion: chat.settingsVersion + 1 }); window.staleNext = null; }
    if (body.expected !== chat.settingsVersion) return json({ error: "This chat's settings changed since they were read.", reason: "stale", settings: now() }, 409);
    const c = body.change;
    Object.assign(chat, "title" in c ? { title: c.title } : {}, "brief" in c ? { brief: c.brief } : {}, "toolAllow" in c ? { toolAllow: c.toolAllow } : {}, "mode" in c ? { mode: c.mode } : {}, { settingsVersion: chat.settingsVersion + 1 });
    return json({ settings: now() });
  }
  if (url === "/api/tools") return json(tools);
  if (url === "/api/settings/behaviour") return json({ behaviour: { engine: "sdk" } });
  if (url.startsWith("/api/chat/models")) return json(engine);
  return json({}, 404);
};
startHistory();
function Page() {
  const [open, setOpen] = useState(false);
  const [, setRead] = useState(0);
  window.reread = () => setRead((n) => n + 1);
  return h(Fragment, null,
    h("button", { type: "button", id: "opener", className: "btn", onClick: () => setOpen(true) }, "Configure"),
    h("p", { id: "state" }, open ? "open" : "shut"),
    h(ChatConfig, { open, conversation: { ...chat }, onSaved: () => window.reread(), onClose: () => setOpen(false) }));
}
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax }, h(Fragment, null, h(Page), h(ToastHost), h(Announcer))));
`;

/** Every control in the sheet, each brought into view: its box (itself, or the finger's ::after round it) where it is under 44 px, and anything of the sheet's past the window's sides. */
const MEASURE = `(async () => {
  const TAP = 44, SLACK = 1.5;
  const sheet = document.querySelector(".draft-drawer");
  const small = [], wide = [];
  const name = (e) => (e.getAttribute("aria-label") || e.textContent || e.tagName).trim().replace(/\\s+/g, " ").slice(0, 40);
  for (const e of sheet.querySelectorAll('button, a[href], [role="switch"]')) {
    if (e.disabled || e.closest("[inert]")) continue;
    e.scrollIntoView({ block: "center" });
    await new Promise((r) => requestAnimationFrame(() => r()));
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    let w = r.width, hh = r.height;
    const a = getComputedStyle(e, "::after");
    if (a.content !== "none" && a.position === "absolute") { w = Math.max(w, parseFloat(a.width) || 0); hh = Math.max(hh, parseFloat(a.height) || 0); }
    if (w < TAP - SLACK || hh < TAP - SLACK) small.push(name(e) + " " + Math.round(w) + "x" + Math.round(hh));
  }
  for (const e of sheet.querySelectorAll("*")) {
    const r = e.getBoundingClientRect();
    if (r.width > 0 && (r.right > innerWidth + 0.5 || r.left < -0.5)) wide.push(name(e) + " " + Math.round(r.left) + ".." + Math.round(r.right));
  }
  return { small, wide, page: document.documentElement.scrollWidth - innerWidth };
})()`;

describe.skipIf(!CHROME)("a chat's Configure sheet, in a real Chrome", () => {
  let host: Server;
  let chrome: TestChrome;
  let ws: WebSocket;
  let base = "";
  let n = 0;
  let session = "";
  const wait = new Map<number, (m: { result?: Record<string, unknown>; error?: { message: string } }) => void>();
  const raw = (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const id = ++n;
      const timer = setTimeout(() => (wait.delete(id), reject(new Error(`Chrome did not answer ${method}`))), BOUND_MS);
      wait.set(id, (m) => (clearTimeout(timer), wait.delete(id), m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result ?? {})));
      ws.send(JSON.stringify({ id, method, params, sessionId: session }));
    });
  const value = async <T>(expression: string): Promise<T> => {
    const out = (await raw("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? "the page threw");
    return out.result.value;
  };
  const until = async (expression: string, what: string): Promise<void> => {
    for (const end = Date.now() + BOUND_MS; !(await value<boolean>(expression).catch(() => false)); await pause(50)) if (Date.now() >= end) throw new Error(`${what} did not happen`);
  };
  const SHEET = `document.querySelector(".draft-drawer")`;
  const within = (words: string, role = "button"): string => `[...${SHEET}.querySelectorAll(${JSON.stringify(role)})].find((b) => b.textContent.trim() === ${JSON.stringify(words)})`;
  const toggle = (name: string): string => `${SHEET}.querySelector('[role="switch"][aria-label=${JSON.stringify(name)}]')`;
  const note = (): Promise<string> => value<string>(`${SHEET}.querySelector(".sheet-foot-note")?.textContent ?? ""`);
  const head = (name: string): string => `[...${SHEET}.querySelectorAll("button.value-row-head")].find((b) => b.querySelector(".value-row-name").firstChild.textContent === ${JSON.stringify(name)})`;
  const press = async (selector: string): Promise<void> => {
    expect(await value<boolean>(`!!(${selector})`), selector).toBe(true);
    await value(`((${selector}).scrollIntoView({ block: "center" }), (${selector}).click(), true)`);
  };
  /** Where the sheet has stopped: the same box two frames running, and no page still sliding over a list. */
  const settled = async (): Promise<void> => {
    await until(`!!${SHEET} && !document.querySelector(".list-over.is-floating")`, "the sheet");
    let last = "";
    for (const end = Date.now() + BOUND_MS; Date.now() < end; await pause(80)) {
      const now = await value<string>(`JSON.stringify(${SHEET}?.getBoundingClientRect() ?? null)`);
      if (now !== "null" && now === last) return;
      last = now;
    }
    throw new Error("the sheet did not settle");
  };
  const open = async (width: number, height: number, touch: boolean): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: touch });
    await raw("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
    await raw("Emulation.setEmulatedMedia", { features: touch ? [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] : [] });
    await raw("Page.navigate", { url: `${base}/?w=${width}&n=${Math.random()}` });
    await until(`!!document.getElementById("opener")`, "the page");
    await value(`(document.getElementById("opener").focus(), document.getElementById("opener").click(), true)`);
    await until(`${SHEET}?.textContent.includes("Atlas Large") && ${SHEET}.textContent.includes("of 10 groups")`, "the sheet's reads");
    await settled();
  };
  /** Opens a row and waits for it to stand open. */
  const row = async (name: string): Promise<void> => {
    if ((await value<string>(`${head(name)}.getAttribute("aria-expanded")`)) === "false") await press(head(name));
    await until(`${head(name)}.getAttribute("aria-expanded") === "true" && ${head(name)}.parentElement.querySelector(".value-row-editor")?.getAnimations({ subtree: true }).length === 0`, `the row ${name}`);
    await settled();
  };
  const key = async (name: string): Promise<void> => {
    for (const type of ["keyDown", "keyUp"]) await raw("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: name === "Escape" ? 27 : name === "Enter" ? 13 : 0, ...(name === "Enter" && type === "keyDown" ? { text: "\r" } : {}) });
  };
  /** A finger down on the sheet's head, pulled `by` px down in steps, and let go. */
  const pull = async (by: number): Promise<void> => {
    const at = await value<{ x: number; y: number }>(`(() => { const r = ${SHEET}.querySelector(".sheet-title").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    for (let i = 1; i <= 8; i++) {
      await raw("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: at.x, y: at.y + (by * i) / 8 }] });
      await pause(30);
    }
    await raw("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "tsx" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" } })).outputFiles[0]!.text;
    const css = ["../../kit/src/kit.css", "../../kit/src/scrollbars.css", "./styles.css", "./touch.css"].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-phone="" data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main class="ops"><div class="ops-page ops-page--list" id="root"></div></main><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    chrome = await launchChrome(CHROME!, { prefix: "kos-chatconfig-chrome-", args: ["--hide-scrollbars"] });
    ws = new WebSocket(chrome.wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    host?.close();
    await chrome?.close();
  });

  it("at a desk, is a drawer at the right edge whose rows say what is in force, and writes a change only on Save", async () => {
    await open(1280, 800, false);
    const box = await value<{ left: number; right: number; top: number; bottom: number; w: number; h: number }>(`(() => { const r = ${SHEET}.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: innerWidth, h: innerHeight }; })()`);
    // The window's right edge, its whole height, the page still in sight at its left.
    expect(Math.round(box.right)).toBe(box.w);
    expect(Math.round(box.bottom - box.top)).toBe(box.h);
    expect(box.left).toBeGreaterThanOrEqual(box.w / 2);
    const rows = await value<Array<[string, string]>>(`[...${SHEET}.querySelectorAll(".value-row, .value-row-comes > button")].map((r) => [r.querySelector(".value-row-name").textContent, (r.querySelector(".value-row-words") ?? r.querySelector(".sel-button, [role=combobox], button")).textContent])`);
    expect(rows).toEqual([
      ["Model", "Default: Atlas Large"],
      ["Mode", "Ask"],
      ["Brief", "Say the delivery date first."],
      ["Tools", "3 of 10 groups"],
      ["More", "Thinking"],
    ]);
    // No serif.
    expect(await value<boolean>(`[...${SHEET}.querySelectorAll("*")].every((e) => !/serif/.test(getComputedStyle(e).fontFamily.replace(/sans-serif/g, "")))`)).toBe(true);
    // Clean: no foot.
    expect(await value<boolean>(`!!${SHEET}.querySelector(".sheet-foot")`)).toBe(false);

    // The tools as a card at a desk, a group to a row with its switch at the row's end.
    await row("Tools");
    const list = await value<{ border: number; rights: number[]; heights: number[] }>(`(() => { const list = ${SHEET}.querySelector(".toolpick"); return { border: parseFloat(getComputedStyle(list).borderLeftWidth), rights: [...list.querySelectorAll('[role="switch"]')].map((e) => Math.round(e.getBoundingClientRect().right)), heights: [...list.children].map((e) => Math.round(e.getBoundingClientRect().height)) }; })()`);
    expect(list.border).toBe(1);
    expect(new Set(list.rights).size).toBe(1);
    expect(new Set(list.heights).size).toBe(1);

    // A group switched on lets it do more: said beside the button, which asks to be allowed. Nothing is written yet.
    await press(toggle("Run code"));
    await until(`!!${within("Allow and save")}`, "Allow and save");
    await settled();
    expect(await note()).toBe("Adds Run code");
    expect(await value<boolean>(`!!${SHEET}.querySelector("form[data-changed]")`)).toBe(true);
    expect(await value<number>(`window.posts.length`)).toBe(0);
    const foot = await value<{ bottom: number; h: number }>(`({ bottom: ${SHEET}.querySelector(".sheet-foot").getBoundingClientRect().bottom, h: innerHeight })`);
    expect(Math.round(foot.bottom)).toBe(foot.h);

    // Escape asks about the draft; Escape again shuts only the question.
    await key("Escape");
    await until(`!!document.querySelector(".modal")`, "the question");
    expect(await value<string>(`document.querySelector(".modal .sheet-title").textContent`)).toBe("Discard changes?");
    const asked = await value<number>(`history.state.kosLayer`);
    await key("Escape");
    await until(`!document.querySelector(".modal")`, "the question going");
    // Its entry in the tab's history goes a task after it: a Back before then only takes that entry off.
    await until(`history.state.kosLayer !== ${asked}`, "the question's entry going");
    expect(await value<string>(`document.getElementById("state").textContent`)).toBe("open");
    // Back does the same, a layer at a time.
    await value(`(history.back(), true)`);
    await until(`!!document.querySelector(".modal")`, "the question on Back");
    await value(`(history.back(), true)`);
    await until(`!document.querySelector(".modal")`, "the question going on Back");
    expect(await value<string>(`document.getElementById("state").textContent`)).toBe("open");

    // Save writes the scope once and shuts; the toast says what changed.
    await press(within("Allow and save"));
    await until(`document.getElementById("state").textContent === "shut"`, "the save");
    expect(await value<unknown[]>(`window.posts`)).toEqual([["/api/conversations/settings", { id: "c:flour", expected: 3, change: { toolAllow: ["files", "search", "http", "browser", "memory", "shell", "python"] } }]]);
    await until(`!!document.querySelector(".kos-toast")`, "the toast");
    expect(await value<string>(`document.querySelector(".kos-toast").textContent`)).toContain("Tools: 4 of 10 groups, adds Run code");
  }, TEST_MS);

  it("at a desk, Enter in the name saves a plain draft and never one that widens, and a save over settings written elsewhere waits for another press", async () => {
    await open(1280, 800, false);
    const NAME = `${SHEET}.querySelector('input[aria-label="Name"]')`;
    const rename = async (words: string): Promise<void> => {
      if (!(await value<boolean>(`!!${NAME}`))) {
        await press(`${SHEET}.querySelector('[aria-haspopup="menu"]')`);
        await until(`!!document.querySelector('[role="menuitem"]')`, "its actions");
        await press(`[...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent.trim() === "Rename")`);
        await until(`!!${NAME}`, "the name");
      }
      await row("Name");
      await value(`(${NAME}.focus(), ${NAME}.select(), true)`);
      await raw("Input.insertText", { text: words });
    };
    // Auto and a new name: Enter in the name is no press on Allow and save.
    await row("Mode");
    await press(within("Auto"));
    await rename("Flour");
    await until(`!!${within("Allow and save")}`, "Allow and save");
    expect(await note()).toBe("Goes ahead without asking");
    await key("Enter");
    await pause(400);
    expect(await value<number>(`window.posts.length`)).toBe(0);
    expect(await value<string>(`document.getElementById("state").textContent`)).toBe("open");

    // Elsewhere, meanwhile, the scope is cut to files and the chat goes to Auto. The owner here goes back to Ask and takes The web away: a plain Save.
    await row("Mode");
    await press(within("Ask"));
    await row("Tools");
    await press(toggle("The web"));
    await until(`!!${within("Save")} && !${within("Save")}.disabled`, "a plain Save");
    await value(`(window.staleNext = { toolAllow: ["files"], mode: { mode: "auto" } }, true)`);
    await press(within("Save"));
    await until(`!!${SHEET}.querySelector(".chatcfg-error")`, "the refusal");
    expect(await value<string>(`${SHEET}.querySelector(".chatcfg-error").textContent`)).toBe("Not saved. Changed elsewhere: Mode, Tools. Your changes are kept.");
    // Nothing of it was written; the draft is whole, over the settings as they are, and now adds tools back: the button says so.
    expect(await value<string>(`document.getElementById("state").textContent`)).toBe("open");
    expect(await value<string>(`${NAME}.value`)).toBe("Flour");
    // The mode, put back as it was here, was not the owner's change: it follows the chat, and its row shows Auto.
    expect(await note()).toBe("Adds search in Files and folders, Memory");
    expect(await value<string>(`${head("Mode")}.querySelector(".value-row-words").textContent`)).toBe("Auto · until off");
    await until(`!!${within("Allow and save")}`, "Allow and save over the fresh settings");
    await pause(600);
    await press(within("Allow and save"));
    await until(`document.getElementById("state").textContent === "shut"`, "the second save");
    const posts = await value<Array<[string, { expected: number; change: Record<string, unknown> }]>>(`window.posts`);
    expect(posts.map(([, b]) => b.expected)).toEqual([3, 4]);
    expect(posts[1]![1].change).toEqual({ title: "Flour", toolAllow: ["files", "search", "memory"] });

    // A plain draft: Enter in the name saves it.
    await until(`!${SHEET}`, "the sheet gone");
    await value(`(document.getElementById("opener").click(), true)`);
    await settled();
    await rename("Flour order");
    await until(`!!${within("Save")} && !${within("Save")}.disabled`, "Save");
    await key("Enter");
    await until(`document.getElementById("state").textContent === "shut"`, "the save on Enter");
    expect(await value<unknown>(`window.posts.at(-1)[1].change`)).toEqual({ title: "Flour order" });
  }, TEST_MS);

  for (const [width, large] of [[390, false], [320, false], [320, true]] as const) {
    it(`at ${width}${large ? " in large text" : ""}, is a sheet from the foot: no field focused, every control a 44 px box, nothing wider than the window, the buttons whole under what they allow`, async () => {
      await open(width, 780, true);
      if (large) await value(`(document.documentElement.style.fontSize = "22px", true)`);
      await settled();
      const box = await value<{ left: number; right: number; bottom: number; top: number; w: number; h: number; sheet: boolean }>(`(() => { const r = ${SHEET}.getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom, top: r.top, w: innerWidth, h: innerHeight, sheet: ${SHEET}.classList.contains("kos-sheet") }; })()`);
      expect(box.sheet).toBe(true);
      expect([Math.round(box.left), Math.round(box.right), Math.round(box.bottom)]).toEqual([0, box.w, box.h]);
      // A strip of the page left over it.
      expect(box.top).toBeGreaterThan(40);
      // No keyboard unasked: the focus is in the sheet, on no field.
      expect(await value<boolean>(`${SHEET}.contains(document.activeElement) && !["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)`)).toBe(true);
      // Auto with its spans and sessions, then every tool and family.
      await row("Mode");
      await press(within("Auto"));
      await until(`!!${within("Allow and save")}`, "Allow and save");
      await settled();
      // What Auto does stands on a line of its own over the buttons, which keep one row and their words whole.
      expect(await note()).toBe("Goes ahead without asking");
      const foot = await value<{ note: number; tops: number[]; right: number; left: number; cut: boolean; w: number }>(`(() => { const all = [...${SHEET}.querySelectorAll(".sheet-foot button")]; const b = all.map((e) => e.getBoundingClientRect()); return { note: ${SHEET}.querySelector(".sheet-foot-note").getBoundingClientRect().bottom, tops: b.map((r) => Math.round(r.top)), right: Math.max(...b.map((r) => r.right)), left: Math.min(...b.map((r) => r.left)), cut: all.some((e) => e.scrollWidth > e.clientWidth + 1), w: innerWidth }; })()`);
      expect(new Set(foot.tops).size).toBe(1);
      expect(foot.note).toBeLessThanOrEqual(foot.tops[0]! + 1);
      expect(foot.left).toBeGreaterThanOrEqual(0);
      expect(foot.right).toBeLessThanOrEqual(foot.w);
      expect(foot.cut).toBe(false);
      const fits = async (): Promise<void> => {
        const m = await value<{ small: string[]; wide: string[]; page: number }>(MEASURE);
        expect(m.small).toEqual([]);
        expect(m.wide).toEqual([]);
        expect(m.page).toBeLessThanOrEqual(0);
      };
      await fits();
      await row("Tools");
      // Flush in its sheet: the tools draw no box, their rows hairlines at the words, a finger's height.
      const list = await value<{ border: number; radius: number; left: number; label: number; heights: number[] }>(`(() => { const l = ${SHEET}.querySelector(".toolpick"); const cs = getComputedStyle(l); return { border: parseFloat(cs.borderLeftWidth), radius: parseFloat(cs.borderTopLeftRadius), left: l.querySelector(".toolpick-name").getBoundingClientRect().left, label: ${head("Tools")}.querySelector(".value-row-name").getBoundingClientRect().left, heights: [...l.children].map((e) => e.getBoundingClientRect().height) }; })()`);
      expect([list.border, list.radius]).toEqual([0, 0]);
      expect(Math.abs(list.left - list.label)).toBeLessThan(1);
      expect(Math.min(...list.heights)).toBeGreaterThanOrEqual(44);
      await press(within("Tool families"));
      await until(`!!${toggle("files")}`, "the families");
      await fits();
    }, TEST_MS);
  }

  it("on a phone, a pull shuts it while nothing has changed, and never once a draft has", async () => {
    await open(390, 780, true);
    await row("Tools");
    await press(toggle("Memory"));
    await until(`!!${SHEET}.querySelector("form[data-changed]")`, "the draft");
    await value(`(${SHEET}.querySelector(".drawer-body").scrollTo(0, 0), true)`);
    await settled();
    await pull(420);
    await pause(700);
    await settled();
    expect(await value<string>(`document.getElementById("state").textContent`)).toBe("open");
    // Pulled or by its ×, it asks; discarded, it shuts.
    if (!(await value<boolean>(`!!document.querySelector(".modal")`))) await press(`${SHEET}.querySelector('.sheet-head [aria-label="Close"]')`);
    await until(`!!document.querySelector(".modal")`, "the question");
    // The question is a sheet against the window's foot, with no strip of the page under it.
    await until(`Math.round(document.querySelector(".modal").getBoundingClientRect().bottom) === innerHeight`, "the question at the foot");
    await press(`[...document.querySelectorAll(".modal button")].find((b) => b.textContent.trim() === "Discard changes")`);
    await until(`document.getElementById("state").textContent === "shut" && !${SHEET}`, "the discard");
    expect(await value<number>(`window.posts.length`)).toBe(0);
    // Opened again it shows the chat as it is, and with nothing changed a pull shuts it.
    await value(`(document.getElementById("opener").click(), true)`);
    await until(`${SHEET}?.textContent.includes("3 of 10 groups")`, "the sheet again");
    await settled();
    await pull(420);
    await until(`document.getElementById("state").textContent === "shut"`, "the pull");
  }, TEST_MS);
});
