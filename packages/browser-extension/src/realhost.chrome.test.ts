import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { removeTree } from "@kos/browser/testing";
import { addDays, todayIn } from "@kos/shared/calendar";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { runHost, type RunningHost } from "../../cli/src/host.js";
import { portFree } from "../../cli/src/porttaken.js";
import { READY, devtools, openPage, pairWith, popup, startChrome, stopExtension, until } from "../test/extensionrig.js";
import type { PopupState } from "./worker.js";

/**
 * KOS for Chrome against KOS itself: the host `kos start` runs, on a home, a
 * workspace and ports of its own, with a model played here that answers a
 * turn by a script. The other suites play KOS and so see only what their
 * writer thought it says; this one is where the two meet. Skipped without a
 * Chrome or a build. With KOS_SNAPSHOT_DIR, pictures of what it shows.
 */
describe.skipIf(!READY)("KOS for Chrome with the real host", () => {
  const saved = { ...process.env };
  let home = "";
  let host: RunningHost | undefined;
  let model: Server;
  let kos = "";
  /** What each of KOS's turns told the model last: a tool's answer, or the owner's words. */
  const told: string[] = [];

  /** An OpenAI-compatible model that starts a session in this Chrome when it is told to, and otherwise says what it was told. */
  const answer = (body: { messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[]; stream?: boolean }): { delta: Record<string, unknown>; finish: string } => {
    const last = body.messages.at(-1)!;
    const text = typeof last.content === "string" ? last.content : JSON.stringify(last.content);
    if (!body.tools?.length) return { delta: { role: "assistant", content: "Fine" }, finish: "stop" };
    told.push(text);
    if (last.role !== "tool" && text.includes("Work in my Chrome")) return { delta: { role: "assistant", tool_calls: [{ index: 0, id: `call_${told.length}`, type: "function", function: { name: "chrome__start", arguments: JSON.stringify({ task: "Compare the three quotes" }) } }] }, finish: "tool_calls" };
    return { delta: { role: "assistant", content: "Heard." }, finish: "stop" };
  };

  const api = async <T,>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> => {
    const { readWriteKey, writeKeyPath } = await import("../../harness/src/kernel/writekey.js");
    const res = await fetch(`${kos}${path}`, { method, headers: { "content-type": "application/json", "x-kos-write": readWriteKey(writeKeyPath(Number(new URL(kos).port))) ?? "" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  };
  const devices = async (): Promise<{ id: string; online: boolean; session?: unknown }[]> => (await api<{ devices: { id: string; online: boolean; session?: unknown }[] }>("GET", "/api/devices")).devices;

  beforeAll(async () => {
    home = realpathSync(mkdtempSync(join(tmpdir(), "kos-realhost-")));
    process.env.HOME = home;
    for (const key of Object.keys(process.env)) if (/^(KOS_|OPENAI_|ANTHROPIC_|DISCORD_)/.test(key) && key !== "KOS_SNAPSHOT_DIR") delete process.env[key];
    process.env.KOS_DEVICE_MAC_INSTALL = "/usr/bin/true";
    model = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        if (!req.url?.endsWith("/chat/completions")) return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [{ id: "scripted" }] }));
        const body = JSON.parse(raw) as Parameters<typeof answer>[0];
        const { delta, finish } = answer(body);
        const base = { id: "c", created: 0, model: "scripted" };
        if (!body.stream) return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, message: delta, finish_reason: finish }] }));
        res.writeHead(200, { "content-type": "text/event-stream" });
        for (const choice of [{ index: 0, delta }, { index: 0, delta: {}, finish_reason: finish }]) res.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [choice] })}\n\n`);
        res.end("data: [DONE]\n\n");
      });
    });
    await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
    process.env.KOS_CUSTOM_BASE_URL = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
    const workspace = join(home, "ws");
    mkdirSync(workspace);
    let port = 0;
    for (let p = 4600; p < 4700 && !port; p += 3) if ((await Promise.all([p, p + 1, p + 2].map((x) => portFree("127.0.0.1", x)))).every(Boolean)) port = p;
    host = await runHost({ rootDir: workspace, allowedHosts: [], host: "127.0.0.1", port, discord: false, sitesPort: 0 });
    kos = `http://127.0.0.1:${port}`;
    const route = { provider: "custom", model: "scripted" };
    await api("POST", "/api/settings/models", { reasoning: route, cheap: route });
  }, 90_000);
  afterAll(async () => {
    await host?.stop();
    model?.close();
    process.env = saved;
    if (home) await removeTree(home);
  });

  beforeEach(async () => {
    told.length = 0;
    await startChrome();
    await pairWith(kos, (await api<{ code: string }>("POST", "/api/devices/pairings", {})).code);
    await until(() => false, 200);
    for (let i = 0; i < 100 && (await state()).kos[0]?.link !== "online"; i++) await until(() => false, 100);
    expect((await state()).kos).toEqual([expect.objectContaining({ url: kos, link: "online" })]);
  }, 60_000);
  afterEach(stopExtension);

  const says = async (message: Record<string, unknown>): Promise<{ ok: boolean; error?: string; value: PopupState }> =>
    (await devtools.evaluate(popup, `chrome.runtime.sendMessage(${JSON.stringify(message)})`)) as { ok: boolean; error?: string; value: PopupState };
  const state = async (): Promise<PopupState> => (await says({ type: "state" })).value;
  const sees = async (page: string, js: string): Promise<void> => {
    let seen: unknown = false;
    for (let i = 0; i < 200 && !seen; i++) {
      seen = await devtools.evaluate(page, `!!(${js})`).catch(() => false);
      if (!seen) await until(() => false, 50);
    }
    expect(seen, `${js}\n${String(await devtools.evaluate(page, "document.body.innerText").catch(() => ""))}`).toBe(true);
  };
  const press = (page: string, label: string): Promise<void> =>
    sees(page, `(() => { const b = [...document.querySelectorAll("button")].find((b) => !b.disabled && (b.getAttribute("aria-label") ?? b.innerText.trim()) === ${JSON.stringify(label)}); b?.click(); return b; })()`);
  const panelPage = async (): Promise<string> => {
    const panel = await openPage(String(await devtools.evaluate(popup, "location.href")).replace("popup.html", "panel.html"));
    await sees(panel, "document.querySelector('.panel textarea')");
    return panel;
  };
  const shoot = async (page: string, name: string, width = 400, height = 680): Promise<void> => {
    const shots = process.env["KOS_SNAPSHOT_DIR"];
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await devtools.send("Page.bringToFront", {}, page);
    await devtools.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false }, page);
    await until(() => false, 900);
    const { data } = (await devtools.send("Page.captureScreenshot", { format: "png" }, page)) as { data: string };
    writeFileSync(join(shots, `${name}.png`), Buffer.from(data, "base64"));
    await devtools.send("Emulation.clearDeviceMetricsOverride", {}, page);
  };
  const type = async (page: string, words: string): Promise<void> => {
    await devtools.evaluate(page, "document.querySelector('.panel textarea').focus()");
    await devtools.send("Input.insertText", { text: words }, page);
    for (const kind of ["rawKeyDown", "keyUp"]) await devtools.send("Input.dispatchKeyEvent", { type: kind, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, page);
  };

  it("shows an event made in KOS in the side panel's calendar, and is given nothing the panel does not draw", async () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const day = addDays(todayIn(zone), 1);
    const made = await api<{ item: { id: string } }>("POST", "/api/calendar/events", { title: "Dentist", start: `${day}T15:00`, end: `${day}T15:45`, location: "12 Mill Lane", notes: "Ask about the crown" });
    const panel = await panelPage();
    await press(panel, "Calendar");
    await sees(panel, "document.querySelector('.cal-pane-day')?.innerText.includes('Dentist')");
    expect(String(await devtools.evaluate(panel, "document.querySelector('.cal-pane-day').innerText.replace(/\\s+/g, ' ')"))).toMatch(/^Tomorrow .+ 3:00.+3:45.+ Dentist KOS · 12 Mill Lane/);
    await shoot(panel, "calendar");
    const { id } = (await state()).kos[0]!;
    const feed = JSON.stringify((await says({ type: "calendar", id, from: day, to: addDays(day, 7) })).value);
    expect(feed).toContain("Dentist");
    for (const kept of ["Ask about the crown", made.item.id]) expect(feed).not.toContain(kept);
  }, 60_000);

  it("asks in the panel for a new KOS's first words, and begins there", async () => {
    const panel = await panelPage();
    await type(panel, "Work in my Chrome");
    await sees(panel, "[...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'This time')");
    const { targetInfos } = (await devtools.send("Target.getTargets")) as { targetInfos: { url: string }[] };
    expect(targetInfos.filter((t) => t.url.includes("consent.html"))).toEqual([]);
    await shoot(panel, "first-ask");
    await press(panel, "This time");
    for (let i = 0; i < 100 && !(await state()).session; i++) await until(() => false, 100);
    expect((await state()).session).toMatchObject({ task: "Compare the three quotes" });
    await sees(panel, "document.body.innerText.includes('Heard.')");
    expect((await devices()).find((d) => d.online)?.session).toBeDefined();
    await says({ type: "stop" });
    for (let i = 0; i < 50 && (await devices()).some((d) => d.session); i++) await until(() => false, 100);
  }, 60_000);

  it("ends KOS's session at Disconnect and Stop, refuses it while paused, and KOS says which", async () => {
    const panel = await panelPage();
    const { id } = (await state()).kos[0]!;
    const mine = async () => (await devices()).find((d) => d.id === id);
    /** The answers in the chat, each to words of the owner's. */
    const answered = (n: number): Promise<void> => sees(panel, `document.body.innerText.split("Heard.").length > ${n}`);
    let turns = Number(await devtools.evaluate(panel, 'document.body.innerText.split("Heard.").length')) - 1;
    const start = async (): Promise<void> => {
      await type(panel, "Work in my Chrome");
      await press(panel, "This time");
      for (let i = 0; i < 100 && !(await state()).session; i++) await until(() => false, 100);
      expect((await state()).session).toMatchObject({ task: "Compare the three quotes" });
      // Its card has faded out, so the next press is on the next ask's.
      await sees(panel, "!document.querySelector('.ask-card--consent')");
      await answered(++turns);
      expect((await mine())?.session).toBeDefined();
    };
    await start();
    // Stopped from the calendar, open over the chat.
    await press(panel, "Calendar");
    await sees(panel, "document.querySelector('.cal-pane-work')?.innerText.includes('KOS is using this Chrome')");
    await shoot(panel, "calendar-session");
    await sees(panel, "(() => { const b = document.querySelector('.cal-pane-work button'); b?.click(); return b; })()");
    for (let i = 0; i < 50 && (await mine())?.session; i++) await until(() => false, 100);
    expect((await mine())?.session).toBeUndefined();
    await sees(panel, "!document.querySelector('.cal-pane-work')");
    await press(panel, "Back to the chat");

    await start();
    await says({ type: "disconnect", id });
    expect((await state()).session).toBeNull();
    for (let i = 0; i < 50 && (await mine())?.online; i++) await until(() => false, 100);
    expect((await mine())).toMatchObject({ online: false });
    expect((await mine())?.session).toBeUndefined();
    await says({ type: "connect", id });
    for (let i = 0; i < 100 && (await state()).kos[0]?.link !== "online"; i++) await until(() => false, 100);

    await says({ type: "pauseHere", on: true });
    told.length = 0;
    await type(panel, "Work in my Chrome again");
    await until(() => told.length > 1);
    expect(told.at(-1)).toMatch(/paused/i);
    expect((await state()).session).toBeNull();
    await answered(++turns);
    await shoot(panel, "paused");
    await press(panel, "End pause");
    await start();
  }, 90_000);

  it("follows its KOS to another address, and is told when KOS removes it", async () => {
    const { id } = (await state()).kos[0]!;
    const other = kos.replace("127.0.0.1", "localhost");
    await devtools.send("Page.bringToFront", {}, popup);
    await sees(popup, "document.querySelector('.kos-more')");
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await sees(popup, "(() => { const b = [...document.querySelectorAll('.kos-menu-row')].find((e) => e.textContent.trim() === 'Change address'); b?.click(); return b; })()");
    await sees(popup, "document.querySelector('.kos-card input')");
    await devtools.evaluate(popup, `(() => { const i = document.querySelector('.kos-card input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(other)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sees(popup, "(() => { const b = document.querySelector('.kos-card .btn--primary'); if (b.disabled) return false; b.click(); return true; })()");
    await sees(popup, `document.querySelector('.kos-card strong').textContent === ${JSON.stringify(new URL(other).host)} && !document.querySelector('.kos-card input')`);
    expect((await state()).kos).toEqual([expect.objectContaining({ id, url: other, link: "online" })]);
    expect((await devices()).filter((d) => d.online)).toEqual([expect.objectContaining({ id })]);

    await api("POST", "/api/devices/remove", { id });
    await sees(popup, "document.querySelector('.kos-reason p')?.textContent.startsWith('KOS removed this Chrome')");
    await shoot(popup, "removed", 392, 580);
    await says({ type: "unpair", id });
    expect((await state()).kos).toEqual([]);
  }, 60_000);

  it("is forgotten by KOS when it is unpaired here", async () => {
    const { id } = (await state()).kos[0]!;
    await says({ type: "unpair", id });
    for (let i = 0; i < 50 && (await devices()).some((d) => d.id === id); i++) await until(() => false, 100);
    expect((await devices()).map((d) => d.id)).not.toContain(id);
  }, 60_000);
});
