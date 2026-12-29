/**
 * The wire between KOS and a device, as docs/computer.md specifies it.
 *
 * Everything here is data and pure functions: what each message looks like,
 * what is signed, and how a frame is read. The device app on the other end
 * is written in another language against the same document, so the shapes
 * are kept literal rather than clever.
 */

import type { StepEnd } from "@kos/shared";

import { readBuild, type Build } from "./builds.js";

export const PROTOCOL_VERSION = 1;

/**
 * The version of the element index this side speaks (docs/computer.md, The
 * element index). A device says in its hello which it speaks; one that says
 * none is asked for pictures alone, as an older KOS asks every device.
 */
export const INDEX_VERSION = 1;

/**
 * The version of `screen.watch` this side speaks (docs/computer.md, Watching
 * the screen). A device says in its hello which it speaks; one that says
 * none is never asked to stream, and is looked at step by step as before.
 */
export const WATCH_VERSION = 1;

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

/** What a paired Chrome is besides the owner's own: KOS's cloud browser, set by the code it paired with, never by the device. */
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
  /** The session the device held when its line last dropped: still live, or lost while it was away and why. */
  session?: HeldSession;
  /** The version of the element index the device answers a look with; absent from one that only sends pictures. */
  index?: number;
  /** The version of standing grants the device keeps; absent for one that asks every session and says nothing of what it allowed. */
  grants?: number;
  /** The version of `screen.watch` the device streams its screen by; absent from one that is only looked at. */
  watch?: number;
  /** The version of `chat.status`'s story in pieces (`keep`, `more`) the device takes; absent for one told the whole each time. */
  story?: number;
  /** The version of an ask's `blocks` the device draws; one that says none is sent them as steps, under a title that says all it can. */
  blocks?: number;
  /** The version of the mark a yes given by a key carries (`keyed` of `chat.decide`); absent for an app that never says. */
  keyed?: number;
  /** The device says where every yes was given (`from` of a decision); absent for an app that says none, whose silence is the card's. */
  places?: number;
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
  /** This KOS shows devices its chats: one that has not shown a device its chat yet is only slow to, as while it starts. */
  chat: true;
  /** This KOS reads where a yes was given (`from`): to one that does not say so a device names none, and takes its yes on the card alone. */
  places: 1;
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
  /** The owner has KOS paused on the device: not a no to what was asked. */
  | "paused_here"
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
  | "stale"
  | "not_here"
  | "key"
  | "away";

export interface Reply {
  t: "reply";
  id: number;
  ok: boolean;
  result?: Record<string, unknown>;
  error?: { code: ErrorCode | string; message: string };
}

export type EventName = "session.paused" | "session.resumed" | "session.scrolled" | "session.extended" | "session.ended";

export type EndReason = "owner" | "expired" | "idle" | "quit" | "host" | "window" | "away" | "detached" | "restarted";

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
  | "screen.watch"
  | "screen.unwatch"
  | "pointer.move"
  | "pointer.click"
  | "pointer.drag"
  | "pointer.scroll"
  | "keys.type"
  | "keys.press"
  | "keys.focus"
  | "keys.secret"
  | "element.act"
  | "element.at"
  | "app.open"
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
 * beside the panel, read when the chat asks. `chat.show` carries `running:
 * true` while a turn runs in the chat it shows, and is without it otherwise,
 * or from an older KOS: the turn itself is told right after.
 */
export type PanelMethod =
  | "chat.show"
  | "chat.status"
  | "chat.ask"
  | "chat.settled"
  | "chat.standing"
  | "chat.unqueued"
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
 * epoch milliseconds, absent for one kept before lines kept their time. A
 * step's `end` is how it ended when it did not simply run; `failed`
 * goes beside every `end`, for an app from before it, which would draw the
 * step as one that ran; an app that knows `end` reads it first. `line` is the
 * number `chat.rewind` names one of the owner's own messages by, beside its
 * `at`; absent for one that may not be said again: a guest's, one another
 * chat passed on, one from before lines kept their time.
 */
export type PanelMessage =
  | { role: "you"; text: string; line?: number; mid?: string; files?: string[]; quote?: { text: string; from: string }; at?: number }
  | { role: "kos"; text: string; at?: number }
  | { role: "note"; text: string; at?: number }
  | { role: "steps"; steps: { summary: string; failed?: true; end?: StepEnd; frame?: number; ms?: number }[] };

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
  /** A computer's: what the owner allowed on it, this time or always, whose ordinary steps are not asked one by one. */
  auto?: SessionAuto;
}

/**
 * What a computer's owner allowed a session on the device, by its ask or
 * by a standing grant kept there: the whole screen, or one app by bundle
 * id. Only the device says it; KOS sends nothing that makes or widens one.
 */
export type SessionAuto = { screen: true } | { app: string };

/** The version of standing grants this KOS reads in a hello and in `session.begin`'s `auto`. */
export const GRANTS_VERSION = 1;

/** `auto` as a computer sent it: the screen, or one app; anything else is none. */
export function readSessionAuto(v: unknown): SessionAuto | undefined {
  if (!isObject(v)) return undefined;
  if (v.screen === true) return { screen: true };
  return isString(v.app) && v.app.length > 0 && v.app.length <= 200 && !/\s/.test(v.app) ? { app: v.app } : undefined;
}

/** What `screen.capture` answers. */
export interface Capture {
  /** The picture; none when the look asked for the index alone, or with the picture only where the index is thin. */
  image?: string;
  mediaType: string;
  width: number;
  height: number;
  cursor: Point;
  app?: { name: string; bundle?: string };
  /** A web page is blacked out whole: a field KOS typed a secret into was hidden by it, until it moves on. */
  pageMasked?: boolean;
  /** A fingerprint of the screen as pictured, sent with an index: two looks with one digest show the same screen. */
  digest?: string;
  /** What is on the screen, in words, when the look asked for it. */
  index?: ScreenIndex;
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

/** What an indexed element is, in the words every surface uses for it: a control's take a ref, `text` and `heading` are only read. */
export const INDEX_ROLES = [
  "button",
  "link",
  "textbox",
  "searchbox",
  "combobox",
  "checkbox",
  "radio",
  "switch",
  "slider",
  "spinbutton",
  "menuitem",
  "tab",
  "option",
  "treeitem",
  "row",
  "cell",
  "text",
  "heading",
] as const;
export type IndexRole = (typeof INDEX_ROLES)[number];

/** How an indexed element stands right now. */
export const INDEX_STATES = ["disabled", "focused", "checked", "unchecked", "mixed", "selected", "expanded", "collapsed", "secure", "default"] as const;
export type IndexState = (typeof INDEX_STATES)[number];

/** One thing on the screen: a control with its ref and frame, or words (no ref) that are read and never acted on. */
export interface IndexElement {
  ref?: string;
  role: IndexRole;
  name?: string;
  /** What a field holds; never a secure field's, nor one a secret was typed into. */
  value?: string;
  states?: IndexState[];
  /** Where it is, in the session's space; a control's only. */
  frame?: Region;
  /** The dialog or sheet it sits in, by name. */
  dialog?: string;
  /** The open menu it sits in, by name. */
  menu?: string;
}

/** `screen.capture`'s `index`: the front window in words, capped and trimmed by the device. */
export interface ScreenIndex {
  elements: IndexElement[];
  /** How many controls there were before the cap. */
  total: number;
  /** The window indexed, by its title. */
  window?: string;
  /** The app's menus, by name, for a pick by path ("File > Save"). */
  menus?: string[];
  /** The words were cut at the budget. */
  cut?: boolean;
  /** The index says little of what the screen shows (a canvas, a game, a video): the picture carries it. */
  thin?: boolean;
  /** The app in front is hidden from KOS: nothing of it is listed. */
  hidden?: boolean;
  /**
   * What has the keyboard, and the button Return presses, as the device will
   * check a key against them. Said apart from the list, since either may be
   * something the list left out; present, even empty, from a device that says them.
   */
  keys?: { focused?: IndexTarget; default?: IndexTarget };
}

/** A control by what it is and what it is called: how a device says what is at a point or has the keyboard, and what KOS sends back as `expect`. */
export interface IndexTarget {
  role: string;
  name?: string;
}

function readIndexTarget(v: unknown): IndexTarget | undefined {
  if (!isObject(v) || !isString(v.role) || !(INDEX_ROLES as readonly string[]).includes(v.role)) return undefined;
  const name = oneLine(v.name, INDEX_MAX.name);
  return { role: v.role, ...(name ? { name } : {}) };
}

/** `element.at`'s answer: the control the index would list at the point, named or not; undefined for nothing. */
export function readElementAt(result: unknown): IndexTarget | undefined {
  return isObject(result) ? readIndexTarget(result.element) : undefined;
}

/** The most an index is read to, whatever a device sends: its own budget is smaller. */
const INDEX_MAX = { elements: 400, name: 400, value: 400, group: 100, menus: 30 } as const;
const REF_RE = /^e[1-9][0-9]{0,6}$/;

/** A device's words as one line, cut: control characters go, since a line is what the model reads. */
function oneLine(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return undefined;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function readRegion(v: unknown): Region | undefined {
  if (!isObject(v)) return undefined;
  const { x, y, width, height } = v;
  if (![x, y, width, height].every((n) => typeof n === "number" && Number.isFinite(n))) return undefined;
  if ((width as number) <= 0 || (height as number) <= 0) return undefined;
  return { x: x as number, y: y as number, width: width as number, height: height as number };
}

/**
 * A device's index, read and checked: an element that is not one this side
 * knows (its role, its ref's shape, a control with no frame) is left out
 * rather than half-trusted, and every word is cut to a line. Undefined when
 * there is no index to read.
 */
export function readIndex(v: unknown): ScreenIndex | undefined {
  if (!isObject(v) || !Array.isArray(v.elements)) return undefined;
  const elements: IndexElement[] = [];
  const seen = new Set<string>();
  for (const raw of v.elements.slice(0, INDEX_MAX.elements)) {
    if (!isObject(raw) || !isString(raw.role) || !(INDEX_ROLES as readonly string[]).includes(raw.role)) continue;
    const role = raw.role as IndexRole;
    const name = oneLine(raw.name, INDEX_MAX.name);
    const words = role === "text" || role === "heading";
    if (words) {
      if (name) elements.push({ role, name, ...groupOf(raw) });
      continue;
    }
    const frame = readRegion(raw.frame);
    if (!isString(raw.ref) || !REF_RE.test(raw.ref) || seen.has(raw.ref) || !frame) continue;
    seen.add(raw.ref);
    const value = oneLine(raw.value, INDEX_MAX.value);
    const states = Array.isArray(raw.states) ? (INDEX_STATES as readonly string[]).filter((s) => (raw.states as unknown[]).includes(s)) as IndexState[] : [];
    elements.push({
      ref: raw.ref,
      role,
      ...(name ? { name } : {}),
      // A secure field's value is never sent; one that came anyway is not read.
      ...(value && !states.includes("secure") ? { value } : {}),
      ...(states.length ? { states } : {}),
      frame,
      ...groupOf(raw),
    });
  }
  const window = oneLine(v.window, INDEX_MAX.group);
  const menus = Array.isArray(v.menus) ? v.menus.slice(0, INDEX_MAX.menus).map((m) => oneLine(m, 40)).filter((m): m is string => m !== undefined) : [];
  const controls = elements.filter((e) => e.ref !== undefined).length;
  return {
    elements,
    total: typeof v.total === "number" && Number.isFinite(v.total) ? Math.max(controls, Math.floor(v.total)) : controls,
    ...(window ? { window } : {}),
    ...(menus.length ? { menus } : {}),
    ...(v.cut === true ? { cut: true } : {}),
    ...(v.thin === true ? { thin: true } : {}),
    ...(v.hidden === true ? { hidden: true } : {}),
    ...(isObject(v.keys) ? { keys: keysOf(v.keys) } : {}),
  };
}

function keysOf(raw: Record<string, unknown>): NonNullable<ScreenIndex["keys"]> {
  const focused = readIndexTarget(raw.focused);
  const standing = readIndexTarget(raw.default);
  return { ...(focused ? { focused } : {}), ...(standing ? { default: standing } : {}) };
}

function groupOf(raw: Record<string, unknown>): { dialog?: string; menu?: string } {
  const dialog = oneLine(raw.dialog, INDEX_MAX.group);
  const menu = oneLine(raw.menu, INDEX_MAX.group);
  return { ...(dialog ? { dialog } : {}), ...(menu ? { menu } : {}) };
}

const END_REASONS: readonly string[] = ["owner", "expired", "idle", "quit", "host", "window", "away", "detached", "restarted"] satisfies EndReason[];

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
        ...(held ? { session: held } : {}),
        ...(typeof raw.index === "number" && Number.isInteger(raw.index) && raw.index > 0 ? { index: raw.index } : {}),
        ...(typeof raw.grants === "number" && Number.isInteger(raw.grants) && raw.grants > 0 ? { grants: raw.grants } : {}),
        ...(typeof raw.watch === "number" && Number.isInteger(raw.watch) && raw.watch > 0 ? { watch: raw.watch } : {}),
        ...(typeof raw.story === "number" && Number.isInteger(raw.story) && raw.story > 0 ? { story: raw.story } : {}),
        ...(typeof raw.blocks === "number" && Number.isInteger(raw.blocks) && raw.blocks > 0 ? { blocks: raw.blocks } : {}),
        ...(typeof raw.places === "number" && Number.isInteger(raw.places) && raw.places > 0 ? { places: raw.places } : {}),
        ...(typeof raw.keyed === "number" && Number.isInteger(raw.keyed) && raw.keyed > 0 ? { keyed: raw.keyed } : {}),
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
