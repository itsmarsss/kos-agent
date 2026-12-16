import { beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The service worker's own handlers, run against a stand-in for the
 * worker's global scope: what it answers from the cache, what it leaves to
 * the network, and that nothing of the API is ever put in a cache.
 */

type Handler = (event: Record<string, unknown>) => void;
const handlers = new Map<string, Handler>();
const stored = new Map<string, Response>();
/** The network, answering as a same-origin fetch does ("basic"), which is all the worker keeps. */
const network = vi.fn(async (req: Request | string) => Object.defineProperty(new Response(`net:${typeof req === "string" ? req : req.url}`), "type", { value: "basic" }));
const shown: { title: string; options: NotificationOptions }[] = [];

beforeAll(async () => {
  const cache = {
    match: async (req: Request | string) => stored.get(typeof req === "string" ? req : new URL(req.url).pathname)?.clone(),
    put: async (req: Request, res: Response) => void stored.set(new URL(req.url).pathname, res),
    addAll: async (paths: string[]) => paths.forEach((p) => stored.set(p, new Response(`kept:${p}`))),
  };
  Object.assign(globalThis, {
    __KOS_SHELL__: { version: "v1", precache: ["/offline.html"] },
    caches: { open: async () => cache, match: cache.match, keys: async () => [], delete: async () => true },
    fetch: network,
    self: {
      location: { origin: "https://kos.example.ts.net" },
      addEventListener: (name: string, fn: Handler) => handlers.set(name, fn),
      registration: { showNotification: async (title: string, options: NotificationOptions) => void shown.push({ title, options }) },
      clients: { matchAll: async () => [], openWindow: vi.fn(async () => null), claim: async () => undefined },
      skipWaiting: vi.fn(),
    },
  });
  await import("./worker.js");
});

/** A fetch event; what the worker answered with, or undefined when it let the request go by. */
async function dispatch(url: string, init: { method?: string; mode?: string } = {}): Promise<Response | undefined> {
  let answer: Promise<Response> | undefined;
  const request = { url: `https://kos.example.ts.net${url}`, method: init.method ?? "GET", mode: init.mode ?? "cors" };
  handlers.get("fetch")!({ request, respondWith: (r: Promise<Response>) => (answer = r) });
  return answer;
}

describe("the service worker", () => {
  it("leaves every API request, read or change, to the network, and keeps none", async () => {
    await handlers.get("install")!({ waitUntil: (p: Promise<unknown>) => p });
    for (const path of ["/api/health", "/api/chats", "/api/socket"]) expect(await dispatch(path)).toBeUndefined();
    expect(await dispatch("/api/chats", { method: "POST" })).toBeUndefined();
    expect([...stored.keys()].some((k) => k.startsWith("/api"))).toBe(false);
  });

  it("keeps a built file once fetched and answers it from the cache after", async () => {
    network.mockClear();
    const first = await dispatch("/assets/index-abc.js");
    expect(await first!.text()).toBe("net:https://kos.example.ts.net/assets/index-abc.js");
    const again = await dispatch("/assets/index-abc.js");
    expect(await again!.text()).toBe("net:https://kos.example.ts.net/assets/index-abc.js");
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("fetches the page each time, and shows the offline page when KOS can't be reached", async () => {
    network.mockClear();
    expect(await (await dispatch("/", { mode: "navigate" }))!.text()).toBe("net:https://kos.example.ts.net/");
    network.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await (await dispatch("/#/chats", { mode: "navigate" }))!.text()).toBe("kept:/offline.html");
    expect(stored.has("/")).toBe(false);
  });

  it("shows a push as KOS's notification, opening a dashboard route only", async () => {
    const push = (data: unknown): Promise<unknown> => {
      let done: Promise<unknown> = Promise.resolve();
      handlers.get("push")!({ data: { json: () => data }, waitUntil: (p: Promise<unknown>) => (done = p) });
      return done;
    };
    await push({ title: "Garden asks", body: "Write notes/list.md", url: "/#/inbox/41", tag: "ask-41" });
    await push({ title: "", body: 3, url: "https://evil.test" });
    expect(shown[0]).toMatchObject({ title: "Garden asks", options: { body: "Write notes/list.md", tag: "ask-41", data: { url: "/#/inbox/41" } } });
    expect(shown[1]).toMatchObject({ title: "KOS", options: { body: "", data: { url: "/" } } });
  });
});
