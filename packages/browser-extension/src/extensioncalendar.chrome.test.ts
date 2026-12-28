import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addDays, instantOf, todayIn, weekStart, type CalendarItem } from "@kos/shared/calendar";

import { READY, base, call, devtools, events, openPage, popup, startExtension, stopExtension, until, forgotten, lines } from "../test/extensionrig.js";

/**
 * The calendar in the side panel, in a real Chrome against a KOS played
 * here: what it asks for, how it draws what KOS answers, and the ways back
 * to the chat. Skipped without a Chrome or a build.
 */
describe.skipIf(!READY)("the calendar in the side panel", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  /** The owner's zone, this machine's: its day is the one Chrome opens the calendar on. */
  const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = todayIn(ZONE);
  const iso = (day: string, minutes: number): string => new Date(instantOf(day, minutes, ZONE)).toISOString();
  const item = (id: string, title: string, day: string, from: number, to: number | null, more: Partial<CalendarItem> = {}): CalendarItem => ({ id, source: "local", kind: "event", title, start: iso(day, from), end: to === null ? null : iso(day, to), allDay: false, trust: "owner", editable: true, ...more });
  const work = { source: "google", account: "acc_0123456789", accountLabel: "Work", color: "blue", trust: "external", editable: false } as const;
  const ITEMS = [
    item("a", "Design review", today, 690, 735, { ...work, location: "Room 4" }),
    item("b", "Dentist", today, 900, 945, { location: "12 Mill Lane" }),
    item("c", "Water the plants", today, 1080, null, { source: "task", kind: "task" }),
    item("d", "Rent due", addDays(today, 1), 0, null, { allDay: true, date: addDays(today, 1), endDate: addDays(today, 2), recurrence: "FREQ=MONTHLY" }),
    item("e", "<b>Lecture</b>: signals", addDays(today, 1), 840, 900, { source: "microsoft", account: "acc_9876543210", accountLabel: "School", color: "purple", location: "Hall B", trust: "external", editable: false }),
    item("f", "Dinner with Ana", addDays(today, 3), 1170, 1260, { location: "Via Roma 8" }),
    item("g", "Quiet run", today, 60, 61, { source: "cron", kind: "run", jobId: 1, state: "ok" }),
  ];
  const ACCOUNTS = { acc_0123456789: { ok: true, provider: "google", label: "Work", color: "blue" } };
  const feed = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ from: iso(today, 0), to: iso(addDays(today, 14), 0), timezone: ZONE, items: ITEMS, sources: {}, accounts: ACCOUNTS, ...over });
  const asks = (): Record<string, unknown>[] => events.filter((e) => e.name === "dashboard.request").map((e) => e.data);
  const answer = async (n: number, reply: Record<string, unknown>): Promise<Record<string, unknown>> => {
    await until(() => asks().length > n);
    const asked = asks()[n]!;
    await call("dashboard.reply", { call: asked["call"], ...reply });
    return asked;
  };
  const text = async (page: string, sel: string): Promise<string> => String(await devtools.evaluate(page, `(document.querySelector(${JSON.stringify(sel)})?.innerText ?? "").replace(/\\s+/g, " ").trim()`));
  const sees = async (page: string, js: string): Promise<void> => {
    let seen: unknown = false;
    for (let i = 0; i < 100 && !seen; i++) {
      seen = await devtools.evaluate(page, `!!(${js})`).catch(() => false);
      if (!seen) await until(() => false, 50);
    }
    expect(seen, `${js}\n${String(await devtools.evaluate(page, "document.body.innerText").catch(() => ""))}`).toBe(true);
  };
  const press = (page: string, label: string): Promise<unknown> => devtools.evaluate(page, `void [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.innerText.trim()) === ${JSON.stringify(label)}).click()`);
  /** Pressed with the mouse itself, as the owner does: a press by script reads to Chrome as the keyboard's. */
  const click = async (page: string, label: string): Promise<void> => {
    const at = (await devtools.evaluate(page, `(() => { const r = document.querySelector('[aria-label=${JSON.stringify(label)}]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`)) as { x: number; y: number };
    for (const type of ["mousePressed", "mouseReleased"]) await devtools.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 }, page);
  };
  const says = (message: Record<string, unknown>): Promise<unknown> => devtools.evaluate(popup, `chrome.runtime.sendMessage(${JSON.stringify(message)})`);
  const ringed = (page: string): Promise<unknown> => devtools.evaluate(page, "[document.activeElement.getAttribute('aria-label'), document.activeElement.matches(':focus-visible')]");
  const opened = async (): Promise<string> => {
    const panel = await openPage(String(await devtools.evaluate(popup, "location.href")).replace("popup.html", "panel.html"));
    await until(() => events.some((e) => e.name === "chat.open"));
    await call("chat.show", { conversation: "chrome:owner", title: "Trip plans", messages: [{ role: "you", text: "When is the trail open next week?" }, { role: "kos", text: "Monday to Friday, 8:00 to 16:00." }] });
    await sees(panel, "document.body.innerText.includes('Monday to Friday')");
    await click(panel, "Calendar");
    await sees(panel, "document.querySelector('.cal-pane')");
    return panel;
  };
  const shoot = async (page: string, name: string, width = 400, height = 680): Promise<void> => {
    const shots = process.env["KOS_SNAPSHOT_DIR"];
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await devtools.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false }, page);
    for (const theme of ["dark", "light"]) {
      await devtools.evaluate(page, `void (document.documentElement.dataset.theme = ${JSON.stringify(theme)})`);
      await until(() => false, 900);
      const { data } = (await devtools.send("Page.captureScreenshot", { format: "png" }, page)) as { data: string };
      writeFileSync(join(shots, `${name}-${theme}.png`), Buffer.from(data, "base64"));
    }
    await devtools.send("Emulation.clearDeviceMetricsOverride", {}, page);
  };

  it("reads KOS's feed for the week and the days after, and lists it by day as plain words", async () => {
    const panel = await opened();
    const asked = await answer(0, { status: 200, body: feed() });
    expect(asked).toEqual({ call: asked["call"], method: "GET", path: "/api/calendar", query: { from: weekStart(today), to: addDays(today, 14) } });
    await sees(panel, "document.querySelectorAll('.cal-pane-day').length === 3");
    expect(await text(panel, ".cal-pane-day")).toMatch(/^Today .+ 11:30.+12:15.+ Design review Work · Room 4 3:00.+3:45.+ Dentist KOS · 12 Mill Lane 6:00.+ Water the plants Task$/);
    // Someone else's words are words, a run that went well is left out, and nothing here changes anything.
    expect(await text(panel, ".cal-pane-day:nth-of-type(2)")).toMatch(/^Tomorrow .+ All day Rent due KOS · repeats 2:00.+3:00.+ <b>Lecture<\/b>: signals School · Hall B$/);
    expect(await text(panel, ".cal-pane")).not.toContain("Quiet run");
    expect(await devtools.evaluate(panel, "document.querySelectorAll('.cal-week-day-dot.is-on').length > 0 && document.querySelector('.cal-week-day[aria-pressed=\"true\"]').getAttribute('aria-current')")).toBe("date");
    expect(await devtools.evaluate(panel, "document.querySelector('.cal-pane-head a').href")).toContain(`/#/calendar?view=agenda&date=${today}`);
    await shoot(panel, "calendar");
    await shoot(panel, "calendar-320", 320, 560);
  }, 40_000);

  it("goes week by week and back to today, a week read before it is said to be empty", async () => {
    const panel = await opened();
    await answer(0, { status: 200, body: feed() });
    await sees(panel, "document.querySelectorAll('.cal-pane-day').length === 3");
    await press(panel, "The week after");
    await until(() => asks().length > 1);
    expect(await text(panel, ".cal-pane-list")).not.toContain("Nothing");
    const next = await answer(1, { status: 200, body: feed({ items: [] }) });
    expect(next["query"]).toEqual({ from: weekStart(addDays(today, 7)), to: addDays(today, 21) });
    await sees(panel, "document.querySelector('.cal-pane-list').innerText.includes('Nothing on these days.')");
    await press(panel, "Today");
    await answer(2, { status: 200, body: feed() });
    await sees(panel, "document.querySelectorAll('.cal-pane-day').length === 3");
  }, 40_000);

  it("goes by the owner's day where Chrome's clock is on another, once KOS says whose", async () => {
    // At any hour one of these two is on another day than this machine.
    const zone = ["Pacific/Kiritimati", "Pacific/Pago_Pago"].find((z) => todayIn(z) !== today)!;
    const theirs = todayIn(zone);
    const panel = await opened();
    await answer(0, { status: 200, body: feed({ timezone: zone }) });
    const again = await answer(1, { status: 200, body: feed({ timezone: zone }) });
    expect(again["query"]).toEqual({ from: weekStart(theirs), to: addDays(theirs, 14) });
    await sees(panel, `document.querySelector('.cal-pane-head a').href.endsWith('date=${theirs}') && document.querySelector('.cal-pane-day')`);
  }, 40_000);

  it("says why there is no calendar, and which account needs signing in", async () => {
    const panel = await opened();
    await answer(0, { status: 409, body: { error: "the calendar is switched off (Settings > Modules)" } });
    await sees(panel, "document.querySelector('.cal-pane-note')?.innerText.includes('The calendar is off in this KOS.')");
    await shoot(panel, "calendar-off");
    await press(panel, "Try again");
    await answer(1, { status: 200, body: feed({ accounts: { ...ACCOUNTS, acc_9876543210: { ok: false, signIn: true, provider: "microsoft", label: "School", color: "purple", link: "https://elsewhere.example", url: "https://elsewhere.example" } } }) });
    await sees(panel, "document.querySelector('.cal-pane-account')?.innerText.replace(/\\s+/g, ' ') === 'School · Sign in again'");
    expect(await text(panel, ".cal-pane-day")).toContain("Design review");
    await shoot(panel, "calendar-signin");
    // Pressed at the edge of its 44 px, once the pane has slid in: the paired KOS's own accounts, and nothing the feed says of where.
    await sees(panel, "document.querySelector('.cal-pane').getBoundingClientRect().left === 0");
    const at = (await devtools.evaluate(panel, "(() => { const r = document.querySelector('.cal-pane-account .link').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 + 20 }; })()")) as { x: number; y: number };
    // The days under it take no press of its, held here part way through their fade.
    expect(await devtools.evaluate(panel, `(() => { const days = document.querySelector(".cal-pane-day").parentElement; days.getAnimations().forEach((a) => a.cancel()); days.style.opacity = "0.5"; return document.elementFromPoint(${at.x}, ${at.y}).className; })()`)).toBe("link");
    const tabs = async (): Promise<string[]> => ((await devtools.evaluate(popup, "chrome.tabs.query({}).then((ts) => ts.map((t) => t.pendingUrl || t.url))")) as string[]).sort();
    const before = await tabs();
    for (const type of ["mousePressed", "mouseReleased"]) await devtools.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 }, panel);
    let now = before;
    for (let i = 0; i < 50 && now.length === before.length; i++) {
      await until(() => false, 100);
      now = await tabs();
    }
    expect(now).toEqual([...before, `${base}/#/settings/connections/accounts`].sort());
    expect(asks()).toHaveLength(2);
  }, 40_000);

  it("says days may be out of date or are not read yet, never that they are empty, and asks again by itself", async () => {
    const panel = await opened();
    const school = (over: Record<string, unknown>) => ({ ...ACCOUNTS, acc_9876543210: { ok: true, stale: true, provider: "microsoft", label: "School", color: "purple", ...over } });
    // The wait before it asks again, made short.
    await devtools.evaluate(panel, "void (() => { const t = window.setTimeout.bind(window); window.setTimeout = (f, ms) => t(f, ms >= 20000 && ms < 300000 ? 1500 : ms); })()");
    await answer(0, { status: 200, body: feed({ items: [], accounts: school({ fetchedAt: null }) }) });
    await sees(panel, "document.querySelector('.cal-pane-account')?.innerText.replace(/\\s+/g, ' ') === 'School · Not read yet'");
    expect(await text(panel, ".cal-pane-list")).not.toContain("Nothing");
    await answer(1, { status: 200, body: feed({ accounts: school({ fetchedAt: iso(today, 0) }) }) });
    await sees(panel, "document.querySelector('.cal-pane-account')?.innerText.replace(/\\s+/g, ' ') === 'School · May be out of date' && !document.querySelector('.cal-pane-account a')");
    expect(await text(panel, ".cal-pane-day")).toContain("Design review");
    await shoot(panel, "calendar-stale");
    // Not while nobody sees it; seen again, at once.
    const seen = (state: string): Promise<unknown> => devtools.evaluate(panel, `void (Object.defineProperty(document, "visibilityState", { value: "${state}", configurable: true }), document.dispatchEvent(new Event("visibilitychange")))`);
    await seen("hidden");
    await until(() => false, 300);
    const before = asks().length;
    await answer(before - 1, { status: 200, body: feed({ accounts: school({ fetchedAt: iso(today, 0) }) }) });
    await until(() => false, 2_500);
    expect(asks()).toHaveLength(before);
    await seen("visible");
    await until(() => asks().length > before);
    expect(asks()).toHaveLength(before + 1);
  }, 40_000);

  it("asks for the week settled on, not for each one gone past", async () => {
    const panel = await opened();
    await answer(0, { status: 200, body: feed() });
    await sees(panel, "document.querySelectorAll('.cal-pane-day').length === 3");
    for (let i = 0; i < 4; i++) await press(panel, "The week after");
    const next = await answer(1, { status: 200, body: feed({ items: [] }) });
    expect(next["query"]).toEqual({ from: weekStart(addDays(today, 28)), to: addDays(today, 42) });
    await until(() => false, 600);
    expect(asks()).toHaveLength(2);
  }, 40_000);

  it("goes from an open panel with the KOS that removed this Chrome", async () => {
    const panel = await opened();
    await answer(0, { status: 200, body: feed() });
    await sees(panel, "document.querySelectorAll('.cal-pane-day').length === 3");
    forgotten.add("dev_test");
    lines.get("dev_test")!.close(4003, "removed: this device was removed from KOS");
    await sees(panel, "!document.querySelector('.cal-pane') && !document.querySelector('.panel-chat').inert");
    expect(await devtools.evaluate(panel, "[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Calendar').disabled")).toBe(true);
  }, 40_000);

  it("stays on a KOS paired again, with another beside it", async () => {
    const panel = await opened();
    await says({ type: "pair", link: `kos-device://pair?url=${encodeURIComponent(base.replace("127.0.0.1", "localhost"))}&code=test-two`, name: "Test Chrome" });
    await sees(panel, "document.querySelector('.kos-picker select')?.options.length === 2");
    await says({ type: "pair", link: `kos-device://pair?url=${encodeURIComponent(base)}&code=test-again`, name: "Test Chrome" });
    await until(() => lines.has("dev_again"));
    await until(() => false, 500);
    expect(await devtools.evaluate(panel, "document.querySelector('.kos-picker select').value")).toBe("dev_again");
  }, 40_000);

  it("keeps the chat under it out of reach, says when KOS waits there, and gives it back", async () => {
    const panel = await opened();
    await answer(0, { status: 200, body: feed() });
    expect(await devtools.evaluate(panel, "document.querySelector('.panel-chat').inert")).toBe(true);
    // Opened and shut with the mouse, the focus goes along with no ring drawn; with the keyboard it is ringed.
    expect(await ringed(panel)).toEqual(["Back to the chat", false]);
    await until(() => false, 600);
    await click(panel, "Back to the chat");
    await sees(panel, "!document.querySelector('.cal-pane')");
    expect(await ringed(panel)).toEqual(["Calendar", false]);
    await click(panel, "Calendar");
    await sees(panel, "document.querySelectorAll('.cal-pane-day').length === 3");
    await call("chat.ask", { chat: "chrome:owner", approval: { id: "a1", tool: "files.write", title: "Write list.md", expiresAt: Date.now() + 600_000 } });
    await sees(panel, "document.querySelector('.cal-pane-waiting')");
    await shoot(panel, "calendar-waiting");
    await devtools.evaluate(panel, "void document.querySelector('.cal-pane').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await sees(panel, "!document.querySelector('.cal-pane')");
    expect(await devtools.evaluate(panel, "!document.querySelector('.panel-chat').inert && document.activeElement.getAttribute('aria-label')")).toBe("Calendar");
    await shoot(panel, "calendar-way-in");
    // Opened again, by the keyboard, what was read stands while it is read again.
    const before = asks().length;
    for (const type of ["rawKeyDown", "char", "keyUp"]) await devtools.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "char" ? { text: "\r" } : {}) }, panel);
    await sees(panel, "document.querySelectorAll('.cal-pane-day').length === 3");
    expect(await ringed(panel)).toEqual(["Back to the chat", true]);
    await until(() => asks().length > before);
  }, 40_000);

  /** The calendar's own Stop: the box under it has one of its own, out of reach. */
  const stop = (page: string): Promise<unknown> => devtools.evaluate(page, "void document.querySelector('.cal-pane-work button').click()");

  it("lets an unpaired KOS's events go, and draws none of one KOS's as another's", async () => {
    const panel = await opened();
    await answer(0, { status: 200, body: feed() });
    await sees(panel, "document.querySelectorAll('.cal-pane-day').length === 3");
    // Another KOS beside it, chosen with the calendar open: its own calendar, with nothing of the first's.
    await says({ type: "pair", link: `kos-device://pair?url=${encodeURIComponent(base.replace("127.0.0.1", "localhost"))}&code=test-two`, name: "Test Chrome" });
    await sees(panel, "document.querySelector('.kos-picker select')?.options.length === 2");
    await devtools.evaluate(panel, "void (() => { const s = document.querySelector('.kos-picker select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'dev_two'); s.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await sees(panel, "!document.querySelector('.cal-pane') && !document.querySelector('.panel-chat').inert");
    await press(panel, "Calendar");
    await sees(panel, "document.querySelector('.cal-pane-host')?.innerText.startsWith('localhost')");
    expect(await text(panel, ".cal-pane")).not.toContain("Dentist");
    await says({ type: "unpair", id: "dev_two" });
    await sees(panel, "!document.querySelector('.cal-pane') && !document.querySelector('.panel-chat').inert && !document.querySelector('.kos-picker')");
    await call("chat.show", { conversation: "chrome:owner", title: "Trip plans", messages: [] });
    await until(() => false, 500);

    await press(panel, "Calendar");
    await sees(panel, "document.querySelectorAll('.cal-pane-day').length === 3");
    await says({ type: "unpair", id: "dev_test" });
    await sees(panel, "!document.querySelector('.cal-pane') && !document.querySelector('.panel-chat').inert");
    // Paired again, by the same id here: it is asked, and until it answers there is nothing to show.
    await says({ type: "pair", link: `kos-device://pair?url=${encodeURIComponent(base)}&code=test-code`, name: "Test Chrome" });
    await sees(panel, "[...document.querySelectorAll('button')].some((b) => b.getAttribute('aria-label') === 'Calendar' && !b.disabled)");
    await press(panel, "Calendar");
    await sees(panel, "document.querySelector('.cal-pane')");
    expect(await text(panel, ".cal-pane-list")).not.toContain("Dentist");
  }, 40_000);

  it("keeps Stop a press away while KOS works this Chrome, whichever chat it is for, or the microphone is on", async () => {
    const panel = await opened();
    await answer(0, { status: 200, body: feed() });
    expect(await devtools.evaluate(panel, "document.querySelector('.cal-pane-work')")).toBeNull();
    await says({ type: "askFirst", id: "dev_test", on: false });
    expect(await call("session.begin", { session: "s1", conversation: "another", task: "Compare the three quotes", requester: "Trips", minutes: 5 })).toMatchObject({ result: { granted: true } });
    await sees(panel, "document.querySelector('.cal-pane-work span')?.innerText === 'KOS is using this Chrome'");
    await until(() => false, 400);
    await shoot(panel, "calendar-session");
    // Taken over, and held: said so, and ended here the same.
    expect(await says({ type: "take", session: "s1" })).toMatchObject({ ok: true });
    await sees(panel, "document.querySelector('.cal-pane-work span')?.innerText === 'Paused, you have control'");
    expect(events.some((e) => e.name === "session.ended")).toBe(false);
    await until(() => false, 400);
    await shoot(panel, "calendar-held");
    await stop(panel);
    await until(() => events.some((e) => e.name === "session.ended"));
    expect(events.find((e) => e.name === "session.ended")?.data).toMatchObject({ session: "s1", reason: "owner" });
    await sees(panel, "!document.querySelector('.cal-pane-work')");

    // A recognizer and a microphone played in the panel, so the test needs no real one.
    await press(panel, "Back to the chat");
    await says({ type: "settings", patch: { chromeSpeech: true } });
    await devtools.evaluate(panel, "void ((window.__speech = []), (window.webkitSpeechRecognition = class { constructor() { __speech.push(this); } start() {} stop() { this.onend?.(); } abort() { this.onend?.(); } }), (navigator.permissions.query = async () => ({ state: 'granted' })))");
    for (const transcribe of [true, false]) {
      expect(await call("chat.voice", { transcribe })).toMatchObject({ ok: true });
      await until(() => false, 250);
    }
    await sees(panel, "!document.querySelector('.cal-pane') && document.querySelector('.composer-right > .send[data-main]')");
    for (const handsFree of [true, false]) {
      if (!handsFree) await press(panel, "Back to the chat");
      await sees(panel, "!document.querySelector('.cal-pane')");
      await devtools.evaluate(panel, "document.querySelector('.composer-right > .send[data-main]').click()");
      if (handsFree) {
        await sees(panel, "document.querySelector('.composer-right button[aria-label=Hands-free]')");
        await press(panel, "Hands-free");
      }
      await sees(popup, "chrome.action.getBadgeText({}).then((t) => t === 'MIC')");
      await press(panel, "Calendar");
      // It is the chat's still, and goes on hearing: said here, and turned off here, with nothing sent.
      await sees(panel, "document.querySelector('.cal-pane-work span')?.innerText === 'The microphone is on'");
      expect(await devtools.evaluate(popup, "chrome.action.getBadgeText({})")).toBe("MIC");
      await until(() => false, 400);
      await shoot(panel, "calendar-mic");
      if (!handsFree) await devtools.evaluate(panel, `void __speech.at(-1)?.onresult?.({ results: [[{ transcript: "book the hut" }]] })`);
      await stop(panel);
      await sees(popup, "chrome.action.getBadgeText({}).then((t) => t !== 'MIC')");
      await sees(panel, "!document.querySelector('.cal-pane-work')");
      expect(events.filter((e) => e.name === "chat.send")).toEqual([]);
    }
  }, 40_000);
});
