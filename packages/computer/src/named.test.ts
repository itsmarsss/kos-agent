import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { activeOwnChat, connectChannel, conversationEvents, Kernel, openDatabase, SecretsRegistry, surfaceSessionId, type ApprovalRequest, type Inference } from "@kos/harness";

import { FakeDevice } from "./device.fixture.js";
import { DeviceHub } from "./hub.js";
import { rawPublicKey } from "./keys.js";
import { CHROME_PANEL, DevicePanel, MAC_PANEL, PHONE_PANEL, type PanelDeps } from "./panel.js";
import { DeviceStore } from "./store.js";

/**
 * Words go to the chat they were said in, end to end: a real kernel behind a
 * device whose line is slow, so it answers "taken" only once the owner has
 * gone on to another chat. For KOS for Mac, for iPhone and for Chrome.
 */

const PLACES = [
  { on: "mac", place: MAC_PANEL, platform: "macos" },
  { on: "phone", place: PHONE_PANEL, platform: "ios" },
  { on: "chrome", place: CHROME_PANEL, platform: "chrome" },
];
const GONE = "That chat is not here any more. Your words were not sent.";

const open: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of open.splice(0)) await close();
});

const REPLY: Awaited<ReturnType<Inference["generate"]>> = { content: [{ type: "text", text: "Done." }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };

/** A surface with two chats, `a` active, or with none yet. */
async function rig({ on, place, platform }: (typeof PLACES)[number], chats = true, answer?: Inference["generate"]) {
  const root = mkdtempSync(join(tmpdir(), "kos-named-"));
  const secrets = new SecretsRegistry();
  const inference: Inference = { generate: answer ?? (async () => REPLY) };
  const kernel = await Kernel.boot({ rootDir: join(root, "ws"), secrets, inference, profileOverrides: { name: "Kenny", timezone: "UTC" } });
  const owner = kernel.profile.ownerId;
  const hostKey = generateKeyPairSync("ed25519").privateKey;
  const store = new DeviceStore(openDatabase(":memory:"));
  const hubOf = () => new DeviceHub({ store, hostKey: { privateKey: hostKey, publicKey: rawPublicKey(hostKey) }, halted: () => false, callTimeoutMs: 5_000, log: () => undefined });
  const hub = hubOf();
  const [a, b, elsewhere] = ["a", "b", "elsewhere"].map((title) => (chats || title === "elsewhere" ? kernel.conversations.create({ userId: owner, title, channel: title === "elsewhere" ? "dashboard" : on }).id : ""));
  if (chats) kernel.conversations.setActive(on, owner, a!);
  const current = () => {
    const id = activeOwnChat(kernel.conversations, on, owner) ?? surfaceSessionId(on, owner);
    return kernel.conversations.get(id) ? { id, title: kernel.titleOf(id) } : undefined;
  };
  const waits: ApprovalRequest[] = [];
  const deps: PanelDeps = {
    current,
    ensure: () => ({ id: kernel.conversationFor(on, owner).id, title: "" }),
    events: (id) => conversationEvents(kernel.sessions.get(id)),
    chat: (id) => (kernel.conversations.get(id)?.channel === on ? { id, title: kernel.titleOf(id) } : undefined),
    switchTo: (id) => {
      kernel.conversations.setActive(on, owner, id);
      return true;
    },
    titleOf: (id) => kernel.titleOf(id),
    waiting: (id) => waits.filter((w) => w.asker?.conversationId === id),
    mode: (id) => kernel.chatMode(id),
    setMode: (id, mode) => kernel.setChatMode(id, mode),
    log: () => undefined,
  };
  const panel = new DevicePanel(place, deps);
  panel.attach(hub);
  await connectChannel(panel, kernel, { ownerRecipientId: "owner", identity: panel.identity(owner) }).start();
  kernel.progress.subscribe((event) => panel.watch(event));
  const hello = (d: FakeDevice): void => d.hello(platform === "chrome" ? { app: { version: "0.1.0", platform, os: "macOS" }, permissions: { tabs: true }, displays: [] } : undefined);
  const pair = (): FakeDevice => {
    const fake = new FakeDevice();
    fake.id = hub.pair({ code: hub.issueCode().code, name: "Studio", platform, publicKey: fake.publicKey }).device;
    for (const m of ["chat.show", "chat.ask", "chat.chats", "chat.models"]) fake.answers.set(m, () => ({ ok: true, result: {} }));
    hub.accept(fake.socket);
    hello(fake);
    return fake;
  };
  open.push(async () => {
    panel.attach(undefined);
    // What waits on a device is let go, and has run out before the store closes under it.
    hub.closeAll();
    await new Promise((done) => setTimeout(done, 20));
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });
  const left: string[] = [];
  const stopped: string[] = [];
  panel.onLeave((id) => left.push(id));
  panel.onStop((id) => {
    stopped.push(id);
    void kernel.stop(id);
  });
  const device = pair();
  return {
    kernel,
    hub,
    panel,
    left,
    stopped,
    waits,
    device,
    pair,
    /** The device on a new line, to this KOS or to one started anew over the same store. */
    back: (to: DeviceHub = hub) => {
      to.accept(device.socket);
      hello(device);
    },
    restarted: () => {
      const next = hubOf();
      const drawn = new DevicePanel(place, deps);
      drawn.attach(next);
      open.push(async () => (drawn.attach(undefined), next.closeAll()));
      return next;
    },
    a: a!,
    b: b!,
    elsewhere: elsewhere!,
    current: () => current()?.id,
    /** The line catches up: every status is answered, those waiting and those to come. */
    caughtUp: (d = device) => {
      const waiting = d.calls.filter((c) => c.method === "chat.status").length;
      d.answers.set("chat.status", () => ({ ok: true, result: {} }));
      for (let i = 0; i < waiting; i++) d.answer("chat.status", {});
    },
    /** The chats a device was drawn, oldest first, each with its last line. */
    drawn: (d = device) =>
      d.calls.filter((c) => c.method === "chat.show").map((c) => [c.params["chat"], (c.params["messages"] as { text?: string }[]).at(-1)?.text]),
    said: (chat: string) => conversationEvents(kernel.sessions.get(chat)).flatMap((e) => (e.kind === "message" && e.role === "you" ? [e.text] : [])),
    refused: (d = device) => d.calls.filter((c) => c.method === "chat.status" && c.params["error"] !== undefined).map((c) => [c.params["chat"], c.params["said"], c.params["error"]]),
  };
}

/** Answers what comes from here on, and nothing it was sent before. */
const caughtUpQuietly = (device: FakeDevice): void => void device.answers.set("chat.status", () => ({ ok: true, result: {} }));

for (const surface of PLACES) {
  for (const how of ["typed", "heard"]) {
    const voice = how === "heard" ? { voice: true } : {};
    describe(`words ${how} on the ${surface.on} panel`, () => {
      it("run in the chat they name, though another is opened before they are taken", async () => {
        const { device, caughtUp, said, a, b, current } = await rig(surface);
        device.event("chat.send", { chat: a, text: "water the basil", ...voice });
        device.event("chat.switch", { conversation: b });
        caughtUp();
        await vi.waitFor(() => expect(said(a)).toEqual(["water the basil"]), { timeout: 5_000 });
        expect(said(b)).toEqual([]);
        // The answer moves nothing: the owner stays in the chat they opened.
        expect(current()).toBe(b);
        // Nor does one said late, for the chat already left.
        device.event("chat.send", { chat: a, text: "and the mint", ...voice });
        await vi.waitFor(() => expect(said(a)).toEqual(["water the basil", "and the mint"]), { timeout: 5_000 });
        expect(current()).toBe(b);
      });

      it("run, from an app that names none, in the chat active as they arrived", async () => {
        const { device, caughtUp, said, a, b } = await rig(surface);
        device.event("chat.send", { text: "water the basil", ...voice });
        device.event("chat.switch", { conversation: b });
        caughtUp();
        await vi.waitFor(() => expect(said(a)).toEqual(["water the basil"]), { timeout: 5_000 });
        expect(said(b)).toEqual([]);
      });

      it("run in the chat the device's own /new makes, before it has an id", async () => {
        const { device, caughtUp, said, a, b, current } = await rig(surface);
        device.event("chat.send", { chat: a, text: "/new" });
        device.event("chat.send", { chat: null, text: "plan the trip", ...voice });
        caughtUp();
        await vi.waitFor(() => expect(current()).not.toBe(a), { timeout: 5_000 });
        const made = current()!;
        // Another opened right behind them.
        device.event("chat.switch", { conversation: b });
        await vi.waitFor(() => expect(said(made)).toEqual(["plan the trip"]), { timeout: 5_000 });
        expect([said(a), said(b)]).toEqual([[], []]);
        // Words on the line as the new chat was shown are still for it.
        device.event("chat.send", { chat: null, text: "by train", ...voice });
        await vi.waitFor(() => expect(said(made)).toEqual(["plan the trip", "by train"]), { timeout: 5_000 });
      });

      it("make the first chat when there is none, and run in it", async () => {
        const { device, caughtUp, said, current } = await rig(surface, false);
        device.event("chat.send", { chat: null, text: "hello", ...voice });
        const first = current()!;
        device.event("chat.send", { chat: null, text: "and again", ...voice });
        caughtUp();
        await vi.waitFor(() => expect(said(first)).toEqual(["hello", "and again"]), { timeout: 5_000 });
      });

      it("are given back with why for a chat that is not the surface's, or is gone, and run nowhere", async () => {
        const { device, caughtUp, said, refused, kernel, a, b, elsewhere } = await rig(surface);
        caughtUp();
        kernel.conversations.remove(b);
        for (const chat of [elsewhere, b, null, 7]) device.event("chat.send", { chat, text: "water the basil", ...voice });
        await vi.waitFor(() => expect(refused()).toHaveLength(4));
        expect(refused()).toEqual([elsewhere, b, null, null].map((chat) => [chat, "water the basil", GONE]));
        expect([said(a), said(elsewhere)]).toEqual([[], []]);
        // Said so, for the device to give them back where the owner is.
        expect(device.calls.filter((c) => c.params["gone"] === true)).toHaveLength(4);
      });
    });
  }

  describe(`what goes with words on the ${surface.on} panel`, () => {
    it("a chat gone before its words are run is said so, and never made again", async () => {
      const { device, caughtUp, refused, kernel, a, b } = await rig(surface);
      device.event("chat.send", { chat: b, text: "water the basil" });
      kernel.conversations.remove(b);
      caughtUp();
      await vi.waitFor(() => expect(refused()).toEqual([[b, "water the basil", GONE]]), { timeout: 5_000 });
      expect(kernel.conversations.get(b)).toBeUndefined();
      expect(conversationEvents(kernel.sessions.get(a))).toEqual([]);
    });

    it("a command acts on the chat it names", async () => {
      const { device, caughtUp, kernel, a, b } = await rig(surface);
      caughtUp();
      device.event("chat.switch", { conversation: b });
      device.event("chat.send", { chat: a, text: "/rename Herbs" });
      await vi.waitFor(() => expect(kernel.titleOf(a)).toBe("Herbs"), { timeout: 5_000 });
      expect(kernel.titleOf(b)).toBe("b");
    });

    it("a mode is set in the chat it names, never in one opened since, and not at all in one that is not here", async () => {
      const { device, caughtUp, kernel, a, b, elsewhere } = await rig(surface);
      caughtUp();
      device.event("chat.switch", { conversation: b });
      device.event("chat.mode", { chat: a, mode: "auto" });
      device.event("chat.mode", { chat: elsewhere, mode: "auto" });
      expect([a, b, elsewhere].map((c) => kernel.chatMode(c).mode)).toEqual(["auto", "ask", "ask"]);
      // Set for the chat a /new is making, it is that chat's.
      device.event("chat.send", { chat: b, text: "/new" });
      device.event("chat.mode", { chat: null, mode: "auto" });
      const made = () => kernel.conversations.list(kernel.profile.ownerId).find((c) => c.channel === surface.on && ![a, b].includes(c.id))?.id;
      await vi.waitFor(() => expect(kernel.chatMode(made() ?? b).mode).toBe("auto"), { timeout: 5_000 });
      expect(kernel.chatMode(b).mode).toBe("ask");
    });

    it("a chat drawn says that words may name theirs", async () => {
      const { device, caughtUp } = await rig(surface);
      caughtUp();
      device.event("chat.open", {});
      await vi.waitFor(() => expect(device.calls.find((c) => c.method === "chat.show")?.params["takesChat"]).toBe(true));
    });

    it("one device's /new is never what another means by a chat it has no id of", async () => {
      const { device, pair, caughtUp, refused, said, a, current } = await rig(surface);
      const other = pair();
      caughtUp();
      caughtUp(other);
      device.event("chat.send", { chat: a, text: "/new" });
      await vi.waitFor(() => expect(current()).not.toBe(a), { timeout: 5_000 });
      other.event("chat.send", { chat: null, text: "water the basil" });
      await vi.waitFor(() => expect(refused(other)).toEqual([[null, "water the basil", GONE]]));
      expect(said(current()!)).toEqual([]);
    });

    it("two New chats at once: the words go to the newest", async () => {
      const { device, caughtUp, said, current, a } = await rig(surface);
      for (const [chat, text] of [[a, "/new One"], [null, "/new Two"], [null, "plan the trip"]]) device.event("chat.send", { chat, text });
      caughtUp();
      await vi.waitFor(() => expect(said(current()!)).toEqual(["plan the trip"]), { timeout: 5_000 });
      expect(device.calls.filter((c) => c.method === "chat.show").at(-1)?.params["title"]).toBe("Two");
    });

    it("Stop takes the words that wait on a New chat, and gives them back", async () => {
      const { device, caughtUp, said, current, a, stopped } = await rig(surface);
      device.event("chat.send", { chat: a, text: "/new" });
      device.event("chat.send", { chat: null, text: "plan the trip" });
      device.event("chat.stop", { chat: a });
      caughtUp();
      const back = () => device.calls.filter((c) => c.method === "chat.status" && c.params["unread"] !== undefined).map((c) => [c.params["chat"], c.params["unread"], c.params["gone"]]);
      await vi.waitFor(() => expect(back()).toHaveLength(1), { timeout: 5_000 });
      expect(current()).not.toBe(a);
      // To the box of the chat they were for, once it is shown.
      expect(back()).toEqual([[current(), "plan the trip", undefined]]);
      expect(device.calls.filter((c) => c.method === "chat.show" || c.params["unread"] !== undefined).map((c) => c.method)).toEqual(["chat.show", "chat.status"]);
      expect(said(current()!)).toEqual([]);
      expect(stopped).toEqual([a]);
      // Made, and not shown yet: a Stop that names the chat still on the screen is for what was said since too.
      device.answers.delete("chat.show");
      const before = current()!;
      device.event("chat.send", { chat: before, text: "/new" });
      await vi.waitFor(() => expect(current()).not.toBe(before), { timeout: 5_000 });
      await vi.waitFor(() => expect(device.calls.at(-1)).toMatchObject({ method: "chat.show", params: { chat: current() } }));
      device.event("chat.stop", { chat: before });
      expect(stopped.slice(1)).toEqual([current(), before]);
      device.answer("chat.show", {});
    });

    it("the chat in sight deleted: another is shown first, then the words are given back, and New chat still works", async () => {
      const { device, caughtUp, refused, kernel, a, b, current } = await rig(surface);
      caughtUp();
      device.event("chat.switch", { conversation: b });
      kernel.conversations.remove(b);
      const from = device.calls.length;
      device.event("chat.send", { chat: b, text: "water the basil" });
      await vi.waitFor(() => expect(refused()).toHaveLength(1));
      const since = device.calls.slice(from).filter((c) => c.method === "chat.show" || c.params["gone"] === true);
      expect(since.map((c) => c.method)).toEqual(["chat.show", "chat.status"]);
      expect(since[0]!.params["chat"]).not.toBe(b);
      expect(since[0]!.params["gone"]).toBe(b);
      device.event("chat.send", { chat: b, text: "/new" });
      await vi.waitFor(() => expect(device.calls.filter((c) => c.method === "chat.show").at(-1)?.params["notice"]).toMatchObject({ said: "/new" }), { timeout: 5_000 });
      expect(refused()).toHaveLength(1);
      expect([a, b, undefined]).not.toContain(current());
    });

    it("a chat deleted as its words wait to run is said gone too, once another is shown", async () => {
      const { device, caughtUp, kernel, b } = await rig(surface);
      device.event("chat.switch", { conversation: b });
      device.event("chat.send", { chat: b, text: "water the basil" });
      kernel.conversations.remove(b);
      const from = device.calls.length;
      caughtUp();
      await vi.waitFor(() => expect(device.calls.some((c) => c.params["gone"] === true)).toBe(true), { timeout: 5_000 });
      const since = device.calls.slice(from).filter((c) => c.method === "chat.show" || c.params["gone"] === true);
      expect(since.map((c) => c.method)).toEqual(["chat.show", "chat.status"]);
      expect(since[0]!.params["chat"]).not.toBe(b);
    });

    it("a chat deleted while its turn runs: the device that shows it is shown another as the turn ends", async () => {
      let done = (): void => {};
      const running = new Promise<void>((r) => (done = r));
      let asked = false;
      const { device, caughtUp, drawn, kernel, a, b, current } = await rig(surface, true, async () => {
        asked = true;
        await running;
        return REPLY;
      });
      caughtUp();
      device.event("chat.switch", { conversation: b });
      device.event("chat.send", { chat: b, text: "water the basil" });
      await vi.waitFor(() => expect(asked).toBe(true), { timeout: 5_000 });
      kernel.conversations.remove(b);
      done();
      await vi.waitFor(() => expect(drawn().at(-1)?.[0]).not.toBe(b), { timeout: 5_000 });
      // Which is gone is said once, for what waits in its box, and of no chat only left.
      device.event("chat.switch", { conversation: a });
      const said = () => device.calls.filter((c) => c.method === "chat.show").map((c) => c.params["gone"]).filter(Boolean);
      expect([...new Set(said())]).toEqual([b]);
      device.event("chat.send", { chat: a, text: "/new" });
      await vi.waitFor(() => expect(current()).not.toBe(a), { timeout: 5_000 });
      kernel.conversations.remove(current()!);
      device.event("chat.mode", { chat: "c_none", mode: "auto" });
      await vi.waitFor(() => expect(new Set(said()).size).toBe(2));
    });

    it("a chat deleted runs nothing more: its turn stops and what waits behind it goes back, in order, to who sent it", async () => {
      let asked = 0;
      // Never answers: only being stopped ends it.
      const { device, caughtUp, refused, said, kernel, b } = await rig(surface, true, (_task, request) => {
        asked += 1;
        return new Promise((_, stopped) => request.signal?.addEventListener("abort", () => stopped(new Error("stopped"))));
      });
      caughtUp();
      device.event("chat.switch", { conversation: b });
      device.event("chat.send", { chat: b, text: "water the basil" });
      await vi.waitFor(() => expect(asked).toBe(1), { timeout: 5_000 });
      device.event("chat.send", { chat: b, text: "and the mint" });
      device.event("chat.send", { chat: b, text: "and the thyme", voice: true });
      await vi.waitFor(() => expect(kernel.pending.forConversation(b)).toHaveLength(2));
      const elsewhere = [
        kernel.handleMessage("from the dashboard", { sessionId: b, owner: true }),
        kernel.handleMessage("with a file", { sessionId: b, owner: true, attachments: [{ name: "list.txt", mediaType: "text/plain", data: "basil" }] }),
        kernel.handleMessage("from a job", { sessionId: b, origin: "system", via: "schedule" }),
        kernel.dispatchTo(b, "from another chat"),
      ].map((sent) => sent.then(() => "ran", (err: Error) => [err.name, err.message]));
      await vi.waitFor(() => expect([kernel.pending.forConversation(b).length, kernel.laneDepth(b)]).toEqual([5, 4]));
      // Changed on the dashboard as it waited, it goes back as changed.
      kernel.pending.edit(kernel.pending.forConversation(b)[0]!.id, "and the mint, chopped");
      const from = device.calls.length;
      kernel.conversations.remove(b);
      expect(kernel.pending.forConversation(b)).toEqual([]);
      expect(await Promise.all(elsewhere)).toEqual(elsewhere.map(() => ["BindingGoneError", GONE]));
      await vi.waitFor(() => expect(refused()).toHaveLength(2));
      expect(refused()).toEqual(["and the mint", "and the thyme"].map((words) => [b, words, GONE]));
      expect(device.calls.filter((c) => c.method === "chat.status" && c.params["gone"] === true).map((c) => c.params["unread"])).toEqual(["and the mint, chopped", undefined]);
      // Another is shown for it first, for them to come back to its box.
      const told = device.calls.slice(from).filter((c) => c.params["gone"] !== undefined);
      expect(told[0]).toMatchObject({ method: "chat.show", params: { chat: null, gone: b } });
      expect(told.findIndex((c) => c.method === "chat.status")).toBe(told.length - 2);
      await vi.waitFor(() => expect(kernel.laneDepth(b)).toBe(0));
      // Nor is anything left under its id.
      expect([asked, kernel.isWorking(b), said(b)]).toEqual([1, false, []]);
    });

    it("names no chat but the surface's own for a mode, a blob's thread that a turn from here runs in neither", async () => {
      const { device, panel, caughtUp, kernel, elsewhere } = await rig(surface);
      caughtUp();
      panel.watch({ kind: "turn-start", conversationId: elsewhere, said: "@recap", from: surface.on });
      device.event("chat.mode", { chat: elsewhere, mode: "auto" });
      expect(kernel.chatMode(elsewhere).mode).toBe("ask");
    });
  });

  describe(`two devices on the ${surface.on} panel`, () => {
    const two = async () => {
      const made = await rig(surface);
      const other = made.pair();
      made.caughtUp();
      made.caughtUp(other);
      made.device.event("chat.open", {});
      other.event("chat.open", {});
      await vi.waitFor(() => expect(made.drawn(other)).toHaveLength(1));
      other.event("chat.switch", { conversation: made.b });
      await vi.waitFor(() => expect(made.drawn(other).at(-1)?.[0]).toBe(made.b));
      return { ...made, other };
    };

    it("each is shown its own chat's answer and mode, and moved by no other's switch", async () => {
      const { device, other, drawn, said, a, b, kernel } = await two();
      expect(drawn()).toEqual([[a, undefined]]);
      device.event("chat.send", { chat: a, text: "water the basil" });
      await vi.waitFor(() => expect(drawn().at(-1)).toEqual([a, "Done."]), { timeout: 5_000 });
      expect(said(a)).toEqual(["water the basil"]);
      device.event("chat.mode", { chat: a, mode: "auto" });
      await vi.waitFor(() => expect(device.calls.filter((c) => c.method === "chat.show").at(-1)?.params).toMatchObject({ chat: a, auto: true }));
      expect(kernel.chatMode(b).mode).toBe("ask");
      // From an app that names none, the one it shows.
      device.event("chat.send", { text: "and the mint" });
      await vi.waitFor(() => expect(said(a)).toEqual(["water the basil", "and the mint"]), { timeout: 5_000 });
      other.event("chat.send", { chat: b, text: "/new" });
      await vi.waitFor(() => expect(drawn(other).at(-1)?.[0]).not.toBe(b), { timeout: 5_000 });
      // Nothing of one was drawn on the other's screen.
      expect(new Set(drawn().map(([chat]) => chat))).toEqual(new Set([a]));
      expect(drawn(other).map(([chat]) => chat)).not.toContain(undefined);
      expect(drawn(other).filter(([chat]) => chat === a)).toHaveLength(1);
      expect(device.calls.filter((c) => c.method === "chat.chats")).toEqual([]);
      device.event("chat.list", {});
      await vi.waitFor(() => expect(device.calls.filter((c) => c.method === "chat.chats").at(-1)?.params["current"]).toBe(a));
    });

    it("an ask goes to the one that shows its chat, which alone may decide it", async () => {
      const { device, other, panel, a, b } = await two();
      const decided: unknown[] = [];
      panel.onApproval(async (d) => void decided.push(d));
      const ask = (id: string, chat: string) => panel.requestApproval("owner", { id, text: "Approve x?", tool: "files.write", asker: { conversationId: chat } } as never);
      await ask("7", a);
      await ask("8", b);
      const asked = (d: FakeDevice) => d.calls.filter((c) => c.method === "chat.ask").map((c) => [c.params["chat"], (c.params["approval"] as { id: string }).id]);
      expect([asked(device), asked(other)]).toEqual([[[a, "7"]], [[b, "8"]]]);
      if (surface.on === "phone") return;
      other.event("chat.decide", { approval: "7", approved: true });
      device.event("chat.decide", { approval: "7", approved: true });
      expect(decided).toEqual([{ id: "7", approved: true, deciderId: device.id }]);
      // What came of it is said there alone.
      await panel.send("owner", { text: "Approved #7 failed.", conversationId: a });
      expect(device.calls.at(-1)).toMatchObject({ method: "chat.show", params: { chat: a, notice: { text: "Approved #7 failed." } } });
      expect(other.calls.at(-1)?.method).not.toBe("chat.show");
      // Moved on since, the device that decided is told under the chat's name; no other is.
      device.event("chat.switch", { conversation: b });
      await vi.waitFor(() => expect(device.calls.at(-1)).toMatchObject({ method: "chat.status", params: { chat: b } }));
      const before = other.calls.length;
      await panel.send(device.id, { text: "Sent it.", conversationId: a });
      expect(device.calls.at(-1)).toMatchObject({ method: "chat.show", params: { chat: b, notice: { text: "Sent it.", from: "a" } } });
      expect(other.calls.slice(before)).toEqual([]);
    });

    it("a chat is left by the device it is on, not by one that only looked", async () => {
      const { device, other, left, a, b, drawn } = await two();
      expect(left).toEqual([]);
      device.event("chat.send", { chat: a, text: "water the basil" });
      await vi.waitFor(() => expect(drawn().at(-1)?.[1]).toBe("Done."), { timeout: 5_000 });
      other.event("chat.switch", { conversation: a });
      expect(left).toEqual([b]);
      other.event("chat.switch", { conversation: b });
      expect(left).toEqual([b]);
      device.event("chat.switch", { conversation: b });
      expect(left).toEqual([b, a]);
    });

    it("a chat left mid-turn, looked at by another device and left again, is left as its turn ends", async () => {
      const { device, other, left, panel, a, b } = await two();
      panel.watch({ kind: "turn-start", conversationId: a, said: "water the basil", from: surface.on });
      device.event("chat.switch", { conversation: b });
      other.event("chat.switch", { conversation: a });
      other.event("chat.switch", { conversation: b });
      expect(left).toEqual([]);
      panel.watch({ kind: "turn-end", conversationId: a });
      expect(left).toEqual([a]);
    });

    it("words after one device's New chat are its own, though another begins the surface's first meanwhile", async () => {
      const { device, pair, caughtUp, said, drawn, current } = await rig(surface, false);
      const other = pair();
      caughtUp(other);
      device.event("chat.send", { chat: null, text: "/new" });
      other.event("chat.send", { chat: null, text: "hello" });
      const first = current()!;
      device.event("chat.send", { chat: null, text: "plan the trip" });
      caughtUp();
      await vi.waitFor(() => expect(drawn().at(-1)?.[1]).toBe("Done."), { timeout: 5_000 });
      const made = drawn().at(-1)![0] as string;
      expect(made).not.toBe(first);
      expect([said(first), said(made)]).toEqual([["hello"], ["plan the trip"]]);
    });

    it("words given back while the device was off its line, or slow to notice it was, come back once it is on again", async () => {
      for (const how of ["deleted", "stopped", "stopped, then deleted", "stopped, then KOS started anew", "stopped on a dead line", "deleted on a dead line", "stopped, and the device showed nobody"]) {
        let asked = 0;
        const { device, caughtUp, refused, kernel, a, back, restarted } = await rig(surface, true, (_task, request) => {
          asked += 1;
          return new Promise((_, stopped) => request.signal?.addEventListener("abort", () => stopped(new Error("stopped"))));
        });
        caughtUp();
        device.event("chat.send", { chat: a, text: "water the basil" });
        await vi.waitFor(() => expect(asked).toBe(1), { timeout: 5_000 });
        for (const text of ["and the mint", "and the thyme"]) device.event("chat.send", { chat: a, text });
        await vi.waitFor(() => expect(kernel.pending.forConversation(a)).toHaveLength(2));
        const dead = how.endsWith("dead line");
        // A lid closed: KOS hears nothing back, and does not know yet.
        if (dead) for (const m of ["chat.show", "chat.status"]) device.answers.delete(m);
        else if (how.endsWith("nobody")) device.answers.set("chat.status", (p) => (p["error"] === undefined ? { ok: true, result: {} } : { ok: false, code: "busy", message: "no panel shows this KOS" }));
        else device.drop();
        if (how.startsWith("deleted")) kernel.conversations.remove(a);
        else kernel.stop(a);
        await vi.waitFor(() => expect(kernel.laneDepth(a)).toBe(0), { timeout: 5_000 });
        if (how.endsWith("then deleted")) kernel.conversations.remove(a);
        await new Promise((done) => setTimeout(done, 20));
        const from = device.calls.length;
        for (const m of ["chat.show", "chat.status"]) device.answers.set(m, () => ({ ok: true, result: {} }));
        if (!how.endsWith("nobody")) back(how.endsWith("anew") ? restarted() : undefined);
        device.event("chat.open", {});
        const told = () => device.calls.slice(from).filter((c) => c.method === "chat.status" && c.params["error"] !== undefined).map((c) => c.params);
        await vi.waitFor(() => expect(told().map((p) => p["said"]), how).toEqual(["and the mint", "and the thyme"]), { timeout: 5_000 });
        // Of a chat deleted by now, wherever it was when they were refused: they go where the owner is.
        expect(told().map((p) => [p["chat"], p["gone"] === true]), how).toEqual(Array(2).fill([a, how.includes("deleted")]));
        expect(new Set(told().map((p) => p["back"])).size).toBe(2);
        if (how.includes("deleted")) expect(device.calls.slice(from).find((c) => c.method === "chat.show")?.params, how).toMatchObject({ gone: a });
        // After the chat they come back to is shown, and once.
        expect(device.calls.slice(from).find((c) => c.method === "chat.show" || c.method === "chat.status")?.method).toBe("chat.show");
        device.event("chat.open", {});
        await vi.waitFor(() => expect(device.calls.slice(from).filter((c) => c.method === "chat.show").length).toBeGreaterThan(1));
        await new Promise((done) => setTimeout(done, 20));
        expect(told(), how).toHaveLength(2);
        expect(refused().length, how).toBeGreaterThanOrEqual(2);
      }
    }, 60_000);

    it("words given back twice, as the first answer was lost, are one message's", async () => {
      const { device, caughtUp, kernel, a, back } = await rig(surface);
      caughtUp();
      device.event("chat.open", {});
      await vi.waitFor(() => expect(device.calls.some((c) => c.method === "chat.status")).toBe(true));
      device.answers.delete("chat.status");
      kernel.conversations.remove(a);
      device.event("chat.send", { chat: a, text: "water the basil" });
      const told = () => device.calls.filter((c) => c.params["said"] === "water the basil" && c.params["error"] !== undefined).map((c) => c.params["back"]);
      await vi.waitFor(() => expect(told()).toHaveLength(1));
      caughtUpQuietly(device);
      back();
      device.event("chat.open", {});
      await vi.waitFor(() => expect(told()).toHaveLength(2));
      expect(told()[0]).toEqual(expect.any(String));
      expect(told()[1]).toBe(told()[0]);
    });

    it("a chat shown for one that is gone, or by /switch, comes with what waits in it; gone is said until it is heard", async () => {
      const { device, other, waits, kernel, a, b } = await two();
      let from = 0;
      const asked = (d: FakeDevice) => d.calls.slice(from).filter((c) => c.method === "chat.ask").map((c) => c.params["chat"]);
      const gone = () => other.calls.filter((c) => c.method === "chat.show").map((c) => c.params["gone"]).filter(Boolean);
      waits.push({ id: "7", text: "Approve x?", tool: "files.write", asker: { conversationId: a } } as never);
      device.event("chat.send", { chat: a, text: "/switch b" });
      await vi.waitFor(() => expect(device.calls.filter((c) => c.method === "chat.show").at(-1)?.params["chat"]).toBe(b), { timeout: 5_000 });
      from = device.calls.length;
      device.event("chat.send", { chat: b, text: "/switch a" });
      await vi.waitFor(() => expect(asked(device)).toEqual([a]), { timeout: 5_000 });
      from = 0;
      kernel.conversations.remove(b);
      other.answers.set("chat.show", () => ({ ok: false, code: "internal", message: "busy" }));
      other.event("chat.mode", { chat: b, mode: "auto" });
      await vi.waitFor(() => expect(gone()).toEqual([b]));
      expect(asked(other)).toEqual([]);
      other.answers.set("chat.show", () => ({ ok: true, result: {} }));
      other.event("chat.mode", { chat: b, mode: "auto" });
      await vi.waitFor(() => expect(asked(other)).toEqual([a]));
      expect(gone()).toEqual([b, b]);
      other.event("chat.mode", { chat: b, mode: "auto" });
      await vi.waitFor(() => expect(other.calls.at(-1)?.method).toBe("chat.show"));
      expect(gone()).toEqual([b, b]);
    });
  });
}
