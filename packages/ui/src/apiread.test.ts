// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, forgetReads, kosFetch } from "./api.js";
import { dropAll, keep, peek, SHARE_MS } from "./resource.js";

/**
 * A read through `api`: what KOS answered is held with its mark, the next
 * read of the address says the mark and is told "the same", two askers at
 * once share one request, a change is never answered by a read that left
 * before it, and a lockout drops everything held.
 */

interface Sent {
  path: string;
  method: string;
  mark: string | undefined;
}

let sent: Sent[];
let answer: (s: Sent) => Response | Promise<Response>;
const json = (body: unknown, etag?: string): Response => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", ...(etag ? { etag } : {}) } });

beforeEach(() => {
  sent = [];
  answer = () => json({ folders: ["a"] }, 'W/"1"');
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init: RequestInit = {}) => {
      const headers = (init.headers ?? {}) as Record<string, string>;
      const s = { path, method: (init.method ?? "GET").toUpperCase(), mark: headers["if-none-match"] };
      sent.push(s);
      return answer(s);
    }),
  );
});
afterEach(() => {
  forgetReads();
  dropAll();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a read through the dashboard's api", () => {
  it("says what it holds, and an answer of \"the same\" is the same object", async () => {
    const first = await api.folders();
    expect(first).toEqual({ folders: ["a"] });
    expect(sent[0]!.mark).toBeUndefined();
    answer = (s) => (s.mark === 'W/"1"' ? new Response(null, { status: 304 }) : json({ folders: ["b"] }, 'W/"2"'));
    const again = await api.folders();
    expect(sent[1]!.mark).toBe('W/"1"');
    // The same object: a page given it draws nothing again.
    expect(again).toBe(first);
  });

  it("takes a changed answer and its new mark", async () => {
    await api.folders();
    answer = () => json({ folders: ["a", "b"] }, 'W/"2"');
    expect(await api.folders()).toEqual({ folders: ["a", "b"] });
    answer = (s) => (s.mark === 'W/"2"' ? new Response(null, { status: 304 }) : json({}, 'W/"3"'));
    expect(await api.folders()).toEqual({ folders: ["a", "b"] });
    expect(sent.at(-1)!.mark).toBe('W/"2"');
  });

  it("makes one request for two askers at once, and a new one once it has been out too long", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let land: (r: Response) => void = () => undefined;
    answer = () => new Promise<Response>((ok) => (land = ok));
    const a = api.folders();
    const b = api.folders();
    expect(sent).toHaveLength(1);
    // A request that hangs is not waited on for good.
    vi.setSystemTime(Date.now() + SHARE_MS + 1);
    answer = () => json({ folders: ["late"] }, 'W/"9"');
    expect(await api.folders()).toEqual({ folders: ["late"] });
    expect(sent).toHaveLength(2);
    land(json({ folders: ["a"] }, 'W/"1"'));
    expect(await a).toBe(await b);
  });

  it("never answers a read made after a change with one that left before it", async () => {
    let land: (r: Response) => void = () => undefined;
    answer = (s) => (s.method === "GET" ? new Promise<Response>((ok) => (land = ok)) : json({ ok: true }));
    const before = api.folders();
    await kosFetch("/api/folders", { method: "POST", body: "{}" });
    answer = () => json({ folders: ["after"] }, 'W/"2"');
    expect(await api.folders()).toEqual({ folders: ["after"] });
    expect(sent.filter((s) => s.method === "GET")).toHaveLength(2);
    land(json({ folders: ["before"] }, 'W/"1"'));
    expect(await before).toEqual({ folders: ["before"] });
  });

  it("drops what the reads and the pages hold when KOS locks the tab out", async () => {
    await api.folders();
    keep("home", { asks: 1 });
    answer = () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    await expect(api.crons()).rejects.toThrow();
    expect(peek("home")).toBeUndefined();
    answer = () => json({ folders: ["a"] }, 'W/"1"');
    await api.folders();
    // Nothing held: the read says no mark, and is answered whole.
    expect(sent.at(-1)!.mark).toBeUndefined();
  });

  it("does not hold again the answer of a read that was out when the tab was locked out", async () => {
    let land: (r: Response) => void = () => undefined;
    answer = () => new Promise((ok) => (land = ok));
    const out = api.folders();
    await Promise.resolve();
    forgetReads();
    land(json({ folders: ["a"] }, 'W/"1"'));
    expect(await out).toEqual({ folders: ["a"] });
    answer = () => json({ folders: ["a"] }, 'W/"1"');
    await api.folders();
    expect(sent.at(-1)!.mark).toBeUndefined();
  });
});
