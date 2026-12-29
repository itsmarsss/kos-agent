import { scrubDeep } from "@kos/harness";

import type { Build } from "./builds.js";
import type { HostKey } from "./keys.js";
import { hostHereProof, nonce, signText, verifyHere, verifyText } from "./keys.js";
import {
  CLOSE,
  PROTOCOL_VERSION,
  deviceProof,
  hostProof,
  readFrame,
  type AppInfo,
  type DeviceEvent,
  type DeviceState,
  type Hello,
  type HeldSession,
  type Method,
  type Reply,
} from "./protocol.js";
import type { Device } from "./store.js";
import type { VoiceMethod } from "./voice.js";

/**
 * One device's connection: the handshake, then calls and their replies.
 *
 * Nothing a device says is acted on until it has signed KOS's nonce with
 * the key it paired with, and KOS has signed its nonce in turn. A frame this
 * side cannot read closes the connection: a device that speaks nonsense is
 * not half-trusted.
 */

/** The little of a WebSocket a link needs, so a test can stand in for one. */
export interface Socket {
  send(text: string): void;
  close(code: number, reason: string): void;
  onMessage(handler: (text: string) => void): void;
  /** Told once the socket closes, with the close code and reason when the socket has them. */
  onClose(handler: (code?: number, reason?: string) => void): void;
}

/** A device's answer that was a refusal, with the protocol's code for why. */
export class DeviceError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "DeviceError";
  }
}

/** A device's refusal as KOS takes it. One from before a pause had its own code (Dec 2026) says it as the owner's `denied`, told by its words. */
function refusal(code: string, message: string): DeviceError {
  return new DeviceError(code === "denied" && /^KOS is paused (in this Chrome|on this Mac)\./.test(message) ? "paused_here" : code, message);
}

export interface LinkDeps {
  hostKey: HostKey;
  /** The paired device with this id, or undefined for one KOS does not know. */
  lookup(id: string): Device | undefined;
  /** Whether a proved device may use this line; one turned away is refused as `not a phone`. Every device when absent. */
  admit?(device: Device): boolean;
  /** The device dialled loopback, not through a proxy: it may run on the computer KOS runs on. */
  local?: boolean;
  /** The secret a KOS for Mac on this computer proves it is here with; without it, no Mac is taken as here. */
  localKey?: Buffer;
  /** Secret values out of what KOS sends, but for the calls that carry one on purpose. */
  scrub?: (text: string) => string;
  /** In: both keys proved. */
  onReady(link: DeviceLink): void;
  onState(link: DeviceLink): void;
  onEvent(link: DeviceLink, event: DeviceEvent): void;
  /** The owner unpaired it on the device: only ever its own pairing, on a line it proved. */
  onUnpair(link: DeviceLink): void;
  onClose(link: DeviceLink): void;
  /** A hello turned away, with which check it failed; the line is closed with that check named. */
  onRefused?(refusal: Refusal): void;
  helloTimeoutMs?: number;
}

/** Which check a hello failed. */
export type RefusedCheck = "protocol version" | "unknown device" | "bad signature" | "not a phone";

/** A hello turned away: the id and app it claimed, unproved, and the check it failed. Never its key or signature. */
export interface Refusal {
  device: string;
  app: AppInfo;
  check: RefusedCheck;
}

/** The close reason for each check: the check first, then what it means for the device's owner. */
export const REFUSED_REASON: Record<RefusedCheck, string> = {
  "protocol version": `protocol version: KOS speaks protocol ${PROTOCOL_VERSION}; update this app`,
  "unknown device": "unknown device: KOS has no device by this id; pair again",
  "bad signature": "bad signature: not signed by the key this device paired with; pair again",
  "not a phone": "not a phone: only phones connect over Wi-Fi",
};

const HELLO_TIMEOUT_MS = 10_000;

/**
 * The device methods that carry a secret's value by design (docs/secrets.md,
 * Protocol), or the patterns a picture is masked by: sent as built.
 */
const SECRET_METHODS: ReadonlySet<string> = new Set(["secret.fill", "secret.picture", "keys.secret"]);

interface Pending {
  resolve(result: Record<string, unknown>): void;
  reject(err: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

export class DeviceLink {
  private readonly challenge = nonce();
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private helloTimer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  device: Device | undefined;
  app: AppInfo | undefined;
  /** The build it said it runs, when it said one, and how Chrome says it was installed. */
  build: Build | undefined;
  install: string | undefined;
  /** The version of the element index it said it speaks; 0 for a device that only sends pictures. */
  index = 0;
  /** The version of standing grants it said it keeps; 0 for a device that asks every session. */
  grants = 0;
  /** The version of `screen.watch` it said it streams by; 0 for a device that is only looked at. */
  watch = 0;
  /** The version of a story in pieces it said it takes; 0 for a device told the whole each time. */
  story = 0;
  /** The version of an ask's blocks the device draws; 0 for one that draws none. */
  blocks = 0;
  /** The version of the mark it puts on a key's yes; 0 for an app that never says. */
  keyed = 0;
  /** Whether it says where every yes was given; 0 for an app that never says. */
  places = 0;
  private here = false;
  state: DeviceState | undefined;
  /** The session the device said in its hello it holds, or lost while away and why. */
  held: HeldSession | undefined;
  /** Why the line closed, for the host's log: which side closed it, and the code and reason given. */
  closedWith: string | undefined;

  constructor(
    private readonly socket: Socket,
    private readonly deps: LinkDeps,
  ) {
    socket.onMessage((text) => this.receive(text));
    socket.onClose((code, reason) => {
      if (!this.closed) this.closedWith = `closed by the device${closeWords(code, reason)}`;
      this.gone();
    });
    socket.send(JSON.stringify({ t: "challenge", protocol: PROTOCOL_VERSION, nonce: this.challenge }));
    this.helloTimer = setTimeout(() => this.close(CLOSE.malformed, "no hello"), deps.helloTimeoutMs ?? HELLO_TIMEOUT_MS);
  }

  /** On the computer KOS runs on, which is where KOS can rebuild it: on loopback with no proxy between, and a Mac proved so. */
  get local(): boolean {
    return this.here;
  }

  /** On loopback with no proxy between, proved or not. */
  get loopback(): boolean {
    return this.deps.local === true;
  }

  get ready(): boolean {
    return this.device !== undefined && !this.closed;
  }

  /** Tell the device something that needs no answer, once it is in. */
  tell(frame: { t: string } & Record<string, unknown>): void {
    if (this.ready) this.socket.send(JSON.stringify(this.clean(frame)));
  }

  /** A frame with no secret's value in it: whatever a chat shows or a call carries passes the scrubber first. */
  private clean<T>(value: T): T {
    return this.deps.scrub ? scrubDeep(value, this.deps.scrub) : value;
  }

  /** Ask the device to do something; its result, or a DeviceError with its reason. */
  call(method: Method | VoiceMethod, params: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
    if (!this.ready) return Promise.reject(new DeviceError("offline", "the device is offline"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new DeviceError("timeout", `the device did not answer ${method} in time`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      // A secret's fill is built by the resolver to carry its value; every other call is scrubbed.
      const sent = SECRET_METHODS.has(method) ? params : this.clean(params);
      this.socket.send(JSON.stringify({ t: "call", id, method, params: sent }));
    });
  }

  close(code: number, reason: string): void {
    if (this.closed) return;
    this.closedWith = `closed by KOS${closeWords(code, reason)}`;
    this.socket.close(code, reason);
    this.gone();
  }

  private receive(text: string): void {
    if (this.closed) return;
    const frame = readFrame(text);
    if (!frame) return this.close(CLOSE.malformed, "unreadable frame");
    if (!this.device) {
      if (frame.t !== "hello") return this.close(CLOSE.malformed, "hello first");
      const device = this.admit(frame);
      if (typeof device === "string") {
        this.deps.onRefused?.({ device: frame.device, app: frame.app, check: device });
        return this.close(device === "protocol version" ? CLOSE.version : CLOSE.unauthorized, REFUSED_REASON[device]);
      }
      clearTimeout(this.helloTimer);
      this.device = device;
      this.app = frame.app;
      this.build = frame.build;
      this.install = frame.install;
      this.index = frame.index ?? 0;
      this.grants = frame.grants ?? 0;
      this.watch = frame.watch ?? 0;
      this.story = frame.story ?? 0;
      this.blocks = frame.blocks ?? 0;
      this.keyed = frame.keyed ?? 0;
      this.places = frame.places ?? 0;
      this.held = frame.session;
      // A Mac is reinstalled from here, so its word alone is not enough: it proves it can read this computer's secret.
      const mac = device.platform === "macos";
      this.here = this.deps.local === true && (!mac || (this.deps.localKey !== undefined && verifyHere(this.deps.localKey, this.challenge, device.id, frame.here)));
      this.state = { consent: frame.consent, permissions: frame.permissions, displays: frame.displays };
      const signature = signText(this.deps.hostKey.privateKey, hostProof(frame.nonce, device.id));
      // A Mac proved here is told KOS is here too, with the same secret: it opens the vault only for this KOS.
      const here = mac && this.here && this.deps.localKey ? { here: hostHereProof(this.deps.localKey, frame.nonce, device.id) } : {};
      this.socket.send(JSON.stringify({ t: "welcome", name: device.name, signature, chat: true, places: 1, ...here }));
      this.deps.onReady(this);
      return;
    }
    switch (frame.t) {
      case "hello":
        return this.close(CLOSE.malformed, "hello twice");
      case "reply":
        return this.settle(frame);
      case "state":
        this.state = {
          consent: frame.consent ?? this.state!.consent,
          permissions: frame.permissions ?? this.state!.permissions,
          displays: frame.displays ?? this.state!.displays,
        };
        return this.deps.onState(this);
      case "event":
        return this.deps.onEvent(this, frame);
      case "ping":
        this.socket.send(JSON.stringify({ t: "pong" }));
        return;
      case "unpair":
        return this.deps.onUnpair(this);
    }
  }

  /** The paired device a hello proves it is, or the first check it fails. */
  private admit(hello: Hello): Device | RefusedCheck {
    if (hello.protocol !== PROTOCOL_VERSION) return "protocol version";
    const device = this.deps.lookup(hello.device);
    if (!device) return "unknown device";
    if (!verifyText(device.publicKey, deviceProof(this.challenge, hello.device), hello.signature)) return "bad signature";
    // Asked only of a device that proved itself, so an unknown one learns nothing of what this line takes.
    return this.deps.admit && !this.deps.admit(device) ? "not a phone" : device;
  }

  private settle(reply: Reply): void {
    const pending = this.pending.get(reply.id);
    if (!pending) return;
    this.pending.delete(reply.id);
    clearTimeout(pending.timer);
    if (reply.ok) pending.resolve(reply.result ?? {});
    else pending.reject(refusal(reply.error?.code ?? "internal", reply.error?.message || "the device refused"));
  }

  private gone(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.helloTimer);
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new DeviceError("offline", "the device went offline"));
    }
    this.pending.clear();
    this.deps.onClose(this);
  }
}

/** A close code and reason as a log line says them: " (1001 going away)", or nothing when there are none. */
function closeWords(code: number | undefined, reason: string | undefined): string {
  const words = [code === undefined ? "" : String(code), (reason ?? "").replace(/[^\x20-\x7e]/g, "?").slice(0, 80)].filter(Boolean).join(" ");
  return words ? ` (${words})` : "";
}
