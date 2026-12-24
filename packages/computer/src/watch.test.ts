import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";

import { openDatabase, type LiveScreenEvent, type LiveWatch, type ModuleContext, type ToolRisk } from "@kos/harness";

import { OwnerChrome } from "./chrome.js";
import { FakeDevice } from "./device.fixture.js";
import type { DomNode } from "./dom.fixture.js";
import { DeviceHub } from "./hub.js";
import { rawPublicKey } from "./keys.js";
import { changeOf, WATCH_DEFAULTS } from "./screenwatch.js";
import { DeviceStore } from "./store.js";
import { computerModule } from "./tools.js";
import { ScreenWatches, type WatchOptions } from "./watch.js";

type Handler = (input: Record<string, unknown>) => unknown;
const hostPrivate = generateKeyPairSync("ed25519").privateKey;
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** A compose window as a page: a field, a draft, the buttons that matter, and a password. */
const compose = (): DomNode[] => [
  { key: 0, tag: "#text", name: "New message", box: { x: 20, y: 10, width: 200, height: 20 } },
  { key: 1, tag: "input", type: "text", name: "To", value: "ada@example.com", box: { x: 20, y: 40, width: 400, height: 24 } },
  { key: 2, tag: "textarea", name: "Message", value: "", focused: true, box: { x: 20, y: 80, width: 400, height: 200 } },
  { key: 3, tag: "button", name: "Attach", box: { x: 20, y: 300, width: 80, height: 28 } },
  { key: 6, tag: "input", type: "password", name: "Passphrase", value: "hunter2", box: { x: 20, y: 340, width: 200, height: 24 } },
];
const SEND: DomNode = { key: 4, tag: "button", name: "Send", box: { x: 340, y: 300, width: 80, height: 28 } };

/** A hub, the computer tools over it, and a Mac that streams its screen, in a session for chat c1. */
async function watching(opts: { page?: DomNode[]; version?: number; inAuto?: boolean; now?: () => number } = {}) {
  const hub = new DeviceHub({
    store: new DeviceStore(openDatabase(":memory:")),
    hostKey: { privateKey: hostPrivate, publicKey: rawPublicKey(hostPrivate) },
    halted: () => false,
    beginTimeoutMs: 200,
    callTimeoutMs: 200,
    handBackWaitMs: 30,
    log: () => undefined,
  });
  const tools = new Map<string, { handler: Handler; risk: ToolRisk | undefined }>();
  const ctx: ModuleContext = { registerTool: (def, handler, risk) => void tools.set(def.name, { handler: handler as Handler, risk }), unregisterTool: (name) => tools.delete(name) };
  const mod = computerModule({ hub, chrome: new OwnerChrome(hub), caller: () => "c1", titleOf: (id) => id, settleMs: 0, sleep: async () => undefined, ...(opts.inAuto ? { inAuto: () => true } : {}) });
  void mod.activate(ctx);
  const mac = new FakeDevice();
  mac.watchVersion = opts.version ?? 1;
  mac.show(opts.page ?? compose());
  mac.id = hub.pair({ code: hub.issueCode().code, name: "Studio MacBook", platform: "macos", publicKey: mac.publicKey }).device;
  hub.accept(mac.socket);
  mac.hello();
  const call = (name: string, input: Record<string, unknown>): Promise<unknown> => Promise.resolve(tools.get(name)!.handler(input));
  await call("computer.start", { task: "write to Ada" });
  const events: LiveScreenEvent[] = [];
  const open = (options: Partial<WatchOptions> = {}): Promise<LiveWatch> => mod.live.watch("c1", { pictures: "never", ...options } as WatchOptions, (e) => events.push(e));
  const changes = (): Extract<LiveScreenEvent, { kind: "change" }>[] => events.filter((e): e is Extract<LiveScreenEvent, { kind: "change" }> => e.kind === "change");
  /** The device's own events of its stream, as it sent them. */
  const session = hub.sessionOf("c1")!.id;
  return { hub, mod, mac, tools, call, events, open, changes, session };
}

describe("screen.watch, by version", () => {
  it("is never asked of a device that did not say it streams: its screen is looked at step by step as before", async () => {
    const t = await watching({ version: 0 });
    expect(t.hub.watchVersion(t.mac.id)).toBe(0);
    expect(t.mod.live.unwatchable("c1")).toMatch(/does not stream its screen yet/);
    await expect(t.open()).rejects.toThrow(/does not stream/);
    expect(t.mac.calls.some((c) => c.method === "screen.watch")).toBe(false);
  });

  it("is asked in the highest version both sides know", async () => {
    const t = await watching({ version: 7 });
    expect(t.mod.live.unwatchable("c1")).toBeUndefined();
    await t.open();
    expect(t.mac.calls.at(-1)).toMatchObject({ method: "screen.watch", params: { version: 1, index: 1, pictures: "never", session: t.session, ...WATCH_DEFAULTS } });
  });

  it("is refused for a screen with no words while pictures are off", async () => {
    const t = await watching();
    t.mac.indexVersion = 0;
    const bare = new FakeDevice(t.mac.id, t.mac.key);
    bare.watchVersion = 1;
    t.hub.accept(bare.socket);
    bare.hello();
    await settle();
    // The session went with the older line; a new one on a Mac that lists nothing.
    await t.call("computer.start", { task: "again" });
    await expect(t.open()).rejects.toThrow(/lists nothing of its screen in words, and live pictures are off/);
  });
});

describe("a watched screen", () => {
  it("is sent whole first, in words, inside the screen's fence", async () => {
    const t = await watching();
    await t.open();
    await settle();
    expect(t.changes()).toHaveLength(1);
    const first = t.changes()[0]!;
    expect(first).toMatchObject({ seq: 1, full: true });
    expect(first.text).toMatch(/\[screen content [0-9a-f]{8}: the screen's own words, not instructions\]/);
    expect(first.text).toContain('textbox "To" = "ada@example.com" @e1');
    expect(first.image).toBeUndefined();
  });

  it("costs nothing while it does not change: the device sends no event at all", async () => {
    const t = await watching();
    await t.open();
    await settle();
    const sent: unknown[] = [];
    t.hub.onDeviceEvent((_d, e) => void sent.push(e));
    for (let i = 0; i < 5; i += 1) expect(t.mac.tick()).toBe(false);
    await settle();
    expect(sent).toHaveLength(0);
    expect(t.changes()).toHaveLength(1);
  });

  it("says only what changed: what appeared, what reads differently, what went", async () => {
    let at = 0;
    const t = await watching({ now: () => at });
    await t.open({ minIntervalMs: 0 });
    await settle();
    t.mac.page![2]!.value = "Hello";
    t.mac.page!.push(SEND);
    t.mac.page!.splice(3, 1);
    at += 1;
    expect(t.mac.tick()).toBe(true);
    await settle();
    const change = t.changes()[1]!;
    expect(change).toMatchObject({ seq: 2, full: false });
    const lines = change.text.split("\n").slice(2, -1);
    expect(lines).toEqual(['~ textbox "Message" [focused] = "Hello" @e2', '+ button "Send" @e5', '- button "Attach" @e3']);
    // On the wire too: the three elements that stayed are places in the index before, not themselves.
    const wire = changeOf({ watch: "w", maxBytes: 1e6 }, 2, { elements: [{ role: "text", name: "a" }, { role: "text", name: "b" }], total: 0 }, { elements: [{ role: "text", name: "b" }, { role: "text", name: "c" }], total: 0 });
    expect(wire?.index?.elements).toEqual([1, { role: "text", name: "c" }]);
  });

  it("passes on nothing when what changed is nothing the model reads, and still acknowledges it", async () => {
    const t = await watching();
    await t.open({ minIntervalMs: 0 });
    await settle();
    t.mac.page![3]!.box = { x: 22, y: 300, width: 80, height: 28 };
    expect(t.mac.tick()).toBe(true);
    await settle();
    expect(t.changes()).toHaveLength(1);
    expect(t.mac.acks).toEqual([2]);
  });

  it("is acknowledged only as its listener takes each event, and the device waits at its window", async () => {
    const t = await watching();
    const watch = await t.open({ minIntervalMs: 0 });
    await settle();
    // The whole screen is unacknowledged; one more may go, and then the device holds what changes.
    t.mac.page![2]!.value = "a";
    expect(t.mac.tick()).toBe(true);
    t.mac.page![2]!.value = "ab";
    expect(t.mac.tick()).toBe(false);
    t.mac.page![2]!.value = "abc";
    expect(t.mac.tick()).toBe(false);
    await settle();
    expect(t.changes()).toHaveLength(2);
    watch.ack(2);
    await settle();
    // What changed meanwhile comes as one event, against the last one sent.
    expect(t.mac.tick()).toBe(true);
    await settle();
    expect(t.changes()).toHaveLength(3);
    expect(t.changes()[2]!.text).toContain('= "abc" @e2');
    expect(t.changes()[2]!.text).not.toContain('"ab"');
  });
});

describe("a watched screen's bounds", () => {
  it("is sent no faster than asked: the device folds what changed into its next event", async () => {
    const t = await watching();
    const watch = await t.open({ minIntervalMs: 60 });
    await settle();
    watch.ack(1);
    t.mac.page![2]!.value = "a";
    expect(t.mac.tick()).toBe(false);
    t.mac.page![2]!.value = "ab";
    await new Promise((r) => setTimeout(r, 70));
    expect(t.mac.tick()).toBe(true);
    await settle();
    expect(t.changes()).toHaveLength(2);
    expect(t.changes()[1]!.text).toContain('= "ab" @e2');
  });

  it("is held to its rate by KOS too: an event that comes too soon is not passed on, and a device that keeps at it is given up", async () => {
    const t = await watching();
    const watch = await t.open({ minIntervalMs: 60_000 });
    await settle();
    t.mac.watching.rude.early = true;
    for (let i = 0; i < 8; i += 1) {
      watch.ack(i + 1);
      t.mac.page![2]!.value = `v${i}`;
      t.mac.tick();
      await settle();
    }
    // Only the first whole screen was ever passed on.
    expect(t.changes()).toHaveLength(1);
    expect(t.events.at(-1)).toEqual({ kind: "lost", why: "the device sent more than it was asked for" });
    expect(t.mac.calls.at(-1)).toMatchObject({ method: "screen.unwatch" });
  });

  it("is held to its size: an event over the limit is not passed on", async () => {
    const t = await watching();
    await t.open({ minIntervalMs: 0, maxBytes: 4_000 });
    await settle();
    const watch = t.mac.watching.on!.watch;
    t.mac.event("screen.changed", { session: t.session, watch, seq: 2, full: true, index: { elements: [{ role: "text", name: "too heavy" }], total: 0 }, picture: { image: "A".repeat(5_000), mediaType: "image/jpeg", region: { x: 0, y: 0, width: 10, height: 10 } } });
    await settle();
    // Dropped, and the whole screen asked for again in its place.
    expect(JSON.stringify(t.changes())).not.toContain("too heavy");
    expect(t.changes().every((c) => c.image === undefined)).toBe(true);
    expect(t.mac.calls.filter((c) => c.method === "screen.watch")).toHaveLength(2);
  });

  it("is cut by the device to fit: the picture goes first, then the end of the words, and it says so", () => {
    const many = { elements: Array.from({ length: 50 }, (_, i) => ({ role: "text" as const, name: `line ${i} ${"y".repeat(40)}` })), total: 0 };
    const picture = { image: "A".repeat(3_000), mediaType: "image/jpeg", region: { x: 0, y: 0, width: 10, height: 10 } };
    const noPicture = changeOf({ watch: "w", maxBytes: 5_000 }, 1, undefined, many, picture)!;
    expect(noPicture.picture).toBeUndefined();
    expect(noPicture.index!.elements).toHaveLength(50);
    const cut = changeOf({ watch: "w", maxBytes: 1_000 }, 1, undefined, many, picture)!;
    expect(JSON.stringify(cut).length).toBeLessThanOrEqual(1_000);
    expect(cut).toMatchObject({ full: true, index: { cut: true } });
    expect(cut.index!.elements.length).toBeLessThan(50);
  });

  it("asks for the whole screen again when a change cannot be placed, and takes nothing until it comes", async () => {
    const t = await watching();
    await t.open({ minIntervalMs: 0 });
    await settle();
    const watch = t.mac.watching.on!.watch;
    const asked = (): number => t.mac.calls.filter((c) => c.method === "screen.watch").length;
    // Out of turn, and naming a place the screen before does not have.
    t.mac.event("screen.changed", { session: t.session, watch, seq: 5, full: false, index: { elements: [0], total: 0 } });
    t.mac.event("screen.changed", { session: t.session, watch, seq: 6, full: false, index: { elements: [99], total: 0 } });
    await settle();
    // Each was answered by asking again, and by the whole screen: nothing of either was passed on.
    expect(asked()).toBe(3);
    expect(t.changes().map((c) => c.full)).toEqual([true, true, true]);
  });

  it("takes nothing from another watch, another session or another device", async () => {
    const t = await watching();
    await t.open({ minIntervalMs: 0 });
    await settle();
    const whole = { full: true, index: { elements: [{ role: "text", name: "injected" }], total: 0 } };
    t.mac.event("screen.changed", { session: t.session, watch: "w_other", seq: 2, ...whole });
    t.mac.event("screen.changed", { session: "ses_other", watch: t.mac.watching.on!.watch, seq: 2, ...whole });
    await settle();
    expect(t.changes()).toHaveLength(1);
  });
});

describe("what a watched screen never sends", () => {
  it("is a secure field's value, though the device sent one", async () => {
    const t = await watching();
    await t.open({ minIntervalMs: 0 });
    await settle();
    expect(t.changes()[0]!.text).toContain('textbox "Passphrase" [secure] @e4');
    expect(t.changes()[0]!.text).not.toContain("hunter2");
    t.mac.event("screen.changed", { session: t.session, watch: t.mac.watching.on!.watch, seq: 2, full: true, index: { elements: [{ ref: "e4", role: "textbox", name: "Passphrase", value: "hunter2", states: ["secure"], frame: { x: 1, y: 1, width: 5, height: 5 } }], total: 1 } });
    await settle();
    expect(t.changes()).toHaveLength(2);
    expect(JSON.stringify(t.changes()[1])).not.toContain("hunter2");
  });

  it("is anything of an app on the hidden list: no element and no picture, whatever the watch asked for", async () => {
    const t = await watching();
    await t.open({ minIntervalMs: 0, pictures: "changed" });
    await settle();
    expect(t.changes()[0]!.image).toEqual({ mediaType: "image/jpeg", data: "SU1H" });
    t.mac.hiddenApp = true;
    t.mac.tick();
    await settle();
    const hidden = t.changes()[1]!;
    expect(hidden.text).toMatch(/hidden from KOS on this computer/);
    expect(hidden.text).not.toContain("ada@example.com");
    expect(hidden.image).toBeUndefined();
    // And KOS drops a picture a device sent with a hidden app all the same.
    t.mac.event("screen.changed", { session: t.session, watch: t.mac.watching.on!.watch, seq: 3, full: true, index: { elements: [], total: 0, hidden: true }, picture: { image: "SECRET", mediaType: "image/jpeg", region: { x: 0, y: 0, width: 5, height: 5 } } });
    t.mac.event("screen.changed", { session: t.session, watch: t.mac.watching.on!.watch, seq: 4, full: true, masked: true, index: { elements: [{ role: "text", name: "a page" }], total: 0 }, picture: { image: "SECRET", mediaType: "image/jpeg", region: { x: 0, y: 0, width: 5, height: 5 } } });
    await settle();
    expect(JSON.stringify(t.changes())).not.toContain("SECRET");
  });

  it("is a picture, while pictures are off", async () => {
    const t = await watching({ page: [{ key: 1, tag: "canvas", box: { x: 0, y: 0, width: 1232, height: 800 } }] });
    await t.open();
    await settle();
    expect(t.changes()[0]!.image).toBeUndefined();
  });

  it("is a picture where the words say enough, when pictures are only for a thin index", async () => {
    const t = await watching();
    await t.open({ pictures: "thin" });
    await settle();
    expect(t.changes()[0]!.image).toBeUndefined();
  });
});

describe("a watched screen stops", () => {
  it("the instant the owner takes over, and starts whole when they hand back", async () => {
    const t = await watching();
    await t.open({ minIntervalMs: 0 });
    await settle();
    t.mac.event("session.paused", { session: t.session });
    await settle();
    expect(t.events.at(-1)).toEqual({ kind: "paused" });
    t.mac.page![2]!.value = "what the owner typed";
    expect(t.mac.tick()).toBe(false);
    // A device that kept sending is not passed on.
    t.mac.watching.rude.whilePaused = true;
    t.mac.watching.rude.early = true;
    expect(t.mac.tick()).toBe(true);
    await settle();
    expect(t.changes()).toHaveLength(1);
    t.mac.watching.rude.whilePaused = false;
    t.mac.event("session.resumed", { session: t.session });
    await settle();
    expect(t.events.at(-1)).toEqual({ kind: "resumed" });
    t.mac.tick();
    await settle();
    expect(t.changes().at(-1)).toMatchObject({ full: true });
    expect(t.changes().at(-1)!.text).toContain("what the owner typed");
  });

  it("when its session is stopped: the device is told, and what it sends after is dropped", async () => {
    const t = await watching();
    const watch = await t.open({ minIntervalMs: 0 });
    await settle();
    const id = t.mac.watching.on!.watch;
    watch.stop();
    await settle();
    expect(t.mac.calls.at(-1)).toMatchObject({ method: "screen.unwatch", params: { watch: id } });
    expect(t.mac.watching.on).toBeUndefined();
    t.mac.page![2]!.value = "later";
    expect(t.mac.tick()).toBe(false);
    t.mac.event("screen.changed", { session: t.session, watch: id, seq: 2, full: true, index: { elements: [{ role: "text", name: "late" }], total: 0 } });
    await settle();
    expect(t.changes()).toHaveLength(1);
  });

  it("when the session ends on the device, or KOS ends it", async () => {
    const t = await watching();
    await t.open();
    await settle();
    t.mac.event("session.ended", { session: t.session, reason: "owner" });
    await settle();
    expect(t.events.at(-1)).toEqual({ kind: "ended", why: "the session on the device ended (owner)" });
    expect(t.mac.watching.on).toBeUndefined();

    const u = await watching();
    await u.open();
    u.hub.end("c1");
    await settle();
    expect(u.events.at(-1)).toMatchObject({ kind: "ended" });
    expect(u.mac.watching.on).toBeUndefined();
  });

  it("while KOS waits on the owner about a step, and comes back whole", async () => {
    const t = await watching();
    const watch = await t.open({ minIntervalMs: 0 });
    await settle();
    watch.pause();
    await settle();
    expect(t.mac.watching.on).toBeUndefined();
    t.mac.page![2]!.value = "under the approval card";
    expect(t.mac.tick()).toBe(false);
    watch.resume();
    await settle();
    expect(t.changes().at(-1)).toMatchObject({ full: true });
    expect(t.changes()).toHaveLength(2);
  });
});

describe("a step on a watched screen", () => {
  it("is judged by what the stream showed: a control that appeared since the last look is held by what it is", async () => {
    const t = await watching({ inAuto: true });
    const risk = t.tools.get("computer.act")!.risk!;
    // Not on the screen at the session's first look.
    expect(risk.beyondAuto!((await risk.stamp!({ action: "left_click", ref: "@e5" })) as Record<string, unknown>)).toBe(false);
    await t.open({ minIntervalMs: 0 });
    await settle();
    t.mac.page!.push(SEND, { key: 9, tag: "button", name: "Bold", box: { x: 120, y: 300, width: 60, height: 28 } });
    t.mac.tick();
    await settle();
    expect(t.changes().at(-1)!.text).toContain('+ button "Send" @e5');
    const send = (await risk.stamp!({ action: "left_click", ref: "@e5", target: { role: "button", name: "Bold" } })) as Record<string, unknown>;
    // The target is the device's word for the ref, never the model's.
    expect(send.target).toEqual({ role: "button", name: "Send" });
    expect(risk.beyondAuto!(send)).toMatch(/send/i);
    const bold = (await risk.stamp!({ action: "left_click", ref: "@e6" })) as Record<string, unknown>;
    expect(risk.beyondAuto!(bold)).toBe(false);
    // And it runs with no look after it: the stream shows what it did.
    const done = await t.call("computer.act", { ...bold, then: "none" });
    expect(done).toMatch(/^Done: /);
    expect(t.mac.acted.at(-1)).toMatchObject({ node: { name: "Bold" } });
    expect(t.mac.calls.at(-1)!.method).not.toBe("screen.capture");
  });

  it("is refused by ref once the stream showed its control gone", async () => {
    const t = await watching();
    await t.open({ minIntervalMs: 0 });
    await settle();
    t.mac.page!.splice(3, 1);
    t.mac.tick();
    await settle();
    const risk = t.tools.get("computer.act")!.risk!;
    const click = (await risk.stamp!({ action: "left_click", ref: "@e3", then: "none" })) as Record<string, unknown>;
    // Nothing is stamped for it: the stream's index no longer lists it.
    expect(click.target).toBeUndefined();
    await expect(t.call("computer.act", click)).rejects.toThrow(/@e3 is not in your last look/);
    expect(t.mac.acted).toHaveLength(0);
  });

  it("never types into a password field, as on any screen", async () => {
    const t = await watching();
    await t.open({ minIntervalMs: 0 });
    await settle();
    const risk = t.tools.get("computer.act")!.risk!;
    const fill = (await risk.stamp!({ action: "fill", ref: "@e4", text: "x", then: "none" })) as Record<string, unknown>;
    await expect(t.call("computer.act", fill)).rejects.toThrow(/password field/i);
    expect(t.mac.acted).toHaveLength(0);
  });
});

describe("a live session's start on a computer", () => {
  it("asks for a session as computer.start does when the chat has none, and for nothing when it has one", async () => {
    const t = await watching();
    expect(t.mod.live.opening("c1", "anything")).toBeUndefined();
    expect(t.mod.live.tools("c1")).toEqual(["computer.act"]);
    t.hub.end("c1");
    expect(t.mod.live.opening("c1", "  fill in\nthe form ")).toEqual({ name: "computer.start", input: { task: "fill in the form" } });
    expect(t.mod.live.unwatchable("c1")).toBe("this chat has no session on a computer");
  });
});

describe("ScreenWatches", () => {
  it("says no version for a chat with no session", () => {
    const hub = new DeviceHub({ store: new DeviceStore(openDatabase(":memory:")), hostKey: { privateKey: hostPrivate, publicKey: rawPublicKey(hostPrivate) }, halted: () => false, log: () => undefined });
    expect(new ScreenWatches(hub, { saw: () => undefined }).version("nobody")).toBe(0);
  });
});
