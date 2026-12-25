import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import { approvedAs, callKey, callOrder, openDatabase, type LiveScreenEvent, type LiveWatch, type ModuleContext, type ToolRisk } from "@kos/harness";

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
async function watching(opts: { page?: DomNode[]; version?: number; inAuto?: boolean } = {}) {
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
  const open = (options: Partial<WatchOptions> = {}): Promise<LiveWatch> => mod.live.watch("c1", { pictures: "never", maxChars: 12_000, ...options } as WatchOptions, (e) => events.push(e));
  const changes = (): Extract<LiveScreenEvent, { kind: "change" }>[] => events.filter((e): e is Extract<LiveScreenEvent, { kind: "change" }> => e.kind === "change");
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

  it("is refused for a screen with no words unless the owner allowed a picture of every change: `thin` is not stretched to mean it", async () => {
    const t = await watching();
    t.mac.indexVersion = 0;
    const bare = new FakeDevice(t.mac.id, t.mac.key);
    bare.watchVersion = 1;
    t.hub.accept(bare.socket);
    bare.hello();
    await settle();
    // The session went with the older line; a new one on a Mac that lists nothing.
    await t.call("computer.start", { task: "again" });
    await expect(t.open()).rejects.toThrow(/lists nothing of its screen in words, and live pictures of every change are off/);
    await expect(t.open({ pictures: "thin" })).rejects.toThrow(/live pictures of every change are off/);
    expect(bare.calls.some((c) => c.method === "screen.watch")).toBe(false);
    await t.open({ pictures: "changed" });
    expect(bare.calls.at(-1)).toMatchObject({ method: "screen.watch", params: { index: 0, pictures: "changed" } });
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
    const t = await watching();
    await t.open({ minIntervalMs: 0 });
    await settle();
    t.mac.page![2]!.value = "Hello";
    t.mac.page!.push(SEND);
    t.mac.page!.splice(3, 1);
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

describe("what KOS itself holds a watched screen to", () => {
  it("passes nothing on faster than it asked for: an event that comes early is held until its time", async () => {
    const t = await watching();
    const watch = await t.open({ minIntervalMs: 80 });
    await settle();
    watch.ack(1);
    // A device a little ahead of its clock: early, not rude.
    t.mac.watching.rude.early = true;
    await new Promise((r) => setTimeout(r, 50));
    t.mac.page![2]!.value = "early";
    expect(t.mac.tick()).toBe(true);
    await settle();
    expect(t.changes()).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 60));
    expect(t.changes()).toHaveLength(2);
    expect(t.changes()[1]!.text).toContain('= "early" @e2');
    // And it was not counted against the device.
    expect(t.mac.calls.filter((c) => c.method === "screen.watch")).toHaveLength(1);
  });

  it("cuts a screen that says more than one event may carry, a whole screen included, and says it was cut", async () => {
    const many: DomNode[] = Array.from({ length: 60 }, (_, i) => ({ key: i + 1, tag: "button", name: `Button number ${i} ${"z".repeat(30)}`, box: { x: 10, y: 10 + i * 12, width: 300, height: 10 } }));
    const t = await watching({ page: many });
    await t.open({ maxChars: 1_200 });
    await settle();
    const whole = t.changes()[0]!;
    expect(whole.full).toBe(true);
    expect(whole.text.length).toBeLessThanOrEqual(1_200);
    expect(whole.text).toContain("cut;");
    expect(whole.text).toContain("@e1");
    expect(whole.text).not.toContain("@e60");
    // The fence still closes: the cut is of elements, never of the words' end.
    expect(whole.text).toMatch(/\[end of screen content [0-9a-f]{8}\]$/);
  });

  it("has one watch on a chat and on a screen: a second is refused while the first is on", async () => {
    const t = await watching();
    const first = await t.open();
    await expect(t.open()).rejects.toThrow(/already being watched by a live session/);
    expect(t.mod.live.unwatchable("c1")).toBe("this chat already has a live session watching its screen");
    expect(t.mac.calls.filter((c) => c.method === "screen.watch")).toHaveLength(1);
    first.stop();
    await settle();
    expect(t.mod.live.unwatchable("c1")).toBeUndefined();
    await t.open();
  });

  it("stops the device's stream though the owner has control: an unwatch is never held back", async () => {
    const t = await watching();
    const watch = await t.open();
    await settle();
    t.mac.event("session.paused", { session: t.session });
    await settle();
    watch.stop();
    await settle();
    expect(t.mac.calls.at(-1)).toMatchObject({ method: "screen.unwatch" });
    expect(t.mac.watching.on).toBeUndefined();
    // Handed back, nothing starts again.
    t.mac.event("session.resumed", { session: t.session });
    expect(t.mac.tick()).toBe(false);
  });
});

describe("what a watched screen never sends", () => {
  it("is anything of KOS for Mac's own window, though a device sent it: no element and no picture", async () => {
    const t = await watching();
    await t.open({ minIntervalMs: 0, pictures: "changed" });
    await settle();
    const own = { full: true, index: { elements: [{ role: "text", name: "the owner's other chat, in KOS's own window" }], total: 0 }, picture: { image: "OWNWINDOW", mediaType: "image/jpeg", region: { x: 0, y: 0, width: 5, height: 5 } } };
    t.mac.event("screen.changed", { session: t.session, watch: t.mac.watching.on!.watch, seq: 2, ...own, app: { name: "KOS", bundle: "com.itsmarsss.kos-device" } });
    t.mac.event("screen.changed", { session: t.session, watch: t.mac.watching.on!.watch, seq: 3, ...own, app: { bundle: "com.itsmarsss.kos-device.feat-x" } });
    await settle();
    const said = JSON.stringify(t.changes().slice(1));
    expect(said).not.toContain("the owner's other chat");
    expect(said).not.toContain("OWNWINDOW");
    // Another app whose id only begins the same way is not taken for it.
    t.mac.event("screen.changed", { session: t.session, watch: t.mac.watching.on!.watch, seq: 4, full: true, index: { elements: [{ role: "text", name: "an app of another name" }], total: 0 }, app: { bundle: "com.itsmarsss.kos-devices" } });
    await settle();
    expect(t.changes().at(-1)!.text).toContain("an app of another name");
  });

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

  it("is refused by ref when its control reads differently than on the screen the model decided on", async () => {
    const t = await watching({ page: [...compose(), { key: 8, tag: "button", name: "Mute", box: { x: 120, y: 300, width: 60, height: 28 } }] });
    const risk = t.tools.get("computer.act")!.risk!;
    const watch = await t.open({ minIntervalMs: 0 });
    await settle();
    const seen = t.changes().at(-1)!.seq;
    // The model decides to press "Mute" on the screen it was sent; before its act arrives the button has become "Unmute".
    t.mac.page!.at(-1)!.name = "Unmute";
    t.mac.tick();
    await settle();
    expect(t.changes().at(-1)!.text).toContain('~ button "Unmute" @e5');
    const press = async (): Promise<unknown> => t.call("computer.act", (await risk.stamp!({ action: "left_click", ref: "@e5", then: "none" })) as Record<string, unknown>);
    watch.deciding(seen);
    await expect(press()).rejects.toThrow(/@e5 is not as it was on the screen you decided this on/);
    expect(t.mac.acted).toHaveLength(0);
    // Decided on the screen as it is now, it goes; and outside a live session's act nothing is asked of a ref but that it is listed.
    watch.deciding(t.changes().at(-1)!.seq);
    expect(await press()).toMatch(/^Done: /);
    watch.deciding(undefined);
    expect(await press()).toMatch(/^Done: /);
    // A control the model was never shown, and a screen too old to be kept, are stale too.
    watch.deciding(0);
    await expect(press()).rejects.toThrow(/not as it was/);
  });

  it("is refused by ref for a control a cut screen never showed the model, though the index holds it", async () => {
    const many: DomNode[] = Array.from({ length: 60 }, (_, i) => ({ key: i + 1, tag: "button", name: `Button number ${i} ${"z".repeat(30)}`, box: { x: 10, y: 10 + i * 12, width: 300, height: 10 } }));
    const t = await watching({ page: many });
    const risk = t.tools.get("computer.act")!.risk!;
    const watch = await t.open({ maxChars: 1_200 });
    await settle();
    expect(t.changes()[0]!.text).not.toContain("@e60");
    watch.deciding(t.changes()[0]!.seq);
    const press = async (ref: string): Promise<unknown> => t.call("computer.act", (await risk.stamp!({ action: "left_click", ref, then: "none" })) as Record<string, unknown>);
    await expect(press("@e60")).rejects.toThrow(/@e60 is not as it was on the screen you decided this on/);
    expect(await press("@e1")).toMatch(/^Done: /);
  });

  it("keeps what the model was shown by weight, not by a count of events: a slow model on a busy screen still acts on what it saw", async () => {
    const t = await watching({ page: [...compose(), { key: 8, tag: "button", name: "Mute", box: { x: 120, y: 300, width: 60, height: 28 } }] });
    const risk = t.tools.get("computer.act")!.risk!;
    const watch = await t.open({ minIntervalMs: 0 });
    await settle();
    const seen = t.changes().at(-1)!.seq;
    for (let i = 0; i < 80; i += 1) {
      watch.ack(t.changes().at(-1)!.seq);
      t.mac.page![2]!.value = `typing ${i}`;
      t.mac.tick();
      await settle();
    }
    expect(t.changes().length).toBeGreaterThan(70);
    watch.deciding(seen);
    expect(await t.call("computer.act", (await risk.stamp!({ action: "left_click", ref: "@e5", then: "none" })) as Record<string, unknown>)).toMatch(/^Done: /);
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

/** A payment form taking the place of a search box: what Return does is now a payment. */
const PAYMENT_FORM: DomNode[] = [
  { key: 7, tag: "input", type: "text", name: "Card number", focused: true, box: { x: 20, y: 380, width: 200, height: 24 } },
  { key: 8, tag: "button", name: "Pay", submits: true, box: { x: 240, y: 380, width: 90, height: 28 } },
];
/** A copy each time: a test moves the keyboard about in it. */
const payment = (): DomNode[] => PAYMENT_FORM.map((n) => ({ ...n }));
const SEARCH = (): DomNode[] => [
  { key: 1, tag: "input", type: "search", name: "Search", focused: true, box: { x: 20, y: 40, width: 400, height: 24 } },
  { key: 2, tag: "button", name: "Go", submits: true, box: { x: 440, y: 40, width: 60, height: 24 } },
  { key: 3, tag: "button", name: "Help", box: { x: 520, y: 40, width: 60, height: 24 } },
];

describe("what the owner approved, on a watched screen", () => {
  it("is never read off the screen: a payment form that appears between the gate and the run holds the step, and nothing is pressed", async () => {
    const t = await watching({ inAuto: true, page: SEARCH() });
    const risk = t.tools.get("computer.act")!.risk!;
    await t.open({ minIntervalMs: 0 });
    await settle();
    // At the gate the screen is a search box: Return is an ordinary step, and no one is asked.
    const call = (await risk.stamp!({ action: "key", text: "Return", then: "none" })) as Record<string, unknown>;
    expect(risk.beyondAuto!(call)).toBe(false);
    // Before the run begins the page becomes a payment form, and the stream says so.
    t.mac.page!.splice(0, 3, ...payment());
    t.mac.tick();
    await settle();
    expect(t.changes().at(-1)!.text).toContain('button "Pay"');
    // The gate still reads the screen the call was stamped on; the run reads the screen as it is, and stops.
    expect(risk.beyondAuto!(call)).toBe(false);
    await expect(t.call("computer.act", call)).rejects.toThrow(/Step 1 was not done: as the screen is now it is a step the owner approves first/);
    expect(t.mac.calls.some((c) => c.method === "keys.press")).toBe(false);
  });

  it("is never read off the screen for a press by ref either", async () => {
    const t = await watching({ inAuto: true, page: [...SEARCH(), { key: 5, tag: "button", name: "Continue", submits: true, box: { x: 20, y: 100, width: 90, height: 28 } }] });
    const risk = t.tools.get("computer.act")!.risk!;
    await t.open({ minIntervalMs: 0 });
    await settle();
    const call = (await risk.stamp!({ action: "left_click", ref: "@e4", then: "none" })) as Record<string, unknown>;
    expect(risk.beyondAuto!(call)).toBe(false);
    t.mac.page!.push({ key: 7, tag: "input", type: "text", name: "Card number", box: { x: 20, y: 380, width: 200, height: 24 } });
    t.mac.tick();
    await settle();
    await expect(t.call("computer.act", call)).rejects.toThrow(/was not done: as the screen is now it is a step the owner approves first/);
    expect(t.mac.acted).toHaveLength(0);
  });

  it("is only what the guard recorded a yes for: the same held step with no recorded approval is not run", async () => {
    const t = await watching({ inAuto: true, page: [...SEARCH().slice(2), ...payment()] });
    const risk = t.tools.get("computer.act")!.risk!;
    const call = (await risk.stamp!({ action: "key", text: "Return", then: "none" })) as Record<string, unknown>;
    expect(risk.beyondAuto!(call)).toMatch(/Return on a form with payment fields/);
    // Reaching the tool with no approval recorded for it (a learned yes, a caller that skipped the ask): judged again, and held.
    await expect(t.call("computer.act", call)).rejects.toThrow(/was not done: as the screen is now/);
    // Asked again, and on the owner's recorded yes with the screen as the card showed it, it goes, with what it was judged on for the device to check.
    expect(risk.held!((await risk.stamp!(call)) as Record<string, unknown>)).toMatch(/payment fields/);
    expect(await approvedAs.run({ id: 7, by: "owner", call: callKey("computer.act", call), askedOrder: callOrder() }, () => t.call("computer.act", call))).toMatch(/^Done: /);
    expect(t.mac.calls.at(-1)).toMatchObject({ method: "keys.press", params: { expect: { focused: { role: "textbox", name: "Card number" }, default: { role: "button", name: "Pay" } } } });
  });

  it("does not press a control held by its name with no recorded yes, by ref either", async () => {
    const t = await watching({ inAuto: true });
    t.mac.page!.push(SEND);
    await t.open({ minIntervalMs: 0 });
    await settle();
    const risk = t.tools.get("computer.act")!.risk!;
    const call = (await risk.stamp!({ action: "left_click", ref: "@e5", then: "none" })) as Record<string, unknown>;
    expect(risk.held!(call)).toMatch(/send/i);
    await expect(t.call("computer.act", call)).rejects.toThrow(/Step 1 was not done: as the screen is now it is a step the owner approves first/);
    expect(t.mac.acted).toHaveLength(0);
  });

  it("takes a yes only for the call it was recorded for: one around another call, or for other arguments, approves nothing", async () => {
    const t = await watching({ inAuto: true });
    t.mac.page!.push(SEND);
    await t.call("computer.act", { action: "screenshot" });
    const risk = t.tools.get("computer.act")!.risk!;
    const call = (await risk.stamp!({ action: "left_click", ref: "@e5", then: "none" })) as Record<string, unknown>;
    // A yes with no call named, one for another tool, and one for the same tool with other arguments.
    for (const yes of [{ id: 7, by: "owner" }, { id: 7, by: "owner", call: callKey("secrets.type", call) }, { id: 7, by: "owner", call: callKey("computer.act", { ...call, intent: "another call" }) }]) {
      await risk.stamp!(call);
      await expect(approvedAs.run(yes, () => t.call("computer.act", call))).rejects.toThrow(/as the screen is now it is a step the owner approves first/);
    }
    expect(t.mac.acted).toHaveLength(0);
    await risk.stamp!(call);
    expect(await approvedAs.run({ id: 7, by: "owner", call: callKey("computer.act", call), askedOrder: callOrder() }, () => t.call("computer.act", call))).toMatch(/^Done: /);
  });

  it("asks again, and says why, when the screen a yes was given on is no longer kept: never that it was not approved", async () => {
    const t = await watching({ inAuto: true, page: [...SEARCH().slice(2), ...payment()] });
    const risk = t.tools.get("computer.act")!.risk!;
    const yes = (call: Record<string, unknown>): Promise<unknown> => approvedAs.run({ id: 7, by: "owner", call: callKey("computer.act", call), askedOrder: callOrder() }, () => t.call("computer.act", call));
    const moved = /Step 1 was not done: the screen has moved since the owner approved this.*Call it again: it asks them to approve it again/;
    // Never judged here: a yes decided after the host restarted, or after the session it was given in ended.
    await expect(yes({ action: "key", text: "Return", then: "none" })).rejects.toThrow(moved);
    // A yes asked for before the only reading KOS has of the call was made (or by a host that has since restarted): its own card's screen is gone.
    const firstAsk = callOrder();
    const call = (await risk.stamp!({ action: "key", text: "Return", then: "none", intent: "pay" })) as Record<string, unknown>;
    const old = { id: 7, by: "owner", call: callKey("computer.act", call), askedOrder: 0 };
    await expect(approvedAs.run(old, () => t.call("computer.act", call))).rejects.toThrow(moved);
    expect(t.mac.calls.some((c) => c.method === "keys.press")).toBe(false);
    // A copy asked again from Runs carries the first ask's place. The first ask's reading went when it ran; a reading a
    // later identical call left (refused, say) is of another screen, and is not the copy's card.
    await expect(approvedAs.run({ id: 9, by: "owner", call: callKey("computer.act", call), askedOrder: firstAsk }, () => t.call("computer.act", call))).rejects.toThrow(moved);
    expect(t.mac.calls.some((c) => c.method === "keys.press")).toBe(false);
    // The very same call judged twice, on two screens, each with its own ask: each yes is held to its own card.
    // The order is the host's own count: the clock set back between the two changes nothing.
    const clock = vi.spyOn(Date, "now").mockReturnValue(1);
    await risk.stamp!(call);
    const asked = callOrder();
    t.mac.page![1]!.focused = false;
    t.mac.page!.push({ key: 21, tag: "input", type: "text", name: "Promo code", focused: true, box: { x: 20, y: 420, width: 200, height: 24 } });
    await t.call("computer.act", { action: "screenshot" });
    await risk.stamp!(call);
    // The earlier ask's yes is for the earlier screen, which is not the screen now: refused as not what was approved.
    await expect(approvedAs.run({ id: 7, by: "owner", call: callKey("computer.act", call), askedOrder: asked }, () => t.call("computer.act", call))).rejects.toThrow(/what is there now is not what the owner approved/);
    // The later ask's yes is for the screen as it is: it runs.
    expect(await approvedAs.run({ id: 8, by: "owner", call: callKey("computer.act", call), askedOrder: callOrder() }, () => t.call("computer.act", call))).toMatch(/^Done: /);
    clock.mockRestore();
    expect(t.mac.calls.filter((c) => c.method === "keys.press")).toHaveLength(1);
  });

  it("holds an approved key to its card: the stream was off while the owner decided, and the keyboard moved", async () => {
    const t = await watching({ inAuto: true, page: [...SEARCH().slice(2), ...payment()] });
    const risk = t.tools.get("computer.act")!.risk!;
    const watch = await t.open({ minIntervalMs: 0 });
    await settle();
    const call = (await risk.stamp!({ action: "key", text: "Return", then: "none" })) as Record<string, unknown>;
    expect(risk.beyondAuto!(call)).toMatch(/payment fields/);
    // KOS asks the owner; the stream stops. Minutes pass, and the app swaps the dialog: Return now confirms a transfer.
    watch.pause();
    await settle();
    t.mac.page!.splice(1, 2, { key: 11, tag: "input", type: "text", name: "Amount", focused: true, box: { x: 20, y: 380, width: 200, height: 24 } }, { key: 12, tag: "button", name: "Transfer", submits: true, box: { x: 240, y: 380, width: 90, height: 28 } });
    watch.resume();
    await settle();
    await expect(approvedAs.run({ id: 7, by: "owner", call: callKey("computer.act", call), askedOrder: callOrder() }, () => t.call("computer.act", call))).rejects.toThrow(/Step 1 was not done: what is there now is not what the owner approved/);
    expect(t.mac.calls.some((c) => c.method === "keys.press")).toBe(false);
  });

  it("holds an approved key to its card with nothing streamed at all: KOS reads the screen again before it goes", async () => {
    const t = await watching({ inAuto: true, page: [...SEARCH().slice(2), ...payment()] });
    const risk = t.tools.get("computer.act")!.risk!;
    const watch = await t.open({ minIntervalMs: 0 });
    await settle();
    const call = (await risk.stamp!({ action: "key", text: "Return", then: "none" })) as Record<string, unknown>;
    watch.pause();
    await settle();
    t.mac.page![1]!.focused = false;
    t.mac.page!.push({ key: 13, tag: "input", type: "text", name: "Promo code", focused: true, box: { x: 20, y: 420, width: 200, height: 24 } });
    // Approved before the stream is back: nothing told KOS the keyboard moved.
    await expect(approvedAs.run({ id: 7, by: "owner", call: callKey("computer.act", call), askedOrder: callOrder() }, () => t.call("computer.act", call))).rejects.toThrow(/what is there now is not what the owner approved/);
    expect(t.mac.calls.some((c) => c.method === "keys.press")).toBe(false);
  });

  it("holds an approved key to its card though a read or a wait comes first in the run: a step that does not act is never the first step", async () => {
    for (const idle of [{ action: "read" }, { action: "wait", duration: 0 }, { action: "mouse_move", coordinate: [5, 5] }]) {
      const t = await watching({ inAuto: true, page: [...SEARCH().slice(2), ...payment()] });
      const risk = t.tools.get("computer.act")!.risk!;
      const call = (await risk.stamp!({ actions: [idle, { action: "key", text: "Return" }], then: "none" })) as Record<string, unknown>;
      expect(risk.held!(call)).toMatch(/payment fields/);
      const asked = callOrder();
      // While the owner decides, the keyboard moves to another field: Return would no longer do what the card said.
      t.mac.page![1]!.focused = false;
      t.mac.page!.push({ key: 13, tag: "input", type: "text", name: "Promo code", focused: true, box: { x: 20, y: 420, width: 200, height: 24 } });
      await expect(approvedAs.run({ id: 7, by: "owner", call: callKey("computer.act", call), askedOrder: asked }, () => t.call("computer.act", call))).rejects.toThrow(/Step 2 was not done: what is there now is not what the owner approved/);
      expect(t.mac.calls.some((c) => c.method === "keys.press")).toBe(false);
    }
    // With the screen as the card showed it, the read goes and then the key, held to the card's keyboard for the device to check.
    const t = await watching({ inAuto: true, page: [...SEARCH().slice(2), ...payment()] });
    const risk = t.tools.get("computer.act")!.risk!;
    const call = (await risk.stamp!({ actions: [{ action: "read" }, { action: "key", text: "Return" }], then: "none" })) as Record<string, unknown>;
    expect(await approvedAs.run({ id: 7, by: "owner", call: callKey("computer.act", call), askedOrder: callOrder() }, () => t.call("computer.act", call))).toMatch(/Pressed Return/);
    expect(t.mac.calls.at(-1)).toMatchObject({ method: "keys.press", params: { expect: { focused: { role: "textbox", name: "Card number" }, default: { role: "button", name: "Pay" } } } });
  });

  it("holds an approved click at a point to its card the same way", async () => {
    const t = await watching({ inAuto: true });
    const risk = t.tools.get("computer.act")!.risk!;
    t.mac.page!.push(SEND);
    const watch = await t.open({ minIntervalMs: 0 });
    await settle();
    const call = (await risk.stamp!({ action: "left_click", coordinate: [380, 314], then: "none" })) as Record<string, unknown>;
    expect(risk.beyondAuto!(call)).toMatch(/send/i);
    watch.pause();
    await settle();
    // Where "Send" was, there is now "Delete all".
    t.mac.page![t.mac.page!.length - 1] = { key: 14, tag: "button", name: "Delete all", box: SEND.box };
    watch.resume();
    await settle();
    await expect(approvedAs.run({ id: 7, by: "owner", call: callKey("computer.act", call), askedOrder: callOrder() }, () => t.call("computer.act", call))).rejects.toThrow(/what is there now is not what the owner approved/);
    expect(t.mac.calls.some((c) => c.method === "pointer.click")).toBe(false);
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
    expect(new ScreenWatches(hub, { watched: () => undefined, passedOn: () => undefined, deciding: () => undefined, unwatched: () => undefined }).version("nobody")).toBe(0);
  });
});
