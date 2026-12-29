import type { DashboardTheme, FaceDrawing } from "@kos/shared";

import { socketUrl } from "./address.js";
import { nonce, sign, verify } from "./keys.js";
import { CallError, PROTOCOL, deviceProof, hostProof, readFrame } from "./protocol.js";
import type { EndReason } from "./session.js";
import type { Build, UpdateNotice } from "./update.js";
import { whoAnswers } from "./whoanswers.js";

/**
 * The extension's connection to KOS: dialled out, both keys proved, then
 * KOS's calls answered and the extension's events told. Kept up on its own:
 * a dropped connection is dialled again, later each time. A line KOS turned
 * away is said with KOS's own reason: "unpaired" when KOS does not take this
 * Chrome's pairing (an id it does not know, a key it did not pair), "version"
 * when it speaks another protocol, "replaced" when another copy of this
 * pairing took the line. "not-kos" is a host that could not prove it is the
 * KOS paired with, "not-there" an address where something answers that is not
 * KOS, and "error" a line this Chrome could not open on its side.
 */

export type LinkState = "connecting" | "online" | "offline" | "not-there" | "unpaired" | "not-kos" | "replaced" | "version" | "error";

/** Who allows a session: the owner here, or that KOS's approval queue. */
export type Consent = "device" | "kos";

export interface Hello {
  app: { version: string; platform: "chrome"; os: string };
  consent: Consent;
  permissions: Record<string, boolean>;
  displays: never[];
  /** The version of a running turn's story in pieces the panel takes (`keep` and `more` of `chat.status`). */
  story: 1;
  /** The version of an ask's `blocks` the panel draws. */
  blocks: 1;
  /** A yes given by a key says so (`keyed` of `chat.decide`). */
  keyed: 1;
  /** The build this extension is, from the stamp in its folder; none when it has no stamp. */
  build?: Build;
  /** How Chrome says it was installed: `development` (Load unpacked) is the one kind a reload brings new code to. */
  install?: string;
  /** The session this Chrome still holds for this KOS, or lost while away from it and why (held.ts), and whether the owner has it now. */
  session?: { id: string; ended?: EndReason; paused?: boolean };
}

/** How long something that is not KOS has to answer at the address before it is said: a proxy answers so too while its KOS restarts. */
const ELSEWHERE_AFTER_MS = 60_000;
/** And in how many tries, as the clock alone runs through this computer's sleep. */
const ELSEWHERE_TRIES = 6;
/** Something that is not KOS answering: since when, and in how many tries. */
export interface Strange {
  since: number;
  tries: number;
}

export interface LinkOptions {
  url: string;
  device: string;
  hostKey: string;
  keys: CryptoKeyPair;
  hello: () => Hello;
  onCall: (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>;
  onState: (state: LinkState, detail?: string) => void;
  /** Asked as the hello is about to go, after which KOS puts the device's other line out: no, and nothing is said. */
  mayGreet?: () => boolean;
  /** KOS's face, decided there, as it is now and whenever the owner changes it. */
  onFace: (face: FaceDrawing) => void;
  /** The dashboard's theme, as it is now and whenever the owner changes it. */
  onTheme: (theme: DashboardTheme) => void;
  /** KOS's word on this extension's build, after the welcome and whenever it changes. */
  onUpdate: (update: UpdateNotice) => void;
  /** Something that is not KOS answering there, as the last link to it knew: this worker sleeps before the wait is over. */
  strange?: Strange;
  /** That changed, or is over. */
  onStrange?: (strange: Strange | undefined) => void;
  /** The KOS paired with, on a line it had proved, says it removed this Chrome. */
  onRemoved?: () => void;
}

/** How often the extension says it is still there, which also keeps its worker awake. */
const PING_MS = 20_000;
/** A line KOS has said nothing on for this long is gone, though its socket says open: a laptop slept, or the Wi-Fi changed. */
const SILENT_MS = 2 * PING_MS + 5_000;
const RETRY_MAX_MS = 30_000;
/** How long the hello of a line given up on may still take to reach KOS. */
const LATE_HELLO_MS = 30_000;
/** KOS's close codes: a hello it cannot read, a bad device or signature, a newer connection of the same device, another protocol version. */
const MALFORMED = 4001;
const UNAUTHORIZED = 4003;
const REPLACED = 4009;
const VERSION = 4010;

/** KOS's reason for closing, as a sentence ("unknown device: ..." reads "Unknown device: ..."), or `otherwise` when it gave none. */
export function said(reason: string, otherwise: string): string {
  const text = reason.trim();
  if (!text) return otherwise;
  return `${text[0]!.toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;
}

export class Link {
  private ws: WebSocket | null = null;
  private ours = "";
  private welcomed = false;
  /** The KOS on the line says it shows its chats here. */
  chats = false;
  /** When the line last came up. */
  onlineSince = 0;
  /** Something that is not KOS answers at the address. */
  private strange: Strange | undefined;
  /** And has for long enough to be said: until the line opens or nobody answers, the tries between not. */
  private elsewhere = false;
  private stopped = false;
  /** The host at the address could not prove it is the KOS paired with: not dialled again but on the owner's word. */
  private impostor = false;
  /** This device has said its hello to the host there, on this link: KOS may have put it in place of the device's other line. */
  private greeted = false;
  /** Anything was heard on the socket dialled last. */
  private spoke = false;
  /** When KOS last said anything on the line: its pong to each ping, if nothing else. */
  private heard = 0;
  private retry = 0;
  /** Until when a line put out by another of this device's is dialled once more (`backOn`). */
  private onceMore = 0;
  private ping: ReturnType<typeof setInterval> | undefined;
  private redial: ReturnType<typeof setTimeout> | undefined;
  /** Frames are read in the order they came: a welcome still being verified holds the face and theme sent after it. Calls are only started in order. */
  private inbox: Promise<void> = Promise.resolve();

  constructor(private readonly options: LinkOptions) {
    this.strange = options.strange;
  }

  get online(): boolean {
    return this.welcomed;
  }

  /** Whether the host at the address failed to prove it is the KOS paired with: the minute's round leaves it be. */
  get distrusted(): boolean {
    return this.impostor;
  }

  /** Whether this link got as far as KOS, which may then have let another line of this device's go for it. */
  get reached(): boolean {
    return this.greeted && !this.impostor;
  }

  /** Dial afresh, in place of any line that is up. */
  afresh(): void {
    this.stop();
    this.start();
  }

  /** Afresh, after a line at another address reached KOS; once more by itself should that one's hello get there after this one's, and no further: with another copy in earnest the two would put each other out in turn. */
  backOn(): void {
    this.afresh();
    this.onceMore = Date.now() + LATE_HELLO_MS;
  }

  /** Dial now, unless a line is up or being dialled: a wait for the next try is cut short. */
  start(): void {
    this.stopped = false;
    this.impostor = false;
    if (this.ws) return;
    clearTimeout(this.redial);
    this.redial = undefined;
    this.dial();
  }

  stop(): void {
    this.stopped = true;
    this.welcomed = false;
    this.onceMore = 0;
    clearInterval(this.ping);
    clearTimeout(this.redial);
    this.redial = undefined;
    this.ws?.close(1000, "stopped");
    this.ws = null;
  }

  /**
   * The owner unpaired this Chrome: the KOS on this line forgets it too, as
   * Remove on the dashboard does, rather than listing it offline for good.
   * A socket sends what it was given before it closes, so the word goes first.
   */
  unpair(): void {
    this.send({ t: "unpair" });
    this.stop();
  }

  /** The owner changed who allows a session from this KOS: KOS hears it at once, not at the next connection. */
  consent(consent: Consent): void {
    this.send({ t: "state", consent });
  }

  /** Until what was sent has left this Chrome, or the wait is up: a reload right after a send would drop it. */
  async sent(withinMs = 1_000): Promise<void> {
    for (let waited = 0; (this.ws?.bufferedAmount ?? 0) > 0 && waited < withinMs; waited += 50) await new Promise((r) => setTimeout(r, 50));
  }

  /** An event for KOS; dropped while offline, since KOS asks again what it needs. */
  event(name: string, data: Record<string, unknown>): void {
    this.send({ t: "event", name, data });
  }

  private send(frame: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN && (this.welcomed || frame["t"] === "hello")) this.ws.send(JSON.stringify(frame));
  }

  private dial(): void {
    if (!this.elsewhere) this.options.onState("connecting");
    const ws = new WebSocket(socketUrl(this.options.url));
    this.spoke = false;
    this.ws = ws;
    this.welcomed = false;
    this.inbox = Promise.resolve();
    ws.onmessage = (event: MessageEvent<string>) => {
      const text = String(event.data);
      // A frame that fails is said and passed over; the frames after it are still read.
      this.inbox = this.inbox.then(() => this.receive(ws, text)).catch((err: unknown) => console.warn("KOS frame failed", err));
    };
    ws.onclose = (event) => this.closed(ws, event);
  }

  /** A line closed, or given up on as silent: said, and dialled again unless it was turned away for good. */
  private closed(ws: WebSocket, event: { code: number; reason: string }): void {
    if (this.ws !== ws) return;
    this.ws = null;
    const proved = this.welcomed;
    // Turned away before the welcome, it was never in another line's place.
    if (!proved && [MALFORMED, UNAUTHORIZED, VERSION].includes(event.code)) this.greeted = false;
    this.welcomed = false;
    clearInterval(this.ping);
    // Turned away for good: only pairing again, or another version, puts these right, so they are not dialled again at once.
    if (event.code === UNAUTHORIZED) {
      if (proved) this.options.onRemoved?.();
      return this.options.onState("unpaired", said(event.reason, "KOS does not take this Chrome's pairing any more. Pair again."));
    }
    if (event.code === VERSION) return this.options.onState("version", said(event.reason, "KOS speaks another version of the protocol. Update this extension."));
    // Another copy of this pairing in its place: dialling again would only put that one out in turn.
    const again = Date.now() < this.onceMore;
    if (event.code === REPLACED) this.onceMore = 0;
    if (event.code === REPLACED && !again) return this.options.onState("replaced", "Another copy of this extension connected to KOS in its place.");
    // Any other close, KOS's own reason said, is dialled again, later each time.
    if (!this.spoke) void this.look();
    if (!this.elsewhere) this.options.onState("offline", event.code >= 4000 && event.reason ? `${said(event.reason, "")} Trying again.` : undefined);
    if (this.stopped) return;
    const wait = Math.min(RETRY_MAX_MS, 1_000 * 2 ** this.retry++);
    this.redial = setTimeout(() => {
      this.redial = undefined;
      if (!this.stopped) this.dial();
    }, wait);
  }

  /** The socket never opened: whether that is nobody there, or something that is not KOS. */
  private async look(): Promise<void> {
    const who = await whoAnswers(this.options.url);
    if (this.stopped || this.spoke) return;
    this.strangeIs(who === "other" ? { since: this.strange?.since ?? Date.now(), tries: (this.strange?.tries ?? 0) + 1 } : undefined);
    const elsewhere = this.strange !== undefined && this.strange.tries >= ELSEWHERE_TRIES && Date.now() - this.strange.since >= ELSEWHERE_AFTER_MS;
    if (elsewhere === this.elsewhere) return;
    this.elsewhere = elsewhere;
    this.options.onState(elsewhere ? "not-there" : "offline");
  }

  private strangeIs(strange: Strange | undefined): void {
    if (strange === this.strange) return;
    this.strange = strange;
    this.options.onStrange?.(strange);
  }

  /** A ping, unless KOS has been silent past its pongs: then the line is gone, whatever the socket says, and dialled again. */
  private beat(ws: WebSocket): void {
    if (Date.now() - this.heard <= SILENT_MS) return this.send({ t: "ping" });
    ws.close();
    this.closed(ws, { code: 1006, reason: "" });
  }

  private async receive(ws: WebSocket, text: string): Promise<void> {
    const frame = readFrame(text);
    // The line may have been stopped, or dialled anew, while the frames before this one were read; the same after each wait here.
    if (!frame || this.ws !== ws) return;
    this.heard = Date.now();
    this.spoke = true;
    this.elsewhere = false;
    this.strangeIs(undefined);
    if (frame.t === "challenge") {
      if (frame.protocol !== PROTOCOL) return ws.close(1002, "protocol");
      this.ours = nonce();
      const signature = await sign(this.options.keys, deviceProof(frame.nonce, this.options.device));
      if (this.ws !== ws || this.options.mayGreet?.() === false) return;
      this.greeted = true;
      this.send({ t: "hello", protocol: PROTOCOL, device: this.options.device, nonce: this.ours, signature, ...this.options.hello() });
      return;
    }
    if (frame.t === "welcome") {
      // Proved once: a second says nothing new.
      if (this.welcomed) return;
      // A host that cannot sign our nonce with the key it gave at pairing is not KOS, whatever its address.
      const ours = await verify(this.options.hostKey, hostProof(this.ours, this.options.device), frame.signature);
      if (this.ws !== ws) return;
      if (!ours) {
        this.stopped = true;
        this.impostor = true;
        // Let go of before it closes, so its close is not said over this as a line that is only offline.
        this.ws = null;
        ws.close(1008, "not KOS");
        return this.options.onState("not-kos", "The KOS at that address could not prove it is the one this extension paired with.");
      }
      this.welcomed = true;
      this.chats = frame.chat === true;
      this.onlineSince = Date.now();
      this.retry = 0;
      this.ping = setInterval(() => this.beat(ws), PING_MS);
      this.options.onState("online");
      return;
    }
    if (frame.t === "face" && this.welcomed) return this.options.onFace(frame.face);
    if (frame.t === "theme" && this.welcomed) return this.options.onTheme(frame.theme);
    if (frame.t === "update" && this.welcomed) return this.options.onUpdate(frame.update);
    // Calls are answered side by side: a long one must not hold the frames after it.
    if (frame.t === "call" && this.welcomed) void this.answer(frame.id, frame.method, frame.params);
  }

  private async answer(id: number, method: string, params: Record<string, unknown>): Promise<void> {
    try {
      this.send({ t: "reply", id, ok: true, result: await this.options.onCall(method, params) });
    } catch (err) {
      const code = err instanceof CallError ? err.code : "internal";
      this.send({ t: "reply", id, ok: false, error: { code, message: err instanceof Error ? err.message : String(err) } });
    }
  }
}
