import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Inference } from "../agent/loop.js";
import { Kernel } from "../kernel/kernel.js";
import { handleApiRequest } from "../kernel/server.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import type { Feed } from "./feed.js";
import type { LocalEvent } from "./local.js";
import type { CalendarItem } from "./types.js";

const stub = { generate: async () => ({ content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 } }) } as unknown as Inference;

describe("the calendar routes", () => {
  let root: string;
  let kernel: Kernel;
  const before = process.env.KOS_GOOGLE_DIR;

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "kos-calendar-api-")));
    process.env.KOS_GOOGLE_DIR = join(root, "google");
    kernel = await Kernel.boot({ rootDir: join(root, "ws"), secrets: new SecretsRegistry(), inference: stub, chrome: { port: 1, exists: () => false }, connections: { install: async () => undefined } });
  });

  afterEach(() => {
    kernel.close();
    if (before === undefined) delete process.env.KOS_GOOGLE_DIR;
    else process.env.KOS_GOOGLE_DIR = before;
    rmSync(root, { recursive: true, force: true });
  });

  const call = (method: string, path: string, body?: Record<string, unknown>) => handleApiRequest(kernel, { method, path: path.split("?")[0]!, url: path, ...(body ? { body } : {}) });

  it("makes, reads, moves and removes the owner's events, each change in the audit log", async () => {
    const made = await call("POST", "/api/calendar/events", { title: "Standup", start: "2026-12-07T09:00", end: "2026-12-07T09:15", tz: "America/Toronto", recurrence: "FREQ=WEEKLY;BYDAY=MO;COUNT=3" });
    expect(made.status).toBe(201);
    const { item, event } = made.body as { item: CalendarItem; event: LocalEvent };
    expect(item).toMatchObject({ source: "local", kind: "event", start: "2026-12-07T14:00:00Z", editable: true, trust: "owner", occurrence: "2026-12-07" });
    expect(event).toMatchObject({ title: "Standup", recurrence: "FREQ=WEEKLY;COUNT=3;BYDAY=MO", madeBy: "owner" });

    const feed = (await call("GET", "/api/calendar?from=2026-12-01&to=2027-01-01&sources=local")).body as Feed;
    expect(feed.items.map((i) => i.id)).toEqual([`local:${event.id}@2026-12-07`, `local:${event.id}@2026-12-14`, `local:${event.id}@2026-12-21`]);

    const moved = await call("POST", `/api/calendar/events/${encodeURIComponent(`local:${event.id}@2026-12-14`)}`, { start: "2026-12-15T10:00" });
    expect(moved.status).toBe(200);
    expect((moved.body as { item: CalendarItem }).item).toMatchObject({ start: "2026-12-15T15:00:00Z", end: "2026-12-15T15:15:00Z" });

    const removed = await call("POST", `/api/calendar/events/${event.id}/delete`, { scope: "this", occurrence: "2026-12-21" });
    expect(removed.body).toEqual({ removed: event.id, scope: "this", occurrence: "2026-12-21" });
    expect(((await call("GET", `/api/calendar/events/${event.id}`)).body as { event: LocalEvent }).event.exdates).toEqual(["2026-12-14", "2026-12-21"]);

    const tools = kernel.audit.recent(20).map((r) => r.tool);
    expect(tools).toEqual(expect.arrayContaining(["calendar.add", "calendar.update", "calendar.remove"]));
  });

  it("answers a bad request with what to fix, and a missing event with 404", async () => {
    const bad = await call("POST", "/api/calendar/events", { title: "x", start: "tomorrow" });
    expect(bad.status).toBe(400);
    expect((bad.body as { error: string }).error).toMatch(/YYYY-MM-DDTHH:MM/);
    expect((await call("GET", "/api/calendar/events/evt_000000000000")).status).toBe(404);
    expect((await call("GET", "/api/calendar?from=2027-01-01&to=2026-01-01")).status).toBe(400);
    expect((await call("GET", "/api/calendar?sources=mail")).status).toBe(400);
  });

  it("answers an item's detail, and refuses to move what is not a task", async () => {
    expect((await call("GET", `/api/calendar/items/${encodeURIComponent("cron:run/999")}`)).status).toBe(404);
    expect((await call("GET", `/api/calendar/items/${encodeURIComponent("google:primary/abc")}`)).body).toEqual({ detail: {} });
    expect((await call("GET", `/api/calendar/items/${encodeURIComponent("task:nope/1")}`)).status).toBe(404);
    const refused = await call("POST", "/api/calendar/tasks/errands/1/due", { due: "2026-12-05" });
    expect(refused.status).toBe(404);
    expect((refused.body as { error: string }).error).toMatch(/no tasks list errands/);
    expect((await call("POST", "/api/calendar/tasks/Errands/1/due", { due: "2026-12-05" })).status).toBe(404);
  });

  it("says no account is connected, per provider, and a refresh reads nothing", async () => {
    const feed = (await call("GET", "/api/calendar")).body as Feed;
    expect(feed.sources.google).toEqual({ ok: false, error: "Google is not connected" });
    expect(feed.sources.microsoft).toEqual({ ok: false, error: "Microsoft is not connected" });
    expect(feed.accounts).toEqual({});
    expect((await call("POST", "/api/calendar/refresh", {})).body).toEqual({ google: { ok: false, error: "Google is not connected" }, microsoft: { ok: false, error: "Microsoft is not connected" }, accounts: {} });
  });

  it("keeps settings checked, and is off while the module is", async () => {
    expect((await call("POST", "/api/calendar/settings", { google: { refreshMinutes: 2 } })).status).toBe(400);
    expect((await call("POST", "/api/calendar/settings", { defaultReminders: [5], note: false })).body).toMatchObject({ defaultReminders: [5], note: false });
    expect((await call("GET", "/api/calendar/settings")).body).toMatchObject({ defaultReminders: [5], note: false, google: { calendars: ["primary"] } });
    // No older single Google sign-in here: no account reads google.calendars.
    expect((await call("GET", "/api/calendar/settings")).body).toMatchObject({ legacyAccount: null });
    vi.spyOn(kernel.calendar!.accounts, "legacy").mockReturnValue("acc_3f9a0c12de");
    expect((await call("GET", "/api/calendar/settings")).body).toMatchObject({ legacyAccount: "acc_3f9a0c12de" });
    expect((await call("POST", "/api/calendar/settings", { note: true })).body).toMatchObject({ legacyAccount: "acc_3f9a0c12de", note: true });
    expect(((await call("GET", "/api/status")).body as { calendar: boolean }).calendar).toBe(true);
    await kernel.setBuiltinEnabled("calendar", false);
    expect(((await call("GET", "/api/status")).body as { calendar: boolean }).calendar).toBe(false);
    expect((await call("GET", "/api/calendar")).status).toBe(409);
    expect(kernel.registry.has("calendar.range")).toBe(false);
  });
});
