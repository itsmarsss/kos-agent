import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The calendar page whole, in a real Chrome with the dashboard's own
 * stylesheets and a stand-in KOS behind `fetch`: a drag ends in a dialog
 * that Escape takes back and Enter or Move sends (a repeating event's scope
 * asked in it, a task's due moved through its own route, Google's not
 * dragged at all); a sweep over empty time and a plain press each draw a
 * new event's block and ask its title beside it; and at a phone's width
 * every part of the page sits inside the window, not only no sideways
 * scroll, since a clipped bar scrolls nothing. Skipped without Chrome.
 */

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => existsSync(p));
const BOUND_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const ENTRY = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion } from "motion/react";
import { CalendarPage } from "./CalendarPage.js";
const at = (wall) => new Date(Date.parse(wall + ":00-05:00")).toISOString().replace(".000Z", "Z");
const base = { allDay: false, trust: "owner", editable: false };
const items = [
  { ...base, editable: true, id: "local:evt_000000000001", source: "local", kind: "event", title: "Dentist", start: at("2026-12-03T15:00"), end: at("2026-12-03T16:00"), eventId: "evt_000000000001", reminders: [10] },
  { ...base, editable: true, id: "local:evt_000000000002@2026-12-02", source: "local", kind: "event", title: "Standup", start: at("2026-12-02T09:30"), end: at("2026-12-02T09:45"), eventId: "evt_000000000002", occurrence: "2026-12-02", recurrence: "FREQ=DAILY", reminders: [] },
  { ...base, editable: true, id: "local:evt_000000000003@2026-12-02", source: "local", kind: "event", title: "Review", start: at("2026-12-02T15:00"), end: at("2026-12-02T15:30"), eventId: "evt_000000000003", occurrence: "2026-12-02", recurrence: "FREQ=WEEKLY;BYDAY=WE", reminders: [] },
  { ...base, editable: true, id: "local:evt_000000000004@2026-12-03", source: "local", kind: "event", title: "Board", start: at("2026-12-03T11:00"), end: at("2026-12-03T12:00"), eventId: "evt_000000000004", occurrence: "2026-12-03", recurrence: "FREQ=MONTHLY;BYDAY=1TH", reminders: [] },
  { ...base, id: "task:errands/1", source: "task", kind: "task", title: "Stamps", start: at("2026-12-04T13:00"), end: null, list: "errands", taskId: 1, done: false },
  { ...base, trust: "external", id: "google:primary/g1", source: "google", kind: "event", title: "Lunch", start: at("2026-12-01T12:00"), end: at("2026-12-01T13:00"), calendarId: "primary" },
  { ...base, id: "cron:day/5@2026-12-03", source: "cron", kind: "run", title: "Hourly scan", start: at("2026-12-03T00:00"), end: at("2026-12-04T00:00"), allDay: true, date: "2026-12-03", endDate: "2026-12-04", jobId: 5, state: "scheduled", tally: { total: 24, states: { ok: 9, scheduled: 15 } } },
];
// A blob's own schedule, drawn as the blob's mention.
items.push({ ...base, id: "cron:17@2026-12-04", source: "cron", kind: "run", title: "blob.watch", start: at("2026-12-04T09:00"), end: null, jobId: 17, blob: "watch", state: "scheduled" });
// One a day on the month's middle and last rows, so a hover card is tried at each edge.
for (const day of ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]) {
  items.push({ ...base, editable: true, id: "local:evt_e" + day.replaceAll("-", "").slice(-8), source: "local", kind: "event", title: "Edge " + day, start: at(day + "T10:00"), end: at(day + "T11:00"), eventId: "evt_e" + day.replaceAll("-", "").slice(-8), reminders: [] });
}
// With ?many, seventy schedules three times a day for a month: the phone's list must stay light.
if (location.search.includes("many")) {
  for (let d = 0; d < 31; d++) {
    const day = new Date(Date.UTC(2026, 11, 3 + d)).toISOString().slice(0, 10);
    for (let j = 0; j < 70; j++) for (const h of ["07", "12", "18"]) items.push({ ...base, id: "cron:" + (100 + j) + "@" + day + "T" + h, source: "cron", kind: "run", title: "Schedule " + j, start: at(day + "T" + h + ":00"), end: null, jobId: 100 + j, state: "scheduled" });
  }
}
const series = { id: "evt_000000000002", kind: "event", title: "Standup", notes: null, location: null, allDay: false, start: "2026-11-30T09:30", end: "2026-11-30T09:45", tz: "America/Toronto", recurrence: "FREQ=DAILY", exdates: [], reminders: [], trust: "owner", madeBy: "owner", seriesOf: null, createdAt: at("2026-11-30T08:00"), updatedAt: at("2026-11-30T08:00") };
window.sent = [];
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
window.fetch = async (path, init = {}) => {
  const url = String(path);
  if ((init.method ?? "GET") !== "GET") {
    window.sent.push([url, JSON.parse(init.body ?? "{}")]);
    return json({ item: items[0], event: series });
  }
  if (url.startsWith("/api/calendar/settings")) return json({ google: { calendars: ["primary"], refreshMinutes: 15, pastDays: 7, futureDays: 60, reminders: [] }, accounts: {}, defaultReminders: [10], note: true });
  if (url.startsWith("/api/calendar/events/")) return json({ event: series });
  if (url.startsWith("/api/calendar/items/")) return json({ detail: {} });
  if (url.startsWith("/api/calendar")) return json({ from: at("2026-11-30T00:00"), to: at("2026-12-07T00:00"), timezone: "America/Toronto", items, sources: { local: { ok: true }, google: { ok: true, stale: false, fetchedAt: at("2026-12-03T07:50") }, cron: { ok: true }, task: { ok: true } } });
  return json({});
};
Date.now = () => Date.parse(at("2026-12-03T08:00"));
createRoot(document.getElementById("root")).render(h(LazyMotion, { features: domMax }, h(CalendarPage, { onOpenRun: () => {} })));
`;

describe.skipIf(!CHROME)("the calendar page, in a real Chrome", () => {
  let host: Server;
  let chrome: ChildProcess;
  let profile = "";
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
  /** The centre of a block by its title, in the window's pixels, scrolled into view first. */
  const block = (title: string, sel = ".cal-block"): Promise<{ x: number; y: number; top: number }> =>
    value(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((n) => n.getAttribute("aria-label").startsWith(${JSON.stringify(title)})); b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 8, top: r.top }; })()`);
  const mouse = (type: string, x: number, y: number): Promise<Record<string, unknown>> => raw("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
  const hover = (x: number, y: number): Promise<Record<string, unknown>> => raw("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });
  const drag = async (from: { x: number; y: number }, dx: number, dy: number): Promise<void> => {
    await mouse("mousePressed", from.x, from.y);
    for (let i = 1; i <= 6; i += 1) await mouse("mouseMoved", from.x + (dx * i) / 6, from.y + (dy * i) / 6);
    await mouse("mouseReleased", from.x + dx, from.y + dy);
    await pause(80);
  };
  const key = async (k: string): Promise<void> => {
    // Enter carries its character, as a real key does, so a focused button is pressed by it.
    await raw("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k, windowsVirtualKeyCode: k === "Enter" ? 13 : k === "Escape" ? 27 : 0, ...(k === "Enter" ? { text: "\r" } : {}) });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k, windowsVirtualKeyCode: k === "Enter" ? 13 : k === "Escape" ? 27 : 0 });
    await pause(80);
  };
  const dialog = (): Promise<string | null> => value(`document.querySelector('[role="dialog"].modal')?.textContent ?? null`);
  const sent = (): Promise<[string, Record<string, unknown>][]> => value("window.sent");
  const open = async (view: string, width: number, height: number, query = ""): Promise<void> => {
    await raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await raw("Page.navigate", { url: `${base}/${query}#/calendar?view=${view}&date=2026-12-03` });
    await until(`document.querySelectorAll(".cal-view:not(.is-loading)").length === 1 && !!document.querySelector(".page-bar")`, "the page");
    await pause(300);
  };

  beforeAll(async () => {
    const { build } = await import("esbuild");
    const here = import.meta.dirname;
    const app = (await build({ stdin: { contents: ENTRY, resolveDir: here, loader: "tsx" }, bundle: true, write: false, format: "esm", target: "chrome120", jsx: "automatic", logLevel: "silent", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" } })).outputFiles[0]!.text;
    const css = ["../../../kit/src/kit.css", "../../../kit/src/scrollbars.css", "../styles.css", "../touch.css"].map((p) => readFileSync(join(here, p), "utf8")).join("\n");
    host = createServer((req, res) => {
      if ((req.url ?? "").startsWith("/app.js")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(app);
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main class="ops"><div class="ops-page" id="root" style="padding: 16px"></div></main><script type="module" src="/app.js"></script></body></html>`);
    });
    await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(host.address() as { port: number }).port}`;
    profile = mkdtempSync(join(tmpdir(), "kos-calendar-page-chrome-"));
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
    // The owner's zone, whatever the machine's: the days drawn do not move near midnight.
    await raw("Emulation.setTimezoneOverride", { timezoneId: "America/Toronto" });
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

  it("asks before a drag moves anything: Escape puts it back, Enter sends it", async () => {
    await open("week", 1280, 900);
    const was = await block("Dentist");
    await drag(was, 0, 48);
    expect(await dialog()).toMatch(/Dentist.*Thu, Dec 3, 3:00.*to 4:00.*Thu, Dec 3, 4:00.*to 5:00/);
    await key("Escape");
    await until(`!document.querySelector('[role="dialog"].modal')`, "the dialog closing");
    expect((await block("Dentist")).top).toBeCloseTo(was.top, 0);
    expect(await sent()).toEqual([]);
    await drag(await block("Dentist"), 0, 48);
    await key("Enter");
    await until("window.sent.length === 1", "the move");
    expect(await sent()).toEqual([["/api/calendar/events/evt_000000000001", { start: "2026-12-03T21:00:00Z", end: "2026-12-03T22:00:00Z" }]]);
  });

  it("asks a repeating event's scope in the same dialog, and moves a task's due through its own route", async () => {
    await until(`!document.querySelector(".modal-backdrop")`, "the last dialog gone");
    await value("window.sent = []");
    const standup = await block("Standup");
    await drag(standup, 0, 24);
    expect(await dialog()).toMatch(/This one.*All of them/);
    await value(`[...document.querySelectorAll('[role="dialog"].modal button')].find((b) => b.textContent === "All of them").click()`);
    await until("window.sent.length === 1", "the series move");
    expect((await sent())[0]).toEqual(["/api/calendar/events/evt_000000000002", { start: "2026-11-30T10:00", end: "2026-11-30T10:15", scope: "all" }]);
    await until(`!document.querySelector(".modal-backdrop")`, "the last dialog gone");
    await value("window.sent = []");
    await drag(await block("Stamps"), 0, 48);
    expect(await dialog()).toMatch(/Move a task's due date.*Stamps/);
    await value(`[...document.querySelectorAll('[role="dialog"].modal button')].find((b) => b.textContent === "Move").click()`);
    await until("window.sent.length === 1", "the task move");
    expect(await sent()).toEqual([["/api/calendar/tasks/errands/1/due", { due: "2026-12-04T14:00" }]]);
    // Google's are read only here: no dialog, nothing sent.
    await until(`!document.querySelector(".modal-backdrop")`, "the last dialog gone");
    await value("window.sent = []");
    await drag(await block("Lunch"), 0, 48);
    expect(await dialog()).toBeNull();
    expect(await sent()).toEqual([]);
  });

  it("moves the weekday a series names with it, and offers only this one when its rule cannot say the move", async () => {
    await until(`!document.querySelector(".modal-backdrop")`, "the last dialog gone");
    await value("window.sent = []");
    const width = await value<number>(`document.querySelector(".cal-col").getBoundingClientRect().width`);
    await drag(await block("Review"), width, 0);
    await value(`[...document.querySelectorAll('[role="dialog"].modal button')].find((b) => b.textContent === "All of them").click()`);
    await until("window.sent.length === 1", "the series move");
    expect((await sent())[0]![1]).toMatchObject({ scope: "all", recurrence: "FREQ=WEEKLY;BYDAY=TH" });
    await until(`!document.querySelector(".modal-backdrop")`, "the last dialog gone");
    await drag(await block("Board"), width, 0);
    expect(await dialog()).toMatch(/only the one on/);
    expect(await value(`[...document.querySelectorAll('[role="dialog"].modal button')].map((b) => b.textContent).join("|")`)).not.toMatch(/All of them/);
    await key("Escape");
    await until(`!document.querySelector(".modal-backdrop")`, "the dialog gone");
  });

  it("sweeps out a new event, or makes an hour from a press, and asks its title beside the block", async () => {
    await value("window.sent = []");
    const col = await value<{ x: number; y: number }>(`(() => { const c = document.querySelectorAll(".cal-col")[4]; c.scrollIntoView(); document.querySelector(".cal-grid-scroll").scrollTop = 9 * 48; const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 10 * 48 + 2 }; })()`);
    await drag(col, 0, 72);
    await until(`!!document.querySelector(".cal-quick")`, "the quick create");
    expect(await value("document.querySelector('.cal-ghost').textContent")).toMatch(/10:00.*to 11:30/);
    expect(await value("document.activeElement.className")).toContain("cal-quick-title");
    await raw("Input.insertText", { text: "Planning" });
    await key("Enter");
    await until("window.sent.length === 1", "the new event");
    expect(await sent()).toEqual([["/api/calendar/events", { title: "Planning", start: "2026-12-04T15:00:00Z", end: "2026-12-04T16:30:00Z" }]]);
    await until(`!document.querySelector(".cal-quick")`, "the quick create closing");
    // A press: an hour from its half hour; Escape drops it and its block.
    await mouse("mousePressed", col.x, col.y + 4 * 48 + 10);
    await mouse("mouseReleased", col.x, col.y + 4 * 48 + 10);
    await until(`!!document.querySelector(".cal-quick")`, "the press's quick create");
    expect(await value("document.querySelector('.cal-ghost').textContent")).toMatch(/2:00.*to 3:00/);
    await key("Escape");
    await until(`!document.querySelector(".cal-quick") && !document.querySelector(".cal-ghost")`, "the quick create dropped");
    expect((await sent()).length).toBe(1);
  });

  it("moves a task to another day on the month by a drag, asked first", async () => {
    await open("month", 1280, 900);
    await value("window.sent = []");
    const chip = await block("Stamps", ".cal-chip");
    const next = await value<{ x: number; y: number }>(`(() => { const r = document.querySelector('.cal-month-cell[data-day="2026-12-05"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom - 6 }; })()`);
    await drag(chip, next.x - chip.x, next.y - chip.y);
    expect(await dialog()).toMatch(/Stamps.*Fri, Dec 4.*Sat, Dec 5/);
    await key("Enter");
    await until("window.sent.length === 1", "the month move");
    expect(await sent()).toEqual([["/api/calendar/tasks/errands/1/due", { due: "2026-12-05T13:00" }]]);
  });

  /** The open hover card against what `anchor` (an expression) finds: inside the window, off the element, its arrow on it; then closed. */
  const cardBeside = async (anchor: string, width: number, height: number, where: string): Promise<void> => {
    await until(`(() => { const t = document.querySelector(".kos-tip--card"); return !!t && t.style.visibility !== "hidden" && getComputedStyle(t).opacity === "1"; })()`, `the card at ${where}`);
    const seen = await value<{ tip: DOMRect; chip: DOMRect; side: string; arrow: number }>(
      `(() => { const t = document.querySelector(".kos-tip--card"); const c = ${anchor}; const box = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }); return { tip: box(t.getBoundingClientRect()), chip: box(c.getBoundingClientRect()), side: t.className, arrow: parseFloat(t.style.getPropertyValue("--tip-arrow")) }; })()`,
    );
    const said = `${where}: ${seen.side} ${JSON.stringify(seen)}`;
    expect(seen.tip.left, said).toBeGreaterThanOrEqual(0);
    expect(seen.tip.top, said).toBeGreaterThanOrEqual(0);
    expect(seen.tip.right, said).toBeLessThanOrEqual(width);
    expect(seen.tip.bottom, said).toBeLessThanOrEqual(height);
    const meets = seen.tip.left < seen.chip.right && seen.chip.left < seen.tip.right && seen.tip.top < seen.chip.bottom && seen.chip.top < seen.tip.bottom;
    expect(meets, said).toBe(false);
    // The arrow lands on the element, across the side it is on.
    const beside = /kos-tip--(left|right)/.test(seen.side);
    const aim = beside ? seen.tip.top + seen.arrow : seen.tip.left + seen.arrow;
    const [from, to] = beside ? [seen.chip.top, seen.chip.bottom] : [seen.chip.left, seen.chip.right];
    expect(aim, said).toBeGreaterThan(from);
    expect(aim, said).toBeLessThan(to);
    await hover(2, 2);
    await until(`!document.querySelector(".kos-tip--card")`, "the card closing");
  };

  it("sets a month item's hover card beside it, inside the window and off the item, at every edge", async () => {
    for (const [width, height] of [[1280, 900], [760, 700]] as const) {
      await open("month", width, height);
      // The middle row's first and last day, and the last row's first, middle and last.
      const cells = await value<number>(`document.querySelectorAll(".cal-month-cell").length`);
      for (const index of [14, 20, cells - 7, cells - 4, cells - 1]) {
        const chip = await value<{ x: number; y: number } | null>(
          `(() => { const c = document.querySelectorAll(".cal-month-cell")[${index}]?.querySelector(".cal-chip"); if (!c) return null; c.scrollIntoView({ block: "nearest" }); const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
        );
        expect(chip, `cell ${index} at ${width}`).not.toBeNull();
        await hover(chip!.x, chip!.y);
        await cardBeside(`document.querySelectorAll(".cal-month-cell")[${index}].querySelector(".cal-chip")`, width, height, `cell ${index} at ${width}`);
      }
    }
  }, 60_000);

  it("sets a week block's card beside it, and draws a blob's schedule as the blob's mention", async () => {
    await open("week", 1280, 900);
    for (const title of ["Dentist", "watch's schedule"]) {
      const at = await block(title);
      await hover(at.x, at.y);
      await cardBeside(`[...document.querySelectorAll(".cal-block")].find((n) => n.getAttribute("aria-label").startsWith(${JSON.stringify(title)}))`, 1280, 900, title);
    }
    // An all-day bar's card goes under the whole all-day lane, into the hours, off the days' heads.
    const bar = await block("Hourly scan", ".cal-bar");
    await hover(bar.x, bar.y);
    await until(`(() => { const t = document.querySelector(".kos-tip--card"); return !!t && t.style.visibility !== "hidden" && getComputedStyle(t).opacity === "1"; })()`, "the bar's card");
    const under = await value<{ tip: number; lane: number; side: string }>(`({ tip: document.querySelector(".kos-tip--card").getBoundingClientRect().top, lane: document.querySelector(".cal-allday").getBoundingClientRect().bottom, side: document.querySelector(".kos-tip--card").className })`);
    expect(under.side).toContain("kos-tip--below");
    expect(under.tip).toBeGreaterThanOrEqual(under.lane);
    await cardBeside(`[...document.querySelectorAll(".cal-bar")].find((n) => n.getAttribute("aria-label").startsWith("Hourly scan"))`, 1280, 900, "Hourly scan");
    await open("month", 1280, 900);
    const chip = await value<{ text: string; face: boolean; fits: boolean; link: boolean }>(
      `(() => { const c = [...document.querySelectorAll(".cal-chip")].find((n) => n.getAttribute("aria-label").startsWith("watch's schedule")); const m = c.querySelector(".chip-ref--blob"); const cell = c.closest(".cal-month-cell").getBoundingClientRect(); const r = m.getBoundingClientRect(); return { text: c.textContent, face: !!m.querySelector(".blob svg"), fits: r.right <= cell.right && r.bottom <= cell.bottom, link: !!c.querySelector("a") }; })()`,
    );
    expect(chip).toEqual({ text: "9:00 AMwatch", face: true, fits: true, link: false });
  }, 30_000);

  it("keeps every part of the page inside a phone's window, not only no sideways scroll", async () => {
    for (const [view, width] of [["agenda", 390], ["week", 390], ["month", 390], ["agenda", 320], ["week", 320]] as const) {
      await open(view, width, 844);
      // A row's meta line clips its own words with an ellipsis: the line is checked, not the words it cuts.
      const out = await value<string[]>(`[...document.querySelectorAll(".cal-page *")].filter((n) => { if (n.parentElement?.closest(".list-row-meta")) return false; const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.left < -0.5 || r.right > innerWidth + 0.5); }).map((n) => n.className || n.tagName).slice(0, 5)`);
      expect(out, `${view} at ${width}`).toEqual([]);
      expect(await value<number>("document.documentElement.scrollWidth"), `${view} at ${width}`).toBeLessThanOrEqual(width);
      // The view's chips are whole, none cut by the bar.
      const cut = await value<string[]>(`[...document.querySelectorAll(".page-bar .chips button, .list-filter-bar .chips button")].filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent)`);
      expect(cut, `${view} at ${width}`).toEqual([]);
    }
  });

  it("goes to a day from the title's month, which shuts and hands the focus back to the title", async () => {
    await open("week", 1280, 900);
    await value(`document.querySelector(".page-bar-title-btn").click(), true`);
    await until(`!!document.querySelector(".details-card .month-picker")`, "the month");
    const day = await value<{ x: number; y: number; hit: boolean }>(
      `(() => { const b = document.querySelector('.month-picker-day[data-day="2026-12-16"]'); const r = b.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; return { x, y, hit: b.contains(document.elementFromPoint(x, y)) }; })()`,
    );
    expect(day.hit).toBe(true);
    await mouse("mousePressed", day.x, day.y);
    await mouse("mouseReleased", day.x, day.y);
    await until(`!document.querySelector(".details-card") && document.activeElement?.classList.contains("page-bar-title-btn")`, "the month shut");
    expect(await value<string>(`document.querySelector(".page-bar-title-text").textContent`)).toMatch(/Dec 14\s*–\s*20, 2026/);
  }, 60_000);

  it("draws a phone's list under a week strip, each day a finger's box of its own, a press starting the list there", async () => {
    await open("agenda", 320, 700);
    const narrow = await value<number[]>(`[...document.querySelectorAll(".cal-week-day")].map((c) => c.getBoundingClientRect().width)`);
    expect(Math.min(...narrow), "a day at 320").toBeGreaterThanOrEqual(44);
    expect(await value<number>(`Math.max(...[...document.querySelectorAll(".cal-week-day")].map((c) => c.getBoundingClientRect().right))`)).toBeLessThanOrEqual(320.5);
    await open("agenda", 390, 844);
    const cells = await value<{ l: number; r: number; t: number; b: number; hit: boolean }[]>(
      `[...document.querySelectorAll(".cal-week-day")].map((c) => { const r = c.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, hit: c.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) }; })`,
    );
    expect(cells).toHaveLength(7);
    for (const [i, c] of cells.entries()) {
      expect(c.b - c.t, `day ${i}`).toBeGreaterThanOrEqual(44);
      expect(c.r - c.l, `day ${i}`).toBeGreaterThanOrEqual(44);
      expect(c.hit, `day ${i}`).toBe(true);
      if (i > 0) expect(c.l, `day ${i}`).toBeGreaterThanOrEqual(cells[i - 1]!.r - 0.5);
    }
    const fri = cells[4]!;
    await mouse("mousePressed", (fri.l + fri.r) / 2, (fri.t + fri.b) / 2);
    await mouse("mouseReleased", (fri.l + fri.r) / 2, (fri.t + fri.b) / 2);
    await until(`document.querySelectorAll(".cal-week-day")[4].getAttribute("aria-pressed") === "true"`, "the day picked");
    await until(`!![...document.querySelectorAll(".list-rows-section")].find((g) => g.textContent.includes("December 4, 2026"))`, "the list from Friday");
    expect(await value<boolean>(`[...document.querySelectorAll(".list-rows-section")].some((g) => g.textContent.includes("December 3, 2026"))`)).toBe(false);
  }, 60_000);

  it("opens a list row's hover card from anywhere on the row where there is a pointer that hovers", async () => {
    await open("agenda", 1280, 900);
    if (!(await value<boolean>(`matchMedia("(hover: hover)").matches`))) return;
    const title = await value<{ x: number; y: number; hit: boolean }>(
      `(() => { const row = [...document.querySelectorAll(".cal-agenda .list-row")].find((n) => n.textContent.includes("Dentist")); const t = row.querySelector(".cal-agenda-hover"); const r = row.getBoundingClientRect(); const x = r.right - 40, y = r.top + r.height / 2; return { x, y, hit: t.contains(document.elementFromPoint(x, y)) }; })()`,
    );
    expect(title.hit).toBe(true);
    await hover(title.x, title.y);
    await until(`!!document.querySelector(".kos-tip--card")`, "the row's card");
    await hover(2, 2);
    await until(`!document.querySelector(".kos-tip--card")`, "the card closing");
  }, 60_000);

  it("opens a list row's card on keyboard focus, the row described by it", async () => {
    await open("agenda", 1280, 900);
    // The row before Dentist's takes the focus, then Tab moves on as a keyboard does.
    await value(`(() => { const rows = [...document.querySelectorAll(".cal-agenda [data-row-main]")]; const i = rows.findIndex((b) => b.getAttribute("aria-label").startsWith("Dentist")); rows[i - 1].focus(); return true; })()`);
    await raw("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await raw("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await until(`document.activeElement?.getAttribute("aria-label")?.startsWith("Dentist") && !!document.querySelector(".kos-tip--card")`, "the card on focus");
    expect(await value<boolean>(`document.activeElement.getAttribute("aria-describedby") === document.querySelector(".kos-tip--card").id`)).toBe(true);
    await value(`document.activeElement.blur(), true`);
    await until(`!document.querySelector(".kos-tip--card")`, "the card closing");
  }, 60_000);

  it("keeps the span whole in the bar and every layer in sight, from a desk to a 320 px phone", async () => {
    for (const [view, width] of [["week", 1280], ["week", 900], ["agenda", 390], ["agenda", 320]] as const) {
      await open(view, width, 800);
      const title = await value<{ cut: boolean; text: string }>(`(() => { const t = document.querySelector(".page-bar-title-text"); return { cut: t.scrollWidth > t.clientWidth + 1, text: t.textContent }; })()`);
      expect(title.cut, `${title.text} at ${width}`).toBe(false);
      if (width < 640) continue;
      const hidden = await value<string[]>(
        `(() => { const bar = document.querySelector(".list-filter-bar").getBoundingClientRect(); const tail = document.querySelector(".list-filter-tail")?.getBoundingClientRect(); return [...document.querySelectorAll(".list-filter-bar .chips button")].filter((b) => { const r = b.getBoundingClientRect(); const under = tail && r.right > tail.left && r.left < tail.right && r.bottom > tail.top && r.top < tail.bottom; return r.right > bar.right + 0.5 || under; }).map((b) => b.textContent); })()`,
      );
      expect(hidden, `layers at ${width}`).toEqual([]);
    }
  }, 60_000);

  // Long tasks are timed once the bundle has run: its parse is the test page's (unminified, unsplit), not the calendar's.
  it("draws a month of seventy schedules on a phone's list in under 1,500 nodes and no long task", async () => {
    await raw("Page.enable");
    await raw("Page.addScriptToEvaluateOnNewDocument", { source: `window.longest = 0; addEventListener("DOMContentLoaded", () => new PerformanceObserver((l) => { for (const e of l.getEntries()) window.longest = Math.max(window.longest, e.duration); }).observe({ type: "longtask" }));` });
    await open("agenda", 390, 844, "?many");
    await until(`document.querySelectorAll(".cal-agenda .list-row").length > 0`, "the list");
    await pause(500);
    const seen = await value<{ nodes: number; longest: number; height: number }>(`({ nodes: document.querySelectorAll("*").length, longest: window.longest, height: document.documentElement.scrollHeight })`);
    expect(seen.nodes, JSON.stringify(seen)).toBeLessThan(1500);
    expect(seen.height, JSON.stringify(seen)).toBeLessThan(10_000);
    expect(seen.longest, JSON.stringify(seen)).toBeLessThan(200);
    console.log("seventy schedules:", JSON.stringify(seen));
  }, 60_000);
});
