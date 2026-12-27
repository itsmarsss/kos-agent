/**
 * A typed client for a running KOS host.
 *
 * KOS is meant to be one agent that other things talk to: the CLI, the
 * dashboard, and any project of the owner's that needs an agent and would
 * rather borrow this one than carry its own. This is the way in. It is
 * HTTP against the host's API with the dashboard token, nothing more, so
 * it has no dependencies and runs wherever fetch does.
 */

export interface KosClientOptions {
  /** Where the host listens, for example http://127.0.0.1:4317. */
  baseUrl: string;
  /** The dashboard token, when the host was started with one. */
  token?: string;
  /** This boot's write key, from the file the host keeps it in (~/.kos/write.key): a change sends it. */
  writeKey?: string;
  /** How long a request waits for an answer, in ms (default 30 s). A wedged host fails the call instead of hanging it. */
  timeoutMs?: number;
  /** How long a turn (message, ask) or an approval waits, in ms (default 20 min): a turn runs tools and can wait on an approval. */
  turnTimeoutMs?: number;
}

/** A request's wait when none is named. */
export const DEFAULT_TIMEOUT_MS = 30_000;
/** A turn's wait when none is named. */
export const DEFAULT_TURN_TIMEOUT_MS = 20 * 60_000;

/** Where a decision through the API is recorded as taken, when not the dashboard. */
export type DecisionVia = "cli";

/** fetch, bounded: past `timeoutMs` it rejects with what was asked and how long it waited. */
async function fetchWithin(url: string, init: RequestInit, timeoutMs: number, what: string): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError") throw new Error(`${what}: no answer within ${timeoutMs < 1_000 ? `${timeoutMs}ms` : `${Math.round(timeoutMs / 1_000)}s`}`);
    throw err;
  }
}

export interface Fact {
  id: number;
  key: string;
  value: string;
  kind: "fact" | "preference";
  source: string | null;
  tags: string[];
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Reply {
  reply: string;
  halted: boolean;
  sessionId?: string;
}

/** A job's fixed post as the host keeps it: text with {column} placeholders, the query that fills it, where it goes, and the most one value keeps. */
export interface PostTemplateWire {
  text: string;
  query: string;
  to: string;
  fieldMax?: number;
  /** The owner's word that it posts without asking even when its rows came from outside text. */
  trustRows?: boolean;
}

export class KosClient {
  private readonly baseUrl: string;
  private readonly token?: string;
  private readonly writeKey?: string;
  private readonly timeoutMs: number;
  private readonly turnTimeoutMs: number;

  constructor(options: KosClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    if (options.token) this.token = options.token;
    if (options.writeKey) this.writeKey = options.writeKey;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.turnTimeoutMs = options.turnTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
  }

  private headers(json = false, bearer = this.token): Record<string, string> {
    const h: Record<string, string> = {};
    if (json) h["content-type"] = "application/json";
    if (bearer) h.authorization = `Bearer ${bearer}`;
    // Sent with a change, as the dashboard's page sends it.
    if (json && this.writeKey) h["x-kos-write"] = this.writeKey;
    return h;
  }

  async get<T>(path: string, timeoutMs = this.timeoutMs): Promise<T> {
    const res = await fetchWithin(`${this.baseUrl}${path}`, { headers: this.headers() }, timeoutMs, path);
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  }

  async post<T>(path: string, body: unknown = {}, timeoutMs = this.timeoutMs): Promise<T> {
    const res = await fetchWithin(
      `${this.baseUrl}${path}`,
      { method: "POST", headers: this.headers(true), body: JSON.stringify(body) },
      timeoutMs,
      path,
    );
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  }

  // Host

  health(timeoutMs?: number): Promise<{ ok: boolean; pid: number; discord: boolean; cron: boolean; workspace: string }> {
    return this.get("/api/health", timeoutMs);
  }

  status(): Promise<{
    halted: boolean;
    queueDepth: number;
    crons: number;
    pendingApprovals: number;
    projects: number;
    pages: number;
    discord?: boolean;
    hooks?: boolean;
    pid?: number;
    workspace?: string;
    /** How the host holds commands in the container (harness, sandbox/landlock.ts). */
    host?: { commands?: { holds: "all" | "part" | "none" | "refused"; detail?: string; refused?: { name: string; why: string }[] } };
  }> {
    return this.get("/api/status");
  }

  setKill(halted: boolean): Promise<{ halted: boolean }> {
    return this.post("/api/kill", { halted });
  }

  snapshot(message?: string): Promise<{ sha: string | null }> {
    return this.post("/api/snapshot", message ? { message } : {});
  }

  // Talking to it

  /** One turn in a conversation. No sessionId means the owner's primary one. */
  message(text: string, opts: { sessionId?: string; userId?: string } = {}): Promise<Reply> {
    return this.post(
      "/api/message",
      {
        text,
        ...(opts.sessionId ? { sessionId: opts.sessionId } : {}),
        ...(opts.userId ? { userId: opts.userId } : {}),
      },
      this.turnTimeoutMs,
    );
  }

  /**
   * One turn in a project's own conversation, where the project's tables,
   * skills and scoped agents are in reach. This is how another program
   * borrows KOS for its project: name the project, say the thing.
   */
  ask(project: string, text: string): Promise<Reply> {
    return this.message(text, { sessionId: `project:${project}` });
  }

  /** Make sure a project's conversation exists, and get its id. */
  project(slug: string): Promise<{ id: string; title: string }> {
    return this.post("/api/projects/chat", { slug });
  }

  clear(sessionId?: string): Promise<{ cleared: string }> {
    return this.post("/api/clear", sessionId ? { sessionId } : {});
  }

  // Memory, shared by everything that talks to KOS

  memory(limit?: number): Promise<{ facts: Fact[]; tags: string[] }> {
    return this.get(`/api/memory${limit ? `?limit=${limit}` : ""}`);
  }

  remember(
    key: string,
    value: string,
    opts: { kind?: "fact" | "preference"; tags?: string[]; pinned?: boolean } = {},
  ): Promise<Fact> {
    return this.post("/api/memory", { key, value, ...opts });
  }

  forget(key: string): Promise<{ key: string; removed: boolean }> {
    return this.post("/api/memory/delete", { key });
  }

  pin(key: string, pinned = true): Promise<Fact> {
    return this.post("/api/memory/pin", { key, pinned });
  }

  // Decisions

  approvals(): Promise<Array<{ id: number; tool: string; args: string; reason: string | null }>> {
    return this.get("/api/approvals");
  }

  /**
   * Waits as a turn does: an approval can answer only once the action it lets go has run.
   * `via` "cli" records the decision as the command line's; else it is the dashboard's.
   */
  approve(id: number, opts: { remember?: boolean; via?: DecisionVia } = {}): Promise<{ ok: boolean; message: string }> {
    return this.post("/api/approve", { id, ...opts }, this.turnTimeoutMs);
  }

  deny(id: number, opts: { via?: DecisionVia } = {}): Promise<{ ok: boolean; message: string }> {
    return this.post("/api/deny", { id, ...opts });
  }

  // What it has

  crons(): Promise<Array<{ id: number; name: string; schedule: string; type: string; enabled: boolean; postTemplate?: PostTemplateWire | null }>> {
    return this.get("/api/crons");
  }

  /** Set a job's fixed post, or clear it with null: the owner's alone, as the dashboard does. */
  setCronTemplate(id: number, template: PostTemplateWire | null): Promise<{ id: number; postTemplate: PostTemplateWire | null }> {
    return this.post("/api/crons/template", { id, template });
  }

  /** A job's fixed post as it would go now, from current rows: its stored template, or a draft. */
  previewCronTemplate(id: number, template?: PostTemplateWire): Promise<{ text: string; to: string }> {
    return this.post("/api/crons/template/preview", { id, ...(template ? { template } : {}) });
  }

  pages(): Promise<Array<{ id: string; projectSlug: string; title: string }>> {
    return this.get("/api/pages");
  }

  modules(): Promise<{
    modules: Array<{ name: string; description: string; enabled: boolean; connected?: boolean; tools?: string[]; error?: string }>;
    invalid: Array<{ name: string; reason: string }>;
  }> {
    return this.get("/api/modules");
  }

  enableModule(name: string, enabled: boolean): Promise<{ name: string; enabled: boolean; connected?: boolean; tools?: string[]; error?: string }> {
    return this.post("/api/modules/enable", { name, enabled });
  }

  /** The servers in mcp.json, with whether each is up. */
  mcpServers(): Promise<{
    servers: Array<{ name: string; transport: string; command: string; enabled: boolean; risk: string; approval?: { state: "approved" | "waiting" | "refused" | "unreadable"; ask?: number }; connected?: boolean; tools?: string[]; error?: string }>;
  }> {
    return this.get("/api/mcp");
  }

  /** Bring the live set of servers in line with mcp.json, after it was edited. */
  reloadMcp(): Promise<{ status: Record<string, { connected: boolean; tools: string[]; error?: string }> }> {
    return this.post("/api/mcp/reload");
  }

  /**
   * Start a scheduled job by name through its inbound hook. The hook has its
   * own secret, not the dashboard token: a caller holding it can start that
   * one job and nothing else. Answers before the run.
   */
  async fireHook(job: string, secret: string): Promise<{ accepted: string }> {
    const path = `/api/hooks/${encodeURIComponent(job)}`;
    const res = await fetchWithin(`${this.baseUrl}${path}`, { method: "POST", headers: this.headers(false, secret) }, this.timeoutMs, path);
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return (await res.json()) as { accepted: string };
  }
}

/** How long a probe waits: a host that takes longer to say it is up is not up. */
const PROBE_TIMEOUT_MS = 2_000;

/** Whether a host answers at baseUrl. */
export async function probeDaemon(baseUrl: string, token?: string): Promise<boolean> {
  try {
    const client = new KosClient({ baseUrl, ...(token ? { token } : {}) });
    return (await client.health(PROBE_TIMEOUT_MS)).ok === true;
  } catch {
    return false;
  }
}

/**
 * What another program sees of KOS's memory: its own scope, and the
 * owner's global claims within the tags it was granted. Made with a
 * caller token from Settings, Callers; the dashboard token opens nothing
 * here and this token opens nothing there.
 */
export class CallerClient {
  private readonly baseUrl: string;

  constructor(private readonly options: { baseUrl: string; token: string; timeoutMs?: number }) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
  }

  private async send<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const res = await fetchWithin(
      `${this.baseUrl}/api/caller/${path}`,
      {
        method,
        headers: { authorization: `Bearer ${this.options.token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      },
      this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      `/api/caller/${path}`,
    );
    if (!res.ok) throw new Error(`/api/caller/${path}: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  }

  /** Claims you may see, matching the words when given. */
  recall(query?: string, limit?: number): Promise<{ caller: string; scope: string; claims: Fact[] }> {
    const q = new URLSearchParams();
    if (query) q.set("query", query);
    if (limit) q.set("limit", String(limit));
    const qs = q.toString();
    return this.send("GET", `memory${qs ? `?${qs}` : ""}`);
  }

  /** Into your own scope, or global if your grant allows it. */
  remember(key: string, value: string, opts: { kind?: "fact" | "preference"; tags?: string[]; scope?: "global" } = {}): Promise<Fact> {
    return this.send("POST", "memory", { key, value, ...opts });
  }

  forget(key: string): Promise<{ key: string; removed: boolean }> {
    return this.send("POST", "memory/delete", { key });
  }

  trace(key: string): Promise<{ key: string; claim: Fact; before: Fact[] }> {
    return this.send("GET", `memory/trace?key=${encodeURIComponent(key)}`);
  }

  /** Your conversation, into KOS's log as the outside world's words: searchable, never treated as the owner's own. */
  ingest(events: { role: "owner" | "agent"; text: string; conversation?: string }[]): Promise<{ ingested: number }> {
    return this.send("POST", "ingest", { events });
  }
}
