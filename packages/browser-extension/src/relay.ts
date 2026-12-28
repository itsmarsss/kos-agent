import { CallError } from "./protocol.js";

/**
 * What KOS may ask of a tab, and hear from it.
 *
 * KOS's hands drive a page with a few dozen DevTools commands: read the
 * page, aim the pointer and keys, go places. Those are the only ones the
 * extension passes on. A command that reaches past the tab (the browser,
 * its other tabs, every site's cookies, downloads, the file system) is not
 * on the list, and a navigation goes only to the web.
 */
export const COMMANDS: ReadonlySet<string> = new Set([
  "Accessibility.getFullAXTree",
  "DOM.describeNode",
  "DOM.focus",
  "DOM.getBoxModel",
  "DOM.getContentQuads",
  "DOM.getDocument",
  "DOM.getFrameOwner",
  "DOM.getNodeForLocation",
  "DOM.resolveNode",
  "DOM.scrollIntoViewIfNeeded",
  "Input.dispatchDragEvent",
  "Input.dispatchKeyEvent",
  "Input.dispatchMouseEvent",
  "Input.insertText",
  "Input.setInterceptDrags",
  "Inspector.enable",
  "Network.enable",
  "Page.captureScreenshot",
  "Page.createIsolatedWorld",
  "Page.enable",
  "Page.getFrameTree",
  "Page.getLayoutMetrics",
  "Page.getNavigationHistory",
  "Page.handleJavaScriptDialog",
  "Page.navigate",
  "Page.navigateToHistoryEntry",
  "Page.reload",
  "Page.setLifecycleEventsEnabled",
  "Runtime.callFunctionOn",
  "Runtime.evaluate",
  "Runtime.getProperties",
  "Runtime.releaseObject",
  "Runtime.releaseObjectGroup",
]);

/**
 * What KOS may ask of a frame's own session (a frame of another process,
 * handframes.ts): reading it and running its hands' scripts in it. Going
 * places, input, pictures and dialogs are the tab's, which sends input on to
 * whichever frame is under the pointer or has the keyboard.
 */
const FRAME_COMMANDS: ReadonlySet<string> = new Set([
  "Accessibility.getFullAXTree",
  "DOM.describeNode",
  "DOM.focus",
  "DOM.getBoxModel",
  "DOM.getContentQuads",
  "DOM.getDocument",
  "DOM.getFrameOwner",
  "DOM.getNodeForLocation",
  "DOM.resolveNode",
  "DOM.scrollIntoViewIfNeeded",
  "Page.createIsolatedWorld",
  "Page.getFrameTree",
  "Runtime.callFunctionOn",
  "Runtime.evaluate",
  "Runtime.getProperties",
  "Runtime.releaseObject",
  "Runtime.releaseObjectGroup",
]);

/** Refused unless a command may go to a frame's own session. */
export function checkFrameCommand(method: string): void {
  if (!FRAME_COMMANDS.has(method)) throw new CallError("method", `${method} goes to the tab, not to one of its frames`);
}

/** Commands whose answer is the page's DOM, through shadow roots: user-agent ones are taken out of it (withoutFieldText). */
const DOM_READS: ReadonlySet<string> = new Set(["DOM.getDocument", "DOM.describeNode"]);

type DomAnswer = { shadowRootType?: unknown; children?: DomAnswer[]; shadowRoots?: DomAnswer[]; contentDocument?: DomAnswer; templateContent?: DomAnswer };

/**
 * An answer of the page's DOM without the browser's own shadow roots: an
 * input's holds the text in it as a text node, so a password the owner or
 * KOS typed would cross to KOS with every read of the tree. KOS's hands
 * read neither the text nor anything else in them.
 */
export function withoutFieldText(method: string, answer: Record<string, unknown>): Record<string, unknown> {
  if (!DOM_READS.has(method)) return answer;
  const strip = (n: DomAnswer | undefined): void => {
    if (!n) return;
    if (n.shadowRoots) n.shadowRoots = n.shadowRoots.filter((r) => r.shadowRootType !== "user-agent");
    for (const child of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) strip(child);
    strip(n.contentDocument);
    strip(n.templateContent);
  };
  strip((answer["root"] ?? answer["node"]) as DomAnswer | undefined);
  return answer;
}

/** Events KOS's hands listen for; the rest stay in the browser. */
const EVENTS: ReadonlySet<string> = new Set([
  "Input.dragIntercepted",
  "Inspector.targetCrashed",
  "Network.dataReceived",
  "Network.loadingFailed",
  "Network.loadingFinished",
  "Network.requestWillBeSent",
  "Network.responseReceived",
  "Page.frameNavigated",
  "Page.frameStartedLoading",
  "Page.frameStoppedLoading",
  "Page.javascriptDialogOpening",
  "Page.lifecycleEvent",
  "Page.navigatedWithinDocument",
]);

/** Addresses a tab may be sent to: the web, and a blank page. */
export function isWebUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) || url === "about:blank";
}

/**
 * A page a tab may be on for KOS to drive it: a web address or a blank
 * page, a blob of a web page's own, or the page Chrome shows for one that
 * would not load. Not one of Chrome's own pages or an extension's.
 */
export function isWebPage(url: string): boolean {
  return isWebUrl(url) || /^blob:https?:\/\//i.test(url) || url.startsWith("chrome-error://chromewebdata/");
}

/** A url's host as compared, and its port, its scheme's when it names none; undefined for one that is not http(s). */
function placeOf(url: string): { host: string; port: number } | undefined {
  let at: URL;
  try {
    at = new URL(url.replace(/^(blob|filesystem):/i, ""));
  } catch {
    return undefined;
  }
  if (at.protocol !== "http:" && at.protocol !== "https:") return undefined;
  const host = at.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  return { host: loopback(host) ? LOOPBACK : host, port: Number(at.port || (at.protocol === "https:" ? 443 : 80)) };
}

/** Every name for this machine, as one: KOS paired as 127.0.0.1 is the same KOS at localhost. */
const LOOPBACK = "loopback";

/** Whether a host is this machine: localhost and its subdomains, 127.0.0.0/8, ::1. */
function loopback(host: string): boolean {
  return host === "localhost" || host.endsWith(".localhost") || /^127\.\d+\.\d+\.\d+$/.test(host) || host === "::1" || host === "0:0:0:0:0:0:0:1";
}

/** A loopback name or an address: many programs answer on one, each on its own port. */
function sharedHost(host: string): boolean {
  return host === LOOPBACK || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":");
}

/**
 * Whether a page is a paired KOS's own: its dashboard, its API or its
 * sites. A name KOS is reached by (a tailnet's, a tunnel's) is KOS's on
 * every port, its sites beside its dashboard. On a loopback name or an
 * address, where the owner's other programs answer too, only the paired
 * origin's port and the sites' after it (KOS's default) are. KOS never
 * drives its own pages in the owner's Chrome, where the owner is signed in
 * to them: an injected step could approve its own asks.
 */
export function isKosPage(url: string, kos: readonly string[]): boolean {
  const page = placeOf(url);
  if (!page) return false;
  return kos.some((k) => {
    const paired = placeOf(k);
    if (!paired || paired.host !== page.host) return false;
    return !sharedHost(page.host) || page.port === paired.port || page.port === paired.port + 1;
  });
}

/** The world KOS's hands make for their page-side scripts (WORLD in packages/browser/src/page.ts): the one world KOS may make. */
export const HANDS_WORLD = "kos-hands";

/** The world the overlay runs in, whose binding speaks for the owner (Take over, Hand back, Stop). */
export const OVERLAY_WORLD = "kos";

/**
 * A command checked before it reaches the tab: on the list, and if it
 * navigates, to the web. A world KOS makes is its hands' own, by that name
 * and with no more reach than the page's. Which worlds its script may run
 * in is the tab's Worlds' to say.
 */
export function checkCommand(method: string, params: Record<string, unknown>): void {
  if (!COMMANDS.has(method)) throw new CallError("method", `${method} is not one the extension passes on`);
  if (method === "Page.navigate") {
    const url = params["url"];
    if (typeof url !== "string" || !isWebUrl(url)) throw new CallError("url", "only web pages (http and https) open in your Chrome");
  }
  if (method === "Input.dispatchKeyEvent" && pastes(params)) throw new CallError("method", "a paste is refused in your Chrome: it would hand KOS whatever is on your clipboard; type the text instead");
  // The browser's own shadow roots hold each field's text: a node found at a point is never one inside them.
  if (method === "DOM.getNodeForLocation") params["includeUserAgentShadowDOM"] = false;
  if (method === "Page.createIsolatedWorld") {
    if (params["worldName"] !== HANDS_WORLD) throw new CallError("method", `the only world KOS may make is ${HANDS_WORLD}`);
    if (params["grantUniveralAccess"] !== undefined && params["grantUniveralAccess"] !== false) throw new CallError("method", "a world KOS makes has no more reach than the page");
  }
}

/** Modifier bits as Input.dispatchKeyEvent takes them. */
const CONTROL = 2;
const META = 4;
const SHIFT = 8;

/** Whether a key event pastes: by an editing command, Control or Meta with V, or Shift with Insert. */
function pastes(params: Record<string, unknown>): boolean {
  const commands = Array.isArray(params["commands"]) ? params["commands"] : [];
  if (commands.some((c) => typeof c === "string" && /^paste/i.test(c))) return true;
  const modifiers = typeof params["modifiers"] === "number" ? params["modifiers"] : 0;
  const key = typeof params["key"] === "string" ? params["key"].toLowerCase() : "";
  const code = typeof params["code"] === "string" ? params["code"] : "";
  const vk = params["windowsVirtualKeyCode"];
  if ((modifiers & (CONTROL | META)) !== 0 && (key === "v" || code === "KeyV" || vk === 86)) return true;
  return (modifiers & SHIFT) !== 0 && (key === "insert" || code === "Insert" || vk === 45);
}

/** What a world in a tab is: the page's own or KOS's hands', which KOS may reach; the overlay's, or another's (an extension's), which it may not. */
type WorldKind = "page" | "hands" | "overlay" | "other";

/** Worlds gone from a tab that are still told apart from ones not heard of yet, at most. */
const GONE_MAX = 1_000;

/** The world an object lives in, from its id (isolate.context.object, as V8 writes it); undefined for an id not of that form. */
function worldOfObject(objectId: string): number | undefined {
  const parts = /^-?\d+\.(\d+)\.\d+$/.exec(objectId);
  return parts ? Number(parts[1]) : undefined;
}

/**
 * A tab's worlds, as Chrome said it made them (Runtime.executionContextCreated):
 * KOS's script runs, and its objects are made or reached, only in the
 * page's own worlds and its hands', each one Chrome has said it made. Any
 * other is refused, the overlay's among them, and so is one not heard of.
 */
export class Worlds {
  private readonly ids = new Map<number, WorldKind>();
  private readonly unique = new Map<string, WorldKind>();
  private readonly gone = new Set<number>();
  /** The frame each world is in. */
  private readonly frames = new Map<number, string>();

  /** A world Chrome made, as Runtime.executionContextCreated gives it. */
  made(context: { id?: unknown; uniqueId?: unknown; name?: unknown; auxData?: { isDefault?: unknown; frameId?: unknown } }): void {
    if (typeof context.id !== "number") return;
    const kind: WorldKind =
      context.name === OVERLAY_WORLD ? "overlay" : context.name === HANDS_WORLD ? "hands" : context.auxData?.isDefault === true ? "page" : "other";
    this.ids.set(context.id, kind);
    if (typeof context.auxData?.frameId === "string") this.frames.set(context.id, context.auxData.frameId);
    this.gone.delete(context.id);
    if (typeof context.uniqueId === "string") this.unique.set(context.uniqueId, kind);
  }

  /** A world gone with its document. */
  destroyed(id: number, uniqueId?: string): void {
    if (this.ids.delete(id)) this.gone.add(id);
    this.frames.delete(id);
    if (this.gone.size > GONE_MAX) this.gone.delete(this.gone.values().next().value!);
    if (uniqueId !== undefined) this.unique.delete(uniqueId);
  }

  /** Every world gone at once, as on a navigation. */
  cleared(): void {
    for (const id of [...this.ids.keys()]) this.destroyed(id);
    this.unique.clear();
  }

  /** The frame a world is in, as Chrome said when it made it. */
  frameOf(id: number): string | undefined {
    return this.frames.get(id);
  }

  isOverlay(id: number): boolean {
    return this.ids.get(id) === "overlay";
  }

  /** Whether each world a command names has been heard of, made or gone: one just made may not have been yet. */
  heard(params: Record<string, unknown>): boolean {
    const { ids, unique } = named(params);
    return ids.every((id) => this.ids.has(id) || this.gone.has(id)) && unique.every((u) => this.unique.has(u));
  }

  /** Refused unless each world a command names, by any of the names it may use, is the page's or KOS's hands'. */
  check(params: Record<string, unknown>): void {
    const { ids, unique } = named(params);
    for (const id of ids) reachable(`world ${id}`, this.ids.get(id), this.gone.has(id));
    for (const u of unique) reachable(`world ${u}`, this.unique.get(u), false);
  }
}

/** Refused unless a world is the page's or KOS's hands'; one gone is said to be, as Chrome would. */
function reachable(name: string, kind: WorldKind | undefined, gone: boolean): void {
  if (kind === "page" || kind === "hands") return;
  if (kind === "overlay") throw new CallError("method", "the overlay's world is the extension's own");
  if (kind === "other") throw new CallError("method", `${name} is neither the page's nor KOS's own`);
  if (gone) throw new CallError("cdp", `${name} is gone with its document; make it again`);
  throw new CallError("method", `${name} is not one Chrome has said this tab holds; KOS reaches only the page's world and its own`);
}

/**
 * The worlds a command's parameters name, by each of the names a command
 * may use: each read alone, since a command reads the one it knows and
 * ignores the rest. A name given as anything but what the protocol takes,
 * or an object whose id names no world, is refused, so none slips past by
 * its type.
 */
function named(params: Record<string, unknown>): { ids: number[]; unique: string[] } {
  const ids: number[] = [];
  for (const key of ["contextId", "executionContextId"]) {
    const id = params[key];
    if (id === undefined) continue;
    if (typeof id !== "number") throw new CallError("method", `${key} is a number`);
    ids.push(id);
  }
  const object = params["objectId"];
  if (object !== undefined) {
    const world = typeof object === "string" ? worldOfObject(object) : undefined;
    if (world === undefined) throw new CallError("method", "that object id names no world KOS can tell");
    ids.push(world);
  }
  const unique = params["uniqueContextId"];
  if (unique !== undefined && typeof unique !== "string") throw new CallError("method", "uniqueContextId is a string");
  return { ids, unique: unique === undefined ? [] : [unique] };
}

/**
 * The requests a page's answer waits on, as KOS's hands judge it (AWAITED in
 * packages/browser/src/page.ts): only these cross to KOS, and only the part
 * of them it reads. The rest (pictures, beacons, sockets, streams) and every
 * header stay in the browser.
 */
const AWAITED = new Set(["Document", "Script", "XHR", "Fetch"]);
/** Requests passed on and not ended yet, kept for one tab at most. */
const OPEN_MAX = 1_000;

/**
 * What of an event from a tab goes on to KOS: nothing, or what its hands
 * read of it. `open` is the tab's requests passed on that have not ended, so
 * the end of one is passed on only when its start was.
 */
export function forwarded(method: string, params: Record<string, unknown>, open: Set<string>): Record<string, unknown> | undefined {
  if (!EVENTS.has(method)) return undefined;
  const id = String(params["requestId"] ?? "");
  if (method === "Network.requestWillBeSent") {
    if (!AWAITED.has(String(params["type"] ?? ""))) return undefined;
    open.delete(id);
    open.add(id);
    if (open.size > OPEN_MAX) open.delete(open.values().next().value!);
    return { requestId: id, type: params["type"], timestamp: params["timestamp"], wallTime: params["wallTime"], request: { url: (params["request"] as { url?: unknown } | undefined)?.url } };
  }
  if (method === "Network.loadingFinished" || method === "Network.loadingFailed") return open.delete(id) ? { requestId: id } : undefined;
  // That its response began, and each time more of it came: the id alone, no status, header or byte of it.
  if (method === "Network.responseReceived" || method === "Network.dataReceived") return open.has(id) ? { requestId: id } : undefined;
  return params;
}

/**
 * What may change the page or where it is: KOS's hands (every Input command), going places, the
 * focus and the scroll, a dialog's answer, and running script, which can do
 * anything. None of it while the owner has the tab; a picture, the tree and
 * the page's own reports are reads, and stay open.
 */
const CHANGES_PAGE: ReadonlySet<string> = new Set([
  "Page.navigate",
  "Page.reload",
  "Page.navigateToHistoryEntry",
  "Page.handleJavaScriptDialog",
  "DOM.focus",
  "DOM.scrollIntoViewIfNeeded",
  "Runtime.callFunctionOn",
  "Runtime.evaluate",
]);

export function changesPage(method: string): boolean {
  return method.startsWith("Input.") || CHANGES_PAGE.has(method);
}

/** What lets go of a button or a key that a command put down; none for any other. */
export function releaseOf(method: string, params: Record<string, unknown>): Record<string, unknown> | undefined {
  const { type } = params;
  if (method === "Input.dispatchMouseEvent" && type === "mousePressed") return { ...params, type: "mouseReleased", buttons: 0 };
  if (method !== "Input.dispatchKeyEvent" || (type !== "keyDown" && type !== "rawKeyDown")) return undefined;
  // The words and editing a key does are its press's alone.
  const { text: _text, unmodifiedText: _unmodified, commands: _commands, autoRepeat: _repeat, ...key } = params;
  return { ...key, type: "keyUp" };
}

/** Pointer and key commands, which are KOS's own hands: told apart from the owner's. */
export function isInput(method: string): boolean {
  return method === "Input.dispatchMouseEvent" || method === "Input.dispatchKeyEvent" || method === "Input.insertText" || method === "Input.dispatchDragEvent";
}
