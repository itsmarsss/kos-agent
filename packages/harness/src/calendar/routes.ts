import type { ApiResponse } from "../kernel/server.js";
import type { Calendar } from "./feed.js";
import type { LocalInput, LocalPatch } from "./local.js";
import { rangeOf } from "./module.js";
import { SOURCE_IDS, type SourceId } from "./types.js";

/**
 * The calendar's routes, for the dashboard, KOS for Mac and KOS for iPhone
 * (docs/calendar.md is their contract). They sit behind the dashboard's
 * token, write key and cross-site check as every route does, and speak for
 * the owner: what they make is the owner's, and their accounts are theirs to read.
 */

export const CALENDAR_PREFIX = "/api/calendar";

export interface CalendarRouteDeps {
  calendar: Calendar;
  /** Record a change the owner made here, as the dashboard's other changes are. */
  audit: (tool: string, args: Record<string, unknown>, result: string, isError?: boolean) => void;
  now?: () => number;
}

const ok = (body: unknown, status = 200): ApiResponse => ({ status, body, headers: { "cache-control": "no-store" } });
const fail = (status: number, err: unknown): ApiResponse => ({ status, body: { error: err instanceof Error ? err.message : String(err) }, headers: { "cache-control": "no-store" } });

const OWNER = { by: "owner", trust: "owner" as const };
const EVENT_FIELDS = ["title", "kind", "start", "end", "date", "endDate", "tz", "recurrence", "reminders", "notes", "location"] as const;

function fieldsOf(body: Record<string, unknown>): LocalPatch {
  const out: Record<string, unknown> = {};
  for (const key of EVENT_FIELDS) if (body[key] !== undefined) out[key] = body[key];
  return out as LocalPatch;
}

function target(body: Record<string, unknown>): { scope?: "this" | "all"; occurrence?: string } {
  const scope = body.scope;
  if (scope !== undefined && scope !== "this" && scope !== "all") throw new Error("scope is \"this\" or \"all\"");
  const occurrence = typeof body.occurrence === "string" && body.occurrence.trim() ? body.occurrence.trim() : undefined;
  return { ...(scope ? { scope } : {}), ...(occurrence ? { occurrence } : {}) };
}

function sourcesParam(raw: string | null): SourceId[] | undefined {
  if (!raw) return undefined;
  const names = raw.split(",").map((s) => s.trim()).filter(Boolean);
  const bad = names.filter((n) => !(SOURCE_IDS as readonly string[]).includes(n));
  if (bad.length) throw new Error(`unknown source ${bad.join(", ")}: sources are ${SOURCE_IDS.join(", ")}`);
  return names as SourceId[];
}

export async function calendarRoute(deps: CalendarRouteDeps, method: string, path: string, query: URLSearchParams, body: Record<string, unknown>): Promise<ApiResponse | undefined> {
  if (path !== CALENDAR_PREFIX && !path.startsWith(`${CALENDAR_PREFIX}/`)) return undefined;
  const { calendar, audit } = deps;
  if (!calendar.active) return fail(409, "the calendar is switched off (Settings > Modules)");
  const now = (deps.now ?? Date.now)();
  const sub = path.slice(CALENDAR_PREFIX.length);

  try {
    if (method === "GET" && sub === "") {
      const range = rangeOf({ from: query.get("from") ?? undefined, to: query.get("to") ?? undefined, days: query.get("days") ?? undefined }, calendar.timezone(), now);
      const sources = sourcesParam(query.get("sources"));
      const feed = await calendar.read({ range, ...(sources ? { sources } : {}), cachedOnly: query.get("cached") === "1", accounts: true });
      return ok(feed);
    }

    if (method === "POST" && sub === "/refresh") {
      const range = typeof body.from === "string" || typeof body.to === "string" ? rangeOf({ from: body.from as string | undefined, to: body.to as string | undefined, days: body.days }, calendar.timezone(), now) : calendar.accounts.window();
      // Each account's failure is its own status, never the others'.
      await calendar.accounts.refresh(range, { force: true });
      const feed = await calendar.read({ range, sources: ["google", "microsoft"], cachedOnly: true, accounts: true });
      return ok({ google: feed.sources.google, microsoft: feed.sources.microsoft, accounts: feed.accounts });
    }

    if (sub === "/settings") {
      // The account an older KOS's single Google sign-in became reads `google.calendars` until it has an entry: named so a surface need not guess.
      const answer = (settings: ReturnType<typeof calendar.settings>) => ok({ ...settings, legacyAccount: calendar.accounts.legacy() });
      if (method === "GET") return answer(calendar.settings());
      if (method === "POST") {
        const settings = calendar.setSettings(body);
        audit("calendar.settings", body, "saved");
        return answer(settings);
      }
    }

    if (method === "POST" && sub === "/events") {
      const item = calendar.create(fieldsOf(body) as LocalInput, OWNER);
      audit("calendar.add", { ...fieldsOf(body) }, item.id);
      return ok({ item, event: calendar.local.get(item.eventId!) }, 201);
    }

    const detail = /^\/items\/([^/]+)$/.exec(sub);
    if (method === "GET" && detail) {
      const id = decodeURIComponent(detail[1]!);
      const found = calendar.detail(id);
      if (found) return ok({ detail: found });
      return id.startsWith("cron:") || id.startsWith("task:") ? fail(404, `nothing more is known of ${id}`) : ok({ detail: {} });
    }

    // A task by its list and number, as its id says it (task:<list>/<id>): plain path segments, nothing to encode.
    const due = /^\/tasks\/([a-z][a-z0-9_]*)\/(\d{1,15})\/due$/.exec(sub);
    if (method === "POST" && due) {
      const id = `task:${due[1]}/${due[2]}`;
      const item = calendar.setTaskDue(id, body.due);
      audit("calendar.task_due", { id, due: body.due }, item.id);
      return ok({ item });
    }

    const m = /^\/events\/([^/]+)(\/delete)?$/.exec(sub);
    if (m) {
      const id = decodeURIComponent(m[1]!);
      if (method === "GET" && !m[2]) {
        const eventId = id.replace(/^local:/, "").replace(/@.*$/, "");
        const event = calendar.local.get(eventId);
        return event ? ok({ event }) : fail(404, `no event ${eventId} in KOS's calendar`);
      }
      if (method === "POST" && m[2]) {
        const removed = calendar.remove(id, target(body));
        audit("calendar.remove", { id, ...target(body) }, "removed");
        return ok(removed);
      }
      if (method === "POST") {
        const item = calendar.update(id, fieldsOf(body), target(body), OWNER);
        audit("calendar.update", { id, ...fieldsOf(body), ...target(body) }, item.id);
        return ok({ item, event: calendar.local.get(item.eventId!) });
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return fail(/^no (event|tasks list|task) /.test(message) ? 404 : 400, message);
  }
  return fail(404, `no calendar route ${method} ${path}`);
}
