import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The week's grid in a real Chrome with the dashboard's own stylesheets:
 * overlapping events drawn side by side with no block over another, a drag
 * that moves an event an hour later and a day on, a drag of its foot that
 * makes it longer, and at a phone's width a week that fits the window with
 * no sideways scroll, every part inside the window; a sweep down empty time
 * and a press on it each ask for a new event's block. jsdom lays nothing
 * out and has no pointer capture, so this is where those are proved.
 * Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { TimeGrid } from "./TimeGrid.js";
const at = (wall) => new Date(Date.parse(wall + ":00-05:00")).toISOString();
const item = (id, title, from, to, editable = true) => ({ id, source: editable ? "local" : "google", kind: "event", title, start: at(from), end: at(to), allDay: false, trust: "owner", editable, eventId: id });
const days = ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"];
const items = [
  item("focus", "Focus block", "2026-12-03T13:30", "2026-12-03T17:00"),
  item("review", "Design review", "2026-12-03T14:00", "2026-12-03T15:30"),
  item("one", "1:1", "2026-12-03T14:30", "2026-12-03T15:00", false),
  item("dentist", "Dentist", "2026-12-03T15:00", "2026-12-03T16:00"),
  item("gym", "Gym", "2026-12-01T07:00", "2026-12-01T08:00"),
  { ...item("trip", "Trip", "2026-12-02T00:00", "2026-12-04T00:00"), allDay: true, date: "2026-12-02", endDate: "2026-12-04" },
];
window.changes = [];
window.opened = [];
window.made = [];
createRoot(document.getElementById("root")).render(h(TimeGrid, {
  days, items, zone: "America/Toronto", now: Date.parse(at("2026-12-03T06:00")),
  onOpen: (i) => window.opened.push(i.id), onCreate: (day, from, to) => window.made.push([day, from, to]), onDay: () => {},
  onChange: (i, mode, delta) => window.changes.push([i.id, mode, delta]),
}));
`;

describe.skipIf(!CHROME)("the week's grid, in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
  let ws: WebSocket;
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
  /** The centre of a block by its title, in the window's pixels, scrolled into view first. */
  const block = (title: string, foot = false): Promise<{ x: number; y: number }> =>
    value(`(() => { const b = [...document.querySelectorAll(".cal-block")].find((n) => n.getAttribute("aria-label").startsWith(${JSON.stringify(title)})); b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: ${foot ? "r.bottom - 2" : "r.top + 8"} }; })()`);
  const mouse = (type: string, x: number, y: number): Promise<Record<string, unknown>> => raw("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
  const drag = async (from: { x: number; y: number }, dx: number, dy: number): Promise<void> => {
    await mouse("mousePressed", from.x, from.y);
    for (let i = 1; i <= 6; i += 1) await mouse("mouseMoved", from.x + (dx * i) / 6, from.y + (dy * i) / 6);
    await mouse("mouseReleased", from.x + dx, from.y + dy);
    await pause(50);
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "tsx" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" } })).outputFiles[0]!.text;
    const css = ["../../../kit/src/kit.css", "../../../kit/src/scrollbars.css", "../styles.css", "../touch.css"].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-theme="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><div id="root" style="padding: 16px"></div><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-calendar-chrome-"));
    // Chrome picks a free port and writes it into the profile, so a test beside it never takes the same one.
    chrome = spawn(CHROME!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--use-mock-keychain", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
    let port = 0;
    for (let i = 0; i < 300 && !port; i++) {
      port = Number(existsSync(join(profile, "DevToolsActivePort")) ? readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0] : 0);
      if (!port) await pause(100);
    }
    let version: { webSocketDebuggerUrl: string } | undefined;
    for (let i = 0; i < 300 && !version; i++) {
      version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json() as Promise<{ webSocketDebuggerUrl: string }>).catch(() => undefined);
      if (!version) await pause(100);
    }
    ws = new WebSocket(version!.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id) wait.get(m.id)?.(m as never);
    };
    const { targetId } = (await raw("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    session = ((await raw("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string }).sessionId;
    await raw("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await raw("Page.navigate", { url: base });
    for (const end = Date.now() + 2 * BOUND_MS; !(await value<boolean>(`document.querySelectorAll(".cal-block").length === 5`).catch(() => false)); await pause(50)) if (Date.now() >= end) throw new Error("the grid did not draw");
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    if (chrome && chrome.exitCode === null) await new Promise((r) => (chrome.once("exit", r), chrome.kill()));
    host?.close();
    if (profile) {
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch {
        // The OS clears tmp.
      }
    }
  });

  it("draws overlapping events side by side, none over another, inside their day", async () => {
    const rects = await value<{ id: string; l: number; r: number; t: number; b: number }[]>(`[...document.querySelectorAll(".cal-col")[3].querySelectorAll(".cal-block")].map((n) => { const q = n.getBoundingClientRect(); return { id: n.getAttribute("aria-label").split(",")[0], l: q.left, r: q.right, t: q.top, b: q.bottom }; })`);
    const col = await value<{ l: number; r: number }>(`(() => { const q = document.querySelectorAll(".cal-col")[3].getBoundingClientRect(); return { l: q.left, r: q.right }; })()`);
    expect(rects).toHaveLength(4);
    for (const a of rects) {
      expect(a.l).toBeGreaterThanOrEqual(col.l);
      expect(a.r).toBeLessThanOrEqual(col.r + 0.5);
      for (const b of rects) {
        if (a === b) continue;
        const overlap = Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5;
        expect(overlap, `${a.id} over ${b.id}`).toBe(false);
      }
    }
  });

  it("moves an event an hour later and a day on by a drag, snapped to the quarter hour", async () => {
    await value("window.changes = []");
    const from = await block("Gym");
    const width = await value<number>(`document.querySelector(".cal-col").getBoundingClientRect().width`);
    await drag(from, width, 48 + 5);
    expect(await value("window.changes")).toEqual([["gym", "move", 1440 + 60]]);
    // A drag is not also a press that opens it.
    expect(await value("window.opened")).toEqual([]);
  });

  it("makes an event longer by its foot, and opens one that is only pressed", async () => {
    await value("window.changes = []");
    await drag(await block("Dentist", true), 0, 36);
    expect(await value("window.changes")).toEqual([["dentist", "resize", 45]]);
    const one = await block("1:1");
    await mouse("mousePressed", one.x, one.y);
    await mouse("mouseReleased", one.x, one.y);
    await pause(50);
    expect(await value("window.opened")).toEqual(["one"]);
  });

  it("sweeps empty time into a new event's block in quarter hours, and makes an hour from a press", async () => {
    await value("window.made = []; window.changes = []");
    const col = await value<{ x: number; y: number }>(`(() => { const c = document.querySelectorAll(".cal-col")[5]; document.querySelector(".cal-grid-scroll").scrollTop = 9 * 48; const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 10 * 48 + 2 }; })()`);
    await drag(col, 0, 72);
    await mouse("mousePressed", col.x, col.y + 4 * 48 + 20);
    await mouse("mouseReleased", col.x, col.y + 4 * 48 + 20);
    await pause(50);
    expect(await value("window.made")).toEqual([
      ["2026-12-05", 600, 690],
      ["2026-12-05", 840, 900],
    ]);
    // Nothing moved: a sweep is not a drag of what is near it.
    expect(await value("window.changes")).toEqual([]);
  });

  it("ends a sweep where it is let go, not at the last move drawn", async () => {
    // Under load Chrome sends a move and the release together, before React draws the move: the release's own place is the end.
    await value("window.made = []");
    const col = await value<{ x: number; y: number }>(`(() => { const c = document.querySelectorAll(".cal-col")[5]; document.querySelector(".cal-grid-scroll").scrollTop = 9 * 48; const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 10 * 48 + 2 }; })()`);
    await mouse("mousePressed", col.x, col.y);
    await mouse("mouseMoved", col.x, col.y + 60);
    await mouse("mouseReleased", col.x, col.y + 72);
    await pause(50);
    expect(await value("window.made")).toEqual([["2026-12-05", 600, 690]]);
  });

  it("moves nothing when a touch on a block or a bar becomes a scroll", async () => {
    await value("window.changes = []");
    const swipe = async (at: { x: number; y: number }, dx: number, dy: number): Promise<void> => {
      const touch = (type: string, x: number, y: number): Promise<Record<string, unknown>> => raw("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      await touch("touchStart", at.x, at.y);
      for (let i = 1; i <= 8; i += 1) await touch("touchMove", at.x + (dx * i) / 8, at.y + (dy * i) / 8);
      await touch("touchEnd", at.x + dx, at.y + dy);
      await pause(100);
    };
    // The browser takes each touch as a scroll and cancels the pointer the block or bar was given.
    await value(`window.cancels = []; document.addEventListener("pointercancel", (e) => window.cancels.push(e.target.className.split(" ").includes("cal-bar") ? "bar" : "block"), { capture: true })`);
    await value(`document.querySelector(".cal-grid-scroll").scrollTop = 2 * 48`);
    await swipe(await block("Gym"), 0, -120);
    const bar = await value<{ x: number; y: number }>(`(() => { const r = document.querySelector(".cal-bar").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await swipe(bar, -300, 0);
    expect(await value("window.cancels")).toEqual(["block", "bar"]);
    expect(await value("window.changes")).toEqual([]);
  });

  it("picks a block up with a finger that rests on it, then moves it with the finger while the grid holds still", async () => {
    await value("window.changes = []");
    await value(`document.querySelector(".cal-grid-scroll").scrollTop = 2 * 48`);
    const at = await block("Gym");
    const before = await value<number>(`document.querySelector(".cal-grid-scroll").scrollTop`);
    const touch = (type: string, x: number, y: number): Promise<Record<string, unknown>> => raw("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await touch("touchStart", at.x, at.y);
    await pause(700);
    for (let i = 1; i <= 8; i += 1) await touch("touchMove", at.x, at.y + (48 * i) / 8);
    await touch("touchEnd", at.x, at.y + 48);
    await pause(100);
    expect(await value("window.changes")).toEqual([["gym", "move", 60]]);
    expect(await value<number>(`document.querySelector(".cal-grid-scroll").scrollTop`)).toBe(before);
  });

  it("lets the tap after a held-and-let-go block open it, and scrolls the grid by a finger anywhere but a held block", async () => {
    await value("window.changes = []; window.opened = []");
    await value(`document.querySelector(".cal-grid-scroll").scrollTop = 2 * 48`);
    const at = await block("Gym");
    const touch = (type: string, x: number, y: number): Promise<Record<string, unknown>> => raw("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    // Held and let go where it was: nothing moves and nothing opens.
    await touch("touchStart", at.x, at.y);
    await pause(700);
    await touch("touchEnd", at.x, at.y);
    await pause(100);
    expect(await value("window.opened")).toEqual([]);
    // The next tap is a tap.
    await touch("touchStart", at.x, at.y);
    await pause(40);
    await touch("touchEnd", at.x, at.y);
    await pause(100);
    expect(await value("window.opened")).toEqual(["gym"]);
    expect(await value("window.changes")).toEqual([]);
  });

  it("fits a phone's width with every part inside the window, not only no sideways scroll", async () => {
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await pause(100);
    expect(await value<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(390);
    const out = await value<string[]>(`[...document.querySelectorAll(".cal-grid *")].filter((n) => { const r = n.getBoundingClientRect(); return r.width > 0 && (r.left < -0.5 || r.right > innerWidth + 0.5); }).map((n) => n.className)`);
    expect(out).toEqual([]);
  });
});
