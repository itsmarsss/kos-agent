/**
 * The wire between KOS and a device, as docs/computer.md specifies it.
 *
 * Everything here is data and pure functions: what each message looks like,
 * what is signed, and how a frame is read. The device app on the other end
 * is written in another language against the same document, so the shapes
 * are kept literal rather than clever.
 */

import { readBuild, type Build } from "./builds.js";

export const PROTOCOL_VERSION = 1;

/** The path a device's WebSocket opens. */
export const SOCKET_PATH = "/api/devices/socket";

/** The largest frame either side accepts: a full-screen capture is well under it. */
export const MAX_FRAME_BYTES = 16 * 1024 * 1024;

export const CLOSE = {
  malformed: 4001,
  unauthorized: 4003,
  replaced: 4009,
  version: 4010,
} as const;

export type Consent = "device" | "kos";

/** What a paired Chrome is besides the owner's own: KOS's cloud browser, which runs beside KOS on its server. */
export type DeviceRole = "cloud";

export interface Permissions {
  screen: boolean;
  input: boolean;
  /** A browser's: it may work in tabs. */
  tabs?: boolean;
}

/** The platform KOS for Chrome says it is: a Chrome, which offers tabs rather than a screen. */
export const BROWSER_PLATFORM = "chrome";

/** The platform KOS for iPhone says it is: a phone, which only chats, and offers KOS no screen. */
export const PHONE_PLATFORM = "ios";

export interface Display {
  id: number;
  width: number;
  height: number;
  scale: number;
  main: boolean;
}

export interface AppInfo {
  version: string;
  platform: string;
  os: string;
}

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Region extends Point, Size {}

/** What a device says it is when it connects, and again (as `state`) when that changes. */
export interface DeviceState {
  consent: Consent;
  permissions: Permissions;
  displays: Display[];
}

export interface Challenge {
  t: "challenge";
  protocol: number;
  nonce: string;
}

export interface Hello extends DeviceState {
  t: "hello";
  protocol: number;
  device: string;
  nonce: string;
  signature: string;
  app: AppInfo;
  /** The build of the app, as stamped when it was built; an app that sends none, or none that reads, is of a build KOS does not know. */
  build?: Build;
  /** A Chrome's: how it was installed (`development` is Load unpacked, the only kind a reload brings new code to). */
  install?: string;
  /** KOS for Mac's proof that it runs on the computer KOS runs on (keys.ts, hereProof). */
  here?: string;
  /** A Chrome's: `cloud` when it is KOS's cloud browser, a Chromium on KOS's server rather than the owner's own. */
  role?: DeviceRole;
  /** The session the device held when its line last dropped: still live, or lost while it was away and why. */
  session?: HeldSession;
}

/** A session a device says in its hello it held: `ended` when it lost it while away (its worker restarted, its wait for the line ran out). */
export interface HeldSession {
  id: string;
  ended?: EndReason;
  /** Whether the owner has it taken over now: a Hand back made while the line was down is heard this way. */
  paused?: boolean;
}

export interface Welcome {
  t: "welcome";
  name: string;
  signature: string;
  /** To a Mac that proved it is here: KOS's proof that it is the KOS on this computer (keys.ts, hostHereProof). */
  here?: string;
}

export interface StateUpdate extends Partial<DeviceState> {
  t: "state";
}

export interface Call {
  t: "call";
  id: number;
  method: Method;
  params: Record<string, unknown>;
}

export type ErrorCode =
  | "no_session"
  | "paused"
  | "busy"
  | "denied"
  | "permission"
  | "secure_input"
  | "hidden_app"
  | "bad_request"
  | "internal"
  | "target"
  | "origin"
  | "field"
  | "secret_field"
  | "partial"
  | "not_here"
  | "key";

export interface Reply {
  t: "reply";
  id: number;
  ok: boolean;
  result?: Record<string, unknown>;
  error?: { code: ErrorCode | string; message: string };
}

export type EventName = "session.paused" | "session.resumed" | "session.scrolled" | "session.extended" | "session.ended";

export type EndReason = "owner" | "expired" | "idle" | "quit" | "host" | "window" | "detached" | "restarted";

export interface DeviceEvent {
  t: "event";
  name: EventName | string;
  data: Record<string, unknown>;
}

export type Method =
  | "session.begin"
  | "session.end"
  | "session.status"
  | "screen.capture"
  | "pointer.move"
  | "pointer.click"
  | "pointer.drag"
  | "pointer.scroll"
  | "keys.type"
  | "keys.press"
  | "keys.focus"
  | "keys.secret"
  | "tabs.list"
  | "tabs.open"
  | "tabs.close"
  | "cdp.send"
  | "cdp.batch"
  | "secret.fill"
  | "secret.picture"
  | "tab.origins"
  | "clipboard.read"
  | "vault.key"
  | "vault.unwrap"
  | PanelMethod;

/**
 * What KOS says to a Chrome's side panel, outside any session: the chat as it
 * stands, the turn's steps as they happen, an approval to decide there, the
 * chats it may switch to and the models it may answer with, and the page
 * beside the panel, read when the chat asks.
 */
export type PanelMethod =
  | "chat.show"
  | "chat.status"
  | "chat.ask"
  | "chat.settled"
  | "chat.chats"
  | "chat.models"
  | "chat.mentions"
  | "chat.glance"
  | "chat.artifacts"
  | "chat.artifact"
  | "chat.read"
  | "dashboard.reply"
  | "page.read";

/**
 * One line of the panel's chat: the owner's words, KOS's, a note, or the
 * steps a turn took. `at` is when a line of words was written to the chat,
 * epoch milliseconds, absent for one kept before lines kept their time.
 */
export type PanelMessage =
  | { role: "you"; text: string; files?: string[]; quote?: { text: string; from: string }; at?: number }
  | { role: "kos"; text: string; at?: number }
  | { role: "note"; text: string; at?: number }
  | { role: "steps"; steps: { summary: string; failed?: true; frame?: number; ms?: number }[] };

/** A device whose host may put it to sleep keeps the connection with these. */
export interface Ping {
  t: "ping";
}

/**
 * The owner unpaired the device on the device itself. KOS forgets it, as
 * Remove on the dashboard does; otherwise the device stayed listed, offline,
 * long after the owner had let it go.
 */
export interface Unpair {
  t: "unpair";
}

/** What a device sends once it is in. */
export type FromDevice = Hello | StateUpdate | Reply | DeviceEvent | Ping | Unpair;

/** What a session works in: the whole screen, one window of one app, or a browser's tabs. */
export interface Target {
  kind: "screen" | "window" | "tabs";
  app?: string;
  title?: string;
}

/** What `session.begin` answers when the owner allows it. */
export interface Grant {
  granted: true;
  until: number;
  space: Size;
  target: Target;
  /** A Chrome's: the site the owner let the session act on without asking each step. */
  site?: string;
}

/** What `screen.capture` answers. */
export interface Capture {
  image: string;
  mediaType: string;
  width: number;
  height: number;
  cursor: Point;
  app?: { name: string; bundle?: string };
  /** A web page is blacked out whole: a field KOS typed a secret into was hidden by it, until it moves on. */
  pageMasked?: boolean;
}

/** The bytes a device signs to prove its key: KOS's nonce, bound to the device's id. */
export function deviceProof(hostNonce: string, deviceId: string): string {
  return `kos-device/${PROTOCOL_VERSION}|device|${hostNonce}|${deviceId}`;
}

/** The bytes KOS signs to prove its key: the device's nonce, bound to the same id. */
export function hostProof(deviceNonce: string, deviceId: string): string {
  return `kos-device/${PROTOCOL_VERSION}|host|${deviceNonce}|${deviceId}`;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === "string";
const isBool = (v: unknown): v is boolean => typeof v === "boolean";

/** A computer's grants, or a browser's: one that says it offers tabs need not speak of a screen. */
function readPermissions(v: unknown): Permissions | undefined {
  if (!isObject(v)) return undefined;
  if (v.tabs === true && v.screen === undefined && v.input === undefined) return { screen: false, input: false, tabs: true };
  if (!isBool(v.screen) || !isBool(v.input) || (v.tabs !== undefined && !isBool(v.tabs))) return undefined;
  return { screen: v.screen, input: v.input, ...(v.tabs !== undefined ? { tabs: v.tabs } : {}) };
}

function readDisplays(v: unknown): Display[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: Display[] = [];
  for (const d of v) {
    if (!isObject(d)) return undefined;
    const { id, width, height, scale, main } = d;
    if (typeof id !== "number" || typeof width !== "number" || typeof height !== "number" || typeof scale !== "number" || !isBool(main)) return undefined;
    out.push({ id, width, height, scale, main });
  }
  return out;
}

const END_REASONS: readonly string[] = ["owner", "expired", "idle", "quit", "host", "window", "detached", "restarted"] satisfies EndReason[];

/** Why a device says a session ended; any other word is KOS's own end of it, `host`. */
export function readEndReason(v: unknown): EndReason {
  return isString(v) && END_REASONS.includes(v) ? (v as EndReason) : "host";
}

/** The session a hello says the device held; a malformed one is as none, never a reason to refuse the line. */
function readHeld(v: unknown): HeldSession | undefined {
  // An id as KOS makes them: anything else is no session KOS gave, and is not echoed into a log or a call.
  if (!isObject(v) || !isString(v.id) || !/^[A-Za-z0-9_-]{1,64}$/.test(v.id)) return undefined;
  return { id: v.id, ...(v.ended !== undefined ? { ended: readEndReason(v.ended) } : {}), ...(typeof v.paused === "boolean" ? { paused: v.paused } : {}) };
}

function readConsent(v: unknown): Consent | undefined {
  return v === "device" || v === "kos" ? v : undefined;
}

/**
 * One frame from a device, read and checked. Anything that is not a message
 * this side understands is undefined: the socket is closed as malformed
 * rather than half-trusted.
 */
export function readFrame(text: string): FromDevice | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObject(raw)) return undefined;
  switch (raw.t) {
    case "hello": {
      const permissions = readPermissions(raw.permissions);
      const displays = readDisplays(raw.displays);
      const consent = readConsent(raw.consent);
      const build = readBuild(raw.build);
      const held = readHeld(raw.session);
      const app = raw.app;
      if (typeof raw.protocol !== "number" || !isString(raw.device) || !isString(raw.nonce) || !isString(raw.signature)) return undefined;
      if (!permissions || !displays || !consent || !isObject(app) || !isString(app.version) || !isString(app.platform) || !isString(app.os)) return undefined;
      return {
        t: "hello",
        protocol: raw.protocol,
        device: raw.device,
        nonce: raw.nonce,
        signature: raw.signature,
        app: { version: app.version, platform: app.platform, os: app.os },
        ...(build ? { build } : {}),
        ...(isString(raw.install) && raw.install.length <= 20 ? { install: raw.install } : {}),
        ...(isString(raw.here) && raw.here.length <= 64 ? { here: raw.here } : {}),
        ...(raw.role === "cloud" ? { role: "cloud" as const } : {}),
        ...(held ? { session: held } : {}),
        consent,
        permissions,
        displays,
      };
    }
    case "state": {
      const update: StateUpdate = { t: "state" };
      if (raw.consent !== undefined) {
        const consent = readConsent(raw.consent);
        if (!consent) return undefined;
        update.consent = consent;
      }
      if (raw.permissions !== undefined) {
        const permissions = readPermissions(raw.permissions);
        if (!permissions) return undefined;
        update.permissions = permissions;
      }
      if (raw.displays !== undefined) {
        const displays = readDisplays(raw.displays);
        if (!displays) return undefined;
        update.displays = displays;
      }
      return update;
    }
    case "reply": {
      if (typeof raw.id !== "number" || !isBool(raw.ok)) return undefined;
      const reply: Reply = { t: "reply", id: raw.id, ok: raw.ok };
      if (isObject(raw.result)) reply.result = raw.result;
      if (isObject(raw.error)) {
        reply.error = { code: String(raw.error.code ?? "internal"), message: String(raw.error.message ?? "") };
      }
      return reply;
    }
    case "ping":
      return { t: "ping" };
    case "unpair":
      return { t: "unpair" };
    case "event": {
      if (!isString(raw.name) || !isObject(raw.data)) return undefined;
      return { t: "event", name: raw.name, data: raw.data };
    }
    default:
      return undefined;
  }
}
