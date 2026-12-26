import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Kernel, openDatabase, SecretsRegistry, type Inference, type ModelResponse } from "@kos/harness";
import { afterEach, describe, expect, it } from "vitest";

import { OwnerChrome } from "./chrome.js";
import { FakeDevice } from "./device.fixture.js";
import type { DomNode } from "./dom.fixture.js";
import { DeviceHub } from "./hub.js";
import { rawPublicKey } from "./keys.js";
import { DeviceStore } from "./store.js";
import { computerModule } from "./tools.js";

/**
 * A step held by what it acts on, through the real guard, on a Mac whose
 * owner granted the session: it raises a card every time and runs once on
 * that card's yes, whether or not the owner once said "Always" to
 * computer.act. A saved rule covers a session's ordinary steps and nothing
 * held: with one, a held step is neither run unasked nor refused with no
 * card to answer.
 */

const CHAT = "chat:held";
const say = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" });

/** A compose window with Send holding the keyboard, and a payment form's submit beside it. */
const page = (): DomNode[] => [
  { key: 1, tag: "input", type: "text", name: "To", value: "ada@example.com", box: { x: 20, y: 40, width: 400, height: 24 } },
  { key: 2, tag: "button", name: "Attach", box: { x: 20, y: 300, width: 80, height: 28 } },
  { key: 3, tag: "button", name: "Send", focused: true, box: { x: 340, y: 300, width: 80, height: 28 } },
  { key: 4, tag: "button", name: "Delete Draft", box: { x: 240, y: 300, width: 90, height: 28 } },
  { key: 5, tag: "input", type: "text", name: "Card number", box: { x: 20, y: 380, width: 200, height: 24 } },
  { key: 6, tag: "button", name: "Continue", submits: true, box: { x: 240, y: 380, width: 90, height: 28 } },
];

interface Rig {
  kernel: Kernel;
  mac: FakeDevice;
  /** One of the owner's turns in which the model makes these calls, one after another. */
  turn(...inputs: Record<string, unknown>[]): ReturnType<Kernel["handleMessage"]>;
  /** How many times the device was told to do what a step does. */
  done(method: string): number;
  close(): void;
}

const rigs: Rig[] = [];
afterEach(() => {
  for (const r of rigs.splice(0)) r.close();
});

async function rig(rule: boolean): Promise<Rig> {
  const root = mkdtempSync(join(tmpdir(), "kos-held-rule-"));
  const hostKey = generateKeyPairSync("ed25519").privateKey;
  const hub = new DeviceHub({ store: new DeviceStore(openDatabase(":memory:")), hostKey: { privateKey: hostKey, publicKey: rawPublicKey(hostKey) }, halted: () => false, callTimeoutMs: 2_000, log: () => undefined });
  const mac = new FakeDevice();
  mac.show(page());
  // The owner granted the screen on the Mac: ordinary steps are not asked one by one.
  mac.grants = 1;
  mac.answers.set("session.begin", () => ({ ok: true, result: { granted: true, until: Date.now() + 15 * 60_000, space: { width: 1232, height: 800 }, auto: { screen: true } } }));
  mac.id = hub.pair({ code: hub.issueCode().code, name: "Studio MacBook", platform: "macos", publicKey: mac.publicKey }).device;
  hub.accept(mac.socket);
  mac.hello();
  const queue: Record<string, unknown>[] = [];
  let n = 0;
  const inference: Inference = {
    async generate(_task, request) {
      if (!request.tools?.length) return say("ok");
      const next = queue.shift();
      if (!next) return say("Done.");
      n += 1;
      return { content: [{ type: "tool_use", id: `t${n}`, name: String(next.tool ?? "computer.act"), input: next.input as Record<string, unknown> }], stopReason: "tool_use", usage: { inputTokens: 0, outputTokens: 0 }, model: "stub" };
    },
  };
  const booted: { kernel?: Kernel } = {};
  const module = computerModule({ hub, chrome: new OwnerChrome(hub), caller: () => booted.kernel?.callerConversationId, titleOf: (id) => id, settleMs: 0, sleep: async () => undefined });
  const kernel = await Kernel.boot({ rootDir: join(root, "ws"), secrets: new SecretsRegistry(), inference, extraModules: [module], profileOverrides: { name: "Kenny", timezone: "UTC" } });
  booted.kernel = kernel;
  kernel.conversations.create({ id: CHAT, userId: kernel.profile.ownerId, title: "Held" });
  if (rule) kernel.permissions.add({ tool: "computer.act", scope: null, project: null });
  const made: Rig = {
    kernel,
    mac,
    turn: (...inputs) => {
      queue.push(...inputs.map((input) => ({ input })));
      return kernel.handleMessage("go on", { sessionId: CHAT, owner: true });
    },
    done: (method) => mac.calls.filter((c) => c.method === method && (method !== "app.open" || c.params.start === true)).length,
    close: () => {
      kernel.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
  rigs.push(made);
  // The session, and the screen read once.
  queue.push({ tool: "computer.start", input: { task: "write to Ada" } });
  await kernel.handleMessage("use my Mac", { sessionId: CHAT, owner: true });
  expect(hub.sessionOf(CHAT)?.auto).toEqual({ screen: true });
  return made;
}

/** The held steps: what the model calls, and the device call that shows it was done. */
const HELD: { name: string; input: Record<string, unknown>; method: string; why: RegExp }[] = [
  { name: "Return on a form with payment fields", input: { action: "key", text: "Return" }, method: "keys.press", why: /Return on a form with payment fields/ },
  { name: "Space where a Send button has the keyboard", input: { action: "key", text: "space" }, method: "keys.press", why: /Send/ },
  { name: "Command-Delete outside a text field", input: { action: "key", text: "cmd+Delete" }, method: "keys.press", why: /Command-Delete/ },
  { name: "a payment form's submit, by ref", input: { action: "left_click", ref: "@e6" }, method: "element.act", why: /payment fields/ },
  { name: "a press of Send, by ref", input: { action: "left_click", ref: "@e3" }, method: "element.act", why: /Send/ },
  { name: "a press of Delete Draft, by ref", input: { action: "left_click", ref: "@e4" }, method: "element.act", why: /Delete Draft/ },
  // A pick and a focus by ref are judged on the ref's own control, as a press of it is.
  { name: "a pick on Send, by ref", input: { action: "pick", ref: "@e3", text: "Now" }, method: "element.act", why: /Send/ },
  { name: "a focus on Delete Draft, by ref", input: { action: "focus", ref: "@e4" }, method: "element.act", why: /Delete Draft/ },
  // Written as a line, which is shaped to the same step before anything judges it.
  { name: "a press of Send, written as a ref line", input: { actions: ["click @e3"] }, method: "element.act", why: /Send/ },
  { name: "a press of Send as the last line of a run", input: { actions: ["read", "click @e3"] }, method: "element.act", why: /Send/ },
];

for (const rule of [false, true]) {
  describe(`a held step on a granted Mac, ${rule ? "with a standing Always for computer.act" : "with no saved rule"}`, () => {
    for (const held of HELD) {
      it(`asks for ${held.name}, runs it once on the yes, and asks again the next time`, async () => {
        const r = await rig(rule);
        const first = await r.turn(held.input);
        // A card, and nothing done: neither run unasked nor refused with nothing to answer.
        expect(first.suspended).toBe(true);
        const asks = r.kernel.approvals.pending();
        expect(asks).toHaveLength(1);
        expect(asks[0]).toMatchObject({ tool: "computer.act", conversationId: CHAT });
        expect(asks[0]!.reason ?? "").toMatch(held.why);
        expect(r.done(held.method)).toBe(0);
        await r.kernel.approve(asks[0]!.id, undefined, { surface: "dashboard", remember: true });
        await first.ended;
        expect(r.done(held.method)).toBe(1);
        // A yes, even one asked to be remembered, is for that step that once.
        const again = await r.turn({ ...held.input, intent: "once more" });
        expect(again.suspended).toBe(true);
        expect(r.kernel.approvals.pending()).toHaveLength(1);
        expect(r.done(held.method)).toBe(1);
        await r.kernel.deny(r.kernel.approvals.pending()[0]!.id, undefined, { surface: "dashboard" });
        await again.ended;
        expect(r.done(held.method)).toBe(1);
      });
    }

    it("asks before starting an app that is not running, and starts it once on the yes", async () => {
      const r = await rig(rule);
      // The first try finds it is not running and starts nothing; the next is the owner's to approve.
      expect((await r.turn({ action: "open", text: "TextEdit" })).suspended).toBeFalsy();
      expect(r.mac.running.has("TextEdit")).toBe(false);
      const second = await r.turn({ action: "open", text: "TextEdit", then: "none" });
      expect(second.suspended).toBe(true);
      const asks = r.kernel.approvals.pending();
      expect(asks).toHaveLength(1);
      expect(asks[0]!.reason ?? "").toMatch(/starts an app that is not running/);
      expect(r.done("app.open")).toBe(0);
      await r.kernel.approve(asks[0]!.id, undefined, { surface: "dashboard" });
      await second.ended;
      expect(r.done("app.open")).toBe(1);
      expect(r.mac.running.has("TextEdit")).toBe(true);
    });

    it("runs an ordinary step with no card, as the grant on the Mac allows", async () => {
      const r = await rig(rule);
      const turn = await r.turn({ action: "left_click", ref: "@e2", then: "none" });
      expect(turn.suspended).toBeFalsy();
      expect(r.kernel.approvals.pending()).toHaveLength(0);
      expect(r.mac.acted.map((a) => a.node.name)).toEqual(["Attach"]);
    });
  });
}

describe("a held step the owner is asked about again", () => {
  const RETURN = { action: "key", text: "Return" };
  const pressed = (r: Rig): number => r.done("keys.press");
  /** Until the chat has an ask open, and that ask. */
  const asked = async (r: Rig): Promise<{ id: number }> => {
    for (let i = 0; i < 200 && !r.kernel.approvals.pending().length; i += 1) await new Promise((done) => setTimeout(done, 10));
    expect(r.kernel.approvals.pending()).toHaveLength(1);
    return r.kernel.approvals.pending()[0]!;
  };

  it("runs once on the yes to the same call made again after a no: one approval, and nothing said about a moved screen", async () => {
    const r = await rig(false);
    // One turn: the Return, refused; a look; the very same Return, approved.
    const turn = await r.turn(RETURN, { action: "screenshot" }, RETURN);
    await r.kernel.deny((await asked(r)).id, undefined, { surface: "dashboard" });
    expect(pressed(r)).toBe(0);
    await r.kernel.approve((await asked(r)).id, undefined, { surface: "dashboard" });
    await turn.ended;
    expect(pressed(r)).toBe(1);
    expect(r.kernel.approvals.pending()).toHaveLength(0);
    const said = JSON.stringify(r.kernel.sessions.get(CHAT));
    expect(said).not.toContain("the screen has moved since the owner approved");
    expect(said).not.toContain("with these exact arguments");
  });

  it("runs once on the yes to the same call made again after the first ask lapsed", async () => {
    const r = await rig(false);
    const turn = await r.turn(RETURN, { action: "screenshot" }, RETURN);
    r.kernel.approvals.lapse((await asked(r)).id, "stopped");
    // The lapse is settled as the kernel settles one: the turn waiting on it goes on.
    await new Promise((done) => setTimeout(done, 50));
    expect(pressed(r)).toBe(0);
    const again = r.kernel.approvals.pending()[0] ?? (await asked(r));
    await r.kernel.approve(again.id, undefined, { surface: "dashboard" });
    await turn.ended;
    expect(pressed(r)).toBe(1);
  });

  it("runs once on the yes to the same call made again after the first yes was answered with a look", async () => {
    const r = await rig(false);
    const turn = await r.turn(RETURN, RETURN);
    const first = await asked(r);
    // The owner scrolled while the card was up: the approved call shows the screen and does nothing else.
    r.mac.event("session.scrolled", { session: r.mac.calls.find((c) => c.method === "session.begin")!.params.session as string });
    await r.kernel.approve(first.id, undefined, { surface: "dashboard" });
    for (let i = 0; i < 200 && r.kernel.approvals.pending().every((a) => a.id === first.id); i += 1) await new Promise((done) => setTimeout(done, 10));
    expect(pressed(r)).toBe(0);
    await r.kernel.approve((await asked(r)).id, undefined, { surface: "dashboard" });
    await turn.ended;
    expect(pressed(r)).toBe(1);
    expect(JSON.stringify(r.kernel.sessions.get(CHAT))).not.toContain("the screen has moved since the owner approved");
  });

  it("may be asked a third time in one turn where the first two were refused: a call that never ran is not a repeat", async () => {
    const r = await rig(false);
    const turn = await r.turn(RETURN, RETURN, RETURN);
    await r.kernel.deny((await asked(r)).id, undefined, { surface: "dashboard" });
    await r.kernel.deny((await asked(r)).id, undefined, { surface: "dashboard" });
    await r.kernel.approve((await asked(r)).id, undefined, { surface: "dashboard" });
    await turn.ended;
    expect(pressed(r)).toBe(1);
  });
});
