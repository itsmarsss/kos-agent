import { randomBytes } from "node:crypto";

import type { DashboardTheme, FaceDrawing } from "@kos/shared";

import type { Build } from "./builds.js";
import { publicKeyFromRaw, type HostKey } from "./keys.js";
import { DeviceError, DeviceLink, type Refusal, type Socket } from "./link.js";
import { PairingCodes, type CodeKind, type PairingCode } from "./pairing.js";
import type { VoiceMethod } from "./voice.js";
import { BROWSER_PLATFORM, CLOSE, INDEX_VERSION, PHONE_PLATFORM, PROTOCOL_VERSION, WATCH_VERSION, readEndReason, type Consent, type DeviceEvent, type EndReason, type Grant, type Method, type PanelMethod, type Permissions, type SessionAuto, type Size, type Target, type TurnKind, readSessionAuto } from "./protocol.js";
import { MAX_ASK_MINUTES, type ComputerSettings, type Device, type DeviceStore } from "./store.js";

/**
 * The devices KOS can reach, and the sessions it holds on them.
 *
 * A session is the unit of consent: the owner allows one on the device, for a
 * task and a time, and every action inside it rides on that. One session per
 * device, one per conversation. The device is the authority on whether a
 * session is live; this side keeps a copy so it can answer at once, and drops
 * it whenever the device says so or goes away.
 */

export interface Session {
  id: string;
  device: string;
  conversation: string;
  task: string;
  until: number;
  space: Size;
  /** What the owner shared: the screen, or one window. */
  target: Target;
  paused: boolean;
  /** The last pause ended as the device said it was only the owner answering an ask: nothing to look at again. */
  answering?: boolean;
  /** The owner scrolled since KOS last saw the whole screen: a coordinate from that picture may land on something else now. */
  scrolled?: boolean;
  startedAt: number;
  /**
   * The owner has Whole screen on over it, on the device: none of its steps asks, in the owner's own turns. Only the
   * device says so, and it checks its own state at each step whatever is believed here.
   */
  whole?: boolean;
  /** With `whole`: the owner set a step that pays, by what it acts on, to ask still. */
  paymentsAsk?: boolean;
  /** The site the owner let this session act on without asking each step, when they did. */
  site?: string;
  /** What the owner allowed on the computer, this time or always: the session's ordinary steps are not asked one by one. */
  auto?: SessionAuto;
}

/** A paired device as the dashboard and the agent are told of it. */
export interface DeviceStatus {
  id: string;
  name: string;
  platform: string;
  kind: DeviceKind;
  pairedAt: number;
  lastSeen: number | null;
  online: boolean;
  consent?: Consent;
  permissions?: Permissions;
  version?: string;
  os?: string;
  /** The build it runs, as it said when it connected. */
  build?: Build;
  /** Connected from the computer KOS runs on. */
  local?: boolean;
  /** KOS's cloud browser, a Chromium beside KOS on its server, rather than the owner's own Chrome. */
  cloud?: boolean;
  /** The live session on it, when there is one. */
  session?: { conversation: string; task: string; until: number; paused: boolean; target: Target };
}

export interface HubDeps {
  store: DeviceStore;
  hostKey: HostKey;
  /** KOS's own addresses (host, or host:port), told to a computer as a session begins: it never acts on that dashboard. */
  ownHosts?: () => readonly string[];
  /** True while KOS's kill switch is thrown: nothing starts. */
  halted: () => boolean;
  /** KOS's face as the owner set it, for every device to draw KOS by. */
  face?: () => FaceDrawing;
  /** The secret a KOS for Mac on this computer proves it is here with (keys.ts, loadLocalKey). */
  localKey?: Buffer;
  /** Secret values out of every frame KOS sends a device. */
  scrub?: (text: string) => string;
  /** The dashboard's theme and the palette it was last drawn in, for every device that follows the dashboard to draw. */
  theme?: () => DashboardTheme;
  now?: () => number;
  /** Where the hub writes what the owner may need to read in the host's log; the console's error stream unless given. */
  log?: (line: string) => void;
  /** How long the owner has to answer on the device, plus the trip. */
  beginTimeoutMs?: number;
  callTimeoutMs?: number;
  /** How long an action waits for the owner to hand a session back. */
  handBackWaitMs?: number;
  /** How long a session outlives its device's line, for the device to come back and say it still holds it. */
  lineGraceMs?: number;
}

/** A computer running KOS for Mac, a Chrome running KOS for Chrome, or a phone running KOS for iPhone, which only chats. */
export type DeviceKind = "computer" | "browser" | "phone";

export function kindOf(device: { platform: string }): DeviceKind {
  if (device.platform === BROWSER_PLATFORM) return "browser";
  return device.platform === PHONE_PLATFORM ? "phone" : "computer";
}

/** Told of what a device says beyond its sessions' lives: a browser's page events, tabs closed or handed. */
export type DeviceListener = (device: string, event: DeviceEvent, session: Session | undefined) => void;

export class PairError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// The device may wait up to five minutes for the owner, as they set it there.
const BEGIN_TIMEOUT_MS = 315_000;
const CALL_TIMEOUT_MS = 20_000;
const PANEL_TIMEOUT_MS = 10_000;
const HOUR_MS = 60 * 60_000;
/** How far back the hub can say whether KOS was working a device, for words heard then and sent since. */
const WORKED_KEPT_MS = 24 * HOUR_MS;
/** How long KOS waits for the owner to hand back a session they took over, on any device. */
export const HAND_BACK_WAIT_MS = 5 * 60_000;
/**
 * How long a session outlives its device's line. A device that comes back
 * within it says in its hello whether it still holds the session; one that
 * does not come back loses it. KOS for Chrome waits less than this for its
 * line before it ends a session itself, so one it keeps is still here.
 */
const LINE_GRACE_MS = 20_000;
/** A device refused again and again is logged once in this long. */
const REFUSAL_LOG_MS = 60_000;
const MAX_REFUSALS_LOGGED = 100;

/** What a device claimed, safe for a log line: one line, printable, short. */
export const loggable = (text: string, max = 64): string => text.replace(/[^\x20-\x7e]/g, "?").slice(0, max);

/** How a session came to be in Whole screen: it began in it, or the mode came on over it. */
export type WholeBegan = "start" | "under";

/** The version of standing grants from which a computer has Whole screen. */
const WHOLE_GRANTS = 2;

/** Calls that only look, which leave the screen as it was. */
const LOOKS: ReadonlySet<string> = new Set(["screen.capture", "screen.watch", "screen.unwatch", "keys.focus", "tabs.list", "element.at"]);
/** How long after a device acted for KOS a yes on a secret's ask is not taken from it. */
export const HANDS_OFF_MS = 5_000;

export class DeviceHub {
  readonly codes: PairingCodes;
  private readonly links = new Map<string, DeviceLink>();
  private readonly sessions = new Map<string, Session>();
  /** The sessions on the owner's own devices that are over, for WORKED_KEPT_MS after they ended. */
  private worked: { from: number; to: number }[] = [];
  /** Since when this host knows of every one. */
  private readonly since: number;
  /** Why a conversation's last session ended, so its next call can say so. */
  private readonly endings = new Map<string, EndReason | "offline" | "removed">();
  private readonly listeners = new Set<() => void>();
  private readonly connectedListeners = new Set<(device: string) => void>();
  private readonly deviceListeners = new Set<DeviceListener>();
  private readonly endListeners = new Set<(session: Session, why: EndReason | "offline" | "removed") => void>();
  private readonly wholeListeners = new Set<(session: Session, how: WholeBegan) => void>();
  /** Sessions being asked for on a device, by conversation: withdrawn by Stop. */
  private readonly asks = new Map<string, { device: string; session: string; withdraw: () => void }>();
  /** When each refused device id was last logged, for each check it failed. */
  private readonly refusalsLogged = new Map<string, number>();
  /** Devices whose line dropped with a session on them: the session ends when the wait runs out, unless they come back holding it. */
  private readonly graces = new Map<string, ReturnType<typeof setTimeout>>();
  /** When each computer last began or finished an action for KOS (a click, a key, a scroll), by its id. */
  private readonly acted = new Map<string, number>();
  /** Actions each computer is carrying out for KOS now, by its id: a yes from its screen meanwhile may be one of them. */
  private readonly acting = new Map<string, number>();

  constructor(private readonly deps: HubDeps) {
    this.codes = new PairingCodes(this.now);
    this.since = this.now();
  }

  private readonly now = (): number => this.deps.now?.() ?? Date.now();

  /** Told whenever a device comes, goes, pairs, or a session changes. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const l of this.listeners) l();
  }

  /** Told of each device that has just proved itself, by id. */
  onConnected(listener: (device: string) => void): () => void {
    this.connectedListeners.add(listener);
    return () => this.connectedListeners.delete(listener);
  }

  /** Told of each session that ends, and why. */
  onEnded(listener: (session: Session, why: EndReason | "offline" | "removed") => void): () => void {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  }

  /** Told of each session Whole screen comes on over, as it begins or later. */
  onWhole(listener: (session: Session, how: WholeBegan) => void): () => void {
    this.wholeListeners.add(listener);
    return () => this.wholeListeners.delete(listener);
  }

  private wholeOn(session: Session, how: WholeBegan, paymentsAsk: boolean): void {
    session.paymentsAsk = paymentsAsk;
    if (session.whole) return;
    session.whole = true;
    this.log(`devices: session ${session.id} on ${this.named(session.device)} is in Whole screen`);
    for (const l of [...this.wholeListeners]) l(session, how);
  }

  /** Told of each event a device sends that is not about a session's life. */
  onDeviceEvent(listener: DeviceListener): () => void {
    this.deviceListeners.add(listener);
    return () => this.deviceListeners.delete(listener);
  }

  /** A code for any device, or one that pairs KOS's cloud browser: the owner's choice, made behind the dashboard's token. */
  issueCode(kind: CodeKind = "device"): PairingCode {
    return this.codes.issue(kind);
  }

  /**
   * A device bringing a code and its key. Answers with its id and KOS's key,
   * to pin. `source` is where the request came from (an address, or a page's
   * origin), against which wrong codes are counted.
   */
  pair(input: { code: unknown; name: unknown; platform: unknown; publicKey: unknown; cloud?: unknown }, source?: string): { device: string; hostKey: string; protocol: number } {
    const { code, name, platform, publicKey } = input;
    if (typeof code !== "string" || typeof name !== "string" || typeof platform !== "string" || typeof publicKey !== "string") {
      throw new PairError(400, "code, name, platform and publicKey are required");
    }
    // A key that cannot verify anything is refused before the code is spent.
    if (!publicKeyFromRaw(publicKey)) {
      throw new PairError(400, "publicKey must be a 32-byte Ed25519 key in base64");
    }
    // A source shut out for its wrong codes learns nothing more, an already paired key included.
    if (this.codes.shutOut(source)) throw new PairError(403, "that code is wrong or has expired; make a new one in KOS");
    // Already paired, with a code that is right: the code is kept for the owner to pair it again once it is removed.
    if (this.deps.store.byKey(publicKey) && this.codes.has(code)) throw new PairError(409, "this device is already paired");
    // A cloud browser's code pairs a Chrome alone, refused before it is spent.
    const cloud = this.codes.kindOf(code) === "cloud";
    if (cloud && platform !== BROWSER_PLATFORM) throw new PairError(400, "that code pairs KOS's cloud browser, a Chrome; make a device code in KOS");
    // A cloud browser says so, and a device's code, which would make it the owner's voice, is refused it: a claim that only ever narrows.
    if (input.cloud === true && !cloud && this.codes.has(code)) throw new PairError(400, "this is KOS's cloud browser: pair it with Settings, Devices, Add the cloud browser");
    if (!this.codes.redeem(code, source)) throw new PairError(403, "that code is wrong or has expired; make a new one in KOS");
    if (this.deps.store.byKey(publicKey)) throw new PairError(409, "this device is already paired");
    const device = this.deps.store.add({ name, platform, publicKey, ...(cloud ? { role: "cloud" as const } : {}) });
    this.changed();
    return { device: device.id, hostKey: this.deps.hostKey.publicKey, protocol: PROTOCOL_VERSION };
  }

  /**
   * A socket a device opened; it is in once both keys are proved. `admit`
   * narrows which proved devices this socket may carry (the Wi-Fi listener's
   * phones alone); a device it turns away is refused as `not a phone`.
   * `local` is a socket from loopback: the device runs where KOS does.
   */
  accept(socket: Socket, options: { admit?: (device: Device) => boolean; local?: boolean } = {}): DeviceLink {
    const { admit, local } = options;
    return new DeviceLink(socket, {
      hostKey: this.deps.hostKey,
      lookup: (id) => this.deps.store.get(id),
      ...(admit ? { admit } : {}),
      ...(local ? { local } : {}),
      ...(this.deps.localKey ? { localKey: this.deps.localKey } : {}),
      ...(this.deps.scrub ? { scrub: this.deps.scrub } : {}),
      onReady: (link) => this.ready(link),
      onState: () => this.changed(),
      onEvent: (link, event) => this.event(link, event),
      onUnpair: (link) => void this.remove(link.device!.id),
      onClose: (link) => this.gone(link),
      onRefused: (refusal) => this.refused(refusal),
    });
  }

  /** A hello turned away, said in the host's log once a minute per device id and check, so a device that cannot get in is not silent. */
  private refused({ device, app, check }: Refusal): void {
    const now = this.now();
    for (const [id, at] of this.refusalsLogged) if (now - at >= REFUSAL_LOG_MS) this.refusalsLogged.delete(id);
    // Many ids at once is a flood, not a device to diagnose: the first ones said are enough.
    const key = `${device}\n${check}`;
    if (this.refusalsLogged.has(key) || this.refusalsLogged.size >= MAX_REFUSALS_LOGGED) return;
    this.refusalsLogged.set(key, now);
    this.log(`devices: refused ${loggable(device)} (${loggable(app.platform, 20)} ${loggable(app.version, 20)} on ${loggable(app.os, 40)}): ${check}`);
  }

  /** One line in the host's log: what a device's line and sessions did, never what anyone said. */
  private log(line: string): void {
    (this.deps.log ?? ((l: string) => console.error(l)))(line);
  }

  /** A device as a log line names it: its name and id. */
  private named(id: string): string {
    return `${loggable(this.deps.store.get(id)?.name ?? "?", 40)} (${id})`;
  }

  private ready(link: DeviceLink): void {
    const id = link.device!.id;
    const older = this.links.get(id);
    this.links.set(id, link);
    // The newer connection wins: the old one is a laptop that slept and woke.
    older?.close(CLOSE.replaced, "replaced by a newer connection");
    const app = link.app ? ` ${loggable(link.app.platform, 20)} ${loggable(link.app.version, 20)}` : "";
    this.log(`devices: ${this.named(id)} line up${app}${link.build ? ` build ${loggable(link.build.id, 40)}` : ""}${older ? ", replacing an older line" : ""}`);
    this.settleHeld(link);
    this.deps.store.seen(id);
    this.showFace(link);
    this.showTheme(link);
    this.changed();
    for (const l of [...this.connectedListeners]) l(id);
  }

  /** A device's line as it stands: the build it said it runs and whether it is on this computer; undefined while it is offline. */
  lineOf(deviceId: string): { build?: Build; install?: string; local: boolean; loopback: boolean } | undefined {
    const link = this.links.get(deviceId);
    if (!link?.ready) return undefined;
    return { ...(link.build ? { build: link.build } : {}), ...(link.install ? { install: link.install } : {}), local: link.local, loopback: link.loopback };
  }

  /**
   * The version of the element index to ask a device for: the highest both
   * it and this KOS know, which the device answers in. 0 for a device that
   * said none in its hello, or is offline: it is asked for pictures alone
   * and never sent a ref.
   */
  indexVersion(deviceId: string): number {
    const link = this.links.get(deviceId);
    return link?.ready === true ? Math.max(0, Math.min(INDEX_VERSION, link.index)) : 0;
  }

  /**
   * The version of `screen.watch` to ask a device for: the highest both it
   * and this KOS know. 0 for a device that said none in its hello, or is
   * offline: its screen is never streamed, only looked at.
   */
  watchVersion(deviceId: string): number {
    const link = this.links.get(deviceId);
    return link?.ready === true ? Math.max(0, Math.min(WATCH_VERSION, link.watch)) : 0;
  }

  /** Whether a device takes a running turn's story in pieces, as its hello said. */
  takesStoryPieces(deviceId: string): boolean {
    const link = this.links.get(deviceId);
    return link?.ready === true && link.story >= 1;
  }

  /** `text` with every secret value taken out, as every line does with what it sends. */
  scrubbed(text: string): string {
    return this.deps.scrub?.(text) ?? text;
  }

  /** Tell one device something that needs no answer; nothing when it is offline. */
  tellDevice(deviceId: string, frame: { t: string } & Record<string, unknown>): void {
    this.links.get(deviceId)?.tell(frame);
  }

  /**
   * Whether KOS is working one of the owner's own devices, or stopped within
   * `withinMs`: what any of their microphones hears then may be the room, or
   * what a screen plays. Never the cloud browser's session, which no room hears.
   * `agoMs` asks it of a moment gone by; of one from before this host started
   * or within `withinMs` after, when a session may just have ended with the last
   * one, or longer ago than it keeps, the answer is yes, since it cannot say no.
   */
  workedLately(withinMs: number, agoMs = 0): boolean {
    const at = this.now() - agoMs;
    if (agoMs > 0 && (at < this.since + withinMs || agoMs > WORKED_KEPT_MS)) return true;
    if (this.worked.some((w) => w.from <= at && at - w.to < withinMs)) return true;
    return [...this.sessions.values()].some((s) => s.startedAt <= at && !this.cloudId(s.device));
  }

  private cloudId(id: string): boolean {
    const device = this.deps.store.get(id);
    return device !== undefined && this.isCloud(device);
  }

  /** Whether a device has a session live, or is asking the owner for one. */
  inUse(deviceId: string): boolean {
    return [...this.sessions.values()].some((s) => s.device === deviceId) || [...this.asks.values()].some((a) => a.device === deviceId);
  }

  /** KOS's face changed: every device online draws the new one. */
  tellFace(): void {
    for (const link of this.links.values()) this.showFace(link);
  }

  private showFace(link: DeviceLink): void {
    const face = this.deps.face?.();
    if (face) link.tell({ t: "face", face });
  }

  /** The dashboard's theme or its palette changed: every device online is told; one that keeps its own ignores it. */
  tellTheme(): void {
    for (const link of this.links.values()) this.showTheme(link);
  }

  private showTheme(link: DeviceLink): void {
    const theme = this.deps.theme?.();
    if (theme) link.tell({ t: "theme", ...theme });
  }

  private gone(link: DeviceLink): void {
    const id = link.device?.id;
    if (!id) return;
    if (this.links.get(id) !== link) {
      this.log(`devices: ${this.named(id)} older line down: ${link.closedWith ?? "closed"}`);
      return;
    }
    this.links.delete(id);
    this.deps.store.seen(id);
    const held = [...this.sessions.values()].filter((s) => s.device === id);
    // A Chrome says in its hello whether it still holds its session, so its session may wait for it to come back
    // (its worker woke, the Wi-Fi blinked); any other device's ends with its line, as it does on the device.
    const waits = held.length > 0 && kindOf(link.device!) === "browser";
    this.log(`devices: ${this.named(id)} line down: ${link.closedWith ?? "closed"}${waits ? `; its session waits ${Math.round(this.graceMs / 1000)} s for it to come back` : ""}`);
    if (!waits) for (const s of held) this.drop(s, "offline", "its line dropping");
    if (waits) {
      clearTimeout(this.graces.get(id));
      this.graces.set(
        id,
        setTimeout(() => {
          this.graces.delete(id);
          for (const s of [...this.sessions.values()]) if (s.device === id) this.drop(s, "offline", "its line did not come back");
          this.changed();
        }, this.graceMs),
      );
    }
    this.changed();
  }

  private get graceMs(): number {
    return this.deps.lineGraceMs ?? LINE_GRACE_MS;
  }

  /**
   * A device back on its line: the session it says it still holds goes on;
   * one KOS kept for it that it does not hold ends, with the reason it gave
   * when it lost it while away; one it holds that KOS does not is ended there.
   */
  private settleHeld(link: DeviceLink): void {
    const id = link.device!.id;
    clearTimeout(this.graces.get(id));
    this.graces.delete(id);
    const claim = link.held;
    for (const s of [...this.sessions.values()]) {
      if (s.device !== id) continue;
      if (claim?.id === s.id && !claim.ended) {
        // The owner may have handed it back, or taken it, while the line was down; ready() then wakes whoever waits on it.
        if (claim.paused !== undefined) s.paused = claim.paused;
        this.log(`devices: session ${s.id} on ${this.named(id)} goes on across the new line`);
        continue;
      }
      this.drop(s, claim?.id === s.id && claim.ended ? claim.ended : "offline", "the device came back without it");
    }
    if (claim && !claim.ended && !this.sessions.has(claim.id)) {
      this.log(`devices: ${this.named(id)} still held session ${loggable(claim.id)}, which KOS no longer has; ending it there`);
      void link.call("session.end", { session: claim.id }, 5_000).catch(() => undefined);
    }
  }

  private event(link: DeviceLink, event: DeviceEvent): void {
    const device = link.device?.id;
    if (!device) return;
    const named = typeof event.data.session === "string" ? this.sessions.get(event.data.session) : undefined;
    const session = named?.device === device ? named : undefined;
    if (!event.name.startsWith("session.")) {
      for (const l of this.deviceListeners) l(device, event, session);
      return;
    }
    if (!session) return;
    if (event.name === "session.paused") {
      session.paused = true;
      session.answering = false;
    } else if (event.name === "session.resumed") {
      session.paused = false;
      // The device says the pause was only the owner's hand on its way to answer an ask, not a takeover.
      session.answering = event.data.answered === true;
    }
    else if (event.name === "session.scrolled") session.scrolled = true;
    // The owner gave it more time on the device; never on the cloud browser, where nobody is to give it.
    else if (event.name === "session.extended" && typeof event.data.until === "number" && event.data.until > session.until && !this.isCloud(link.device!)) session.until = event.data.until;
    // Turned on by the owner under a session already live, which ends when it does from then on; said again when they
    // change whether payments ask. Read only from a computer that says it has the mode.
    else if (event.name === "session.whole" && event.data.on === true && link.grants >= WHOLE_GRANTS && kindOf(link.device!) === "computer") {
      if (typeof event.data.until === "number") session.until = event.data.until;
      this.wholeOn(session, "under", event.data.paymentsAsk === true);
    }
    else if (event.name === "session.ended") {
      const why = readEndReason(event.data.reason);
      this.drop(session, why, why === "owner" ? "the owner, on the device" : "the device");
    }
    this.changed();
  }

  /** A session over on this side, why, and who ended it, said in the host's log. */
  private drop(session: Session, why: EndReason | "offline" | "removed", by: string): void {
    if (!this.sessions.delete(session.id)) return;
    if (!this.cloudId(session.device)) {
      const now = this.now();
      this.worked = [...this.worked.filter((w) => now - w.to <= WORKED_KEPT_MS + HOUR_MS), { from: session.startedAt, to: now }];
    }
    this.log(`devices: session ${session.id} on ${this.named(session.device)} for chat ${session.conversation} ended: ${why}, by ${by}`);
    this.endings.set(session.conversation, why);
    for (const l of [...this.endListeners]) l(session, why);
  }

  list(): DeviceStatus[] {
    return this.deps.store.list().map((d) => this.statusOf(d));
  }

  private statusOf(d: Device): DeviceStatus {
    const link = this.links.get(d.id);
    const session = [...this.sessions.values()].find((s) => s.device === d.id);
    return {
      id: d.id,
      name: d.name,
      platform: d.platform,
      kind: kindOf(d),
      pairedAt: d.pairedAt,
      lastSeen: d.lastSeen,
      online: link?.ready === true,
      ...(link?.state ? { consent: link.state.consent, permissions: link.state.permissions } : {}),
      ...(link?.app ? { version: link.app.version, os: link.app.os } : {}),
      ...(link?.build ? { build: link.build } : {}),
      ...(link?.ready ? { local: link.local } : {}),
      ...(this.isCloud(d) ? { cloud: true } : {}),
      ...(session ? { session: { conversation: session.conversation, task: session.task, until: session.until, paused: session.paused, target: session.target } } : {}),
    };
  }

  /**
   * The device a name or id means: the id, else the name exactly, else the
   * one name containing it. Where several fit, the one online is meant, since
   * an offline one could not be used anyway; nothing named means the one
   * online, or the only one there is.
   */
  find(nameOrId: string | undefined, kind?: DeviceKind): Device | undefined {
    const devices = this.deps.store.list().filter((d) => !kind || kindOf(d) === kind);
    const online = (ds: Device[]): Device[] => ds.filter((d) => this.links.get(d.id)?.ready);
    const one = (ds: Device[]): Device | undefined => (ds.length === 1 ? ds[0] : online(ds).length === 1 ? online(ds)[0] : undefined);
    const raw = (nameOrId ?? "").trim().toLowerCase();
    if (!raw) return one(devices);
    const byId = devices.find((d) => d.id.toLowerCase() === raw);
    if (byId) return byId;
    const exact = devices.filter((d) => d.name.toLowerCase() === raw);
    return exact.length ? one(exact) : one(devices.filter((d) => d.name.toLowerCase().includes(raw)));
  }

  /**
   * Whether a Chrome is KOS's cloud browser: paired with a cloud browser's
   * code, as its row says. Never its own word: such a device is a session
   * target only, and speaks for nobody (panel.ts).
   */
  isCloud(device: Pick<Device, "platform" | "role">): boolean {
    return kindOf(device) === "browser" && device.role === "cloud";
  }

  /**
   * The Chrome a start that names none means, by the owner's choice in
   * Settings, Devices: the preferred kind while one of it is online, else the
   * other kind while one is (the cloud browser falls back to the owner's
   * Chrome, and the other way about), else the one that fits offline, so the
   * refusal says it is offline. "ask" picks only where one Chrome is meant, as
   * `find` does. Undefined when several could be meant.
   */
  defaultChrome(): Device | undefined {
    const choice = this.deps.store.settings().browser;
    if (choice === "ask") return this.find(undefined, "browser");
    const chromes = this.deps.store.list().filter((d) => kindOf(d) === "browser");
    const cloud = chromes.filter((d) => this.isCloud(d));
    const owners = chromes.filter((d) => !this.isCloud(d));
    const [first, second] = choice === "cloud" ? [cloud, owners] : [owners, cloud];
    const only = (ds: Device[]): Device | undefined => (ds.length === 1 ? ds[0] : undefined);
    for (const kind of [first, second]) {
      const online = kind.filter((d) => this.links.get(d.id)?.ready);
      if (online.length) return only(online);
    }
    return only(first) ?? only(second);
  }

  /**
   * How a device's sessions are allowed: on the device itself, or through
   * KOS's approvals. KOS's cloud browser always through KOS's approvals,
   * whatever it reports: nobody is at its screen, so its own yes is no one's.
   */
  consentOf(deviceId: string): Consent | undefined {
    const device = this.deps.store.get(deviceId);
    if (device && this.isCloud(device)) return "kos";
    return this.links.get(deviceId)?.state?.consent;
  }

  sessionOf(conversation: string): Session | undefined {
    const session = [...this.sessions.values()].find((s) => s.conversation === conversation);
    if (session && session.until <= this.now()) {
      this.release(session, "expired", "its time");
      // Told after the read that found it, so no listener is run inside another's.
      queueMicrotask(() => this.changed());
      return undefined;
    }
    return session;
  }

  /** Why this conversation's last session ended, once; undefined when none did. */
  takeEnding(conversation: string): string | undefined {
    const why = this.endings.get(conversation);
    this.endings.delete(conversation);
    return why;
  }

  /**
   * What a computer's session is at, told to its device as it changes: the
   * step under way, whether the turn waits on the owner, and how many steps
   * just done in Whole screen would have asked outside it. Never waited
   * on, and a device that does not know the call is let be.
   */
  tellStatus(conversation: string, status: { step?: string; waiting?: boolean; skipped?: number }): void {
    const session = this.sessionOf(conversation);
    const link = session ? this.links.get(session.device) : undefined;
    if (!session || !link?.ready || kindOf(link.device!) !== "computer") return;
    link.call("session.status", { session: session.id, ...status }, this.deps.callTimeoutMs ?? CALL_TIMEOUT_MS).catch(() => undefined);
  }

  /**
   * A session asked of the owner on the device. `app`, when given, is the
   * app KOS would work in: the owner sees its window offered first. Once
   * `signal` aborts (the owner pressed Stop in the chat that asks), or the
   * ask is withdrawn, it is answered at once as stopped, the device is told
   * to take the prompt down, and a yes given after that is given back on
   * the device straight away: nobody is left to use it. `turn` is whose
   * turn asks, "other" when not said: a computer with Whole screen on starts
   * the owner's unasked and refuses the rest.
   */
  async begin(input: { conversation: string; device: Device; task: string; requester: string; minutes: number; app?: string; maxEdge?: number; turn?: TurnKind; signal?: AbortSignal }): Promise<Session> {
    if (input.signal?.aborted) throw new DeviceError("stopped", "the owner pressed Stop before the session was asked for");
    if (this.deps.halted()) throw new DeviceError("halted", "KOS is halted by the kill switch");
    const held = this.sessionOf(input.conversation);
    if (held) {
      if (held.device === input.device.id) return held;
      throw new DeviceError("busy", "this chat already has a session on another device; end it first");
    }
    // A phone only chats: whatever named it, it is never a screen or a browser to work.
    if (kindOf(input.device) === "phone") throw new DeviceError("phone", "a phone is chat only: KOS cannot see or work its screen");
    const link = this.links.get(input.device.id);
    if (!link?.ready) throw new DeviceError("offline", `${input.device.name} is offline: KOS for Mac is not running on it, or cannot reach KOS`);
    const browser = kindOf(input.device) === "browser";
    const missing = browser ? undefined : missingPermissions(link.state?.permissions);
    if (missing) throw new DeviceError("permission", `${input.device.name} has not granted ${missing} to KOS for Mac yet`);
    const other = [...this.sessions.values()].find((s) => s.device === input.device.id);
    if (other) throw new DeviceError("busy", `${input.device.name} is in use by another chat`);
    if (this.asks.has(input.conversation)) throw new DeviceError("busy", "this chat is already asking the owner for a session");
    if ([...this.asks.values()].some((a) => a.device === input.device.id)) throw new DeviceError("busy", `${input.device.name} is asking the owner for another chat's session`);

    const id = `ses_${randomBytes(9).toString("base64url")}`;
    const turn = input.turn ?? "other";
    const minutes = Math.max(1, Math.min(MAX_ASK_MINUTES, Math.round(input.minutes)));
    const asked = link.call(
      "session.begin",
      // The chat's id lets the device link the owner straight to the chat that is asking.
      {
        session: id, task: input.task, requester: input.requester, conversation: input.conversation, minutes,
        ...(input.app ? { target: { app: input.app } } : {}),
        ...(input.maxEdge ? { maxEdge: input.maxEdge } : {}),
        ...(browser ? {} : { turn }),
        ...(!browser && this.deps.ownHosts ? { kosHosts: [...this.deps.ownHosts()] } : {}),
      },
      this.deps.beginTimeoutMs ?? BEGIN_TIMEOUT_MS,
    );
    const giveBack = (): void => void link.call("session.end", { session: id }, 5_000).catch(() => undefined);
    // Stopped or withdrawn: the device takes its prompt down, and the ask is answered here at once.
    const stop = new AbortController();
    const onAbort = (): void => stop.abort();
    input.signal?.addEventListener("abort", onAbort, { once: true });
    stop.signal.addEventListener("abort", giveBack, { once: true });
    this.asks.set(input.conversation, { device: input.device.id, session: id, withdraw: () => stop.abort() });
    this.changed();
    const readOf = (result: Record<string, unknown>): Grant | undefined => (browser ? readBrowserGrant(result) : readGrant(result));
    let result: Record<string, unknown>;
    try {
      result = await untilStopped(asked, stop.signal, (late) => {
        if (readOf(late)) giveBack();
      });
    } catch (err) {
      // Taken down by the kill switch: said as the halt it was, not as a Stop.
      if (this.deps.halted()) throw new DeviceError("halted", "KOS is halted by the kill switch");
      throw err;
    } finally {
      input.signal?.removeEventListener("abort", onAbort);
      this.asks.delete(input.conversation);
      this.changed();
    }
    const grant = readOf(result);
    // The kill switch thrown while the owner was asked: a yes given then opens nothing.
    if (grant && this.deps.halted()) {
      giveBack();
      throw new DeviceError("halted", "KOS is halted by the kill switch");
    }
    if (!grant) {
      if (result.reason === "unanswered") throw new DeviceError("unanswered", "the owner did not answer the ask on the device in time");
      if (result.reason === "withdrawn") throw new DeviceError("stopped", "the ask was taken down on the device before the owner answered");
      throw new DeviceError("denied", "the owner did not allow it on the device");
    }
    const grants = this.links.get(input.device.id)?.grants ?? 0;
    const whole = !browser && grants >= WHOLE_GRANTS && grant.auto !== undefined && "whole" in grant.auto ? grant.auto : undefined;
    // The device refuses this itself; held here too, so no word of its puts anyone else's work in the mode.
    if (whole && turn !== "owner") {
      giveBack();
      throw new DeviceError("refused", "Whole screen covers the owner's own turns only, so this session was given back");
    }
    // A cloud browser's grant sets neither its length nor a site's steps unasked: KOS's own ask decided the session, for the minutes KOS asked.
    const cloud = this.isCloud(input.device);
    const session: Session = {
      id,
      device: input.device.id,
      conversation: input.conversation,
      task: input.task,
      until: cloud ? this.now() + minutes * 60_000 : grant.until,
      space: grant.space,
      target: grant.target,
      paused: false,
      startedAt: this.now(),
      ...(grant.site && !cloud ? { site: grant.site } : {}),
      // What the owner allowed on the device is read only from one that said it keeps grants: an older one keeps asking, as it did.
      ...(grant.auto && !cloud && grants >= 1 ? { auto: "app" in grant.auto ? grant.auto : { screen: true } } : {}),
    };
    this.sessions.set(id, session);
    this.log(`devices: session ${id} on ${this.named(input.device.id)} for chat ${input.conversation} began, ${Math.round((session.until - this.now()) / 60_000)} min${session.site ? ", its site's steps unasked" : ""}`);
    if (whole) this.wholeOn(session, "start", whole.paymentsAsk === true);
    this.endings.delete(input.conversation);
    this.changed();
    return session;
  }

  /** Whether the owner is being asked, on a device, for a session for this conversation. */
  asking(conversation: string): boolean {
    return this.asks.has(conversation);
  }

  /**
   * Take down the conversation's ask on its device: answered as stopped here, the prompt withdrawn there.
   * `stopped`: the owner pressed Stop on the chat, somewhere off the device. The device is told so, and remembers it
   * as it remembers its own Stop: this KOS's next start there asks, grant or not.
   */
  withdraw(conversation: string, stopped = false): boolean {
    const ask = this.asks.get(conversation);
    if (ask && stopped) void this.links.get(ask.device)?.call("session.end", { session: ask.session, stopped: true }, 5_000).catch(() => undefined);
    ask?.withdraw();
    return ask !== undefined;
  }

  /**
   * Until the owner hands the conversation's session back: at once when they
   * have not taken it over. True when it waited on a takeover; false when
   * the device says the pause was only the owner answering an ask (their
   * hand on the way to Approve), which leaves nothing to look at again. A wait the owner does not
   * end in time is refused as `held`; the session ending, as `no_session`;
   * Stop, as `stopped_in_control`: not the `stopped` of an ask, since a
   * session was started and is now over.
   */
  untilHandedBack(conversation: string, signal?: AbortSignal): Promise<boolean> {
    if (!this.sessionOf(conversation)?.paused) return Promise.resolve(false);
    return new Promise((resolve, reject) => {
      const done = (err?: DeviceError, answered = false): void => {
        clearTimeout(timer);
        off();
        signal?.removeEventListener("abort", stopped);
        if (err) reject(err);
        else resolve(!answered);
      };
      const stopped = (): void => done(new DeviceError("stopped_in_control", "the owner pressed Stop while they had control"));
      const timer = setTimeout(() => done(new DeviceError("held", "the owner kept control and did not hand it back")), this.deps.handBackWaitMs ?? HAND_BACK_WAIT_MS);
      const off = this.onChange(() => {
        const session = this.sessionOf(conversation);
        if (!session) done(new DeviceError("no_session", "the session ended while the owner had control"));
        else if (!session.paused) done(undefined, session.answering === true);
      });
      signal?.addEventListener("abort", stopped, { once: true });
      if (signal?.aborted) stopped();
    });
  }

  /**
   * Something done in the conversation's session; the device's result.
   * `signal` is the turn's Stop: a step waiting for a dropped line is never
   * sent once the owner has stopped.
   */
  async act(conversation: string, method: Exclude<Method, "session.begin" | "session.end" | PanelMethod>, params: Record<string, unknown>, timeoutMs?: number, signal?: AbortSignal, passing = false): Promise<Record<string, unknown>> {
    if (this.deps.halted()) {
      this.endAll("host");
      throw new DeviceError("halted", "KOS is halted by the kill switch");
    }
    const session = this.sessionOf(conversation);
    if (!session) throw new DeviceError("no_session", "no session");
    // Stopping a stream is never held back: the owner having control is when it most needs to reach the device.
    if (session.paused && method !== "screen.unwatch") throw new DeviceError("paused", "the owner has taken over");
    // Only a look goes ahead on a screen the owner scrolled: an action would be aimed by a picture that no longer holds.
    if (session.scrolled && method !== "screen.capture" && method !== "screen.watch" && method !== "screen.unwatch") throw new DeviceError("scrolled", "the owner scrolled; look again before acting");
    const link = this.links.get(session.device)?.ready ? this.links.get(session.device) : await this.lineBack(session, signal);
    // The wait may have been long: Stop or the kill switch meanwhile, and nothing is sent.
    if (signal?.aborted) throw new DeviceError("stopped", "the owner pressed Stop while the device's line was down");
    if (this.deps.halted()) {
      this.endAll("host");
      throw new DeviceError("halted", "KOS is halted by the kill switch");
    }
    if (!link) {
      // Ended meanwhile, as the device said when it came back: that is the answer, with its reason kept.
      if (!this.sessions.has(session.id)) throw new DeviceError("no_session", "the session ended while its device's line was down");
      this.drop(session, "offline", "its line being down when KOS acted");
      throw new DeviceError("offline", "the device went offline");
    }
    // Only a computer's hand is the system's own pointer and keys, which can press an Approve anywhere on its screen.
    const hand = !LOOKS.has(method) && kindOf(link.device!) === "computer";
    if (hand) this.handBegins(session.device);
    try {
      const result = await link.call(method, { ...params, session: session.id }, timeoutMs ?? this.deps.callTimeoutMs ?? CALL_TIMEOUT_MS);
      // A whole look the model is shown answers the owner's scroll. One KOS made only to judge a step (no picture) does not,
      // nor one taken in passing, part way through a run whose later steps were written before it (`passing`).
      if (method === "screen.capture" && params["region"] === undefined && params["picture"] !== "never" && !passing) session.scrolled = false;
      return result;
    } catch (err) {
      if (err instanceof DeviceError && err.code === "no_session") this.drop(session, "host", "the device, which said it holds none");
      if (err instanceof DeviceError && err.code === "paused") session.paused = true;
      throw err;
    } finally {
      if (hand) this.handEnds(session.device);
    }
  }

  private handBegins(device: string): void {
    this.acting.set(device, (this.acting.get(device) ?? 0) + 1);
    this.acted.set(device, this.now());
  }

  private handEnds(device: string): void {
    const left = (this.acting.get(device) ?? 1) - 1;
    if (left > 0) this.acting.set(device, left);
    else this.acting.delete(device);
    this.acted.set(device, this.now());
  }

  /** Whether a computer's hand is at work for KOS now or was a moment ago. */
  private handBusy(device: string, now: number): boolean {
    const at = this.acted.get(device);
    return (this.acting.get(device) ?? 0) > 0 || (at !== undefined && now - at < HANDS_OFF_MS);
  }

  /**
   * Why a yes from `device` on an ask that places a secret in `conversation`
   * may be KOS's own hand, if it may. Only a computer (KOS for Mac) has one:
   * its pointer and keys are the system's, and reach any window on its
   * screen. A yes from a computer is refused while it holds that chat's
   * session, or is acting for KOS or did a moment ago. A yes from anywhere
   * else (the dashboard, a Chrome's panel, a phone) is refused while any
   * computer is, since its hand can reach a browser on its screen. A Chrome's
   * own calls are KOS's page work, not a pointer, and never count.
   */
  handsOn(device: string | undefined, conversation: string | null): string | undefined {
    const now = this.now();
    const from = device === undefined ? undefined : this.links.get(device)?.device;
    if (device !== undefined && from && kindOf(from) === "computer") {
      if (conversation !== null && this.sessionOf(conversation)?.device === device) {
        return "This device is the one KOS is working on in this chat, so a yes from it could be KOS's own click. Decide on the dashboard, or on another device.";
      }
      return this.handBusy(device, now) ? "This device is acting for KOS, or did a moment ago, so a yes from it could be KOS's own. Wait a few seconds and decide again." : undefined;
    }
    const busy = [...new Set([...this.acted.keys(), ...this.acting.keys()])].some((d) => this.handBusy(d, now));
    return busy ? "A paired computer is acting for KOS, or did a moment ago, so this yes could be KOS's own click. Wait a few seconds and decide again." : undefined;
  }

  /**
   * The session's device back on its line, while KOS waits for it after a
   * drop: a step taken in that moment goes on once it is back holding the
   * session, rather than ending it. Undefined when it is not back in time,
   * or came back without the session.
   */
  private async lineBack(session: Session, signal?: AbortSignal): Promise<DeviceLink | undefined> {
    if (!this.graces.has(session.device) || signal?.aborted) return undefined;
    await new Promise<void>((resolve) => {
      const done = (): void => {
        off();
        signal?.removeEventListener("abort", done);
        resolve();
      };
      const off = this.onChange(() => {
        if (this.links.get(session.device)?.ready || !this.sessions.has(session.id) || !this.graces.has(session.device)) done();
      });
      signal?.addEventListener("abort", done, { once: true });
    });
    const link = this.links.get(session.device);
    return link?.ready && this.sessions.has(session.id) ? link : undefined;
  }

  /**
   * A call to a device outside any session: a panel's chat, the page beside
   * a Chrome's, a Mac's clipboard. The device's answer, or its refusal;
   * offline when it is not on.
   */
  async request(deviceId: string, method: PanelMethod | VoiceMethod | "clipboard.read", params: Record<string, unknown>, timeoutMs = PANEL_TIMEOUT_MS): Promise<Record<string, unknown>> {
    // Showing the chat goes on under the kill switch; reading a page or a clipboard does not.
    if ((method === "page.read" || method === "clipboard.read") && this.deps.halted()) throw new DeviceError("halted", "KOS is halted by the kill switch");
    const link = this.links.get(deviceId);
    if (!link?.ready) throw new DeviceError("offline", "that device is not connected to KOS");
    return link.call(method, params, timeoutMs);
  }

  /** The KOS for Macs proved to run on this computer (loopback, no proxy, the here proof), online now. */
  macsHere(): Device[] {
    return [...this.links.values()].filter((l) => l.ready && l.local && l.device!.platform === "macos").map((l) => l.device!);
  }

  /**
   * A call about the owner's vault (vault.key, vault.unwrap; docs/computer.md,
   * The vault): only to a KOS for Mac proved to run on this computer. Not
   * held by the kill switch: opening the vault acts on nothing.
   */
  async vaultCall(deviceId: string, method: "vault.key" | "vault.unwrap", params: Record<string, unknown>, timeoutMs = PANEL_TIMEOUT_MS): Promise<Record<string, unknown>> {
    const link = this.links.get(deviceId);
    if (!link?.ready) throw new DeviceError("offline", "that Mac is not connected to KOS");
    if (!this.macsHere().some((d) => d.id === deviceId)) throw new DeviceError("not_here", "only the KOS for Mac on the computer KOS runs on holds a key to the vault");
    return link.call(method, params, timeoutMs);
  }

  /** End a session here and tell the device, without waiting on it: the overlay goes as soon as it hears. */
  private release(session: Session, why: EndReason, by: string, said: { stopped?: boolean; halted?: boolean } = {}): void {
    this.drop(session, why, by);
    void this.links.get(session.device)?.call("session.end", { session: session.id, ...(said.stopped ? { stopped: true } : {}), ...(said.halted ? { halted: true } : {}) }, 5_000).catch(() => undefined);
  }

  /** The conversation giving its computer back. `stopped`: because the owner pressed Stop on the chat off the device, which the device is told (withdraw). */
  end(conversation: string, stopped = false): boolean {
    const session = this.sessionOf(conversation);
    if (!session) return false;
    this.release(session, "host", stopped ? "the owner (Stop on its chat)" : "KOS (its chat ended it)", { stopped });
    this.changed();
    return true;
  }

  /** The computers that have Whole screen: whether it is on is theirs to know, since it may be with no session. */
  private modal(): Map<string, DeviceLink> {
    return new Map([...this.links].filter(([, link]) => link.ready && link.grants >= WHOLE_GRANTS && kindOf(link.device!) === "computer"));
  }

  /** The owner pressed Stop, on any surface: Whole screen goes off wherever it is on, session or none. Where it is off nothing changes. */
  stopWhole(on: Iterable<DeviceLink> = this.modal().values()): void {
    for (const link of on) void link.call("session.end", { session: "", stopped: true }, 5_000).catch(() => undefined);
  }

  /** The owner stopping a device's session from the dashboard, and Whole screen there, with a session or none. */
  stopOn(deviceId: string): boolean {
    const modal = this.modal().get(deviceId);
    if (modal) this.stopWhole([modal]);
    const session = [...this.sessions.values()].find((s) => s.device === deviceId);
    if (!session) return false;
    this.release(session, "owner", "the owner, on the dashboard");
    this.changed();
    return true;
  }

  /**
   * End every session and take down every ask: the kill switch, or the module
   * switched off. A computer that has Whole screen is told so with a session
   * or none, since the mode may be on with no turn running.
   */
  endAll(reason: EndReason): void {
    for (const ask of [...this.asks.values()]) ask.withdraw();
    const modal = this.modal();
    for (const session of [...this.sessions.values()]) {
      this.release(session, reason, "KOS (the kill switch, or computer use going off)", { halted: modal.has(session.device) });
      modal.delete(session.device);
    }
    for (const link of modal.values()) void link.call("session.end", { session: "", halted: true }, 5_000).catch(() => undefined);
    this.changed();
  }

  rename(id: string, name: string): DeviceStatus | undefined {
    const device = this.deps.store.rename(id, name);
    this.changed();
    return device ? this.statusOf(device) : undefined;
  }

  /** Unpair: the key is forgotten and a live connection is closed as unknown. */
  remove(id: string): boolean {
    this.log(`devices: ${this.named(id)} unpaired`);
    const removed = this.deps.store.remove(id);
    for (const s of [...this.sessions.values()]) if (s.device === id) this.drop(s, "removed", "unpairing");
    clearTimeout(this.graces.get(id));
    this.graces.delete(id);
    this.links.get(id)?.close(CLOSE.unauthorized, "removed from KOS");
    this.links.delete(id);
    this.changed();
    return removed;
  }

  /** Close every connection, for a host shutting down. */
  closeAll(): void {
    this.endAll("host");
    for (const timer of this.graces.values()) clearTimeout(timer);
    this.graces.clear();
    for (const link of this.links.values()) link.close(1001, "KOS is stopping");
    this.links.clear();
  }

  get paired(): number {
    return this.deps.store.list().length;
  }

  settings(): ComputerSettings {
    return this.deps.store.settings();
  }

  updateSettings(patch: Partial<ComputerSettings>): ComputerSettings {
    const next = this.deps.store.setSettings(patch);
    this.changed();
    return next;
  }
}

function missingPermissions(p: Permissions | undefined): string | undefined {
  if (!p) return "Screen Recording and Accessibility";
  if (!p.screen && !p.input) return "Screen Recording and Accessibility";
  if (!p.screen) return "Screen Recording";
  if (!p.input) return "Accessibility";
  return undefined;
}

/**
 * The device's answer, or a stop the moment the signal aborts. An answer
 * that comes after the stop goes to `late`, so a session granted then can
 * be given back.
 */
function untilStopped(asked: Promise<Record<string, unknown>>, signal: AbortSignal, late: (result: Record<string, unknown>) => void): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(new DeviceError("stopped", "the owner pressed Stop before the session was allowed"));
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
    asked.then(
      (result) => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) late(result);
        else resolve(result);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

/** A browser's grant: its time, and no screen; what it shares is its tabs. */
function readBrowserGrant(result: Record<string, unknown>): Grant | undefined {
  if (result.granted !== true || typeof result.until !== "number") return undefined;
  const site = typeof result.auto === "object" && result.auto !== null ? (result.auto as Record<string, unknown>).site : undefined;
  return { granted: true, until: result.until, space: { width: 0, height: 0 }, target: { kind: "tabs" }, ...(typeof site === "string" && site ? { site } : {}) };
}

function readGrant(result: Record<string, unknown>): Grant | undefined {
  const space = result.space as Record<string, unknown> | undefined;
  if (result.granted !== true || typeof result.until !== "number" || typeof space?.width !== "number" || typeof space.height !== "number") return undefined;
  const auto = readSessionAuto(result.auto);
  return { granted: true, until: result.until, space: { width: space.width, height: space.height }, target: readTarget(result.target), ...(auto ? { auto } : {}) };
}

/** What the device says it shared; a device that does not say shared the screen. */
function readTarget(v: unknown): Target {
  const t = (v ?? {}) as Record<string, unknown>;
  if (t.kind !== "window") return { kind: "screen" };
  return { kind: "window", ...(typeof t.app === "string" ? { app: t.app } : {}), ...(typeof t.title === "string" ? { title: t.title } : {}) };
}
