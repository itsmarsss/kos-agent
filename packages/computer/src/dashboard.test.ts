import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import type { ApiRequest, ApiResponse, ApprovalDecision, AuditEntry } from "@kos/harness";

import { ARTIFACT_DOCUMENT_BYTES } from "./artifacts.js";
import { DASHBOARD_IN_FLIGHT, DASHBOARD_SLOT_MS, DashboardRelay, FEED_READS, admit } from "./dashboard.js";

/**
 * A phone asking the dashboard's own routes: the reads listed and the named
 * actions go through, as the dashboard's handler would be asked them; every
 * other route, a path that could mean something else, a query key the route
 * does not take and a body that is not exactly the action's are refused
 * before the handler hears of them.
 */

const NOT_ALLOWED = { refused: "A phone cannot ask the dashboard for that." };
const BAD_QUERY = { refused: "That asks the page for something it does not take." };
const BAD_BODY = { refused: "That is not what that action takes." };
const OUTSIDE = { refused: "That file is not in the workspace." };

const get = (path: string, query?: Record<string, unknown>) => admit({ call: 1, method: "GET", path, ...(query ? { query } : {}) });
const post = (path: string, body?: unknown) => admit({ call: 1, method: "POST", path, ...(body !== undefined ? { body } : {}) });

describe("the calendar from a phone", () => {
  it("reads the feed with its own keys, and one event by its id", () => {
    expect(get("/api/calendar", { from: "2026-12-01", to: "2027-01-01", sources: "local,google", cached: "1" })).toMatchObject({ kind: "read", request: { url: "/api/calendar?from=2026-12-01&to=2027-01-01&sources=local%2Cgoogle&cached=1" } });
    expect(get("/api/calendar", { q: "x" })).toEqual(BAD_QUERY);
    expect(get("/api/calendar/events/local:evt_0123456789ab@2026-12-07")).toMatchObject({ kind: "read" });
    expect(get("/api/calendar/events/evt_0123456789ab")).toMatchObject({ kind: "read" });
    expect(get("/api/calendar/events/google:primary")).toEqual(NOT_ALLOWED);
    expect(get("/api/calendar/settings")).toMatchObject({ kind: "read" });
  });

  it("adds, moves and removes KOS's own events with exactly their fields, and changes no settings", () => {
    expect(post("/api/calendar/events", { title: "Dentist", start: "2026-12-07T09:00", reminders: [10, 60], notes: null })).toMatchObject({ kind: "action" });
    expect(post("/api/calendar/events", { title: "Dentist", start: "2026-12-07T09:00", guests: ["a@b.c"] })).toEqual(BAD_BODY);
    expect(post("/api/calendar/events", { title: "x".repeat(2001) })).toEqual(BAD_BODY);
    expect(post("/api/calendar/events", { title: "x", reminders: [1, 2, 3, 4, 5, 6] })).toEqual(BAD_BODY);
    expect(post("/api/calendar/events", { title: "x", reminders: ["10"] })).toEqual(BAD_BODY);
    expect(post("/api/calendar/events/local:evt_0123456789ab@2026-12-07", { start: "2026-12-07T10:00", scope: "this" })).toMatchObject({ kind: "action" });
    expect(post("/api/calendar/events/evt_0123456789ab/delete", { scope: "all" })).toMatchObject({ kind: "action" });
    expect(post("/api/calendar/refresh", {})).toMatchObject({ kind: "action" });
    expect(post("/api/calendar/settings", { note: false })).toEqual(NOT_ALLOWED);
  });
});

describe("the calendar KOS for Chrome is given", () => {
  const chrome = (query: Record<string, unknown>, path = "/api/calendar") => admit({ call: 1, method: "GET", path, query }, "calendar.read");
  const days = { from: "2026-12-21", to: "2027-01-10" };

  it("is its feed over the days it names, sixty at most, and nothing else of the dashboard", () => {
    expect(chrome(days)).toMatchObject({ kind: "read", request: { url: "/api/calendar?from=2026-12-21&to=2027-01-10" } });
    expect(chrome({ from: "2026-12-21", to: "2036-12-21" })).toMatchObject({ request: { url: "/api/calendar?from=2026-12-21&to=2027-02-19" } });
    for (const query of [{}, { from: "2026-12-21" }, { from: "2026-12-21", to: "2026-12-21" }, { from: "now", to: "2027-01-10" }, { ...days, days: "400" }, { ...days, sources: "google" }, { ...days, cached: "1" }]) expect(chrome(query), JSON.stringify(query)).toEqual(BAD_QUERY);
    for (const path of ["/api/calendar/settings", "/api/calendar/events/evt_0123456789ab", "/api/home"]) expect(chrome({}, path)).toEqual({ refused: "KOS for Chrome cannot ask the dashboard for that." });
  });

  /** A relay over `answer`, asked `n` times: each reply, and each address asked of the handler. */
  const asked = async (answer: () => Promise<ApiResponse>, n = 1): Promise<{ replies: Record<string, unknown>[]; urls: string[] }> => {
    const urls: string[] = [];
    const replies: Record<string, unknown>[] = [];
    const relay = new DashboardRelay({ scope: "calendar.read", ask: (req) => (urls.push(req.url!), answer()), decide: () => undefined });
    for (let call = 1; call <= n; call++) await relay.answer("dev_a", { call, method: "GET", path: "/api/calendar", query: days }, async (r) => void replies.push(r));
    return { replies, urls };
  };
  const event = { source: "google", kind: "event", start: "2026-12-22T15:00:00.000Z", end: "2026-12-22T16:00:00.000Z", allDay: false, trust: "external", editable: true };
  const run = { source: "cron", kind: "run", end: null, allDay: false, trust: "owner", editable: false };
  const feed = {
    ...days,
    timezone: "UTC",
    items: [
      { ...event, id: "google:acc_0123456789/xyz", title: "Design review", location: "Room 4", account: "acc_0123456789", accountLabel: "Work", color: "blue", notes: "SECRET notes", link: "https://SECRET", meeting: "https://SECRET", calendarId: "SECRET", recurrence: "FREQ=SECRET", chat: "SECRET" },
      { ...run, id: "cron:71@1", title: "blob.watch", start: "2026-12-22T01:00:00.000Z", blob: "watch", project: "SECRET", jobId: 71, runId: 9001, state: "error", error: "SECRET key" },
      { ...run, id: "cron:71@2", title: "blob.watch", start: "2026-12-22T02:00:00.000Z", blob: "watch", jobId: 71, runId: 9002, state: "ok" },
    ],
    sources: { google: { ok: false, error: "SECRET" } },
    accounts: { acc_0123456789: { ok: false, signIn: true, error: "SECRET", fetchedAt: "SECRET", provider: "google", label: "Work", color: "blue" }, acc_9876543210: { ok: true, stale: true, fetchedAt: null, error: "SECRET", provider: "microsoft", label: "School", color: "purple" } },
  };

  it("holds what the panel draws, and no notes, links, error texts or ids", async () => {
    const { replies } = await asked(async () => ({ status: 200, body: feed }));
    expect(replies).toEqual([
      {
        call: 1,
        status: 200,
        body: {
          ...days,
          timezone: "UTC",
          items: [
            { ...event, id: "0", editable: false, title: "Design review", location: "Room 4", accountLabel: "Work", color: "blue", recurrence: "repeats" },
            { ...run, id: "1", title: "watch's schedule", start: "2026-12-22T01:00:00.000Z", state: "error", jobId: 0 },
          ],
          sources: {},
          accounts: { 0: { ok: false, signIn: true, provider: "google", label: "Work", color: "blue" }, 1: { ok: true, stale: true, fetchedAt: null, provider: "microsoft", label: "School", color: "purple" } },
        },
      },
    ]);
    expect(JSON.stringify(replies)).not.toMatch(/SECRET|acc_|cron:|9001/);
  });

  it("is said to be off, or unread, without KOS's words for why", async () => {
    expect((await asked(async () => ({ status: 409, body: { error: "SECRET" } }))).replies).toEqual([{ call: 1, status: 409, body: null }]);
    const unread = [{ call: 1, error: "KOS could not read the calendar." }];
    expect((await asked(async () => ({ status: 500, body: { error: "SECRET" } }))).replies).toEqual(unread);
    // A KOS still starting throws rather than answers.
    expect((await asked(() => { throw new Error("SECRET"); })).replies).toEqual(unread);
  });

  it("is read from what KOS has once asked for too often in a minute", async () => {
    vi.useFakeTimers();
    try {
      const { urls } = await asked(async () => ({ status: 200, body: feed }), FEED_READS + 2);
      expect(urls.map((u) => u.endsWith("&cached=1"))).toEqual([...Array<boolean>(FEED_READS).fill(false), true, true]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what KOS for Mac may ask the dashboard", () => {
  const mac = (method: string, path: string, extra: Record<string, unknown> = {}) => admit({ call: 1, method, path, ...extra }, "calendar");
  it("is the calendar's routes alone, with the phone's checks", () => {
    expect(mac("GET", "/api/calendar", { query: { from: "2026-12-01" } })).toMatchObject({ kind: "read" });
    expect(mac("GET", "/api/calendar/events/evt_0123456789ab")).toMatchObject({ kind: "read" });
    expect(mac("POST", "/api/calendar/events/evt_0123456789ab/delete", { body: { scope: "all" } })).toMatchObject({ kind: "action" });
    expect(mac("POST", "/api/calendar/events", { body: { title: "x".repeat(2001) } })).toEqual(BAD_BODY);
    // A task's due, dragged: its list and number alone, a date in the body and nothing else.
    expect(mac("POST", "/api/calendar/tasks/errands/1/due", { body: { due: "2026-12-05T13:00" } })).toMatchObject({ kind: "action", request: { path: "/api/calendar/tasks/errands/1/due", body: { due: "2026-12-05T13:00" } } });
    for (const path of ["/api/calendar/tasks/Errands/1/due", "/api/calendar/tasks/errands/x/due", "/api/calendar/tasks/task%3Aerrands%2F1/due", "/api/calendar/tasks/errands/1/2/due", "/api/calendar/tasks/../1/due", "/api/calendar/tasks/errands/1"]) {
      expect(mac("POST", path, { body: { due: "2026-12-05" } }), path).not.toMatchObject({ kind: "action" });
    }
    expect(mac("POST", "/api/calendar/tasks/errands/1/due", { body: { due: "2026-12-05", done: true } })).toEqual(BAD_BODY);
    expect(mac("POST", "/api/calendar/tasks/errands/1/due", { body: {} })).toEqual(BAD_BODY);
    for (const [method, path] of [["GET", "/api/home"], ["GET", "/api/secrets"], ["GET", "/api/file"], ["POST", "/api/approve"], ["POST", "/api/crons/run"], ["GET", "/api/calendarx"]]) {
      expect(mac(method!, path!, method === "POST" ? { body: { id: 1 } } : {})).toEqual({ refused: "KOS for Mac cannot ask the dashboard for that." });
    }
  });
});

describe("what a phone may ask the dashboard", () => {
  it("lets each listed read through, with its own query keys in the url", () => {
    for (const path of [
      "/api/home",
      "/api/inbox",
      "/api/approvals",
      "/api/approvals/history/counts",
      "/api/approvals/41",
      "/api/projects",
      "/api/projects/garden/detail",
      "/api/agents",
      "/api/crons",
      "/api/conversations/c_mx2a:owner/messages",
      "/api/conversations/project:garden/messages",
      "/api/conversations/agent:scout/messages",
      "/api/conversations/cron:1/messages",
    ]) {
      expect(get(path)).toEqual({ kind: "read", request: { method: "GET", path, url: path } });
    }
    expect(get("/api/approvals/history", { before: "1761800000000,41", status: "denied", q: "files", limit: "25" })).toMatchObject({
      request: { url: "/api/approvals/history?before=1761800000000%2C41&status=denied&q=files&limit=25" },
    });
    expect(get("/api/artifacts", { trashed: "1" })).toMatchObject({ request: { url: "/api/artifacts?trashed=1" } });
    expect(get("/api/artifacts/plan/export", { format: "pdf", theme: "dark" })).toMatchObject({ request: { url: "/api/artifacts/plan/export?format=pdf&theme=dark" } });
    expect(get("/api/artifacts/budget/export", { format: "csv", tab: "0" })).toMatchObject({ kind: "read", request: { path: "/api/artifacts/budget/export" } });
    for (const path of ["/api/files", "/api/file", "/api/file/text", "/api/file/raw", "/api/file/view", "/api/file/office"]) {
      expect(get(path, { path: "notes/garden plan.md" })).toMatchObject({ kind: "read", request: { url: `${path}?path=notes%2Fgarden+plan.md` } });
    }
    expect(get("/api/files")).toMatchObject({ request: { url: "/api/files" } });
    expect(get("/api/memory", { limit: "50" })).toMatchObject({ request: { url: "/api/memory?limit=50" } });
    // A phone reads a page's worth of claims, never the dashboard's thousands.
    expect(get("/api/memory", { limit: "5000" })).toMatchObject({ request: { url: "/api/memory?limit=1000" } });
    expect(get("/api/memory/trace", { key: "home city" })).toMatchObject({ request: { url: "/api/memory/trace?key=home+city" } });
    expect(get("/api/runs", { limit: "20", failed: "1" })).toMatchObject({ request: { url: "/api/runs?limit=20&failed=1" } });
  });

  it("lets the secrets list and a secret's uses through, never a reveal or a change", () => {
    expect(get("/api/secrets")).toMatchObject({ kind: "read", request: { method: "GET", path: "/api/secrets" } });
    expect(get("/api/secrets/visa-personal-7k2q/uses", { limit: "20" })).toMatchObject({ request: { url: "/api/secrets/visa-personal-7k2q/uses?limit=20" } });
    for (const path of ["/api/secrets/status", "/api/secrets/visa-personal-7k2q"]) expect(get(path)).toEqual(NOT_ALLOWED);
    for (const path of ["/api/secrets", "/api/secrets/visa-personal-7k2q/reveal", "/api/secrets/rotate", "/api/secrets/wipe", "/api/secrets/unlock", "/api/secrets/init"]) {
      expect(post(path, {})).toEqual(NOT_ALLOWED);
    }
    expect(admit({ method: "DELETE", path: "/api/secrets/visa-personal-7k2q" })).toEqual(NOT_ALLOWED);
    expect(admit({ method: "PATCH", path: "/api/secrets/visa-personal-7k2q" })).toEqual(NOT_ALLOWED);
  });

  it("refuses every other route", () => {
    for (const path of [
      "/api/settings",
      "/api/status",
      "/api/health",
      "/api/audit",
      "/api/conversations",
      "/api/projects/garden/files",
      "/api/artifacts/plan/thumb",
      "/api/frames/3",
      "/api/approvals/41/picture",
      "/api/file/download",
      "/api/memory/log",
      "/api/devices",
      "/api/home/",
      "/home",
      "api/home",
      "",
    ]) {
      expect(get(path)).toEqual(NOT_ALLOWED);
    }
    for (const path of ["/api/files/delete", "/api/files/upload", "/api/message", "/api/kill", "/api/pages/x/write", "/api/artifacts/x/delete", "/api/artifacts/x/trash", "/api/crons/delete", "/api/crons/check", "/api/memory", "/api/home"]) {
      expect(post(path, {})).toEqual(NOT_ALLOWED);
    }
    expect(admit({ method: "DELETE", path: "/api/home" })).toEqual(NOT_ALLOWED);
    expect(admit({ method: "GET", path: 7 })).toEqual(NOT_ALLOWED);
  });

  it("refuses a path that could mean anything else to the handler", () => {
    for (const path of [
      "/api/files/../settings",
      "/api/projects/../detail",
      "/api/./home",
      "/api/conversations/../../settings/messages",
      "/api/conversations/%2e%2e/messages",
      "/api/conversations/a%2Fb/messages",
      "/api/projects/garden%2Fx/detail",
      "/api//home",
      "/api/home?x=1",
      "/api/home#top",
      "/api\\home",
      "/api/home\0",
      "/api/conversations/..%2F..%2Fsettings/messages",
      `/api/conversations/${"c".repeat(161)}/messages`,
      `/api/home${"/x".repeat(300)}`,
      "/api/projects/Garden/detail",
      "/api/projects/garden-plan/detail",
      "/api/approvals/4a",
      "/api/artifacts/9plan/export",
      "/api/conversations/:owner/messages",
    ]) {
      expect(get(path)).toEqual(NOT_ALLOWED);
    }
  });

  it("refuses a file path that leaves the workspace before the handler is asked", () => {
    for (const path of ["/etc/passwd", "\\\\server\\share", "~/.ssh/id_ed25519", "C:\\Windows", "..", "../kos.db", "notes/../../secret", "notes\\..\\..\\secret", "a\0b"]) {
      expect(get("/api/file", { path })).toEqual(OUTSIDE);
    }
    expect(get("/api/file", { path: "notes/..plan.md" })).toMatchObject({ kind: "read" });
  });

  it("refuses a query key the route does not take, and one that is not a short string", () => {
    expect(get("/api/home", { path: "x" })).toEqual(BAD_QUERY);
    expect(get("/api/memory", { limit: "5", key: "x" })).toEqual(BAD_QUERY);
    expect(get("/api/runs", { limit: 5 })).toEqual(BAD_QUERY);
    expect(get("/api/files", { path: "x".repeat(1025) })).toEqual(BAD_QUERY);
    expect(admit({ method: "GET", path: "/api/files", query: ["path", "x"] })).toEqual(BAD_QUERY);
    expect(admit({ method: "GET", path: "/api/files", query: "path=x" })).toEqual(BAD_QUERY);
    expect(get("/api/files", { path: "x".repeat(1024) })).toMatchObject({ kind: "read" });
  });

  it("refuses a read with a body, and an allowed path asked with the other method", () => {
    expect(admit({ method: "GET", path: "/api/home", body: {} })).toEqual(BAD_BODY);
    expect(post("/api/inbox", {})).toEqual(NOT_ALLOWED);
    expect(get("/api/approve")).toEqual(NOT_ALLOWED);
    expect(get("/api/crons/run")).toEqual(NOT_ALLOWED);
  });

  it("lets the named actions through with exactly their bodies", () => {
    expect(post("/api/approve", { id: 41 })).toEqual({ kind: "approve", request: { method: "POST", path: "/api/approve", url: "/api/approve", body: { id: 41 } }, body: { id: 41 } });
    expect(post("/api/approve", { id: 41, remember: true })).toMatchObject({ kind: "approve", body: { id: 41, remember: true } });
    expect(post("/api/deny", { id: 41 })).toMatchObject({ kind: "deny", body: { id: 41 } });
    // Run now is told not to wait on the run; what the phone said is what is written down.
    expect(post("/api/crons/run", { id: 3 })).toMatchObject({ kind: "action", request: { path: "/api/crons/run", body: { id: 3, wait: false } }, body: { id: 3 } });
    expect(post("/api/crons/enable", { id: 3, enabled: false })).toMatchObject({ kind: "action", body: { id: 3, enabled: false } });
    expect(post("/api/artifacts/plan/restore", {})).toMatchObject({ kind: "action", request: { path: "/api/artifacts/plan/restore", body: {} } });
    expect(post("/api/artifacts/plan/restore")).toMatchObject({ kind: "action", body: {} });
  });

  it("refuses an action's body with a key more, a key missing, or a key of the wrong type", () => {
    for (const [path, body] of [
      ["/api/approve", {}],
      ["/api/approve", { id: "41" }],
      ["/api/approve", { id: 4.1 }],
      ["/api/approve", { id: 41, remember: "yes" }],
      ["/api/approve", { id: 41, always: true }],
      ["/api/deny", { id: 41, remember: true }],
      ["/api/crons/run", { id: 3, prompt: "do something else" }],
      ["/api/crons/enable", { id: 3 }],
      ["/api/crons/enable", { id: 3, enabled: 1 }],
      ["/api/artifacts/plan/restore", { id: "other" }],
      ["/api/crons/run", [3]],
      ["/api/crons/run", null],
      ["/api/crons/run", { id: 3, wait: true }],
      ["/api/deny", JSON.parse('{"id":42,"__proto__":{"x":1}}')],
      ["/api/deny", { id: 42, constructor: 1 }],
      ["/api/deny", { id: 42, toString: 1 }],
      ["/api/deny", { id: 42, hasOwnProperty: 1 }],
    ] as const) {
      expect(post(path, body)).toEqual(BAD_BODY);
    }
    expect(admit({ method: "POST", path: "/api/crons/run", body: { id: 3 }, query: { id: "4" } })).toEqual(BAD_QUERY);
  });
});

/** A relay over a handler that answers as told, with what it was asked, decided and audited. */
function relay(answer: (req: ApiRequest) => ApiResponse | Promise<ApiResponse> = () => ({ status: 200, body: { ok: true } }), decides = true) {
  const asked: ApiRequest[] = [];
  const decided: ApprovalDecision[] = [];
  const audited: AuditEntry[] = [];
  const replies: Record<string, unknown>[] = [];
  const door = new DashboardRelay({
    ask: async (req) => {
      asked.push(req);
      return answer(req);
    },
    decide: (d) => (decides ? Promise.resolve(void decided.push(d)).then(() => ({ outcome: d.approved ? ("approved" as const) : ("denied" as const) })) : undefined),
    audit: (e) => void audited.push(e),
  });
  const ask = (data: Record<string, unknown>, device = "dev_phone") => door.answer(device, data, async (r) => void replies.push(r));
  return { door, ask, asked, decided, audited, replies };
}

describe("a phone's yes given off its card", () => {
  it("takes every decision KOS for iPhone sends, as its own tests hold it to sending them, and a no from any app", async () => {
    const { relay: sent } = JSON.parse(readFileSync(new URL("../../shared/fixtures/decisions.json", import.meta.url), "utf8")) as { relay: { name: string; approved: boolean; path: string; body: Record<string, unknown>; kept: Record<string, unknown> }[] };
    expect(sent).toHaveLength(6);
    for (const { name, approved, path, body, kept } of sent) {
      const { ask, decided, replies } = relay();
      await ask({ call: 1, method: "POST", path, body });
      expect(decided, name).toEqual([{ id: "41", approved, deciderId: "dev_phone", ...kept }]);
      expect(replies, name).toEqual([{ call: 1, status: 200, body: { id: 41, approved, outcome: approved ? "approved" : "denied" } }]);
    }
    // An app from before places, and one that names a no's.
    for (const body of [{ id: 41 }, { id: 41, from: "row" }]) {
      const { ask, decided } = relay();
      await ask({ call: 1, method: "POST", path: "/api/deny", body });
      expect(decided).toEqual([{ id: "41", approved: false, deciderId: "dev_phone" }]);
    }
  });

  it("holds a yes with no word of its place as a row's only from an app that says it names every one, and a place it does not know always", async () => {
    for (const [names, body, kept] of [
      [false, { id: 41 }, {}],
      [true, { id: 41 }, { from: "row" }],
      [true, { id: 41, from: "card" }, {}],
      [false, { id: 41, from: "somewhere" }, { from: "row" }],
      [true, { id: 41, from: "" }, { from: "row" }],
    ] as const) {
      const decided: ApprovalDecision[] = [];
      const door = new DashboardRelay({ ask: async () => ({ status: 200, body: {} }), namesPlaces: () => names, decide: (d) => Promise.resolve(void decided.push(d)).then(() => ({ outcome: "approved" as const })) });
      await door.answer("dev_phone", { call: 1, method: "POST", path: "/api/approve", body }, async () => undefined);
      expect(decided, JSON.stringify([names, body])).toEqual([{ id: "41", approved: true, deciderId: "dev_phone", ...kept }]);
    }
  });

  it("goes on with where it was given, and is answered with why where only the card may give it", async () => {
    const decided: ApprovalDecision[] = [];
    const replies: Record<string, unknown>[] = [];
    const door = new DashboardRelay({ ask: async () => ({ status: 200, body: {} }), decide: (d) => Promise.resolve(void decided.push(d)).then(() => ({ refused: "Not approved yet: deletes a file." })) });
    await door.answer("dev_phone", { call: 1, method: "POST", path: "/api/approve", body: { id: 41, from: "row" } }, async (r) => void replies.push(r));
    expect(decided).toEqual([{ id: "41", approved: true, deciderId: "dev_phone", from: "row" }]);
    expect(replies).toMatchObject([{ call: 1, error: "Not approved yet: deletes a file." }]);
  });
});

describe("a phone's asks of the dashboard, answered", () => {
  it("answers a read as the route does, its own error included, and writes no read down", async () => {
    const { ask, asked, audited, replies } = relay((req) => (req.path === "/api/approvals/9" ? { status: 404, body: { error: "no such approval" } } : { status: 200, body: { greeting: "Morning" } }));
    await ask({ call: 1, method: "GET", path: "/api/home" });
    await ask({ call: 2, method: "GET", path: "/api/approvals/9" });
    expect(replies).toEqual([
      { call: 1, status: 200, body: { greeting: "Morning" } },
      { call: 2, status: 404, body: { error: "no such approval" } },
    ]);
    // No headers, so no Origin, and nothing but what the route takes.
    expect(asked).toEqual([
      { method: "GET", path: "/api/home", url: "/api/home" },
      { method: "GET", path: "/api/approvals/9", url: "/api/approvals/9" },
    ]);
    expect(audited).toEqual([]);
  });

  it("answers bytes as base64 with their type", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const csv = Buffer.from("bed,sown\n1,May\n");
    const { ask, replies } = relay((req): ApiResponse =>
      req.path === "/api/file/raw" ? { status: 200, body: png, headers: { "content-type": "image/png", "content-length": "4" } } : { status: 200, body: csv, headers: { "content-type": "text/csv; charset=utf-8" } },
    );
    await ask({ call: 3, method: "GET", path: "/api/file/raw", query: { path: "photos/bed.png" } });
    await ask({ call: 4, method: "GET", path: "/api/artifacts/beds/export", query: { format: "csv", tab: "0" } });
    expect(replies).toEqual([
      { call: 3, status: 200, type: "image/png", data: png.toString("base64") },
      { call: 4, status: 200, type: "text/csv; charset=utf-8", data: csv.toString("base64") },
    ]);
  });

  it("refuses in words, without asking the handler, what is not allowed, and leaves an ask with no call unanswered", async () => {
    const { ask, asked, replies } = relay();
    await ask({ call: 4, method: "GET", path: "/api/settings" });
    await ask({ call: "5", method: "GET", path: "/api/home" });
    await ask({ method: "GET", path: "/api/home" });
    expect(replies).toEqual([{ call: 4, error: "A phone cannot ask the dashboard for that." }]);
    expect(asked).toEqual([]);
  });

  it("decides an approval as the phone's chat.decide does, the phone as its decider, and writes it down", async () => {
    const { ask, asked, decided, audited, replies } = relay();
    await ask({ call: 6, method: "POST", path: "/api/approve", body: { id: 41, remember: true } });
    await ask({ call: 7, method: "POST", path: "/api/deny", body: { id: 42 } });
    await ask({ call: 8, method: "POST", path: "/api/approve", body: { id: 43, remember: false } });
    expect(decided).toEqual([
      { id: "41", approved: true, deciderId: "dev_phone", remember: true },
      { id: "42", approved: false, deciderId: "dev_phone" },
      { id: "43", approved: true, deciderId: "dev_phone" },
    ]);
    expect(replies).toEqual([
      { call: 6, status: 200, body: { id: 41, approved: true, outcome: "approved" } },
      { call: 7, status: 200, body: { id: 42, approved: false, outcome: "denied" } },
      { call: 8, status: 200, body: { id: 43, approved: true, outcome: "approved" } },
    ]);
    // Never through the handler, which would decide it as the dashboard.
    expect(asked).toEqual([]);
    expect(audited.map((e) => [e.tool, e.args, e.isError])).toEqual([
      ["device.dashboard", { device: "dev_phone", method: "POST", path: "/api/approve", body: { id: 41, remember: true } }, false],
      ["device.dashboard", { device: "dev_phone", method: "POST", path: "/api/deny", body: { id: 42 } }, false],
      ["device.dashboard", { device: "dev_phone", method: "POST", path: "/api/approve", body: { id: 43, remember: false } }, false],
    ]);
  });

  it("hands a one-time code typed on the phone's card to the decision, and writes down only that one came", async () => {
    const { ask, decided, audited } = relay();
    await ask({ call: 10, method: "POST", path: "/api/approve", body: { id: 44, code: "481926" } });
    expect(decided).toEqual([{ id: "44", approved: true, deciderId: "dev_phone", code: "481926" }]);
    expect(audited.map((e) => e.args)).toEqual([{ device: "dev_phone", method: "POST", path: "/api/approve", body: { id: 44, code: "(typed on the card)" } }]);
    expect(JSON.stringify(audited)).not.toContain("481926");
    expect(post("/api/approve", { id: 44, code: 481926 })).toEqual(BAD_BODY);
    expect(post("/api/approve", { id: 44, code: "x".repeat(65) })).toEqual(BAD_BODY);
    expect(post("/api/deny", { id: 44, code: "481926" })).toEqual(BAD_BODY);
  });

  it("says so when there is nothing to decide with", async () => {
    const { ask, audited, replies } = relay(undefined, false);
    await ask({ call: 9, method: "POST", path: "/api/deny", body: { id: 42 } });
    expect(replies).toEqual([{ call: 9, error: "Approvals cannot be decided from the phone right now." }]);
    expect(audited.map((e) => e.isError)).toEqual([true]);
  });

  it("runs, pauses and restores through the handler, each written down as the phone's", async () => {
    const { ask, asked, audited, replies } = relay((req) =>
      req.path === "/api/crons/run" ? { status: 404, body: { error: "no such job" } } : { status: 200, body: req.body },
    );
    await ask({ call: 10, method: "POST", path: "/api/crons/run", body: { id: 3 } });
    await ask({ call: 11, method: "POST", path: "/api/crons/enable", body: { id: 3, enabled: false } });
    await ask({ call: 12, method: "POST", path: "/api/artifacts/plan/restore", body: {} });
    expect(asked.map((r) => [r.method, r.path, r.body])).toEqual([
      ["POST", "/api/crons/run", { id: 3, wait: false }],
      ["POST", "/api/crons/enable", { id: 3, enabled: false }],
      ["POST", "/api/artifacts/plan/restore", {}],
    ]);
    expect(replies.map((r) => r["status"])).toEqual([404, 200, 200]);
    expect(audited).toEqual([
      { tool: "device.dashboard", args: { device: "dev_phone", method: "POST", path: "/api/crons/run", body: { id: 3 } }, result: '{"error":"no such job"}', isError: true },
      { tool: "device.dashboard", args: { device: "dev_phone", method: "POST", path: "/api/crons/enable", body: { id: 3, enabled: false } }, result: '{"id":3,"enabled":false}', isError: false },
      { tool: "device.dashboard", args: { device: "dev_phone", method: "POST", path: "/api/artifacts/plan/restore", body: {} }, result: "{}", isError: false },
    ]);
  });

  it("writes down a run the route did not make as not made", async () => {
    const { ask, audited, replies } = relay(() => ({ status: 200, body: { ok: false, error: "halted" } }));
    await ask({ call: 30, method: "POST", path: "/api/crons/run", body: { id: 3 } });
    expect(replies).toEqual([{ call: 30, status: 200, body: { ok: false, error: "halted" } }]);
    expect(audited.map((e) => [e.result, e.isError])).toEqual([['{"ok":false,"error":"halted"}', true]]);
  });

  it("answers a decision with no outcome as not decided, and writes it down as such", async () => {
    const audited: AuditEntry[] = [];
    const replies: Record<string, unknown>[] = [];
    const door = new DashboardRelay({ ask: async () => ({ status: 200, body: {} }), decide: () => Promise.resolve(undefined), audit: (e) => void audited.push(e) });
    await door.answer("dev_phone", { call: 31, method: "POST", path: "/api/approve", body: { id: 404 } }, async (r) => void replies.push(r));
    expect(replies).toEqual([{ call: 31, error: "That ask was not decided: it may be gone, or no longer yours to decide." }]);
    expect(audited.map((e) => e.isError)).toEqual([true]);
  });

  it("refuses a file too big for a phone's line by its listed size, before its bytes are read", async () => {
    const { ask, asked, replies } = relay((req) =>
      req.path === "/api/files" ? { status: 200, body: { path: "photos", entries: [{ path: "photos/huge.png", size: ARTIFACT_DOCUMENT_BYTES, kind: "file" }, { path: "photos/bed.png", size: 4, kind: "file" }] } } : { status: 200, body: Buffer.from("png!"), headers: { "content-type": "image/png" } },
    );
    await ask({ call: 32, method: "GET", path: "/api/file/raw", query: { path: "photos/huge.png" } });
    await ask({ call: 33, method: "GET", path: "/api/file/raw", query: { path: "photos/bed.png" } });
    expect(replies.map((r) => r["error"] ?? r["type"])).toEqual(["That is too big to show on a phone. Open it on the dashboard.", "image/png"]);
    expect(asked.map((r) => r.url)).toEqual(["/api/files?path=photos", "/api/files?path=photos", "/api/file/raw?path=photos%2Fbed.png"]);
  });

  it("gives a place back once the phone has stopped waiting, though the route has not answered", async () => {
    vi.useFakeTimers();
    try {
      const { ask, replies } = relay(() => new Promise(() => undefined));
      for (let i = 0; i < DASHBOARD_IN_FLIGHT; i++) void ask({ call: i, method: "GET", path: "/api/home" });
      await vi.advanceTimersByTimeAsync(0);
      void ask({ call: 50, method: "GET", path: "/api/home" });
      await vi.advanceTimersByTimeAsync(0);
      expect(replies).toEqual([{ call: 50, error: "The phone is asking for too much at once. Try again in a moment." }]);
      await vi.advanceTimersByTimeAsync(DASHBOARD_SLOT_MS);
      void ask({ call: 51, method: "GET", path: "/api/home" });
      await vi.advanceTimersByTimeAsync(0);
      // Not refused for want of room: it waits on the route like any other.
      expect(replies.some((r) => r["call"] === 51)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("turns a throw into words, and writes a failed action down as failed", async () => {
    const { ask, audited, replies } = relay(() => {
      throw new Error("the database is locked");
    });
    await ask({ call: 13, method: "GET", path: "/api/home" });
    await ask({ call: 14, method: "POST", path: "/api/crons/run", body: { id: 3 } });
    expect(replies).toEqual([
      { call: 13, error: "the database is locked" },
      { call: 14, error: "the database is locked" },
    ]);
    expect(audited.map((e) => [e.result, e.isError])).toEqual([["the database is locked", true]]);
  });

  it("refuses an answer too big for a phone's line, bytes counted as their base64", async () => {
    const tooBig = { error: "That is too big to show on a phone. Open it on the dashboard." };
    // Under the bound as bytes, over it as base64.
    const bytes = Buffer.alloc(Math.floor((ARTIFACT_DOCUMENT_BYTES * 3) / 4) + 3);
    const { ask, replies } = relay((req) =>
      req.path === "/api/file/view" ? { status: 200, body: bytes, headers: { "content-type": "application/pdf" } } : { status: 200, body: { text: "x".repeat(ARTIFACT_DOCUMENT_BYTES) } },
    );
    await ask({ call: 15, method: "GET", path: "/api/file/view", query: { path: "big.pdf" } });
    await ask({ call: 16, method: "GET", path: "/api/file/text", query: { path: "big.txt" } });
    expect(bytes.byteLength).toBeLessThan(ARTIFACT_DOCUMENT_BYTES);
    expect(replies).toEqual([
      { call: 15, ...tooBig },
      { call: 16, ...tooBig },
    ]);
  });

  it("holds a phone to a few asks on the way at once, and each phone to its own", async () => {
    const waiting: (() => void)[] = [];
    const { ask, replies } = relay(() => new Promise((done) => waiting.push(() => done({ status: 200, body: {} }))));
    const going = Array.from({ length: DASHBOARD_IN_FLIGHT }, (_, i) => ask({ call: i, method: "GET", path: "/api/home" }));
    await ask({ call: 99, method: "GET", path: "/api/home" });
    const other = ask({ call: 100, method: "GET", path: "/api/home" }, "dev_other");
    await Promise.resolve();
    expect(replies).toEqual([{ call: 99, error: "The phone is asking for too much at once. Try again in a moment." }]);
    for (const done of waiting) done();
    await Promise.all([...going, other]);
    // Once answered, there is room again.
    const after = ask({ call: 101, method: "GET", path: "/api/home" });
    waiting.at(-1)!();
    await after;
    expect(replies.map((r) => r["call"]).sort((a, b) => Number(a) - Number(b))).toEqual([0, 1, 2, 3, 99, 100, 101]);
  });
});
