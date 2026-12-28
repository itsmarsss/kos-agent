import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import { connect, createServer as createRelay, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { removeTree } from "@kos/browser/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, type Clock, base, call, clockIn, copyOfBuild, device, devtools, hellos, keys, lines, openPage, popup, startFrom, stopExtension, unpaired, until, workerSession } from "../test/extensionrig.js";
import type { PopupState } from "./worker.js";

/**
 * A KOS that moved to another address, and an extension that was reloaded,
 * updated or moved, in a real Chrome: what the pairing keeps. With
 * KOS_SNAPSHOT_DIR, pictures of the popup.
 */
describe.skipIf(!READY)("the extension's pairing", () => {
  let folder = "";
  const folders: string[] = [];
  const servers: Server[] = [];
  beforeEach(async () => {
    folder = copyOfBuild();
    folders.push(folder);
    await startFrom(folder);
  }, 60_000);
  afterEach(async () => {
    await stopExtension();
    for (const s of servers.splice(0)) s.close();
    for (const f of folders.splice(0)) await removeTree(f);
  });

  const tell = async (message: Record<string, unknown>, page = popup): Promise<{ ok: boolean; error?: string; value: PopupState }> =>
    (await devtools.evaluate(page, `chrome.runtime.sendMessage(${JSON.stringify(message)})`)) as { ok: boolean; error?: string; value: PopupState };
  /** An address typed on the popup's form, as it sends it; left there as `window.trial`, to be let go of. */
  const move = async (typed: { id: string; address: string }, page = popup): Promise<{ ok: boolean; error?: string; value: PopupState } | "let go"> =>
    (await devtools.evaluate(
      page,
      `new Promise((resolve) => {
        const port = chrome.runtime.connect({ name: "address" });
        window.trial = () => (port.disconnect(), resolve("let go"));
        port.onMessage.addListener((answer) => (port.disconnect(), resolve(answer)));
        port.postMessage(${JSON.stringify(typed)});
      })`,
    )) as { ok: boolean; error?: string; value: PopupState } | "let go";
  const kos = async (page = popup): Promise<PopupState["kos"]> => (await tell({ type: "state" }, page)).value.kos;
  const listening = async (server: Server, port = 0): Promise<string> => {
    servers.push(server);
    await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  /** The KOS these tests play, by another door. */
  const doorTo = (): { door: Server; shut: () => Promise<void> } => {
    const through = new Set<Socket>();
    const door = createRelay((from) => {
      const to = connect(Number(new URL(base).port), "127.0.0.1");
      for (const s of [from, to]) through.add(s.on("error", () => s.destroy()));
      from.pipe(to).pipe(from);
    });
    return { door, shut: () => new Promise((r) => (door.close(() => r()), through.forEach((s) => s.destroy()))) };
  };
  /** The same, by a door that keeps each waiting until the test opens it: `knocked` once one waits there, `left` once none does. */
  const heldDoor = (): { door: Server; knocked: () => Promise<void>; left: () => Promise<void>; open: () => void } => {
    const waiting = new Map<Socket, () => void>();
    let held = true;
    const through = (from: Socket, said: Buffer[] = []): void => {
      const to = connect(Number(new URL(base).port), "127.0.0.1").on("error", () => from.destroy());
      for (const words of said) to.write(words);
      from.pipe(to).pipe(from);
    };
    const door = createRelay((from) => {
      from.on("error", () => from.destroy());
      if (!held) return through(from);
      // Read as it waits, or its hanging up would not be heard.
      const said: Buffer[] = [];
      const keep = (words: Buffer): void => void said.push(words);
      from.on("data", keep).on("close", () => waiting.delete(from));
      waiting.set(from, () => through(from.off("data", keep), said));
    });
    const waits = async (there: boolean, ms?: number): Promise<void> => {
      await until(() => waiting.size > 0 === there, ms);
      expect(waiting.size > 0, there ? "one waits at the door" : "none waits at the door").toBe(there);
    };
    return {
      door,
      knocked: () => waits(true),
      // Soon, or it was the KOS's own time for an answer that ended it.
      left: () => waits(false, 2_000),
      open: () => {
        held = false;
        for (const go of waiting.values()) go();
        waiting.clear();
      },
    };
  };
  const opened = async (ext: string): Promise<string> => {
    const at = `chrome-extension://${ext}/popup.html?again=${Math.random()}`;
    const shown = await openPage(at);
    for (let i = 0; i < 50 && !(await devtools.evaluate(shown, "!!globalThis.chrome?.runtime?.id")); i++) {
      await devtools.send("Page.reload", {}, shown).catch(() => undefined);
      await until(() => false, 200);
      await devtools.loaded(shown);
    }
    return shown;
  };
  const online = async (shown: string, before: number): Promise<void> => {
    await until(() => hellos.length > before);
    for (let i = 0; i < 50 && (await kos(shown))[0]?.link !== "online"; i++) await until(() => false, 100);
    expect(await kos(shown)).toEqual([expect.objectContaining({ id: "dev_test", url: base, link: "online" })]);
  };
  /** Until the popup shows it. */
  const shows = async (expression: string, wanted: unknown): Promise<void> => {
    const read = (): Promise<unknown> => devtools.evaluate(popup, expression).catch(() => undefined);
    for (let i = 0; i < 100 && JSON.stringify(await read()) !== JSON.stringify(wanted); i++) await until(() => false, 50);
    expect(await read()).toEqual(wanted);
  };
  /** No line comes up: past the second after which a dropped one dials again, and the time its hello takes. */
  const noLine = async (forward: Clock): Promise<void> => {
    const before = hellos.length;
    await until(() => false, 200);
    await forward(2_000);
    await until(() => false, 300);
    expect(hellos).toHaveLength(before);
  };
  const page: RequestListener = (_, res) => void res.writeHead(404, { "content-type": "text/html" }).end("<h1>Hello");
  const picture = async (name: string): Promise<void> => {
    const shots = process.env["KOS_SNAPSHOT_DIR"];
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await devtools.send("Emulation.setDeviceMetricsOverride", { width: 392, height: 560, deviceScaleFactor: 2, mobile: false }, popup);
    for (const scheme of ["dark", "light"]) {
      await tell({ type: "settings", patch: { theme: scheme } });
      await until(() => false, 2_600);
      const shot = (await devtools.send("Page.captureScreenshot", { format: "png" }, popup)) as { data: string };
      writeFileSync(join(shots, `popup-${name}-${scheme}.png`), Buffer.from(shot.data, "base64"));
    }
  };

  it("goes to another address with its id and key, once the KOS there has proved itself, and names one where KOS is no more", async () => {
    const key = keys.get("dev_test");
    const elsewhere = await listening(createServer(page));
    const refused = await move({ id: "dev_test", address: elsewhere });
    expect(refused).toMatchObject({ ok: false, error: `${new URL(elsewhere).host} answers, but KOS is not there.` });
    expect(await move({ id: "dev_test", address: `kos-device://pair?url=${encodeURIComponent(base)}&code=TEST-TWO` })).toMatchObject({ ok: false });
    expect(await kos()).toEqual([expect.objectContaining({ id: "dev_test", url: base, link: "online" })]);

    // The same KOS by another door, which is shut later and has a page put in its place.
    const { door, shut } = doorTo();
    const moved = await listening(door);
    const before = hellos.length;
    expect(await move({ id: "dev_test", address: moved })).toMatchObject({ ok: true, value: { kos: [{ id: "dev_test", url: moved, link: "online" }] } });
    expect(hellos.slice(before).map((h) => h["device"])).toEqual(["dev_test"]);
    expect(keys.get("dev_test")).toBe(key);
    expect(unpaired.size).toBe(0);
    await shows("document.querySelector('.kos-card strong')?.textContent", new URL(moved).host);
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await picture("address");

    const forward = await clockIn(await workerSession());
    await shut();
    await listening(createServer(page), Number(new URL(moved).port));
    // Said once it has held for a minute of tries, and no sooner.
    let waited = 0;
    for (; waited < 100_000 && (await kos())[0]?.link !== "not-there"; waited += 5_000) {
      await forward(5_000);
      await until(() => false, 100);
    }
    expect(waited).toBeGreaterThan(50_000);
    expect(await kos()).toEqual([expect.objectContaining({ id: "dev_test", url: moved, link: "not-there" })]);
    await devtools.send("Page.reload", {}, popup);
    await shows("[...document.querySelectorAll('.kos-reason p, .kos-reason button')].map((e) => e.innerText)", [`${new URL(moved).host} answers, but KOS is not there.`, "Change address"]);
    await picture("not-there");
    await devtools.evaluate(popup, "document.querySelector('.kos-reason button').click()");
    await picture("not-there-moving");

    // The side panel's header says the same, with the way to the popup.
    const panel = await openPage(String(await devtools.evaluate(popup, "chrome.runtime.getURL('panel.html')")));
    const said = `[document.querySelector(".chat-head-line")?.innerText.trim(), ...[...document.querySelectorAll(".panel-trouble p, .panel-trouble button")].map((e) => e.innerText)]`;
    const wanted = ["Wrong address", `${new URL(moved).host} answers, but KOS is not there.`, "Change address"];
    for (let i = 0; i < 50 && String(await devtools.evaluate(panel, said)) !== String(wanted); i++) await until(() => false, 100);
    expect(await devtools.evaluate(panel, said)).toEqual(wanted);
  }, 60_000);

  it("keeps a session through its KOS's restart behind a proxy, and is not moved while one runs", async () => {
    const { door, shut } = doorTo();
    const moved = await listening(door);
    expect(await move({ id: "dev_test", address: moved })).toMatchObject({ ok: true });
    await tell({ type: "askFirst", id: "dev_test", on: false });
    expect(await call("session.begin", { session: "s1", task: "sort the list", requester: "Test", minutes: 5 })).toMatchObject({ ok: true, result: { granted: true } });
    expect(await move({ id: "dev_test", address: base })).toMatchObject({ ok: false, error: "KOS is using this Chrome. Stop it first." });

    // The proxy answers for a KOS that is down, and lets no script read it: for three seconds, which is two more tries.
    const forward = await clockIn(await workerSession());
    await shut();
    let tries = 0;
    const proxy = createServer((req, res) => {
      if (req.headers.upgrade) tries += 1;
      res.writeHead(502).end();
    });
    await listening(proxy, Number(new URL(moved).port));
    const before = hellos.length;
    const seen = new Set<string>();
    for (const on of [0, 1_000, 2_000]) {
      await forward(on);
      for (let i = 0; i < 4; i++, await until(() => false, 100)) seen.add(String((await kos())[0]?.link));
    }
    expect(tries).toBeGreaterThanOrEqual(2);
    expect(seen.has("not-there")).toBe(false);
    expect((await tell({ type: "state" })).value.session).toBeDefined();
    await new Promise<void>((r) => (proxy.close(() => r()), proxy.closeAllConnections()));
    await listening(doorTo().door, Number(new URL(moved).port));
    await forward(4_000);
    await until(() => hellos.length > before);
    for (let i = 0; i < 50 && (await kos())[0]?.link !== "online"; i++) await until(() => false, 100);
    // Past the time a session waits for its line.
    await forward(11_000);
    await until(() => false, 200);
    expect((await tell({ type: "state" })).value).toMatchObject({ kos: [{ url: moved, link: "online" }], session: { task: "sort the list" } });
  }, 90_000);

  it("stops trying an address the owner cancels, and one they tried another after", async () => {
    const silent = await listening(createRelay(() => undefined));
    const moving = move({ id: "dev_test", address: silent });
    await until(() => false, 300);
    const other = await listening(createServer(page));
    expect(await move({ id: "dev_test", address: other })).toMatchObject({ ok: false, error: `${new URL(other).host} answers, but KOS is not there.` });
    expect(await moving).toMatchObject({ ok: false, error: "Another address was tried after it." });

    const before = hellos.length;
    /** The trial has hung up; the door opened, and long enough for one still on to have reached KOS. */
    const stays = async ({ left, open }: ReturnType<typeof heldDoor>): Promise<void> => {
      await left();
      open();
      await until(() => false, 1_000);
      expect(hellos).toHaveLength(before);
      expect(await kos()).toEqual([expect.objectContaining({ url: base, link: "online" })]);
    };
    // Cancel, once under way and at once, while the key is still being read.
    for (const underWay of [true, false]) {
      const held = heldDoor();
      const cancelled = move({ id: "dev_test", address: await listening(held.door) });
      if (underWay) await held.knocked();
      await devtools.evaluate(popup, "window.trial()");
      expect(await cancelled).toBe("let go");
      await stays(held);
    }
    // The popup shut.
    const held = heldDoor();
    const at = await listening(held.door);
    const shut2 = await opened(String(await devtools.evaluate(popup, "chrome.runtime.id")));
    await devtools.evaluate(shut2, `(() => { const port = chrome.runtime.connect({ name: "address" }); port.postMessage(${JSON.stringify({ id: "dev_test", address: at })}); })()`);
    await held.knocked();
    await devtools.send("Page.close", {}, shut2).catch(() => undefined);
    await stays(held);
  }, 60_000);

  it("leaves the line alone for an ask that is open, and for a session begun while an address is tried", async () => {
    const using = { ok: false, error: "KOS is using this Chrome. Stop it first." };
    const asked = call("session.begin", { session: "a1", task: "sort the list", requester: "Test", minutes: 5 }).catch(() => undefined);
    await devtools.attach((u) => u.includes("/consent.html"));
    expect(await move({ id: "dev_test", address: await listening(doorTo().door) })).toEqual(using);
    expect(await kos()).toEqual([expect.objectContaining({ url: base, link: "online" })]);
    await call("session.end", { session: "a1" });
    await asked;

    await tell({ type: "askFirst", id: "dev_test", on: false });
    const before = hellos.length;
    const { door, knocked, open } = heldDoor();
    const trying = move({ id: "dev_test", address: await listening(door) });
    await knocked();
    expect(await call("session.begin", { session: "a2", task: "sort the list", requester: "Test", minutes: 5 })).toMatchObject({ ok: true, result: { granted: true } });
    open();
    expect(await trying).toEqual(using);
    await until(() => false, 1_000);
    expect(hellos.length).toBe(before);
    expect((await tell({ type: "state" })).value).toMatchObject({ kos: [{ url: base, link: "online" }], session: { task: "sort the list" } });
  }, 60_000);

  it("puts the old line back on when a trial that got as far as KOS is not kept", async () => {
    const { door } = doorTo();
    const moved = await listening(door);
    const worker = await workerSession();
    await devtools.evaluate(worker, `(() => { const { local } = chrome.storage; const set = local.set.bind(local); self.keeps = () => (local.set = set); local.set = (v) => ("pairings" in v ? Promise.reject(new Error("No room")) : set(v)); })()`);
    const before = hellos.length;
    expect(await move({ id: "dev_test", address: moved })).toEqual({ ok: false, error: "No room" });
    await devtools.evaluate(worker, "void self.keeps()");
    // KOS tells the old line only now that the trial's was put in its place: the old one is back on by then, and stays.
    await until(() => hellos.length > before + 1);
    await until(() => false, 1_500);
    expect(await kos()).toEqual([expect.objectContaining({ url: base, link: "online" })]);
  }, 60_000);

  it("drops what a KOS was granted when that KOS removes this Chrome", async () => {
    const id = String(await devtools.evaluate(popup, "chrome.runtime.id"));
    await devtools.evaluate(popup, `chrome.storage.local.get("settings").then(({ settings }) => chrome.storage.local.set({ settings: { ...settings, grantedSites: { dev_test: ["https://shop.example"], dev_two: ["https://mail.example"] } } }))`);
    const before = hellos.length;
    await devtools.evaluate(popup, "setTimeout(() => chrome.runtime.reload(), 100), true");
    await until(() => false, 1_500);
    const shown = await opened(id);
    await online(shown, before);
    const granted = (): Promise<unknown> => devtools.evaluate(shown, `chrome.storage.local.get("settings").then(({ settings }) => settings.grantedSites)`);
    expect(await granted()).toHaveProperty("dev_test");
    device!.close(4003, "unknown device: KOS has no device by this id; pair again");
    for (let i = 0; i < 50 && (await kos(shown))[0]?.link !== "unpaired"; i++) await until(() => false, 100);
    expect((await kos(shown))[0]).toMatchObject({ id: "dev_test", link: "unpaired" });
    expect(await granted()).toEqual({ dev_two: ["https://mail.example"] });
  }, 60_000);

  it("keeps a new address proved while the owner disconnects, its line left off until Connect", async () => {
    const forward = await clockIn(await workerSession());
    const { door, knocked, open } = heldDoor();
    const slow = await listening(door);
    const trying = move({ id: "dev_test", address: slow });
    await knocked();
    await tell({ type: "disconnect", id: "dev_test" });
    open();
    expect(await trying).toMatchObject({ ok: true });
    await noLine(forward);
    expect(await kos()).toEqual([expect.objectContaining({ id: "dev_test", url: slow, held: true, link: "offline" })]);
    const before = hellos.length;
    await tell({ type: "connect", id: "dev_test" });
    await until(() => hellos.length > before);
    for (let i = 0; i < 50 && (await kos())[0]?.link !== "online"; i++) await until(() => false, 100);
    expect(await kos()).toEqual([expect.objectContaining({ url: slow, held: false, link: "online" })]);
  }, 60_000);

  it("takes up a new address the owner connects to again while it is tried", async () => {
    const { door, knocked, open } = heldDoor();
    const slow = await listening(door);
    const trying = move({ id: "dev_test", address: slow });
    await knocked();
    await tell({ type: "disconnect", id: "dev_test" });
    await tell({ type: "connect", id: "dev_test" });
    open();
    expect(await trying).toMatchObject({ ok: true });
    for (let i = 0; i < 50 && (await kos())[0]?.link !== "online"; i++) await until(() => false, 100);
    expect(await kos()).toEqual([expect.objectContaining({ url: slow, held: false, link: "online" })]);
  }, 60_000);

  it("waits while a start does, and a Stop then counts for the KOS that waits to start", async () => {
    await tell({ type: "pair", link: `kos-device://pair?url=${encodeURIComponent(base.replace("127.0.0.1", "localhost"))}&code=test-two`, name: "Test Chrome" });
    for (let i = 0; i < 50 && !lines.has("dev_two"); i++) await until(() => false, 100);
    await tell({ type: "askFirst", id: "dev_test", on: false });
    const begin = (session: string, line = lines.get("dev_test")!): ReturnType<typeof call> => call("session.begin", { session, task: "Compare the three quotes", requester: "Trips", minutes: 5 }, line);
    expect(await begin("s1")).toMatchObject({ result: { granted: true } });
    // The end of the first is held up by a write Chrome never makes, for the three seconds it is given.
    const worker = await workerSession();
    await devtools.evaluate(worker, "void ((globalThis.__remove = chrome.storage.session.remove.bind(chrome.storage.session)), (chrome.storage.session.remove = () => new Promise(() => undefined)))");
    const ended = tell({ type: "stop" });
    await until(() => false, 200);
    const next = begin("s2", lines.get("dev_two")!);
    await until(() => false, 200);
    expect(await move({ id: "dev_two", address: await listening(doorTo().door) })).toMatchObject({ ok: false, error: "KOS is using this Chrome. Stop it first." });
    await tell({ type: "stop" });
    expect(await next).toMatchObject({ result: { granted: false, reason: "withdrawn" } });
    await ended;
    expect(await devtools.evaluate(worker, "chrome.storage.session.get('stops').then(({ stops }) => Object.keys(stops.stoppedAt).sort())")).toEqual(["dev_test", "dev_two"]);
  }, 60_000);

  it("stays paused, or unpaired, when that was pressed while an address is tried", async () => {
    const forward = await clockIn(await workerSession());
    const { door, knocked, open } = heldDoor();
    const slow = await listening(door);
    const trying = move({ id: "dev_test", address: slow });
    await knocked();
    await tell({ type: "pauseHere", on: true });
    open();
    expect(await trying).toMatchObject({ ok: true });
    expect((await tell({ type: "state" })).value).toMatchObject({ pausedHere: true, kos: [{ url: slow, link: "online" }] });
    expect(await call("session.begin", { session: "s1", task: "Compare the three quotes", requester: "Trips", minutes: 5 })).toMatchObject({ ok: false, error: { code: "paused_here" } });

    const second = heldDoor();
    const back = move({ id: "dev_test", address: await listening(second.door) });
    await second.knocked();
    await tell({ type: "unpair", id: "dev_test" });
    second.open();
    expect(await back).toMatchObject({ ok: false, error: "Unpaired meanwhile." });
    await until(() => unpaired.has("dev_test"));
    expect(unpaired.has("dev_test")).toBe(true);
    await noLine(forward);
    expect(await kos()).toEqual([]);
  }, 60_000);

  it("tells the KOS at an address not proved yet that it was unpaired, its form gone with the card", async () => {
    const before = hellos.length;
    const trying = move({ id: "dev_test", address: await listening(slowDoor()) });
    await until(() => false, 500);
    await tell({ type: "unpair", id: "dev_test" });
    await devtools.evaluate(popup, "window.trial()");
    expect(await trying).toBe("let go");
    // Said on the old line, which that KOS may not have had; and again on the trial's.
    unpaired.clear();
    await until(() => unpaired.has("dev_test"));
    expect(unpaired.has("dev_test")).toBe(true);
    expect(hellos).toHaveLength(before + 1);
    expect(await kos()).toEqual([]);
  }, 60_000);

  it("tells KOS on the proved line when it is unpaired while the new address is kept", async () => {
    const worker = await workerSession();
    // The write of the new address, and the one an Unpair waits on, each held until let go.
    await devtools.evaluate(worker, `void (() => { globalThis.__held = {}; for (const [area, mark] of [["local", "pairings"], ["session", "stoppedAt"]]) { const s = chrome.storage[area], real = s.set.bind(s); const gate = new Promise((go) => (globalThis.__held[area] = { go, waits: 0 })); s.set = (v) => (JSON.stringify(v).includes(mark) ? (globalThis.__held[area].waits++, gate.then(() => real(v))) : real(v)); } })()`);
    const waits = async (area: string): Promise<void> => {
      const held = (): Promise<unknown> => devtools.evaluate(worker, `globalThis.__held.${area}.waits > 0`);
      for (let i = 0; i < 100 && !(await held()); i++) await until(() => false, 50);
      expect(await held()).toBe(true);
    };
    const trying = move({ id: "dev_test", address: await listening(doorTo().door) });
    await waits("local");
    const unpairing = tell({ type: "unpair", id: "dev_test" });
    await waits("session");
    expect(unpaired.has("dev_test")).toBe(false);
    await devtools.evaluate(worker, "void globalThis.__held.local.go()");
    expect(await trying).toMatchObject({ ok: false, error: "Unpaired meanwhile." });
    await until(() => unpaired.has("dev_test"));
    expect(unpaired.has("dev_test")).toBe(true);
    await devtools.evaluate(worker, "void globalThis.__held.session.go()");
    expect(await unpairing).toMatchObject({ ok: true });
    const before = hellos.length;
    await until(() => false, 1_500);
    expect(await kos()).toEqual([]);
    expect(hellos).toHaveLength(before);
  }, 60_000);

  it("holds over a reload and an update of the same folder, and not over a folder moved", async () => {
    const id = String(await devtools.evaluate(popup, "chrome.runtime.id"));
    const again = async (path: string): Promise<string> => ((await devtools.send("Extensions.loadUnpacked", { path })) as { id: string }).id;

    // Another build put in the folder, as an update is, and loaded again: the line comes back proved by the same key.
    writeFileSync(join(folder, "updated.txt"), "a newer build");
    let before = hellos.length;
    expect(await again(folder)).toBe(id);
    await online(await opened(id), before);

    // Reloaded by itself, as it does for a build KOS names.
    before = hellos.length;
    await devtools.evaluate(await opened(id), "setTimeout(() => chrome.runtime.reload(), 100), true");
    await until(() => false, 1_500);
    await online(await opened(id), before);

    // Chrome names an unpacked extension by its folder's path: from another folder it is another one, paired with nothing.
    const other = join(mkdtempSync(join(tmpdir(), "kos-extension-moved-")), "dist");
    folders.push(other);
    cpSync(folder, other, { recursive: true });
    const moved = await again(other);
    expect(moved).not.toBe(id);
    expect(await kos(await opened(moved))).toEqual([]);
  }, 90_000);
});
