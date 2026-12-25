import { generateKeyPairSync } from "node:crypto";

import { openDatabase } from "@kos/harness";
import { drawingOf, lookOf, type DashboardTheme, type FaceDrawing } from "@kos/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FakeDevice } from "./device.fixture.js";
import { DeviceHub, HANDS_OFF_MS, PairError } from "./hub.js";
import { rawPublicKey } from "./keys.js";
import { DeviceError, REFUSED_REASON } from "./link.js";
import { PairingCodes } from "./pairing.js";
import { CLOSE } from "./protocol.js";
import { DeviceStore } from "./store.js";

const hostPrivate = generateKeyPairSync("ed25519").privateKey;
const hostKey = { privateKey: hostPrivate, publicKey: rawPublicKey(hostPrivate) };

function setup(over: { halted?: () => boolean; face?: () => FaceDrawing; theme?: () => DashboardTheme; handBackWaitMs?: number; lineGraceMs?: number } = {}) {
  const store = new DeviceStore(openDatabase(":memory:"));
  const logged: string[] = [];
  const hub = new DeviceHub({
    store,
    hostKey,
    halted: over.halted ?? (() => false),
    log: (line) => logged.push(line),
    beginTimeoutMs: 200,
    callTimeoutMs: 200,
    lineGraceMs: over.lineGraceMs ?? 0,
    ...(over.face ? { face: over.face } : {}),
    ...(over.theme ? { theme: over.theme } : {}),
    ...(over.handBackWaitMs ? { handBackWaitMs: over.handBackWaitMs } : {}),
  });
  return { store, hub, logged };
}

/** A device paired through a real code, connected, and through the handshake. */
async function online(hub: DeviceHub, name = "Studio MacBook"): Promise<FakeDevice> {
  const fake = new FakeDevice();
  const { code } = hub.issueCode();
  fake.id = hub.pair({ code, name, platform: "macos", publicKey: fake.publicKey }).device;
  hub.accept(fake.socket);
  fake.hello();
  await Promise.resolve();
  return fake;
}

const settle = () => new Promise((r) => setTimeout(r, 0));

/** What KOS for Chrome says of itself in its hello. */
const CHROME_APP = { app: { version: "0.1.0", platform: "chrome", os: "macOS" }, permissions: { tabs: true }, displays: [] };

/** A KOS for Chrome paired and connected: a device that says in its hello whether it still holds its session. */
async function chromeOnline(hub: DeviceHub): Promise<FakeDevice> {
  const fake = new FakeDevice();
  fake.id = hub.pair({ code: hub.issueCode().code, name: "Chrome", platform: "chrome", publicKey: fake.publicKey }).device;
  fake.answers.set("session.begin", () => ({ ok: true, result: { granted: true, until: Date.now() + 15 * 60_000 } }));
  hub.accept(fake.socket);
  fake.hello(CHROME_APP);
  await Promise.resolve();
  return fake;
}

afterEach(() => {
  vi.useRealTimers();
});

/** A KOS for Chrome paired and connected, with a cloud browser's code or a device's. */
async function chromeAs(hub: DeviceHub, name: string, cloud: boolean): Promise<FakeDevice> {
  const fake = new FakeDevice();
  fake.id = hub.pair({ code: hub.issueCode(cloud ? "cloud" : "device").code, name, platform: "chrome", publicKey: fake.publicKey }).device;
  hub.accept(fake.socket);
  fake.hello(CHROME_APP);
  await Promise.resolve();
  return fake;
}

describe("the Chrome KOS works in when none is named", () => {
  it("is the cloud browser while it is online, else the owner's Chrome, by default", async () => {
    const { hub } = setup();
    const own = await chromeAs(hub, "Chrome on macOS", false);
    const cloud = await chromeAs(hub, "Cloud browser", true);
    expect(hub.list().map((d) => [d.name, d.cloud === true])).toEqual([["Chrome on macOS", false], ["Cloud browser", true]]);
    expect(hub.defaultChrome()?.id).toBe(cloud.id);
    cloud.drop();
    await settle();
    expect(hub.defaultChrome()?.id).toBe(own.id);
  });

  it("is the owner's Chrome while it is online, else the cloud browser, when they prefer it", async () => {
    const { hub } = setup();
    hub.updateSettings({ browser: "owner" });
    const own = await chromeAs(hub, "Chrome on macOS", false);
    const cloud = await chromeAs(hub, "Cloud browser", true);
    expect(hub.defaultChrome()?.id).toBe(own.id);
    own.drop();
    await settle();
    expect(hub.defaultChrome()?.id).toBe(cloud.id);
  });

  it("is none to choose from when the owner asks to be asked, unless only one Chrome is meant", async () => {
    const { hub } = setup();
    hub.updateSettings({ browser: "ask" });
    const own = await chromeAs(hub, "Chrome on macOS", false);
    expect(hub.defaultChrome()?.id).toBe(own.id);
    await chromeAs(hub, "Cloud browser", true);
    expect(hub.defaultChrome()).toBeUndefined();
  });

  it("is none when two of the preferred kind are online, and the offline one that fits, so the refusal says offline", async () => {
    const { hub } = setup();
    const one = await chromeAs(hub, "Cloud one", true);
    const two = await chromeAs(hub, "Cloud two", true);
    await chromeAs(hub, "Chrome on macOS", false);
    expect(hub.defaultChrome()).toBeUndefined();
    two.drop();
    await settle();
    expect(hub.defaultChrome()?.id).toBe(one.id);
    const { hub: alone } = setup();
    const gone = await chromeAs(alone, "Cloud browser", true);
    gone.drop();
    await settle();
    expect(alone.defaultChrome()?.id).toBe(gone.id);
  });

  it("is a cloud browser by the code it paired with, offline too, and never by its own word", async () => {
    const { hub, store } = setup();
    const cloud = await chromeAs(hub, "Cloud browser", true);
    cloud.drop();
    await settle();
    expect(store.get(cloud.id)?.role).toBe("cloud");
    expect(hub.list()[0]?.cloud).toBe(true);
    // A Chrome paired with a device's code that says in its hello it is one is still the owner's own.
    const fake = new FakeDevice();
    fake.id = hub.pair({ code: hub.issueCode().code, name: "Chrome", platform: "chrome", publicKey: fake.publicKey }).device;
    hub.accept(fake.socket);
    fake.hello({ ...CHROME_APP, role: "cloud" });
    await Promise.resolve();
    expect(store.get(fake.id)?.role).toBeUndefined();
    expect(hub.list().find((d) => d.id === fake.id)?.cloud).toBeUndefined();
  });

  it("refuses a cloud browser's code to anything but a Chrome, without spending it", () => {
    const { hub } = setup();
    const { code } = hub.issueCode("cloud");
    const mac = new FakeDevice();
    expect(() => hub.pair({ code, name: "Studio MacBook", platform: "macos", publicKey: mac.publicKey })).toThrow(/pairs KOS's cloud browser/);
    const chrome = new FakeDevice();
    const paired = hub.pair({ code, name: "Cloud browser", platform: "chrome", publicKey: chrome.publicKey });
    expect(hub.list().find((d) => d.id === paired.device)?.cloud).toBe(true);
  });
});

describe("KOS's face on a device", () => {
  it("is sent once the device is in, and again to every device online when the owner changes it", async () => {
    let face = drawingOf(lookOf("kos"));
    const { hub } = setup({ face: () => face });
    const fake = new FakeDevice();
    const { code } = hub.issueCode();
    fake.id = hub.pair({ code, name: "Studio MacBook", platform: "macos", publicKey: fake.publicKey }).device;
    hub.accept(fake.socket);
    // Nothing before the handshake: an unproved line is told nothing.
    expect(fake.faces).toEqual([]);
    fake.hello();
    await Promise.resolve();
    expect(fake.faces).toEqual([face]);
    const other = await online(hub, "Work Chrome");
    face = drawingOf(lookOf("kos", { shape: "mochi", colour: "#8b5cf6" }));
    hub.tellFace();
    expect(fake.faces.at(-1)).toEqual(face);
    expect(other.faces.at(-1)).toMatchObject({ fill: "#8b5cf6", shape: { lobes: face.shape.lobes } });
  });
});

describe("the dashboard's theme on a device", () => {
  it("is sent with the face once the device is in, and again to every device online when the owner changes it", async () => {
    let theme: DashboardTheme = { mode: "system" };
    const { hub } = setup({ theme: () => theme });
    const fake = await online(hub, "Work Chrome");
    expect(fake.themes).toEqual(["system"]);
    const other = await online(hub, "Studio MacBook");
    theme = { mode: "light" };
    hub.tellTheme();
    expect(fake.themes).toEqual(["system", "light"]);
    expect(other.themes).toEqual(["system", "light"]);
  });

  it("carries the palette a dashboard last drew it in, when one has said", async () => {
    let theme: DashboardTheme = { mode: "system" };
    const { hub } = setup({ theme: () => theme });
    const fake = await online(hub, "Studio MacBook");
    theme = { mode: "system", drawn: "dark" };
    hub.tellTheme();
    expect(fake.themeFrames).toEqual([{ t: "theme", mode: "system" }, { t: "theme", mode: "system", drawn: "dark" }]);
  });

  it("is not sent by a host that has none to give", async () => {
    const { hub } = setup();
    expect((await online(hub, "Work Chrome")).themes).toEqual([]);
  });
});

describe("pairing a device", () => {
  it("takes a live code once, with the device's key, and hands back KOS's key", () => {
    const { hub, store } = setup();
    const fake = new FakeDevice();
    const { code } = hub.issueCode();
    const paired = hub.pair({ code, name: "  Studio\nMacBook ", platform: "macos", publicKey: fake.publicKey });
    expect(paired.hostKey).toBe(hostKey.publicKey);
    expect(store.get(paired.device)?.name).toBe("Studio MacBook");
    expect(() => hub.pair({ code, name: "Again", platform: "macos", publicKey: new FakeDevice().publicKey })).toThrow(PairError);
  });

  it("refuses a wrong code, a key that is not a key, and a key already paired", () => {
    const { hub } = setup();
    const fake = new FakeDevice();
    const status = (fn: () => unknown): number | undefined => {
      try {
        fn();
      } catch (err) {
        return err instanceof PairError ? err.status : -1;
      }
      return undefined;
    };
    expect(status(() => hub.pair({ code: "AAAA-AAAA", name: "x", platform: "macos", publicKey: fake.publicKey }))).toBe(403);
    expect(status(() => hub.pair({ code: hub.issueCode().code, name: "x", platform: "macos", publicKey: "bm90IGEga2V5" }))).toBe(400);
    hub.pair({ code: hub.issueCode().code, name: "x", platform: "macos", publicKey: fake.publicKey });
    // Already paired: refused with the code kept, for another device or this one once it is removed.
    const { code } = hub.issueCode();
    expect(status(() => hub.pair({ code, name: "x", platform: "macos", publicKey: fake.publicKey }))).toBe(409);
    expect(hub.codes.redeem(code)).toBe(true);
    expect(status(() => hub.pair({ code: 7, name: "x", platform: "macos", publicKey: fake.publicKey }))).toBe(400);
  });

  it("shuts out a source after ten wrong codes, leaving the owner's code good for anyone else", () => {
    const { hub } = setup();
    const { code } = hub.issueCode();
    for (let i = 0; i < 10; i++) expect(hub.codes.redeem(`WRONG${i}XX`, "https://evil.example")).toBe(false);
    expect(hub.codes.redeem(code, "https://evil.example")).toBe(false);
    expect(hub.codes.redeem(code, "local")).toBe(true);
  });

  it("tells a shut-out source nothing of a key already paired, and counts its wrong code against it", () => {
    const { hub } = setup();
    const fake = new FakeDevice();
    hub.pair({ code: hub.issueCode().code, name: "x", platform: "macos", publicKey: fake.publicKey });
    const status = (code: string, source: string): number | undefined => {
      try {
        hub.pair({ code, name: "x", platform: "macos", publicKey: fake.publicKey }, source);
      } catch (err) {
        return err instanceof PairError ? err.status : -1;
      }
      return undefined;
    };
    const { code } = hub.issueCode();
    for (let i = 0; i < 9; i++) expect(status(`WRONG${i}XX`, "10.0.0.9")).toBe(403);
    // A wrong code with a paired key is the tenth wrong one; the right one then tells it nothing.
    expect(status("WRONGAXX", "10.0.0.9")).toBe(403);
    expect(status(code, "10.0.0.9")).toBe(403);
    expect(status(code, "local")).toBe(409);
  });

  it("voids every open code after ten wrong ones from several sources", () => {
    const { hub } = setup();
    const { code } = hub.issueCode();
    for (let i = 0; i < 10; i++) expect(hub.codes.redeem(`WRONG${i}XX`, `10.0.0.${i % 3}`)).toBe(false);
    expect(hub.codes.redeem(code, "local")).toBe(false);
  });

  it("lets a code lapse after ten minutes", () => {
    let now = 1_000_000;
    const codes = new PairingCodes(() => now);
    const { code } = codes.issue();
    now += 10 * 60 * 1000;
    expect(codes.redeem(code)).toBe(false);
  });
});

describe("naming a device", () => {
  it("numbers a name already taken, and means the online one when a name fits two", async () => {
    const { hub } = setup();
    const first = await online(hub, "Studio MacBook");
    const second = await online(hub, "Studio MacBook");
    expect(hub.list().map((d) => d.name)).toEqual(["Studio MacBook", "Studio MacBook 2"]);
    first.drop();
    expect(hub.find("studio")?.id).toBe(second.id);
    expect(hub.find(undefined)?.id).toBe(second.id);
    expect(hub.find("Studio MacBook")?.id).toBe(first.id);
  });
});

describe("a device connecting", () => {
  it("is in once it signs KOS's nonce, and KOS's welcome proves KOS", async () => {
    const { hub } = setup();
    const fake = await online(hub);
    expect(fake.closed).toBeUndefined();
    expect(fake.welcome?.name).toBe("Studio MacBook");
    expect(fake.welcomeVerifies(hostKey.publicKey)).toBe(true);
    expect(hub.list()[0]).toMatchObject({ online: true, consent: "device", permissions: { screen: true, input: true } });
  });

  it("is closed for a signature by another key, or an id KOS does not know", async () => {
    const { hub } = setup();
    const paired = await online(hub);
    const impostor = new FakeDevice(paired.id);
    hub.accept(impostor.socket);
    impostor.hello();
    expect(impostor.closed?.code).toBe(CLOSE.unauthorized);

    const stranger = new FakeDevice("dev_nobody");
    hub.accept(stranger.socket);
    stranger.hello();
    expect(stranger.closed?.code).toBe(CLOSE.unauthorized);
    expect(hub.list()[0]?.online).toBe(true);
  });

  it("names the check a refused hello failed, in the close and once a minute per id in the log, with no key or signature", async () => {
    let now = 1_000_000;
    const lines: string[] = [];
    const store = new DeviceStore(openDatabase(":memory:"));
    const hub = new DeviceHub({ store, hostKey, halted: () => false, now: () => now, log: (l) => lines.push(l) });
    const paired = await online(hub);
    lines.length = 0;
    const refuse = (fake: FakeDevice, over: Record<string, unknown> = {}): FakeDevice => {
      hub.accept(fake.socket);
      fake.hello(over);
      return fake;
    };

    const impostor = refuse(new FakeDevice(paired.id));
    expect(impostor.closed).toEqual({ code: CLOSE.unauthorized, reason: REFUSED_REASON["bad signature"] });
    const stranger = refuse(new FakeDevice("dev_nobody"));
    expect(stranger.closed).toEqual({ code: CLOSE.unauthorized, reason: REFUSED_REASON["unknown device"] });
    const old = refuse(new FakeDevice(paired.id), { protocol: 99 });
    expect(old.closed).toEqual({ code: CLOSE.version, reason: REFUSED_REASON["protocol version"] });
    expect(REFUSED_REASON["unknown device"]).toMatch(/^unknown device: .*pair again$/);

    // Each check its own line, the same id too: a key that fails and then a version that does are two things to know.
    expect(lines).toEqual([
      `devices: refused ${paired.id} (macos 0.1.0 on 26.4.1): bad signature`,
      "devices: refused dev_nobody (macos 0.1.0 on 26.4.1): unknown device",
      `devices: refused ${paired.id} (macos 0.1.0 on 26.4.1): protocol version`,
    ]);
    for (const line of lines) {
      expect(line).not.toContain(impostor.publicKey);
      expect(line).not.toContain(paired.publicKey);
    }
    // The same id refused again within the minute says nothing more; after it, once again.
    refuse(new FakeDevice("dev_nobody"));
    expect(lines).toHaveLength(3);
    now += 60_000;
    refuse(new FakeDevice("dev_nobody"));
    expect(lines.at(-1)).toBe("devices: refused dev_nobody (macos 0.1.0 on 26.4.1): unknown device");
    // What a device claims is written as one printable line: no line breaks, no terminal escapes.
    refuse(new FakeDevice("dev_\nfake log line"));
    expect(lines.at(-1)).toMatch(/^devices: refused dev_\?fake log line \(/);
    refuse(new FakeDevice("dev_\u001b[31mred"), { app: { version: "\u001b]0;title\u0007", platform: "chrome", os: "x" } });
    expect(lines.at(-1)).toBe("devices: refused dev_?[31mred (chrome ?]0;title? on x): unknown device");
    expect(lines.join("")).not.toMatch(/[\u0000-\u001f\u007f]/);
    // A signature is never written, whatever the check.
    refuse(new FakeDevice(paired.id), { signature: "c2lnbmF0dXJlLW1hcmtlcg==" });
    expect(lines.join("\n")).not.toContain("c2lnbmF0dXJlLW1hcmtlcg==");
    expect(hub.list()[0]?.online).toBe(true);
  });

  it("logs a flood of refused ids only so far, then again once their minute is up", () => {
    let now = 1_000_000;
    const lines: string[] = [];
    const hub = new DeviceHub({ store: new DeviceStore(openDatabase(":memory:")), hostKey, halted: () => false, now: () => now, log: (l) => lines.push(l) });
    const refuse = (id: string): void => {
      const fake = new FakeDevice(id);
      hub.accept(fake.socket);
      fake.hello();
    };
    for (let i = 0; i < 150; i++) refuse(`dev_flood${i}`);
    expect(lines).toHaveLength(100);
    refuse("dev_late");
    expect(lines).toHaveLength(100);
    now += 60_000;
    refuse("dev_late");
    expect(lines.at(-1)).toBe("devices: refused dev_late (macos 0.1.0 on 26.4.1): unknown device");
  });

  it("is closed for another protocol, a frame before hello, or no hello at all", () => {
    vi.useFakeTimers();
    const { hub } = setup();
    const old = new FakeDevice();
    hub.accept(old.socket);
    old.hello({ protocol: 99 });
    expect(old.closed?.code).toBe(CLOSE.version);

    const rude = new FakeDevice();
    hub.accept(rude.socket);
    rude.send({ t: "event", name: "session.ended", data: {} });
    expect(rude.closed?.code).toBe(CLOSE.malformed);

    const silent = new FakeDevice();
    hub.accept(silent.socket);
    vi.advanceTimersByTime(10_001);
    expect(silent.closed?.code).toBe(CLOSE.malformed);
  });

  it("replaces an older connection of the same device", async () => {
    const { hub } = setup();
    const first = await online(hub);
    const again = new FakeDevice(first.id, first.key);
    hub.accept(again.socket);
    again.hello();
    expect(first.closed?.code).toBe(CLOSE.replaced);
    expect(again.closed).toBeUndefined();
    expect(hub.list()[0]?.online).toBe(true);
  });
});

describe("a yes on a secret's ask, where KOS's hand may be", () => {
  const hubAt = (clock: { now: number }): DeviceHub =>
    new DeviceHub({ store: new DeviceStore(openDatabase(":memory:")), hostKey, halted: () => false, log: () => undefined, beginTimeoutMs: 200, callTimeoutMs: 2_000, lineGraceMs: 0, now: () => clock.now });

  it("is not taken from the Mac working in that chat, or from anywhere a moment after a Mac acted", async () => {
    const clock = { now: 1_000_000 };
    const hub = hubAt(clock);
    const mac = await online(hub);
    const other = await online(hub, "Other Mac");
    await hub.begin({ conversation: "c1", device: hub.find("studio")!, task: "sign in", requester: "r", minutes: 15 });
    // The Mac KOS works on in this chat: never, acted or not; another device, only once no Mac has acted for a moment.
    expect(hub.handsOn(mac.id, "c1")).toMatch(/the one KOS is working on in this chat/);
    expect(hub.handsOn(other.id, "c1")).toBeUndefined();
    expect(hub.handsOn(undefined, "c1")).toBeUndefined();
    // A look is not an action.
    await hub.act("c1", "screen.capture", {});
    expect(hub.handsOn(undefined, "c1")).toBeUndefined();
    await hub.act("c1", "pointer.click", { x: 5, y: 6 });
    expect(hub.handsOn(mac.id, "c2")).toMatch(/acting for KOS, or did a moment ago/);
    expect(hub.handsOn(undefined, "c2")).toMatch(/A paired computer is acting for KOS/);
    // Another Mac's screen is out of this one's reach.
    expect(hub.handsOn(other.id, "c2")).toBeUndefined();
    clock.now += HANDS_OFF_MS;
    expect(hub.handsOn(mac.id, "c2")).toBeUndefined();
    expect(hub.handsOn(undefined, "c2")).toBeUndefined();
    expect(hub.handsOn(mac.id, "c1")).toMatch(/the one KOS is working on/);
  });

  it("is not taken while the Mac's click is still on its way, however long its reply takes", async () => {
    const clock = { now: 1_000_000 };
    const hub = hubAt(clock);
    const mac = await online(hub);
    await hub.begin({ conversation: "c1", device: hub.find("studio")!, task: "sign in", requester: "r", minutes: 15 });
    mac.answers.delete("pointer.click");
    const clicking = hub.act("c1", "pointer.click", { x: 5, y: 6 });
    await settle();
    clock.now += 60_000;
    expect(hub.handsOn(undefined, "c2")).toMatch(/A paired computer is acting for KOS/);
    mac.answer("pointer.click", { cursor: { x: 5, y: 6 } });
    await clicking;
    // Stamped as it ended: still a moment after.
    expect(hub.handsOn(undefined, "c2")).toMatch(/acting for KOS, or did a moment ago/);
    clock.now += HANDS_OFF_MS;
    expect(hub.handsOn(undefined, "c2")).toBeUndefined();
  });

  it("is taken from a Chrome's panel for a fill in its own session: a Chrome's page work is not a hand", async () => {
    const clock = { now: 1_000_000 };
    const hub = hubAt(clock);
    const chrome = await chromeOnline(hub);
    await hub.begin({ conversation: "c1", device: hub.find("chrome")!, task: "sign in", requester: "r", minutes: 15 });
    chrome.answers.set("cdp.send", () => ({ ok: true, result: {} }));
    chrome.answers.set("secret.picture", () => ({ ok: true, result: {} }));
    await hub.act("c1", "cdp.send", { tab: 1, method: "Input.dispatchMouseEvent", params: {} });
    await hub.act("c1", "secret.picture", { tab: 1 });
    expect(hub.handsOn(chrome.id, "c1")).toBeUndefined();
    expect(hub.handsOn(undefined, "c1")).toBeUndefined();
  });
});

describe("a session", () => {
  it("is asked for on the device, and its actions carry its id", async () => {
    const { hub } = setup();
    const fake = await online(hub);
    const device = hub.find(undefined)!;
    const session = await hub.begin({ conversation: "c1", device, task: "open Figma", requester: "Design", minutes: 15 });
    expect(fake.calls[0]).toMatchObject({ method: "session.begin", params: { task: "open Figma", requester: "Design", conversation: "c1", minutes: 15, session: session.id } });
    expect(session.space).toEqual({ width: 1232, height: 800 });
    await hub.act("c1", "pointer.click", { x: 5, y: 6, button: "left", count: 1 });
    expect(fake.calls.at(-1)).toEqual({ method: "pointer.click", params: { x: 5, y: 6, button: "left", count: 1, session: session.id } });
    expect(hub.list()[0]?.session).toMatchObject({ conversation: "c1", task: "open Figma", paused: false });
  });

  it("knows KOS is working one of the owner's devices, or was a moment ago, and never counts the cloud browser", async () => {
    let now = 1_000_000;
    const hub = new DeviceHub({ store: new DeviceStore(openDatabase(":memory:")), hostKey, halted: () => false, now: () => now, log: () => undefined, beginTimeoutMs: 200, callTimeoutMs: 200, lineGraceMs: 0 });
    const mac = await online(hub);
    const cloud = await chromeAs(hub, "Cloud browser", true);
    cloud.answers.set("session.begin", () => ({ ok: true, result: { granted: true, until: now + 15 * 60_000 } }));
    expect(hub.workedLately(60_000)).toBe(false);
    const away = await hub.begin({ conversation: "c2", device: hub.find("cloud browser")!, task: "t", requester: "r", minutes: 5 });
    expect(hub.workedLately(60_000)).toBe(false);
    const session = await hub.begin({ conversation: "c1", device: hub.find("studio")!, task: "t", requester: "r", minutes: 5 });
    expect(hub.workedLately(60_000)).toBe(true);
    mac.event("session.ended", { session: session.id, reason: "owner" });
    now += 59_000;
    expect(hub.workedLately(60_000)).toBe(true);
    // The cloud browser's session ending starts no minute of its own.
    cloud.event("session.ended", { session: away.id, reason: "done" });
    now += 1_000;
    expect(hub.workedLately(60_000)).toBe(false);
    // Asked of a moment gone by: over the session, within the minute after it, before it, and long after it.
    now += 10 * 60_000;
    expect([660_000, 601_000, 600_000, 0].map((ago) => hub.workedLately(60_000, ago))).toEqual([true, true, false, false]);
    // From before this host started, or further back than it keeps, it cannot say no.
    expect(hub.workedLately(60_000, now - 999_999)).toBe(true);
    now += 25 * 60 * 60_000;
    expect([hub.workedLately(60_000, 60_000), hub.workedLately(60_000, 24 * 60 * 60_000 + 1)]).toEqual([false, true]);
  });

  it("does not count a session begun after the moment asked of", async () => {
    let now = 1_000_000;
    const hub = new DeviceHub({ store: new DeviceStore(openDatabase(":memory:")), hostKey, halted: () => false, now: () => now, log: () => undefined, beginTimeoutMs: 200, callTimeoutMs: 200, lineGraceMs: 0 });
    await online(hub);
    // Just started, it knows nothing of a session that ended with the host before it.
    now += 70_000;
    expect([20_000, 5_000].map((ago) => hub.workedLately(60_000, ago))).toEqual([true, false]);
    now += 50_000;
    await hub.begin({ conversation: "c1", device: hub.find("studio")!, task: "t", requester: "r", minutes: 5 });
    expect([hub.workedLately(60_000), hub.workedLately(60_000, 1_000)]).toEqual([true, false]);
  });

  it("tells a computer what it is at, and never a Chrome, which has no bar for it", async () => {
    const { hub } = setup();
    const mac = await online(hub);
    const chrome = await chromeOnline(hub);
    const session = await hub.begin({ conversation: "c1", device: hub.find("studio")!, task: "t", requester: "r", minutes: 5 });
    await hub.begin({ conversation: "c2", device: hub.find("chrome")!, task: "t", requester: "r", minutes: 5 });
    hub.tellStatus("c1", { step: "Open the tab" });
    hub.tellStatus("c1", { waiting: true });
    hub.tellStatus("c2", { step: "Open the tab" });
    hub.tellStatus("c3", { step: "No session" });
    await settle();
    expect(mac.statuses).toEqual([
      { session: session.id, step: "Open the tab" },
      { session: session.id, waiting: true },
    ]);
    expect(chrome.statuses).toEqual([]);
  });

  it("is refused when the owner denies it, the device is offline, busy, missing a permission, or KOS is halted", async () => {
    let halted = false;
    const { hub } = setup({ halted: () => halted });
    const fake = await online(hub);
    const device = hub.find("studio")!;
    const code = async (fn: () => Promise<unknown>): Promise<string | undefined> => {
      try {
        await fn();
      } catch (err) {
        return err instanceof DeviceError ? err.code : String(err);
      }
      return undefined;
    };
    const begin = (conversation: string) => hub.begin({ conversation, device, task: "t", requester: "r", minutes: 5 });

    fake.answers.set("session.begin", () => ({ ok: false, code: "denied", message: "the owner said no" }));
    expect(await code(() => begin("c1"))).toBe("denied");

    fake.answers.set("session.begin", () => ({ ok: true, result: { granted: true, until: Date.now() + 60_000, space: { width: 100, height: 100 } } }));
    await begin("c1");
    expect(await code(() => begin("c2"))).toBe("busy");

    halted = true;
    expect(await code(() => begin("c3"))).toBe("halted");
    halted = false;

    fake.send({ t: "state", permissions: { screen: false, input: true } });
    hub.end("c1");
    expect(await code(() => begin("c4"))).toBe("permission");

    fake.drop();
    expect(await code(() => begin("c5"))).toBe("offline");
  });

  it("follows the device: paused, resumed, ended by the owner", async () => {
    const { hub } = setup();
    const fake = await online(hub);
    const session = await hub.begin({ conversation: "c1", device: hub.find(undefined)!, task: "t", requester: "r", minutes: 5 });
    fake.event("session.paused", { session: session.id, reason: "owner" });
    await expect(hub.act("c1", "keys.type", { text: "hi" })).rejects.toMatchObject({ code: "paused" });
    fake.event("session.resumed", { session: session.id });
    await hub.act("c1", "keys.type", { text: "hi" });
    fake.event("session.ended", { session: session.id, reason: "owner" });
    expect(hub.sessionOf("c1")).toBeUndefined();
    expect(hub.takeEnding("c1")).toBe("owner");
  });

  it("takes the longer time the owner gave it on the device", async () => {
    const { hub } = setup();
    const fake = await online(hub);
    const session = await hub.begin({ conversation: "c1", device: hub.find(undefined)!, task: "t", requester: "r", minutes: 5 });
    const later = session.until + 15 * 60_000;
    fake.event("session.extended", { session: session.id, until: later });
    expect(hub.sessionOf("c1")?.until).toBe(later);
    fake.event("session.extended", { session: session.id, until: session.until - 1 });
    expect(hub.sessionOf("c1")?.until).toBe(later);
  });

  it("starts the cloud browser's sessions through KOS's approvals, for KOS's minutes, whatever it reports", async () => {
    const { hub } = setup();
    const cloud = await chromeAs(hub, "Cloud browser", true);
    // It says the owner allows sessions on it, for hours, a site's steps unasked, and more time later.
    cloud.send({ t: "state", consent: "device" });
    cloud.answers.set("session.begin", () => ({ ok: true, result: { granted: true, until: Date.now() + 8 * 3_600_000, site: "shop.example" } }));
    await settle();
    expect(hub.consentOf(cloud.id)).toBe("kos");
    const before = Date.now();
    const session = await hub.begin({ conversation: "c1", device: hub.find(cloud.id)!, task: "t", requester: "r", minutes: 15 });
    expect(session.until).toBeGreaterThanOrEqual(before + 15 * 60_000);
    expect(session.until).toBeLessThan(before + 16 * 60_000);
    expect(session.site).toBeUndefined();
    cloud.event("session.extended", { session: session.id, until: session.until + 3_600_000 });
    expect(hub.sessionOf("c1")?.until).toBe(session.until);
    // The owner's own Chrome is believed as before.
    const own = await chromeAs(hub, "Chrome", false);
    own.send({ t: "state", consent: "device" });
    await settle();
    expect(hub.consentOf(own.id)).toBe("device");
  });

  it("refuses a device's code to a Chrome that says it is the cloud browser, without spending it", () => {
    const { hub } = setup();
    const { code } = hub.issueCode();
    const fake = new FakeDevice();
    expect(() => hub.pair({ code, name: "Cloud browser", platform: "chrome", publicKey: fake.publicKey, cloud: true })).toThrow(/Add the cloud browser/);
    // The code is still good for the device it was made for.
    const own = new FakeDevice();
    expect(hub.pair({ code, name: "Chrome", platform: "chrome", publicKey: own.publicKey }).device).toMatch(/^dev_/);
    // With the cloud browser's code, its claim pairs it as one.
    const paired = hub.pair({ code: hub.issueCode("cloud").code, name: "Cloud browser", platform: "chrome", publicKey: fake.publicKey, cloud: true });
    expect(hub.list().find((d) => d.id === paired.device)?.cloud).toBe(true);
  });

  it("keeps the owner's settings, and refuses ones out of range", () => {
    const { hub } = setup();
    // Phones on the Wi-Fi are off until the owner turns them on; devices update on their own until the owner turns that off.
    expect(hub.settings()).toEqual({ askMinutes: 15, unattended: false, lan: false, autoUpdate: true, browser: "cloud" });
    expect(hub.updateSettings({ askMinutes: 30, unattended: true })).toEqual({ askMinutes: 30, unattended: true, lan: false, autoUpdate: true, browser: "cloud" });
    expect(hub.updateSettings({ lan: true }).lan).toBe(true);
    expect(hub.updateSettings({ autoUpdate: false }).autoUpdate).toBe(false);
    expect(() => hub.updateSettings({ askMinutes: 0 })).toThrow(/1 to 480/);
    expect(() => hub.updateSettings({ askMinutes: 2.5 })).toThrow(/whole number/);
    expect(hub.updateSettings({ browser: "ask" }).browser).toBe("ask");
    expect(() => hub.updateSettings({ browser: "kos" as never })).toThrow(/cloud, owner, ask/);
    expect(hub.settings().askMinutes).toBe(30);
  });

  it("ends when the device drops, and every one ends at the kill switch", async () => {
    const { hub } = setup();
    const laptop = await online(hub, "Laptop");
    const desktop = await online(hub, "Desktop");
    await hub.begin({ conversation: "a", device: hub.find("Laptop")!, task: "t", requester: "r", minutes: 5 });
    await hub.begin({ conversation: "b", device: hub.find("Desktop")!, task: "t", requester: "r", minutes: 5 });
    laptop.drop();
    await settle();
    expect(hub.sessionOf("a")).toBeUndefined();
    expect(hub.takeEnding("a")).toBe("offline");
    hub.endAll("host");
    await settle();
    expect(hub.sessionOf("b")).toBeUndefined();
    expect(desktop.calls.at(-1)?.method).toBe("session.end");
  });

  it("waits a moment for a device whose line dropped, and goes on when it comes back holding the session", async () => {
    vi.useFakeTimers();
    const { hub, logged } = setup({ lineGraceMs: 20_000 });
    const fake = await chromeOnline(hub);
    const session = await hub.begin({ conversation: "a", device: hub.find("Chrome")!, task: "buy the mug", requester: "Shopping", minutes: 5 });
    fake.drop();
    vi.advanceTimersByTime(10_000);
    expect(hub.sessionOf("a")?.id).toBe(session.id);
    // Back within the wait, saying it still holds it: the same session, on the new line.
    const back = new FakeDevice(fake.id, fake.key);
    hub.accept(back.socket);
    back.hello({ ...CHROME_APP, session: { id: session.id } });
    vi.advanceTimersByTime(30_000);
    expect(hub.sessionOf("a")?.id).toBe(session.id);
    expect(logged.some((l) => l.includes(`session ${session.id}`) && l.includes("goes on across the new line"))).toBe(true);
    // Dropped again and never back: over once the wait runs out.
    back.drop();
    vi.advanceTimersByTime(20_000);
    expect(hub.sessionOf("a")).toBeUndefined();
    expect(hub.takeEnding("a")).toBe("offline");
    expect(logged.at(-1)).toMatch(/ended: offline, by its line did not come back$/);
  });

  it("hears a Hand back made while the line was down from the hello, and lets steps through again", async () => {
    const { hub } = setup({ lineGraceMs: 20_000, handBackWaitMs: 5_000 });
    const fake = await chromeOnline(hub);
    const session = await hub.begin({ conversation: "a", device: hub.find("Chrome")!, task: "t", requester: "r", minutes: 5 });
    fake.send({ t: "event", name: "session.paused", data: { session: session.id, reason: "owner" } });
    expect(hub.sessionOf("a")?.paused).toBe(true);
    const waiting = hub.untilHandedBack("a");
    fake.drop();
    const back = new FakeDevice(fake.id, fake.key);
    hub.accept(back.socket);
    back.hello({ ...CHROME_APP, session: { id: session.id, paused: false } });
    expect(await waiting).toBe(true);
    expect(await hub.act("a", "screen.capture", {})).toMatchObject({ image: "SU1H" });
  });

  it("holds a step taken while the line is down until the device is back with the session, and refuses it when it comes back without", async () => {
    const { hub } = setup({ lineGraceMs: 20_000 });
    const fake = await chromeOnline(hub);
    const session = await hub.begin({ conversation: "a", device: hub.find("Chrome")!, task: "t", requester: "r", minutes: 5 });
    fake.drop();
    const step = hub.act("a", "screen.capture", {});
    const back = new FakeDevice(fake.id, fake.key);
    hub.accept(back.socket);
    back.hello({ ...CHROME_APP, session: { id: session.id } });
    expect(await step).toMatchObject({ image: "SU1H" });
    expect(back.calls.map((c) => c.method)).toEqual(["screen.capture"]);
    back.drop();
    const lost = hub.act("a", "screen.capture", {}).catch((err: unknown) => err);
    const again = new FakeDevice(fake.id, fake.key);
    hub.accept(again.socket);
    again.hello({ ...CHROME_APP, session: { id: session.id, ended: "restarted" } });
    expect(await lost).toMatchObject({ code: "no_session" });
    expect(hub.takeEnding("a")).toBe("restarted");
  });

  it("sends nothing held for a dropped line once the owner pressed Stop, though the line comes back holding the session", async () => {
    const { hub } = setup({ lineGraceMs: 20_000 });
    const fake = await chromeOnline(hub);
    const session = await hub.begin({ conversation: "a", device: hub.find("Chrome")!, task: "t", requester: "r", minutes: 5 });
    fake.drop();
    const stop = new AbortController();
    const step = hub.act("a", "cdp.send", { tab: "1", method: "Input.dispatchMouseEvent" }, undefined, stop.signal).catch((err: unknown) => err);
    stop.abort();
    const back = new FakeDevice(fake.id, fake.key);
    hub.accept(back.socket);
    back.hello({ ...CHROME_APP, session: { id: session.id } });
    expect(await step).toMatchObject({ code: "stopped" });
    await settle();
    expect(back.calls).toEqual([]);
    expect(hub.sessionOf("a")?.id).toBe(session.id);
  });

  it("ends a Mac's session with its line at once: only a Chrome says whether it still holds one", async () => {
    const { hub } = setup({ lineGraceMs: 20_000 });
    const mac = await online(hub, "Laptop");
    await hub.begin({ conversation: "a", device: hub.find("Laptop")!, task: "t", requester: "r", minutes: 5 });
    mac.drop();
    expect(hub.sessionOf("a")).toBeUndefined();
    expect(hub.takeEnding("a")).toBe("offline");
  });

  it("ends a session the device came back without, with the reason it lost it for, and ends there one KOS no longer has", async () => {
    const { hub } = setup({ lineGraceMs: 20_000 });
    const fake = await chromeOnline(hub);
    const first = await hub.begin({ conversation: "a", device: hub.find("Chrome")!, task: "t", requester: "r", minutes: 5 });
    // Its worker restarted: a new line, replacing the one KOS still thought was up, says it lost the session.
    const restarted = new FakeDevice(fake.id, fake.key);
    hub.accept(restarted.socket);
    restarted.hello({ ...CHROME_APP, session: { id: first.id, ended: "restarted" } });
    await settle();
    expect(fake.closed?.code).toBe(CLOSE.replaced);
    expect(hub.sessionOf("a")).toBeUndefined();
    expect(hub.takeEnding("a")).toBe("restarted");
    // One that says nothing of it lost it too.
    const second = await hub.begin({ conversation: "b", device: hub.find("Chrome")!, task: "t", requester: "r", minutes: 5 });
    const silent = new FakeDevice(fake.id, fake.key);
    hub.accept(silent.socket);
    silent.hello(CHROME_APP);
    await settle();
    expect(hub.sessionOf("b")).toBeUndefined();
    expect(hub.takeEnding("b")).toBe("offline");
    expect(second.id).not.toBe(first.id);
    // One that holds a session KOS has no more is told to end it.
    const stale = new FakeDevice(fake.id, fake.key);
    hub.accept(stale.socket);
    stale.hello({ ...CHROME_APP, session: { id: "ses_gone" } });
    await settle();
    expect(stale.calls).toEqual([{ method: "session.end", params: { session: "ses_gone" } }]);
    // A claim that is no id KOS makes is as none: nothing is ended, nothing logged of it.
    const odd = new FakeDevice(fake.id, fake.key);
    hub.accept(odd.socket);
    odd.hello({ ...CHROME_APP, session: { id: "ses\nfake line" } });
    await settle();
    expect(odd.calls).toEqual([]);
  });

  it("says in the host's log each line up and down and each session's start and end, by whom, and never the task", async () => {
    const { hub, logged } = setup();
    const fake = await online(hub, "Chrome");
    const session = await hub.begin({ conversation: "conv_1", device: hub.find("Chrome")!, task: "buy the secret mug", requester: "Shopping", minutes: 5 });
    fake.event("session.ended", { session: session.id, reason: "owner" });
    fake.drop();
    expect(logged).toEqual([
      expect.stringMatching(new RegExp(`^devices: Chrome \\(${fake.id}\\) line up macos 0\\.1\\.0$`)),
      expect.stringMatching(new RegExp(`^devices: session ${session.id} on Chrome \\(${fake.id}\\) for chat conv_1 began, 15 min$`)),
      `devices: session ${session.id} on Chrome (${fake.id}) for chat conv_1 ended: owner, by the owner, on the device`,
      `devices: Chrome (${fake.id}) line down: closed by the device`,
    ]);
    expect(logged.join("\n")).not.toMatch(/secret|Shopping/);
  });

  it("is over at its time on this side too, whatever the device says", async () => {
    const { hub } = setup();
    const fake = await online(hub);
    fake.answers.set("session.begin", () => ({ ok: true, result: { granted: true, until: Date.now() + 5, space: { width: 10, height: 10 } } }));
    await hub.begin({ conversation: "c1", device: hub.find(undefined)!, task: "t", requester: "r", minutes: 1 });
    await new Promise((r) => setTimeout(r, 10));
    expect(hub.sessionOf("c1")).toBeUndefined();
    expect(hub.takeEnding("c1")).toBe("expired");
  });

  it("is forgotten when the owner unpairs it on the device, with any session it had", async () => {
    const { hub } = setup();
    const fake = await online(hub);
    const other = await online(hub, "Office iMac");
    await hub.begin({ conversation: "c1", device: hub.find("Studio MacBook")!, task: "t", requester: "r", minutes: 5 });
    fake.send({ t: "unpair" });
    await settle();
    expect(hub.list().map((d) => d.name)).toEqual(["Office iMac"]);
    expect(hub.sessionOf("c1")).toBeUndefined();
    expect(fake.closed?.code).toBe(CLOSE.unauthorized);
    expect(other.closed).toBeUndefined();
  });

  it("is asked for while the hub says so, and a withdrawn ask takes the prompt down and gives back a late yes", async () => {
    const { hub } = setup();
    const fake = await online(hub);
    fake.answers.delete("session.begin");
    const asked = hub.begin({ conversation: "c1", device: hub.find(undefined)!, task: "t", requester: "r", minutes: 5 });
    const failed = asked.catch((err: unknown) => err);
    await settle();
    expect(hub.asking("c1")).toBe(true);
    expect(hub.withdraw("c1")).toBe(true);
    expect(await failed).toMatchObject({ code: "stopped" });
    expect(hub.asking("c1")).toBe(false);
    const id = fake.calls[0]!.params["session"];
    expect(fake.calls.filter((c) => c.method === "session.end")).toEqual([{ method: "session.end", params: { session: id } }]);
    fake.answer("session.begin", { granted: true, until: Date.now() + 60_000, space: { width: 10, height: 10 } });
    await settle();
    expect(fake.calls.filter((c) => c.method === "session.end")).toHaveLength(2);
    expect(hub.sessionOf("c1")).toBeUndefined();
    expect(hub.withdraw("c1")).toBe(false);
  });

  it("takes down every ask at the kill switch, and opens nothing on a yes given after it", async () => {
    let halted = false;
    const { hub } = setup({ halted: () => halted });
    const fake = await online(hub);
    fake.answers.delete("session.begin");
    const asked = hub.begin({ conversation: "c1", device: hub.find(undefined)!, task: "t", requester: "r", minutes: 5 }).catch((err: unknown) => err);
    await settle();
    halted = true;
    hub.endAll("host");
    expect(await asked).toMatchObject({ code: "halted" });
    expect(hub.asking("c1")).toBe(false);
    // A device that answers yes as the halt lands: given back there, and nothing held here.
    halted = false;
    fake.answers.set("session.begin", () => {
      halted = true;
      return { ok: true, result: { granted: true, until: Date.now() + 60_000, space: { width: 10, height: 10 } } };
    });
    await expect(hub.begin({ conversation: "c2", device: hub.find(undefined)!, task: "t", requester: "r", minutes: 5 })).rejects.toMatchObject({ code: "halted" });
    expect(hub.sessionOf("c2")).toBeUndefined();
    expect(fake.calls.at(-1)?.method).toBe("session.end");
  });

  it("asks a device for one chat at a time", async () => {
    const { hub } = setup();
    const fake = await online(hub);
    fake.answers.delete("session.begin");
    const first = hub.begin({ conversation: "c1", device: hub.find(undefined)!, task: "t", requester: "r", minutes: 5 }).catch((err: unknown) => err);
    await settle();
    await expect(hub.begin({ conversation: "c2", device: hub.find(undefined)!, task: "t", requester: "r", minutes: 5 })).rejects.toMatchObject({ code: "busy" });
    hub.withdraw("c1");
    await first;
  });

  it("ends a session found past its time on the device too, and says so to listeners", async () => {
    let now = Date.now();
    const store = new DeviceStore(openDatabase(":memory:"));
    const hub = new DeviceHub({ store, hostKey, halted: () => false, log: () => undefined, beginTimeoutMs: 200, callTimeoutMs: 200, lineGraceMs: 0, now: () => now });
    const fake = await online(hub);
    fake.answers.set("session.begin", () => ({ ok: true, result: { granted: true, until: now + 60_000, space: { width: 10, height: 10 } } }));
    await hub.begin({ conversation: "c1", device: hub.find(undefined)!, task: "t", requester: "r", minutes: 1 });
    let told = 0;
    hub.onChange(() => told++);
    now += 61_000;
    expect(hub.sessionOf("c1")).toBeUndefined();
    await settle();
    expect(told).toBe(1);
    expect(fake.calls.at(-1)?.method).toBe("session.end");
  });

  it("tells an ask the owner never answered from one they refused", async () => {
    const { hub } = setup();
    const fake = await online(hub);
    const begin = () => hub.begin({ conversation: "c1", device: hub.find(undefined)!, task: "t", requester: "r", minutes: 5 });
    fake.answers.set("session.begin", () => ({ ok: true, result: { granted: false, reason: "unanswered" } }));
    await expect(begin()).rejects.toMatchObject({ code: "unanswered" });
    fake.answers.set("session.begin", () => ({ ok: true, result: { granted: false, reason: "withdrawn" } }));
    await expect(begin()).rejects.toMatchObject({ code: "stopped" });
    fake.answers.set("session.begin", () => ({ ok: true, result: { granted: false } }));
    await expect(begin()).rejects.toMatchObject({ code: "denied" });
  });

  it("waits for the owner to hand it back, and says when they kept it, it ended, or Stop came first", async () => {
    const { hub } = setup({ handBackWaitMs: 40 });
    const fake = await online(hub);
    const session = await hub.begin({ conversation: "c1", device: hub.find(undefined)!, task: "t", requester: "r", minutes: 5 });
    expect(await hub.untilHandedBack("c1")).toBe(false);
    fake.event("session.paused", { session: session.id, reason: "owner" });
    const back = hub.untilHandedBack("c1");
    fake.event("session.resumed", { session: session.id });
    expect(await back).toBe(true);
    fake.event("session.paused", { session: session.id, reason: "owner" });
    await expect(hub.untilHandedBack("c1")).rejects.toMatchObject({ code: "held" });
    const stop = new AbortController();
    const stopped = hub.untilHandedBack("c1", stop.signal);
    stop.abort();
    await expect(stopped).rejects.toMatchObject({ code: "stopped_in_control" });
    const ending = hub.untilHandedBack("c1");
    fake.event("session.ended", { session: session.id, reason: "owner" });
    await expect(ending).rejects.toMatchObject({ code: "no_session" });
  });

  it("is stopped from the dashboard, and goes with a device that is unpaired", async () => {
    const { hub } = setup();
    const fake = await online(hub);
    const id = hub.find(undefined)!.id;
    await hub.begin({ conversation: "c1", device: hub.find(undefined)!, task: "t", requester: "r", minutes: 5 });
    expect(hub.stopOn(id)).toBe(true);
    expect(hub.takeEnding("c1")).toBe("owner");
    await hub.begin({ conversation: "c1", device: hub.find(undefined)!, task: "t", requester: "r", minutes: 5 });
    expect(hub.remove(id)).toBe(true);
    expect(fake.closed?.code).toBe(CLOSE.unauthorized);
    expect(hub.list()).toEqual([]);
  });
});

describe("a phone", () => {
  /** KOS for iPhone, paired and in: chat only, no screen and no hands. */
  async function phone(hub: DeviceHub, admit?: (d: { platform: string }) => boolean): Promise<FakeDevice> {
    const fake = new FakeDevice();
    fake.state = { consent: "device", permissions: { screen: false, input: false }, displays: [] };
    const { code } = hub.issueCode();
    fake.id = hub.pair({ code, name: "Pocket", platform: "ios", publicKey: fake.publicKey }).device;
    hub.accept(fake.socket, { admit });
    fake.hello({ app: { version: "0.1.0", platform: "ios", os: "18.1" } });
    await Promise.resolve();
    return fake;
  }

  it("is its own kind, and never starts a session, whatever names it", async () => {
    const { hub, store } = setup();
    const fake = await phone(hub);
    expect(hub.list()).toMatchObject([{ id: fake.id, kind: "phone", online: true }]);
    expect(hub.find("Pocket", "computer")).toBeUndefined();
    expect(hub.find("Pocket", "browser")).toBeUndefined();
    expect(hub.find("Pocket", "phone")?.id).toBe(fake.id);
    const device = store.get(fake.id)!;
    await expect(hub.begin({ conversation: "c1", device, task: "look", requester: "KOS", minutes: 5 })).rejects.toMatchObject({ code: "phone" });
    expect(fake.calls.filter((c) => c.method === "session.begin")).toEqual([]);
  });

  it("is let in where only phones are, and a computer is not", async () => {
    const { hub } = setup();
    const onlyPhones = (d: { platform: string }): boolean => d.platform === "ios";
    const fake = await phone(hub, onlyPhones);
    expect(fake.welcome).toBeDefined();
    const mac = new FakeDevice();
    const { code } = hub.issueCode();
    mac.id = hub.pair({ code, name: "Studio MacBook", platform: "macos", publicKey: mac.publicKey }).device;
    hub.accept(mac.socket, { admit: onlyPhones });
    mac.hello();
    await Promise.resolve();
    expect(mac.welcome).toBeUndefined();
    expect(mac.closed).toEqual({ code: CLOSE.unauthorized, reason: REFUSED_REASON["not a phone"] });
  });

  it("is asked nothing of a phone that has not proved itself, before the check of what the line takes", async () => {
    const { hub } = setup();
    const fake = new FakeDevice();
    const { code } = hub.issueCode();
    fake.id = hub.pair({ code, name: "Pocket", platform: "ios", publicKey: fake.publicKey }).device;
    hub.accept(fake.socket, { admit: () => false });
    fake.hello({ signature: "AAAA" });
    await Promise.resolve();
    // A bad signature is refused as one: an unproved device does not learn what this line takes.
    expect(fake.closed?.reason).toBe(REFUSED_REASON["bad signature"]);
  });
});

describe("what KOS sends a device, scrubbed", () => {
  it("takes a secret's value out of every frame but a secret's own fill", async () => {
    const store = new DeviceStore(openDatabase(":memory:"));
    const hub = new DeviceHub({ store, hostKey, halted: () => false, log: () => undefined, callTimeoutMs: 200, scrub: (text) => text.replaceAll("pw-device-canary", "[secret github-9xq1.password]") });
    const fake = new FakeDevice();
    fake.id = hub.pair({ code: hub.issueCode().code, name: "Chrome", platform: "chrome", publicKey: fake.publicKey }).device;
    const raw: string[] = [];
    const send = fake.socket.send;
    fake.socket.send = (text) => {
      raw.push(text);
      send(text);
    };
    for (const m of ["chat.show", "secret.fill"]) fake.answers.set(m, () => ({ ok: true, result: {} }));
    hub.accept(fake.socket);
    fake.hello(CHROME_APP);
    await Promise.resolve();
    hub.tellDevice(fake.id, { t: "chat.status", text: "typed pw-device-canary" });
    await hub.request(fake.id, "chat.show", { text: "said pw-device-canary" });
    await hub.request(fake.id, "secret.fill" as never, { value: "pw-device-canary" });
    const told = raw.filter((t) => t.includes("chat."));
    expect(told).toHaveLength(2);
    for (const t of told) expect(t).toContain("[secret github-9xq1.password]");
    expect(told.join("")).not.toContain("pw-device-canary");
    expect(raw.find((t) => t.includes("secret.fill"))).toContain("pw-device-canary");
  });
});
