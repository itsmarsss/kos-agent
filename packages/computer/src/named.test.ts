import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { activeOwnChat, approvalRequest, connectChannel, conversationEvents, Kernel, openDatabase, SecretsRegistry, surfaceSessionId, type ApprovalRequest, type Inference } from "@kos/harness";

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
    chats: () => kernel.conversations.list(owner).filter((c) => c.channel === on).map((c) => ({ id: c.id, title: kernel.titleOf(c.id), updatedAt: c.updatedAt })),
    standing: (mid, as) => kernel.sent.get(mid, as),
    takeBack: (id, mid, files) => kernel.takeBack(id, mid, files),
    titleOf: (id) => kernel.titleOf(id),
    waiting: (id) => waits.filter((w) => w.asker?.conversationId === id),
    asked: (id) => {
      const action = kernel.approvals.get(Number(id));
      return action?.status === "pending" ? approvalRequest(kernel, action) : undefined;
    },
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
    for (const m of ["chat.show", "chat.ask", "chat.chats", "chat.models", "chat.standing", "chat.unqueued"]) fake.answers.set(m, () => ({ ok: true, result: {} }));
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

describe.each(PLACES.filter((p) => p.on !== "chrome"))("a yes decided on the $on, by the real decision", (surface) => {
  it("off the card is taken for what a few lines hold, and is otherwise sent back with why; the card's is taken", async () => {
    const { device, kernel, panel, a, caughtUp } = await rig(surface);
    caughtUp();
    device.event("chat.switch", { conversation: a });
    const from = surface.on === "mac" ? "menu" : "push";
    const ask = async (tool: string, args: Record<string, unknown>) => {
      const action = kernel.approvals.enqueue({ tool, args, riskTier: "risky", conversationId: a, waits: true, assessed: { beyond: null, reached: false, checkout: null } });
      const answered = kernel.approvals.waitFor(action.id, 60_000);
      await panel.requestApproval("owner", approvalRequest(kernel, action));
      return { id: action.id, answered };
    };
    const decide = (id: number, place: string): void => device.event("chat.decide", { approval: String(id), approved: true, from: place });
    const sentBack = (id: number) => device.calls.filter((c) => c.method === "chat.ask").map((c) => c.params["approval"] as { id: string; refused?: string }).filter((x) => x.id === String(id) && x.refused !== undefined);

    const plain = await ask("shell.run", { command: "git status" });
    decide(plain.id, from);
    expect(await plain.answered).toBe("approved");
    expect(kernel.approvals.takeHeld(plain.id)).toBe(true);

    const barred = await ask("files.rm", { path: "beds/old.md" });
    decide(barred.id, from);
    await vi.waitFor(() => expect(sentBack(barred.id)).toHaveLength(1));
    expect(sentBack(barred.id)[0]!.refused).toMatch(/^Not approved yet: .+[^.]\.$/);
    expect(kernel.approvals.get(barred.id)?.status).toBe("pending");
    decide(barred.id, "card");
    expect(await barred.answered).toBe("approved");
    expect(kernel.approvals.takeHeld(barred.id)).toBe(false);
    expect(sentBack(barred.id)).toHaveLength(1);

    // With the kill switch thrown a yes has no outcome: the ask, gone at the press, is shown there again.
    const kept = await ask("shell.run", { command: "git status" });
    kernel.killSwitch.halt();
    const shown = () => device.calls.filter((c) => c.method === "chat.ask" && (c.params["approval"] as { id: string }).id === String(kept.id)).length;
    const before = shown();
    decide(kept.id, from);
    await vi.waitFor(() => expect(shown()).toBe(before + 1));
    expect(kernel.approvals.get(kept.id)?.status).toBe("pending");
  });
});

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
      const from = device.calls.length;
      kernel.conversations.remove(b);
      expect(kernel.pending.forConversation(b)).toEqual([]);
      expect(await Promise.all(elsewhere)).toEqual(elsewhere.map(() => ["BindingGoneError", GONE]));
      await vi.waitFor(() => expect(refused()).toHaveLength(2));
      expect(refused()).toEqual(["and the mint", "and the thyme"].map((words) => [b, words, GONE]));
      expect(device.calls.filter((c) => c.method === "chat.status" && c.params["gone"] === true).map((c) => c.params["unread"])).toEqual([undefined, undefined]);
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

  describe(`an earlier message said again on the ${surface.on} panel`, () => {
    const WORKING = "This chat is working: stop it or wait, then try again.";
    type Line = { role: string; text?: string; line?: number; at?: number; mid?: string };
    const id = (n: number): string => `message-${n}`;
    const shows = (d: FakeDevice): { chat: string; messages: Line[]; rewind: boolean }[] => d.calls.filter((c) => c.method === "chat.show").map((c) => c.params as never);
    /** A chat with two answered messages, sent from the device; a turn whose words hold a key of `hold` waits for it. */
    const begun = async () => {
      const hold = new Map<string, Promise<void>>();
      const r = await rig(surface, true, async (_task, req) => {
        const last = JSON.stringify(req.messages.at(-1));
        for (const [text, until] of hold) if (last.includes(text)) await until;
        return REPLY;
      });
      r.caughtUp();
      r.device.event("chat.send", { chat: r.a, text: "plant basil", mid: id(1) });
      await vi.waitFor(() => expect(r.kernel.sent.get(`${surface.on}:${r.device.id}:${id(1)}`)?.standing).toBe("answered"), { timeout: 5_000 });
      r.device.event("chat.send", { chat: r.a, text: "and mint", mid: id(2) });
      const standing = (n: number) => r.kernel.sent.get(`${surface.on}:${r.device.id}:${id(n)}`)?.standing;
      await vi.waitFor(() => expect(standing(2)).toBe("answered"), { timeout: 5_000 });
      await vi.waitFor(() => expect(shows(r.device).at(-1)?.messages.filter((m) => m.role === "you").map((m) => m.text)).toEqual(["plant basil", "and mint"]));
      const mine = shows(r.device).at(-1)!.messages.filter((m) => m.role === "you");
      return { ...r, hold, standing, mine, name: (n: number) => ({ chat: r.a, line: mine[n]!.line, at: mine[n]!.at, seen: mine[n]!.mid }) };
    };

    it("is named by its number, and takes the place of the last exchange, once however often it is sent", async () => {
      const { device, said, name, standing, mine, a } = await begun();
      expect(mine.map((m) => [m.line, m.mid])).toEqual([[0, id(1)], [1, id(2)]]);
      expect(shows(device).at(-1)!.rewind).toBe(true);
      const drawn = shows(device).length;
      const edit = { ...name(1), text: "and dill", mid: id(3) };
      device.event("chat.rewind", edit);
      device.event("chat.rewind", edit);
      await vi.waitFor(() => expect(standing(3)).toBe("answered"), { timeout: 5_000 });
      device.event("chat.rewind", edit);
      await vi.waitFor(() => expect(device.calls.filter((c) => c.method === "chat.standing")).toHaveLength(2));
      expect(said(a)).toEqual(["plant basil", "and dill"]);
      // Never drawn with the old words gone and the new nowhere.
      expect(shows(device).slice(drawn).map((s) => s.messages.filter((m) => m.role === "you").map((m) => [m.text, m.mid]))).toSatisfy((all: unknown[]) => all.length > 0 && all.every((s) => JSON.stringify(s) === JSON.stringify([["plant basil", id(1)], ["and dill", id(3)]])));
    });

    it("as it was, says its own words, though another device sent them", async () => {
      const { device, pair, caughtUp, said, name, standing, kernel, a } = await begun();
      const other = pair();
      caughtUp(other);
      const { chat, line, at } = name(1);
      other.event("chat.rewind", { chat, line, at, mid: id(4) });
      await vi.waitFor(() => expect(kernel.sent.get(`${surface.on}:${other.id}:${id(4)}`)?.standing).toBe("answered"), { timeout: 5_000 });
      expect(said(a)).toEqual(["plant basil", "and mint"]);
      expect(standing(4)).toBeUndefined();
      expect(shows(device).at(-1)!.messages.filter((m) => m.role === "you").map((m) => m.mid)).toEqual([id(1), undefined]);
    });

    it("in a new chat leaves this one whole and takes the device there, unless its owner has left", async () => {
      const { device, said, name, standing, kernel, a, b } = await begun();
      const made = () => kernel.conversations.list(kernel.profile.ownerId).filter((c) => c.channel === surface.on && ![a, b].includes(c.id)).map((c) => c.id);
      device.event("chat.rewind", { ...name(0), text: "plant dill", new: true, mid: id(3) });
      await vi.waitFor(() => expect(standing(3)).toBe("answered"), { timeout: 5_000 });
      const [copy] = made();
      expect([said(a), said(copy!)]).toEqual([["plant basil", "and mint"], ["plant dill"]]);
      expect(kernel.sent.get(`${surface.on}:${device.id}:${id(3)}`)?.chat).toBe(copy);
      await vi.waitFor(() => expect(shows(device).at(-1)).toMatchObject({ chat: copy, messages: [{ role: "you", text: "plant dill", mid: id(3), line: 0 }, { role: "kos" }] }));
      // Gone on to a third chat before its turn begins, the owner stays there.
      device.event("chat.rewind", { ...name(0), text: "plant sage", new: true, mid: id(5) });
      device.event("chat.switch", { conversation: b });
      await vi.waitFor(() => expect(standing(5)).toBe("answered"), { timeout: 5_000 });
      expect(shows(device).at(-1)!.chat).toBe(b);
      expect(made().map(said)).toContainEqual(["plant sage"]);
    });

    it("is words, never a command", async () => {
      const { device, said, name, standing, current, a } = await begun();
      device.event("chat.rewind", { ...name(1), text: "/new", mid: id(3) });
      await vi.waitFor(() => expect(standing(3)).toBe("answered"), { timeout: 5_000 });
      expect([said(a), current()]).toEqual([["plant basil", "/new"], a]);
    });

    it("is refused with why, nothing cut and the typed words given back, while the chat works, is halted, or has moved", async () => {
      const { device, said, name, standing, kernel, hold, a, elsewhere } = await begun();
      const errors = () => device.calls.filter((c) => c.method === "chat.status" && c.params["error"] !== undefined).map((c) => [c.params["mid"], c.params["said"], c.params["error"], c.params["back"] !== undefined]);
      let go = (): void => undefined;
      hold.set("and thyme", new Promise((r) => (go = r)));
      device.event("chat.send", { chat: a, text: "and thyme", mid: id(3) });
      await vi.waitFor(() => expect(standing(3)).toBe("running"), { timeout: 5_000 });
      device.event("chat.rewind", { ...name(1), text: "and dill", mid: id(4) });
      device.event("chat.rewind", { ...name(1), mid: id(5) });
      await vi.waitFor(() => expect(errors()).toHaveLength(2));
      expect(errors()).toEqual(expect.arrayContaining([[id(4), "and dill", WORKING, true], [id(5), undefined, WORKING, false]]));
      expect([standing(4), standing(5)]).toEqual(["notrun", "notrun"]);
      go();
      await vi.waitFor(() => expect(standing(3)).toBe("answered"), { timeout: 5_000 });
      // Another message stands where it was seen.
      device.event("chat.rewind", { ...name(1), seen: undefined, line: 2, text: "and dill", mid: id(6) });
      await vi.waitFor(() => expect(errors()).toHaveLength(3));
      expect(errors()[2]![2]).toContain("that message has moved");
      kernel.killSwitch.halt();
      for (const [n, copy] of [[7, false], [8, true]] as const) device.event("chat.rewind", { ...name(1), text: "and dill", new: copy, mid: id(n) });
      await vi.waitFor(() => expect(errors()).toHaveLength(5));
      expect(errors().slice(3).map((e) => e[2])).toEqual(Array(2).fill("KOS is halted: resume it, then try again."));
      kernel.killSwitch.resume();
      // Nor does it reach a chat that is not the panel's.
      device.event("chat.rewind", { ...name(1), chat: elsewhere, text: "and dill", mid: id(9) });
      await vi.waitFor(() => expect(errors()).toHaveLength(6));
      expect(errors()[5]).toEqual([id(9), "and dill", GONE, true]);
      expect(said(a)).toEqual(["plant basil", "and mint", "and thyme"]);
      expect(kernel.conversations.list(kernel.profile.ownerId).filter((c) => c.channel === surface.on)).toHaveLength(2);
    });

    it("keeps how it was heard: a microphone's words, and over a session by the device's word or the host's", async () => {
      const { device, name, standing, kernel, hub, a } = await begun();
      const marks = () => kernel.sessions.get(a).filter((m) => m.role === "user").at(-1)!;
      device.event("chat.rewind", { ...name(1), text: "/new", voice: true, mid: id(3) });
      await vi.waitFor(() => expect(standing(3)).toBe("answered"), { timeout: 5_000 });
      expect([marks().origin?.spoken, kernel.chatTaint(a)]).toEqual([true, []]);
      const ages: unknown[] = [];
      vi.spyOn(hub, "heardOverWork").mockImplementation((ago) => (ages.push(ago), true));
      device.event("chat.rewind", { ...name(1), seen: id(3), text: "and dill", voice: true, heardAgo: [900], mid: id(4) });
      await vi.waitFor(() => expect(standing(4)).toBe("answered"), { timeout: 5_000 });
      expect([ages, kernel.chatTaint(a)]).toEqual([[[900]], [{ kind: "speech" }]]);
    });

    it("as it was, in a chat that is gone or by an id that had other words, shows the next chat first and gives back no empty words", async () => {
      const { device, name, kernel, a, b, elsewhere } = await begun();
      const told = () => device.calls.filter((c) => c.method === "chat.status" && c.params["error"] !== undefined).map((c) => c.params);
      device.event("chat.rewind", { ...name(1), chat: b, mid: id(2) });
      await vi.waitFor(() => expect(told()).toHaveLength(1));
      kernel.conversations.remove(a);
      const from = device.calls.length;
      device.event("chat.rewind", { ...name(1), mid: id(4) });
      device.event("chat.rewind", { ...name(1), chat: elsewhere, mid: id(5) });
      await vi.waitFor(() => expect(told()).toHaveLength(3));
      expect(told().map((p) => [p["mid"], p["gone"], "said" in p, "back" in p]).sort()).toEqual([[id(2), undefined, false, false], [id(4), true, false, false], [id(5), true, false, false]]);
      const after = device.calls.slice(from).map((c) => c.method);
      expect(after.indexOf("chat.show")).toBeGreaterThanOrEqual(0);
      expect(after.indexOf("chat.show")).toBeLessThan(after.indexOf("chat.status"));
    });

    it("one taken back before KOS has it queued never runs, and one with files goes on", async () => {
      const { device, panel, said, standing, kernel, a } = await begun();
      const answers = () => device.calls.filter((c) => c.method === "chat.unqueued").map((c) => c.params);
      // The line turned them round: it is taken back before it comes.
      device.event("chat.unqueue", { chat: a, mid: id(3) });
      device.event("chat.send", { chat: a, text: "and thyme", mid: id(3) });
      // Had, and not begun.
      device.event("chat.send", { chat: a, text: "and sage", mid: id(4) });
      device.event("chat.unqueue", { chat: a, mid: id(4) });
      await vi.waitFor(() => expect(answers()).toHaveLength(2));
      expect(answers()).toEqual([3, 4].map((n) => ({ chat: a, mid: id(n), taken: true })));
      await vi.waitFor(() => expect(kernel.laneDepth(a)).toBe(0));
      expect([standing(3), standing(4)]).toEqual(["dropped", "dropped"]);
      device.event("chat.send", { chat: a, text: "and chives", mid: id(5) });
      await vi.waitFor(() => expect(standing(5)).toBe("answered"), { timeout: 5_000 });
      expect(said(a)).toEqual(["plant basil", "and mint", "and chives"]);
      expect(kernel.takeBack(a, `${surface.on}:${device.id}:${id(6)}`, true)).toEqual({ taken: false, standing: "waiting" });
      expect(standing(6)).toBeUndefined();
      // Nothing is kept of a message once it is over.
      await vi.waitFor(() => expect((panel as unknown as { inHand: Map<string, unknown> }).inHand.size).toBe(0));
    });

    it("one that waits is taken back once, and one KOS took in is not", async () => {
      const { device, said, standing, kernel, hold, a } = await begun();
      const answers = () => device.calls.filter((c) => c.method === "chat.unqueued").map((c) => c.params);
      let go = (): void => undefined;
      hold.set("and thyme", new Promise((r) => (go = r)));
      device.event("chat.send", { chat: a, text: "and thyme", mid: id(3) });
      await vi.waitFor(() => expect(standing(3)).toBe("running"), { timeout: 5_000 });
      device.event("chat.send", { chat: a, text: "and sage", mid: id(4) });
      await vi.waitFor(() => expect(kernel.pending.forConversation(a)).toHaveLength(1), { timeout: 5_000 });
      for (const n of [4, 4, 3]) device.event("chat.unqueue", { chat: a, mid: id(n) });
      await vi.waitFor(() => expect(answers()).toHaveLength(3));
      expect(answers()).toEqual([
        { chat: a, mid: id(4), taken: true, text: "and sage" },
        { chat: a, mid: id(4), taken: true },
        { chat: a, mid: id(3), taken: false, standing: "running" },
      ]);
      go();
      await vi.waitFor(() => expect(standing(3)).toBe("answered"), { timeout: 5_000 });
      await vi.waitFor(() => expect(kernel.laneDepth(a)).toBe(0));
      expect([said(a), standing(4)]).toEqual([["plant basil", "and mint", "and thyme"], "dropped"]);
      expect(device.calls.some((c) => c.params["story"] === "-# dropped")).toBe(false);
    });
  });
}
