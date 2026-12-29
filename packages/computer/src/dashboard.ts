import { isValidIdentifier, type ApiRequest, type ApiResponse, type ApprovalDecision, type ApprovalHandler, type AuditEntry } from "@kos/harness";
import { ARTIFACT_ID_RE, offCardOf } from "@kos/shared";
import type { CalendarFeed } from "@kos/shared/calendar";

import { ARTIFACT_DOCUMENT_BYTES } from "./artifacts.js";
import { drawnFeed, feedDays } from "./calendarfeed.js";

/**
 * The dashboard's own pages, on a device that has no dashboard: KOS for
 * iPhone. A phone asks one of the dashboard's routes by its path, and the
 * dashboard's own handler answers it, so every page on the phone (Inbox,
 * Projects, Artifacts, Blobs, Files, Memory, Runs, Overview) reads what the
 * dashboard reads, through one door. The door is narrow: the reads listed
 * here with the query keys each takes, and a few named actions with exactly
 * their bodies. Anything else is refused before it reaches the handler.
 */

/** What the host gives a phone's panel: the dashboard's handler, asked as the owner, with no token and no Origin. */
export type PanelDashboard = (req: ApiRequest) => Promise<ApiResponse>;

/**
 * What a named action's body holds: each key's type, `?` when it may be left
 * out. `text?` is a longer string or null (a title, notes, a cleared end),
 * `integers?` a short list of whole numbers (a calendar item's reminders).
 */
type BodyKey = "integer" | "boolean" | "boolean?" | "string" | "string?" | "text?" | "integers?";

/** An approval is decided as the phone's own chat.decide is, never through the handler; the rest go through it. */
type RouteKind = "read" | "action" | "approve" | "deny";

interface Route {
  method: "GET" | "POST";
  /** The path, a `<name>` standing for a segment its check below takes. */
  path: string;
  kind: RouteKind;
  query?: readonly string[];
  /** The most a number in the query may ask for: a phone reads a page's worth, never the dashboard's thousands. */
  caps?: Readonly<Record<string, number>>;
  body?: Readonly<Record<string, BodyKey>>;
  /** What the handler is also told, never what the phone said: Run now's answer once it fires, not once it ends. */
  adds?: Readonly<Record<string, unknown>>;
}

const read = (path: string, query: readonly string[] = [], caps?: Record<string, number>): Route => ({ method: "GET", path, kind: "read", query, ...(caps ? { caps } : {}) });
const action = (path: string, body: Record<string, BodyKey>, kind: RouteKind = "action"): Route => ({ method: "POST", path, kind, body });

/** A KOS-calendar item's fields, as docs/calendar.md gives them; the calendar checks each again. */
const CALENDAR_EVENT: Record<string, BodyKey> = {
  title: "text?",
  kind: "string?",
  start: "string?",
  end: "text?",
  date: "string?",
  endDate: "text?",
  tz: "string?",
  recurrence: "text?",
  reminders: "integers?",
  notes: "text?",
  location: "text?",
};
const CALENDAR_TARGET: Record<string, BodyKey> = { scope: "string?", occurrence: "string?" };

/** The most claims a phone reads at once. */
const DEVICE_MEMORY_MOST = 1000;

/** Every route a phone may ask, and nothing else: reads, and the actions a phone's pages offer. */
const ROUTES: readonly Route[] = [
  read("/api/home"),
  read("/api/inbox"),
  read("/api/approvals"),
  read("/api/approvals/history", ["before", "status", "q", "limit"]),
  read("/api/approvals/history/counts"),
  read("/api/approvals/<digits>"),
  read("/api/projects"),
  read("/api/projects/<slug>/detail"),
  read("/api/artifacts", ["trashed"]),
  read("/api/artifacts/<artifact>/export", ["format", "tab", "theme"]),
  read("/api/agents"),
  // Reading a chat marks it read, as opening it on the dashboard does.
  read("/api/conversations/<conversation>/messages"),
  read("/api/files", ["path"]),
  read("/api/file", ["path"]),
  read("/api/file/text", ["path"]),
  read("/api/file/raw", ["path"]),
  read("/api/file/view", ["path"]),
  // An Office file as the viewers draw it (docs/files.md): JSON, its path through the jail.
  read("/api/file/office", ["path"]),
  read("/api/memory", ["limit"], { limit: DEVICE_MEMORY_MOST }),
  read("/api/memory/trace", ["key"]),
  read("/api/runs", ["limit", "failed"]),
  read("/api/crons"),
  // What the owner keeps, never a value: a reveal or a change is the dashboard's, behind its step-up.
  read("/api/secrets"),
  read("/api/secrets/<secret>/uses", ["limit"]),
  // A one-time code typed on the card rides with the yes; it is never written down with the rest.
  action("/api/approve", { id: "integer", remember: "boolean?", code: "string?", keyed: "boolean?", from: "string?" }, "approve"),
  action("/api/deny", { id: "integer", from: "string?" }, "deny"),
  // A run can take minutes, longer than a phone waits: it is answered once it fires, or why it did not.
  { ...action("/api/crons/run", { id: "integer" }), adds: { wait: false } },
  action("/api/crons/enable", { id: "integer", enabled: "boolean" }),
  action("/api/artifacts/<artifact>/restore", {}),
  // The calendar (docs/calendar.md): the feed, KOS's own events, a task's due, and a refresh of Google's cache.
  read("/api/calendar", ["from", "to", "days", "sources", "cached"]),
  read("/api/calendar/settings"),
  read("/api/calendar/events/<event>"),
  action("/api/calendar/refresh", { from: "string?", to: "string?" }),
  action("/api/calendar/events", CALENDAR_EVENT),
  action("/api/calendar/events/<event>", { ...CALENDAR_EVENT, ...CALENDAR_TARGET }),
  action("/api/calendar/events/<event>/delete", CALENDAR_TARGET),
  // A task's due, dragged on the calendar: its list and number, as its id `task:<list>/<n>` says them.
  action("/api/calendar/tasks/<slug>/<digits>/due", { due: "string" }),
];

/** The longest name one segment of a path may give: a chat's id is the longest KOS makes. */
const SEGMENT_MAX = 160;
const PATH_MAX = 512;
const QUERY_VALUE_MAX = 1024;
/** The longest string a named action's body takes: a one-time code, a date, a zone. */
const BODY_STRING_MAX = 64;
/** The longest `text?`: a calendar item's notes. */
const BODY_TEXT_MAX = 2000;
/** The most whole numbers an `integers?` holds. */
const BODY_INTEGERS_MAX = 5;
/** How many asks one phone may have on the way at once. */
export const DASHBOARD_IN_FLIGHT = 4;
/** How long an ask holds its place: as long as a phone waits on one (KOS for iPhone, 25 s), so both free it together. */
export const DASHBOARD_SLOT_MS = 25_000;
/** The routes that answer a file's bytes, which a phone's line could not take past its bound. */
const FILE_BYTES = new Set(["/api/file/raw", "/api/file/view"]);

/** What each `<name>` in a route's path takes. A chat's id is as KOS makes them: `c…:owner`, `project:garden`, `agent:scout`, `cron:1`. */
const SEGMENTS: Record<string, (s: string) => boolean> = {
  "<digits>": (s) => /^\d{1,15}$/.test(s),
  "<slug>": isValidIdentifier,
  "<artifact>": (s) => ARTIFACT_ID_RE.test(s),
  "<conversation>": (s) => /^[A-Za-z0-9][A-Za-z0-9_.:@+-]*$/.test(s),
  // A vault handle (label slug, dash, four characters) or a KOS_SECRET_* name, lowercased.
  "<secret>": (s) => /^[a-z0-9][a-z0-9_-]{0,63}$/.test(s),
  // A KOS-calendar event, or one occurrence of it.
  "<event>": (s) => /^(local:)?evt_[a-f0-9]{12}(@\d{4}-\d{2}-\d{2})?$/.test(s),
};

/** Which of the routes a device's line may ask (`inScope`): a phone's pages, KOS for Mac's calendar, KOS for Chrome's. */
export type RelayScope = "phone" | "calendar" | "calendar.read";

const refusals = (who: string, it: string) => ({
  notAllowed: `${who} cannot ask the dashboard for that.`,
  query: "That asks the page for something it does not take.",
  body: "That is not what that action takes.",
  outside: "That file is not in the workspace.",
  busy: `${it} is asking for too much at once. Try again in a moment.`,
  tooBig: `That is too big to show ${it === "The phone" ? "on a phone" : "here"}. Open it on the dashboard.`,
  undecided: "Approvals cannot be decided from the phone right now.",
  notDecided: "That ask was not decided: it may be gone, or no longer yours to decide.",
  unread: "KOS could not read the calendar.",
});
const REFUSED: Record<RelayScope, ReturnType<typeof refusals>> = {
  phone: refusals("A phone", "The phone"),
  calendar: refusals("KOS for Mac", "KOS for Mac"),
  "calendar.read": refusals("KOS for Chrome", "KOS for Chrome"),
};

/** How often a minute KOS for Chrome's calendar may have the connected accounts asked; past it, it is answered as they last were. */
export const FEED_READS = 12;

/** An ask let through: the request to make of the handler, and what kind of route it is. */
export interface DashboardAsk {
  kind: RouteKind;
  request: ApiRequest & { method: "GET" | "POST"; url: string };
  /** A named action's body, as checked. */
  body?: Record<string, unknown>;
}

/**
 * Whether a line may ask a route: a phone's every one; KOS for Mac's the
 * calendar's, the one page it draws from the dashboard (the feed, its
 * settings and an event, refresh, and KOS's own events made, changed and
 * removed); KOS for Chrome's the feed, to read and nothing more.
 */
function inScope(route: Route, scope: RelayScope): boolean {
  if (scope === "calendar.read") return route.path === "/api/calendar";
  return scope === "phone" || route.path === "/api/calendar" || route.path.startsWith("/api/calendar/");
}

/**
 * Whether a phone's ask goes through, and as what. The path is matched whole
 * against the routes; a path that could mean anything else to the handler (a
 * dot segment, an escape, a backslash, an empty segment, a query) is refused,
 * so what is matched is what the handler sees. Only the route's query keys
 * pass, each a short string, and a file's path never leaves the workspace by
 * its words (the handler's jail is the fence; this only keeps a traversal
 * from reaching it). A named action's body is exactly its keys.
 */
export function admit(data: Record<string, unknown>, scope: RelayScope = "phone"): DashboardAsk | { refused: string } {
  const { method, path, query, body } = data;
  const refused = REFUSED[scope];
  if ((method !== "GET" && method !== "POST") || typeof path !== "string" || !wellFormed(path)) return { refused: refused.notAllowed };
  const route = ROUTES.find((r) => r.method === method && matches(r.path, path) && inScope(r, scope));
  if (!route) return { refused: refused.notAllowed };
  const params = queryOf(query, route.query ?? []);
  if (!params) return { refused: refused.query };
  if (params.has("path") && !inWorkspace(params.get("path")!)) return { refused: refused.outside };
  for (const [key, most] of Object.entries(route.caps ?? {})) {
    const n = Number(params.get(key));
    if (params.has(key) && Number.isFinite(n) && n > most) params.set(key, String(most));
  }
  if (scope === "calendar.read") {
    // Its days and nothing else: no source picked out, no cache asked for.
    const days = feedDays(params.get("from"), params.get("to"));
    if (!days || [...params.keys()].length > 2) return { refused: refused.query };
    params.set("to", days.to);
  }
  const search = params.toString();
  const request = { method: route.method, path, url: search ? `${path}?${search}` : path };
  if (!route.body) return body === undefined ? { kind: route.kind, request } : { refused: refused.body };
  const given = bodyOf(body ?? {}, route.body);
  if (!given) return { refused: refused.body };
  return { kind: route.kind, request: { ...request, body: { ...given, ...route.adds } }, body: given };
}

function wellFormed(path: string): boolean {
  if (path.length > PATH_MAX || !path.startsWith("/api/") || /[%\\?#\0]/.test(path)) return false;
  return path
    .slice(1)
    .split("/")
    .every((s) => s !== "" && s !== "." && s !== ".." && s.length <= SEGMENT_MAX);
}

function matches(pattern: string, path: string): boolean {
  const want = pattern.split("/");
  const got = path.split("/");
  return want.length === got.length && want.every((w, i) => (w.startsWith("<") ? SEGMENTS[w]!(got[i]!) : w === got[i]));
}

/** The route's query keys as given, each a string; undefined when one is not the route's, or not a short string. */
function queryOf(query: unknown, keys: readonly string[]): URLSearchParams | undefined {
  const params = new URLSearchParams();
  if (query === undefined) return params;
  if (!isRecord(query)) return undefined;
  for (const [key, value] of Object.entries(query)) {
    if (!keys.includes(key) || typeof value !== "string" || value.length > QUERY_VALUE_MAX) return undefined;
    params.set(key, value);
  }
  return params;
}

/** A path in the workspace by its words: relative, and never stepping up. */
function inWorkspace(path: string): boolean {
  return !/^([/\\~]|[A-Za-z]:)/.test(path) && !path.split(/[/\\]/).includes("..") && !path.includes("\0");
}

/** Exactly the action's keys, each its type; undefined for anything more, less or else. */
function bodyOf(body: unknown, keys: Readonly<Record<string, BodyKey>>): Record<string, unknown> | undefined {
  if (!isRecord(body) || Object.keys(body).some((k) => !Object.hasOwn(keys, k))) return undefined;
  for (const [key, type] of Object.entries(keys)) {
    const value = body[key];
    if (value === undefined && type.endsWith("?")) continue;
    if (!fits(type, value)) return undefined;
  }
  return body;
}

function fits(type: BodyKey, value: unknown): boolean {
  switch (type) {
    case "integer":
      return Number.isSafeInteger(value);
    case "string":
    case "string?":
      return typeof value === "string" && value.length <= BODY_STRING_MAX;
    case "text?":
      return value === null || (typeof value === "string" && value.length <= BODY_TEXT_MAX);
    case "integers?":
      return Array.isArray(value) && value.length <= BODY_INTEGERS_MAX && value.every((n) => Number.isSafeInteger(n));
    default:
      return typeof value === "boolean";
  }
}

/** A body as the audit writes it down: a one-time code is named, never kept. */
function unwritten(body: Record<string, unknown>): Record<string, unknown> {
  return "code" in body ? { ...body, code: "(typed on the card)" } : body;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export interface DashboardDeps {
  ask: PanelDashboard;
  /** The routes this line may ask; a phone's when absent. */
  scope?: RelayScope;
  /** Whether a device draws an ask's blocks; one that does not is answered with them as steps. */
  drawsBlocks?(device: string): boolean;
  /** Whether that device says where each yes was given: a yes of its own that says nothing is held as a row's. */
  namesPlaces?(device: string): boolean;
  /** The panel's approval handler, as chat.decide reaches it; undefined while there is none to decide with. */
  decide(decision: ApprovalDecision): Promise<Awaited<ReturnType<ApprovalHandler>>> | undefined;
  audit?(entry: AuditEntry): void;
}

/**
 * Each phone's asks of the dashboard: a few at a time, each answered as the
 * route answers, its bytes as base64, within what a phone's line takes, and
 * every action written down as the phone's.
 */
export class DashboardRelay {
  private readonly inFlight = new Map<string, number>();
  /** When each Chrome's calendar was last read, a minute back. */
  private readonly reads = new Map<string, number[]>();

  constructor(private readonly deps: DashboardDeps) {}

  private get scope(): RelayScope {
    return this.deps.scope ?? "phone";
  }

  private get refused(): ReturnType<typeof refusals> {
    return REFUSED[this.scope];
  }

  /** Answer one ask with `reply`, or not at all for an ask that names no call to answer. */
  async answer(device: string, data: Record<string, unknown>, reply: (answer: Record<string, unknown>) => Promise<unknown>): Promise<void> {
    const call = data["call"];
    if (typeof call !== "number" || !Number.isInteger(call)) return;
    const busy = this.inFlight.get(device) ?? 0;
    if (busy >= DASHBOARD_IN_FLIGHT) return void (await reply({ call, error: this.refused.busy }));
    this.inFlight.set(device, busy + 1);
    // Its place is given back once answered, or once the phone has stopped waiting, whichever is first.
    let held = true;
    const release = (): void => {
      if (!held) return;
      held = false;
      const left = (this.inFlight.get(device) ?? 1) - 1;
      if (left > 0) this.inFlight.set(device, left);
      else this.inFlight.delete(device);
    };
    const deadline = setTimeout(release, DASHBOARD_SLOT_MS);
    deadline.unref?.();
    try {
      await reply({ call, ...(await this.settle(device, data)) });
    } finally {
      clearTimeout(deadline);
      release();
    }
  }

  private async settle(device: string, data: Record<string, unknown>): Promise<Record<string, unknown>> {
    const ask = admit(data, this.scope);
    if ("refused" in ask) return { error: ask.refused };
    const { kind, request } = ask;
    if (this.scope === "calendar.read") return this.feed(device, request);
    // Every action is written down as the phone's; a read is not.
    const audit = (result: string, isError: boolean): void => {
      if (kind !== "read") this.deps.audit?.({ tool: "device.dashboard", args: { device, method: request.method, path: request.path, body: unwritten(ask.body ?? {}) }, result, isError });
    };
    try {
      if (kind === "approve" || kind === "deny") return await this.decide(device, ask.body!, kind === "approve", audit);
      if (FILE_BYTES.has(request.path) && !(await this.fits(new URLSearchParams(request.url.split("?")[1]).get("path") ?? ""))) return { error: this.refused.tooBig };
      const response = await this.deps.ask({ ...request, ...(this.deps.drawsBlocks?.(device) === false ? { plainAsks: true } : {}) });
      // An action the route answered as not done (Run now on a halted KOS, say) is written down as not done.
      audit(JSON.stringify(response.body ?? null), response.status >= 400 || (isRecord(response.body) && response.body["ok"] === false));
      return this.fitted(response);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      audit(message, true);
      return { error: message };
    }
  }

  /** The calendar's feed as KOS for Chrome draws it, or that it could not be read: why is KOS's to know, but for a calendar that is off (409). */
  private async feed(device: string, request: DashboardAsk["request"]): Promise<Record<string, unknown>> {
    const now = Date.now();
    const lately = (this.reads.get(device) ?? []).filter((at) => now - at < 60_000);
    const often = lately.length >= FEED_READS;
    this.reads.set(device, often ? lately : [...lately, now]);
    try {
      const { status, body } = await this.deps.ask(often ? { ...request, url: `${request.url}&cached=1` } : request);
      if (status === 409) return { status, body: null };
      if (status === 200) return this.fitted({ status, body: drawnFeed(body as CalendarFeed) });
    } catch {
      // Said below: the owner reads why in KOS.
    }
    return { error: this.refused.unread };
  }

  /** An approval decided as the phone's chat.decide decides it, the phone as its decider, so it settles everywhere as a phone's decision does. */
  private async decide(device: string, body: Record<string, unknown>, approved: boolean, audit: (result: string, isError: boolean) => void): Promise<Record<string, unknown>> {
    const id = body["id"] as number;
    const remember = approved && body["remember"] === true;
    const code = approved && typeof body["code"] === "string" ? { code: body["code"] } : {};
    const deciding = this.deps.decide({ id: String(id), approved, deciderId: device, ...(remember ? { remember } : {}), ...code, ...(approved && body["keyed"] === true ? { keyed: true } : {}), ...(approved ? offCardOf(body["from"], this.deps.namesPlaces?.(device)) : {}) });
    if (!deciding) {
      audit(this.refused.undecided, true);
      return { error: this.refused.undecided };
    }
    const settled = await deciding;
    // No outcome is no decision: an id that is not waiting, a decider who is not the owner, a handler that failed.
    if (!settled) {
      audit(this.refused.notDecided, true);
      return { error: this.refused.notDecided };
    }
    // Only the card may give this yes: the ask waits, and the phone opens its card with why.
    if ("refused" in settled) {
      audit(settled.refused, true);
      return { error: settled.refused };
    }
    const answer = { id, approved, outcome: settled.outcome, ...(settled.already ? { already: true } : {}) };
    audit(JSON.stringify(answer), false);
    return { status: 200, body: answer };
  }

  /** Whether a file's bytes would fit a phone's line, by its size in its folder's listing, before any of them are read. */
  private async fits(path: string): Promise<boolean> {
    const cut = path.lastIndexOf("/");
    const folder = cut < 0 ? "." : path.slice(0, cut);
    const listed = await this.deps.ask({ method: "GET", path: "/api/files", url: `/api/files?${new URLSearchParams({ path: folder })}` });
    const entries = isRecord(listed.body) && Array.isArray(listed.body["entries"]) ? (listed.body["entries"] as unknown[]) : [];
    const entry = entries.find((e): e is { path: string; size: number } => isRecord(e) && e["path"] === path && typeof e["size"] === "number");
    // Not listed is the route's to refuse, in its own words.
    return !entry || Math.ceil(entry.size / 3) * 4 <= ARTIFACT_DOCUMENT_BYTES;
  }

  /** A route's answer as it goes to the phone, JSON or bytes as base64; refused in words past what a phone's line takes. */
  private fitted(response: ApiResponse): Record<string, unknown> {
    const { status, body } = response;
    let answer: Record<string, unknown>;
    if (body instanceof Uint8Array) {
      // Known before the bytes are encoded: a file far too big is never turned to base64.
      if (Math.ceil(body.byteLength / 3) * 4 > ARTIFACT_DOCUMENT_BYTES) return { error: this.refused.tooBig };
      answer = { status, type: response.headers?.["content-type"] ?? "application/octet-stream", data: Buffer.from(body).toString("base64") };
    } else answer = { status, body: body ?? null };
    // Measured as it goes on the line, escaped and with everything around it.
    return Buffer.byteLength(JSON.stringify(answer), "utf8") > ARTIFACT_DOCUMENT_BYTES ? { error: this.refused.tooBig } : answer;
  }
}
