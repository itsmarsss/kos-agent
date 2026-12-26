import { generateKeyPairSync, type KeyObject } from "node:crypto";

import { digestOf } from "@kos/shared";

import { nonce, rawPublicKey, signText, verifyText } from "./keys.js";
import type { Socket } from "./link.js";
import { DomScreen, controlAt, sameControl, standing, stillIs, type DomNode } from "./dom.fixture.js";
import { INDEX_VERSION, PROTOCOL_VERSION, deviceProof, hostProof, type DeviceState } from "./protocol.js";
import type { WatchParams } from "./screenwatch.js";
import { WatchSource, type Seen } from "./watch.fixture.js";

/**
 * A device for tests: a real key, the real handshake, and a script of
 * answers. It stands where KOS for Mac would, at the other end of a socket
 * pair, so the hub under test is exercised exactly as a device drives it.
 *
 * Given a page (`show`), it indexes its screen as KOS for Mac does: a look
 * answers with the page's elements by ref, an action by ref lands on the
 * page's own node, and a ref that no longer holds is refused as stale.
 */

type Answer = (params: Record<string, unknown>) => { ok: true; result: Record<string, unknown> } | { ok: false; code: string; message: string };

export class FakeDevice {
  readonly publicKey: string;
  readonly nonce = nonce();
  readonly calls: { method: string; params: Record<string, unknown> }[] = [];
  /** Each face KOS sent, oldest first. */
  readonly faces: Record<string, unknown>[] = [];
  /** Each theme mode KOS sent, oldest first. */
  readonly themes: string[] = [];
  /** Each theme frame KOS sent, whole, oldest first. */
  readonly themeFrames: Record<string, unknown>[] = [];
  /** Each update frame KOS sent, whole, oldest first. */
  readonly updates: Record<string, unknown>[] = [];
  /** Each session.status KOS sent, oldest first: what the session is at, kept apart from what it asks the device to do. */
  readonly statuses: Record<string, unknown>[] = [];
  readonly answers = new Map<string, Answer>();
  /** Calls with no scripted answer, by method, newest last: answered later with `answer`. */
  private readonly unanswered = new Map<string, unknown[]>();
  welcome: { name: string; signature: string; here?: string } | undefined;
  closed: { code: number; reason: string } | undefined;
  state: DeviceState = { consent: "device", permissions: { screen: true, input: true }, displays: [{ id: 1, width: 1512, height: 982, scale: 2, main: true }] };

  /** The page this device's screen shows, once it has one: its looks then come with an index of it. */
  page: DomNode[] | undefined;
  /** The newest index this device knows: a later build's may be ahead of KOS's. */
  indexVersion: number = INDEX_VERSION;
  /** The version of standing grants this device says it keeps; 0 for one that asks every session. */
  grants = 0;
  /** The owner has Whole screen on here: what a session of theirs is given, as KOS for Mac answers it, and its apps refused. */
  whole = false;
  /** With `whole`: they set payments to ask still. */
  paymentsAsk = false;
  /** Apps refused in Whole screen, by name. */
  refused: string[] = ["Terminal", "KOS for Mac"];
  /** The version of `screen.watch` this device says it streams by; 0 for one that is only looked at, as KOS for Mac is today. */
  watchVersion = 0;
  /** The version of a story in pieces this device says it takes; 0 for one told the whole each time. */
  storyVersion = 0;
  /** The app in front is on the owner's hidden list: nothing of it is indexed or pictured. */
  hiddenApp = false;
  /** Its stream of the screen, while KOS watches: `tick` is the device looking at its own screen. */
  readonly watching = new WatchSource((data) => this.event("screen.changed", data));
  /** Each acknowledgement KOS sent for the stream, oldest first. */
  readonly acks: number[] = [];
  /** The apps on this device, by name. */
  apps: string[] = ["TextEdit", "Preview"];
  /** Those of them that are running. */
  running = new Set<string>(["Preview"]);
  /** An app that takes a press and does not answer in time: `element.act` says so. */
  slow = false;
  /** Each action by ref that landed, oldest first: what was done, and to which node of the page. */
  readonly acted: { do: string; node: DomNode; text?: string }[] = [];
  private readonly screen = new DomScreen();
  private static readonly SPACE = { width: 1232, height: 800 };

  private toHost: ((text: string) => void) | undefined;
  private hostClosed: (() => void) | undefined;
  private challenge: string | undefined;

  constructor(
    public id = "dev_test",
    readonly key: KeyObject = generateKeyPairSync("ed25519").privateKey,
  ) {
    this.publicKey = rawPublicKey(key);
    // A session asked for an app is that app's window, open or not (it is brought up); a name nothing answers to
    // shares nothing. Asked for no app, it is the screen. As KOS for Mac scopes one (DeviceCore, AskedScope).
    this.answers.set("session.begin", (params) => {
      if (this.whole && params.turn !== "owner") return { ok: false, code: "refused", message: "Whole screen is on for the owner's own turns." };
      const granted = { granted: true, until: Date.now() + 15 * 60_000, space: { width: 1232, height: 800 }, ...(this.whole ? { auto: { screen: true, whole: true, paymentsAsk: this.paymentsAsk } } : {}) };
      const asked = (params.target as { app?: unknown } | undefined)?.app;
      if (typeof asked !== "string" || !asked.trim()) return { ok: true, result: granted };
      const app = this.apps.find((a) => a.toLowerCase() === asked.trim().toLowerCase());
      if (!app) return { ok: false, code: "bad_request", message: "No app on this Mac answers to that name." };
      this.running.add(app);
      return { ok: true, result: { ...granted, target: { kind: "window", app, title: "Untitled" } } };
    });
    this.answers.set("screen.capture", (params) => {
      const picture = { image: "SU1H", mediaType: "image/jpeg", width: 1232, height: 800, cursor: { x: 10, y: 20 }, app: { name: "Finder", bundle: "com.apple.finder" } };
      // The index is answered in the version asked for; one this device does not know gets the picture alone.
      if (!this.page || typeof params.index !== "number" || params.index < 1 || params.index > this.indexVersion || params.region !== undefined) return { ok: true, result: picture };
      const index = this.screen.index(this.page, FakeDevice.SPACE);
      const { image, ...words } = picture;
      const sent = params.picture === "always" || (params.picture !== "never" && index.thin === true);
      // The fingerprint stands for the pixels: the same page reads the same.
      return { ok: true, result: { ...(sent ? { image } : {}), ...words, index, ...(params.picture === "never" ? {} : { digest: digestOf(JSON.stringify(this.page)) }) } };
    });
    for (const m of ["element.act", "pointer.click", "pointer.scroll"]) this.answers.set(m, (params) => this.byRef(m, params));
    this.answers.set("pointer.move", () => ({ ok: true, result: { cursor: { x: 1, y: 2 } } }));
    this.answers.set("session.end", () => {
      this.watching.unwatch();
      return { ok: true, result: { cursor: { x: 1, y: 2 } } };
    });
    // A drag KOS judged is made only while both its ends still hold what was judged, as a click is.
    this.answers.set("pointer.drag", (params) => {
      const expect = params.expect as { from?: unknown; to?: unknown } | undefined;
      const at = (p: unknown): ReturnType<typeof controlAt> => controlAt(this.page ?? [], p as { x: number; y: number });
      const holds = !expect || ((expect.from === undefined || sameControl(at(params.from), expect.from)) && (expect.to === undefined || sameControl(at(params.to), expect.to)));
      return holds ? { ok: true, result: { cursor: { x: 1, y: 2 } } } : { ok: false, code: "stale", message: "What is at that point is not what it was when you looked." };
    });
    // Keys KOS judged by what had the keyboard are pressed only while that still holds, as on the Mac.
    for (const m of ["keys.type", "keys.press"]) {
      this.answers.set(m, (params) => {
        const expect = params.expect as { focused?: unknown; default?: unknown } | undefined;
        const now = standing(this.page ?? []);
        if (expect && !(sameControl(now.focused, expect.focused ?? { role: "none" }) && sameControl(now.default, expect.default ?? { role: "none" }))) {
          return { ok: false, code: "stale", message: "The keyboard is not where it was when you looked, or Return now presses something else." };
        }
        return { ok: true, result: { cursor: { x: 1, y: 2 } } };
      });
    }
    // An app by name, as KOS for Mac opens one: those in `apps`, and said as it went.
    this.answers.set("app.open", (params) => {
      if (this.whole && this.refused.some((a) => a.toLowerCase() === String(params.app).toLowerCase())) return { ok: false, code: "refused", message: `${String(params.app)} is refused while Whole screen is on.` };
      const app = this.apps.find((a) => a.toLowerCase() === String(params.app).toLowerCase());
      if (!app) return { ok: false, code: "bad_request", message: "No app on this Mac answers to that name." };
      // One that is not running is started only when KOS says the owner approved it, as on the Mac with no grant for it.
      if (!this.running.has(app) && params.start !== true && !this.whole) return { ok: true, result: { app, launched: false, front: false, running: false } };
      const launched = !this.running.has(app);
      this.running.add(app);
      return { ok: true, result: { app, launched, front: true } };
    });
    this.answers.set("element.at", (params) => {
      const element = controlAt(this.page ?? [], { x: Number(params.x), y: Number(params.y) });
      return { ok: true, result: element ? { element } : {} };
    });
  }

  /** Give the screen a page: from now this device says it indexes its screen (in its next hello) and answers looks with it. */
  show(page: DomNode[]): void {
    this.page = page;
  }

  /** The device looks at its own screen, as it does on a timer: a change goes to KOS if one is being watched for and may be sent now. */
  tick(): boolean {
    return this.watching.due() && this.watching.offer(this.seen());
  }

  /** The screen as a watch sends it: indexed by the rules of a look, pictured only where the watch's policy says. */
  private seen(): Seen {
    const policy = this.watching.on?.pictures;
    const picture = { image: "SU1H", mediaType: "image/jpeg", region: { x: 0, y: 0, ...FakeDevice.SPACE } };
    if (!this.page || !this.watching.on?.index) return { picture };
    const index = this.hiddenApp ? { elements: [], total: 0, thin: true, hidden: true } : this.screen.index(this.page, FakeDevice.SPACE);
    return { index, ...(policy === "changed" || (policy === "thin" && index.thin) ? { picture } : {}) };
  }

  /** An action that may name its target by ref: done on the page's node, or refused as the Mac refuses it. */
  private byRef(method: string, params: Record<string, unknown>): ReturnType<Answer> {
    const done = { ok: true as const, result: { cursor: { x: 1, y: 2 }, ...(this.slow && method === "element.act" ? { unconfirmed: true } : {}) } };
    if (typeof params.ref !== "string") {
      if (method === "element.act") return params.do === "pick" ? done : { ok: false, code: "bad_request", message: "element.act needs a ref" };
      // A click at a point KOS judged lands only while what it judged to be there still is.
      const there = controlAt(this.page ?? [], { x: Number(params.x), y: Number(params.y) });
      return method !== "pointer.click" || sameControl(there, params.expect) ? done : { ok: false, code: "stale", message: "What is at that point is not what it was when you looked." };
    }
    const node = this.screen.nodeOf(params.ref);
    if (!node || !this.page?.includes(node)) return { ok: false, code: "stale", message: `@${params.ref} is no longer on the screen.` };
    if (!stillIs(node, params.expect)) return { ok: false, code: "stale", message: `@${params.ref} is not what it was when you looked.` };
    const what = method === "element.act" ? String(params.do) : method;
    if ((what === "set" || what === "type") && node.type === "password") return { ok: false, code: "secure_input", message: "A password field. KOS does not type there." };
    // A pick presses open only what shows a list of choices, as on the Mac: aimed at anything else it presses nothing.
    if (what === "pick" && node.tag !== "select") return { ok: false, code: "bad_request", message: `@${params.ref} is a ${node.tag}, not a menu: nothing was pressed. Click it instead, if a click is what is meant.` };
    const before = node.value;
    if (what === "set" && typeof params.text === "string" && !node.ignoresSet) node.value = params.text;
    this.acted.push({ do: what, node, ...(typeof params.text === "string" ? { text: params.text } : {}) });
    if (method !== "element.act" || this.slow) return done;
    // What every act says, as KOS for Mac observes it: the means, and what the element read as afterwards.
    const observed = { by: node.noPress && what !== "set" ? "pointer" : "accessibility", effect: node.value === before ? "same" : "changed", ...(what === "set" ? { holds: node.value === params.text } : {}) };
    return { ok: true, result: { ...done.result, ...observed } };
  }

  /** The hub's end of the pair. */
  readonly socket: Socket = {
    send: (text) => this.receive(text),
    close: (code, reason) => {
      this.closed = { code, reason };
    },
    onMessage: (handler) => {
      this.toHost = handler;
    },
    onClose: (handler) => {
      this.hostClosed = handler;
    },
  };

  /** The nonce KOS challenged this line with, once it has. */
  get challenged(): string | undefined {
    return this.challenge;
  }

  /** What this device would send, said to the hub. */
  send(message: Record<string, unknown>): void {
    this.toHost?.(JSON.stringify(message));
  }

  /** The handshake, signed with this device's key unless told to sign wrong. */
  hello(over: Record<string, unknown> = {}): void {
    if (!this.challenge) throw new Error("no challenge yet");
    this.send({
      t: "hello",
      protocol: PROTOCOL_VERSION,
      device: this.id,
      nonce: this.nonce,
      signature: signText(this.key, deviceProof(this.challenge, this.id)),
      app: { version: "0.1.0", platform: "macos", os: "26.4.1" },
      ...(this.page ? { index: this.indexVersion } : {}),
      ...(this.grants ? { grants: this.grants } : {}),
      ...(this.watchVersion ? { watch: this.watchVersion } : {}),
      ...(this.storyVersion ? { story: this.storyVersion } : {}),
      ...this.state,
      ...over,
    });
  }

  /** The device dropping off, as a socket close does. */
  drop(): void {
    this.hostClosed?.();
  }

  event(name: string, data: Record<string, unknown>): void {
    // The owner taking over stops the stream at once, and the session ending ends it, before KOS is told.
    if (name === "session.paused") this.watching.pause();
    if (name === "session.resumed") this.watching.resume();
    if (name === "session.ended") this.watching.unwatch();
    this.send({ t: "event", name, data });
  }

  /** Answer the oldest call of `method` that had no scripted answer, as the device would once the owner decides. */
  answer(method: string, result: Record<string, unknown>): void {
    const id = this.unanswered.get(method)?.shift();
    if (id === undefined) throw new Error(`no ${method} waiting for an answer`);
    this.send({ t: "reply", id, ok: true, result });
  }

  welcomeVerifies(hostKey: string): boolean {
    return !!this.welcome && verifyText(hostKey, hostProof(this.nonce, this.id), this.welcome.signature);
  }

  private receive(text: string): void {
    const msg = JSON.parse(text) as Record<string, unknown>;
    if (msg.t === "challenge") this.challenge = msg.nonce as string;
    else if (msg.t === "welcome") this.welcome = { name: msg.name as string, signature: msg.signature as string, ...(typeof msg.here === "string" ? { here: msg.here } : {}) };
    else if (msg.t === "face") this.faces.push(msg.face as Record<string, unknown>);
    else if (msg.t === "update") this.updates.push(msg);
    else if (msg.t === "theme") {
      this.themes.push(msg.mode as string);
      this.themeFrames.push(msg);
    }
    else if (msg.t === "ack") {
      this.acks.push(msg.seq as number);
      this.watching.ack(msg.watch as string, msg.seq as number);
    } else if (msg.t === "call" && (msg.method === "screen.watch" || msg.method === "screen.unwatch")) {
      const params = msg.params as Record<string, unknown>;
      this.calls.push({ method: msg.method, params });
      if (msg.method === "screen.watch") this.watching.watch(params as unknown as WatchParams & { session: string });
      else this.watching.unwatch(params.watch as string);
      this.send({ t: "reply", id: msg.id, ok: true, result: {} });
      // The whole screen follows the answer.
      this.tick();
    }
    else if (msg.t === "call" && msg.method === "session.status") {
      this.statuses.push(msg.params as Record<string, unknown>);
      this.send({ t: "reply", id: msg.id, ok: true, result: {} });
    } else if (msg.t === "call") {
      const method = msg.method as string;
      const params = msg.params as Record<string, unknown>;
      this.calls.push({ method, params });
      const answer = this.answers.get(method);
      if (!answer) this.unanswered.set(method, [...(this.unanswered.get(method) ?? []), msg.id]);
      // Answered on the next tick, as a network reply would be.
      queueMicrotask(() => {
        if (!answer) return;
        const a = answer(params);
        this.send(a.ok ? { t: "reply", id: msg.id, ok: true, result: a.result } : { t: "reply", id: msg.id, ok: false, error: { code: a.code, message: a.message } });
      });
    }
  }
}
