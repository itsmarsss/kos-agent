// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, changeHeaders } from "./api.js";
import { missed, reach, reached, resetReach, Unreached } from "./reach.js";

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const page = (key: string): Response => new Response(`<html><head><meta name="kos-write" content="${key}"></head></html>`, { status: 200 });

beforeEach(() => {
  resetReach();
  document.head.innerHTML = '<meta name="kos-write" content="old">';
});
afterEach(() => vi.unstubAllGlobals());

describe("whether KOS is answering", () => {
  it("takes one miss as a blip and misses apart as down, until KOS answers", () => {
    missed(false, 1_000);
    expect(reach().down).toBe(false);
    missed(false, 3_000);
    expect(reach().down).toBe(true);
    reached();
    expect(reach().down).toBe(false);
  });

  it("is down at once when a change the owner made never arrived, and says so in words", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(api.renameConversation("c1", "x")).rejects.toThrow(/KOS is not answering/);
    expect(reach().down).toBe(true);
  });
});

describe("a proxy in front of a KOS that is down, and a KOS that starts", () => {
  const down = [new Response("<h1>Bad Gateway</h1>", { status: 502 }), json(503, { ok: false, error: "KOS is starting" }), new Response("", { status: 504 }), new Response("error code: 521", { status: 521 }), new Response("<h1>Tunnel not found</h1>", { status: 404 }), json(404, { error: "no such tunnel" }), json(502, { error: "bad gateway" })];

  it.each(down)("answer for no KOS, to a message and to how it stands", async (answer) => {
    vi.stubGlobal("fetch", vi.fn(async () => answer.clone()));
    await expect(api.standings(["m1"])).rejects.toThrow(Unreached);
    expect(reach().down).toBe(false);
    await expect(api.message("c1", "hi")).rejects.toThrow(Unreached);
    expect(reach().down).toBe(true);
  });

  it("are told from KOS's own word that something behind it failed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"error":"the model list could not be read"}', { status: 502, headers: { "x-kos": "1" } })));
    await expect(api.standings(["m1"])).rejects.toThrow("the model list could not be read");
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"error":"no such chat"}', { status: 404, headers: { "x-kos": "1" } })));
    await expect(api.standings(["m1"])).rejects.toMatchObject({ status: 404, message: "no such chat" });
    // One from before the header.
    vi.stubGlobal("fetch", vi.fn(async () => json(404, { error: "not found" })));
    await expect(api.standings(["m1"])).rejects.toMatchObject({ status: 404, message: "not found" });
    expect(reach().down).toBe(false);
  });
});

describe("a change after KOS restarted under the tab", () => {
  it("renews the write key from the page and goes again, once", async () => {
    const sent: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string, init?: RequestInit) => {
        if (path === "/") return Promise.resolve(page("new"));
        const key = (init?.headers as Record<string, string>)["x-kos-write"]!;
        sent.push(key);
        return Promise.resolve(key === "new" ? json(200, { ok: true }) : json(403, { error: "A change to KOS needs this boot's write key.", code: "write-key" }));
      }),
    );
    await api.renameConversation("c1", "x");
    expect(sent).toEqual(["old", "new"]);
    // Kept, so the next change and the socket use it.
    expect(changeHeaders()["x-kos-write"]).toBe("new");
    expect(reach().stale).toBe(false);
  });

  it("fetches a key when the page has none, and goes again once", async () => {
    document.head.innerHTML = "";
    const sent: (string | undefined)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string, init?: RequestInit) => {
        if (path === "/") return Promise.resolve(page("new"));
        const key = (init?.headers as Record<string, string>)["x-kos-write"];
        sent.push(key);
        return Promise.resolve(key === "new" ? json(200, { ok: true }) : json(403, { error: "A change to KOS needs this boot's write key.", code: "write-key" }));
      }),
    );
    await api.renameConversation("c1", "x");
    expect(sent).toEqual([undefined, "new"]);
    expect(changeHeaders()["x-kos-write"]).toBe("new");
  });

  it("asks for a reload when the key cannot be renewed, without the terminal's words", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) => Promise.resolve(path === "/" ? page("old") : json(403, { error: "From a terminal, use the kos CLI", code: "write-key" }))),
    );
    await expect(api.renameConversation("c1", "x")).rejects.toThrow(/KOS restarted\. Reload the page/);
    expect(reach().stale).toBe(true);
  });

  it("leaves any other refusal as it was", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(json(403, { error: "not yours" }))));
    await expect(api.renameConversation("c1", "x")).rejects.toThrow("not yours");
    expect(reach().stale).toBe(false);
  });
});
