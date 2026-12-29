import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { act, stepsOf } from "./hands.js";
import * as inpage from "./inpage.js";
import { BrowserClock, Page, Stopped, type Session } from "./page.js";

/*
 * These pages are played here, not drawn, so nothing outside the test is ever
 * waited for: the clock is the test's own, and goes on to the next timer
 * whenever everything already due has run. A wait takes its whole time by
 * that clock, which the times asserted are read from, and none of the test's.
 */
const turn = setImmediate;
let ticking = false;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  ticking = true;
  const tick = async (): Promise<void> => {
    if (!ticking) return;
    await vi.advanceTimersToNextTimerAsync();
    if (ticking) turn(() => void tick());
  };
  turn(() => void tick());
});
afterEach(() => {
  ticking = false;
  vi.useRealTimers();
});

type Handler = (params: Record<string, unknown>) => Promise<Record<string, unknown>> | Record<string, unknown>;

/** A tab's commands answered here: by the handlers given, the rest with nothing; each call kept. */
function tab(handlers: Record<string, Handler>): { session: Session; calls: { method: string; params: Record<string, unknown> }[] } {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const session: Session = {
    send: async (method, params = {}) => {
      calls.push({ method, params });
      // A command takes a moment, as a browser's does: answered in no time at all, a page watched in a loop would never let the clock go on.
      await new Promise((r) => setTimeout(r, 1));
      const handler = handlers[method];
      return handler ? handler(params) : {};
    },
  };
  return { session, calls };
}

const FRAME = { frameTree: { frame: { id: "F", loaderId: "L", url: "https://shop.example/" } } };
/** Where the browser says the tab is. */
const HISTORY = { currentIndex: 0, entries: [{ id: 1, url: "https://shop.example/", title: "Shop" }] };
/** What the page itself finds to index: nothing, which is enough to see where it was looked from. */
const NOTHING = { result: [{ name: "kos", value: { value: JSON.stringify({ items: [], total: 0 }) } }] };
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

describe("a wait of some milliseconds", () => {
  /** A page whose own watch answers as `watched` says, each time it is asked; what it was asked with, kept. */
  const watching = (watched: (asked: { from: number | null; already: boolean; maxMs: number }, n: number) => Promise<{ from: number; changed: boolean; still: boolean }> | { from: number; changed: boolean; still: boolean }): { page: Page; asks: { from: number | null; already: boolean; maxMs: number }[] } => {
    const asks: { from: number | null; already: boolean; maxMs: number }[] = [];
    const watch = `(${inpage.changedThenStill.toString()})(`;
    const { session } = tab({
      "Page.getFrameTree": () => FRAME,
      "Page.createIsolatedWorld": () => ({ executionContextId: 9 }),
      "Runtime.evaluate": async (p) => {
        const expression = String(p["expression"]);
        const at = expression.indexOf(watch);
        if (at < 0) return { result: { value: true } };
        const [from, already, , , maxMs] = expression.slice(at + watch.length).split(")")[0]!.split(",").map((v) => v.trim());
        const ask = { from: from === "null" ? null : Number(from), already: already === "true", maxMs: Number(maxMs) };
        asks.push(ask);
        return { result: { value: await watched(ask, asks.length) } };
      },
    });
    return { page: new Page(session), asks };
  };
  const after = <T>(ms: number, value: T): Promise<T> => new Promise((r) => setTimeout(() => r(value), ms));

  it("is over as soon as the page has changed and gone still, and says so", async () => {
    const { page, asks } = watching(() => after(120, { from: 40, changed: true, still: true }));
    const start = Date.now();
    expect(await page.step({ wait: 10_000 })).toMatch(/^waited 0\.\ds: the page changed and went still$/);
    expect(Date.now() - start).toBeLessThan(2_000);
    expect(asks).toHaveLength(1);
    expect(asks[0]).toMatchObject({ from: null, already: false });
  });

  it("goes on while the page keeps changing, from the same start, and says it was still changing at the end", async () => {
    const { page, asks } = watching((ask) => after(ask.maxMs, { from: 40, changed: true, still: false }));
    expect(await page.step({ wait: 600 })).toBe("waited 0.6s: the page was still changing at the end");
    expect(asks[0]!.maxMs).toBeLessThanOrEqual(600);
  });

  it("waits the whole time on a page that never changes, and says nothing changed", async () => {
    const { page } = watching((ask) => after(ask.maxMs, { from: 40, changed: false, still: true }));
    const start = Date.now();
    expect(await page.step({ wait: 500 })).toBe("waited 0.5s: nothing on the page changed");
    expect(Date.now() - start).toBeGreaterThanOrEqual(480);
  });

  it("takes a new document for a change, and waits only for it to go still", async () => {
    const made: { page?: Page } = {};
    const { page, asks } = watching((ask, n) => {
      if (n > 1) return { from: 5, changed: ask.already, still: true };
      // The page went elsewhere while it was watched: the watch's world went with it.
      made.page!.handle({ method: "Page.lifecycleEvent", params: { frameId: "F", loaderId: "L2", name: "init" } });
      throw new Error("Execution context was destroyed");
    });
    made.page = page;
    expect(await page.step({ wait: 5_000 })).toMatch(/^waited \d\.\ds: a new page loaded and went still$/);
    expect(asks[1]).toMatchObject({ from: null, already: true });
  });

  it("holds on while a request the page waits on is still open, though the document is still", async () => {
    const made: { page?: Page } = {};
    const { page } = watching(() => {
      made.page!.handle({ method: "Network.requestWillBeSent", params: { requestId: "1", type: "Fetch", request: { url: "https://shop.example/api/job" } } });
      setTimeout(() => made.page!.handle({ method: "Network.loadingFinished", params: { requestId: "1" } }), 400);
      return { from: 40, changed: true, still: true };
    });
    made.page = page;
    const start = Date.now();
    expect(await page.step({ wait: 5_000 })).toMatch(/the page changed and went still$/);
    expect(Date.now() - start).toBeGreaterThanOrEqual(380);
  });

  it("is never longer than it was given, though the tab is slow to answer", async () => {
    const { page } = watching(() => never());
    const start = Date.now();
    expect(await page.step({ wait: 300 })).toBe("waited 0.3s: nothing on the page changed");
    expect(Date.now() - start).toBeLessThan(600);
  });

  it("is a plain pause when asked for one: the page is not watched, and nothing it does ends it", async () => {
    const { page, asks } = watching(() => ({ from: 1, changed: true, still: true }));
    const start = Date.now();
    expect(await page.step({ wait: { sleep: 300 } })).toBe("waited 300ms");
    expect(Date.now() - start).toBeGreaterThanOrEqual(290);
    expect(asks).toHaveLength(0);
  });

  it("is ended by a Stop", async () => {
    const { page } = watching(() => never());
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 50);
    await expect(page.step({ wait: 10_000 }, stop.signal)).rejects.toBeInstanceOf(Stopped);
  });
});

describe("KOS's own world in a page", () => {
  it("is asked for again after a Stop cut its making short, not taken to be missing", async () => {
    let made = 0;
    const { session, calls } = tab({
      "Page.getFrameTree": () => FRAME,
      "Page.createIsolatedWorld": () => (++made === 1 ? never() : { executionContextId: 9 }),
      "Runtime.evaluate": (p) => (p["contextId"] === 9 ? { result: { objectId: "found" } } : { result: { value: "complete" } }),
      "Runtime.getProperties": () => NOTHING,
    });
    const page = new Page(session);
    await page.ready();
    const stop = new AbortController();
    const pressing = page.step({ press: "Enter" }, stop.signal);
    setTimeout(() => stop.abort(), 50);
    await expect(pressing).rejects.toBeInstanceOf(Stopped);
    await page.index();
    expect(made).toBe(2);
    // Read from that world, not from the whole tree, as a tab with no world of KOS's own is.
    expect(calls.some((c) => c.method === "Accessibility.getFullAXTree")).toBe(false);
  });

  it("is asked for again after a failure, and not again where the browser refuses it", async () => {
    for (const [error, asked] of [[Object.assign(new Error("Cannot find context"), {}), 2], [Object.assign(new Error("not passed on"), { code: "method" }), 1]] as const) {
      let made = 0;
      const { session } = tab({
        "Page.getFrameTree": () => FRAME,
        "Page.createIsolatedWorld": () => {
          if (++made === 1) throw error;
          return { executionContextId: 9 };
        },
        "Runtime.evaluate": (p) => (p["contextId"] === 9 ? { result: { objectId: "found" } } : { result: { value: "complete" } }),
        "Runtime.getProperties": () => NOTHING,
        "Accessibility.getFullAXTree": () => ({ nodes: [] }),
      });
      const page = new Page(session);
      await page.ready();
      await page.index();
      await page.index();
      expect(made).toBe(asked);
    }
  });
});

describe("a wait for the page", () => {
  it("bounds each look for it by what is left of its grant", async () => {
    const asked: number[] = [];
    const session: Session = {
      send: async (method, params = {}, timeoutMs) => {
        if (method === "Page.getFrameTree") return FRAME;
        if (method === "Page.createIsolatedWorld") return { executionContextId: 9 };
        // Each look for the words, not the world's nonce being set once before them.
        if (method === "Runtime.evaluate" && String(params["expression"]).includes("present")) asked.push(timeoutMs ?? Infinity);
        return { result: { value: false } };
      },
    };
    const page = new Page(session);
    await expect(page.step({ wait: { text: "never", ms: 500 } })).rejects.toThrow(/waited 0.5s/);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((ms) => ms > 0 && ms <= 500)).toBe(true);
  });
});

describe("a Stop while the owner has the tab", () => {
  it("ends a step waiting for them to let go, and a call waiting its turn gives it up", async () => {
    // Held for the first two asks; let go by the third.
    let asked = 0;
    const page = new Page(tab({}).session, { gate: () => (++asked <= 2 ? never<boolean>() : Promise.resolve(false)) });
    const stop = new AbortController();
    const stepping = page.step({ press: "Enter" }, stop.signal);
    const waiting = page.run(async () => "ran", stop.signal);
    const next = page.run(async () => "next");
    setTimeout(() => stop.abort(), 20);
    await expect(stepping).rejects.toBeInstanceOf(Stopped);
    await expect(waiting).rejects.toBeInstanceOf(Stopped);
    await expect(next).resolves.toBe("next");
  });
});

describe("a Stop part way through a step", () => {
  /** A page with one element at every selector, a box at the top left, under nothing. */
  const shop = (more: Record<string, Handler> = {}): ReturnType<typeof tab> =>
    tab({
      "Page.getFrameTree": () => FRAME,
      "Page.createIsolatedWorld": () => ({ executionContextId: 9 }),
      "Runtime.evaluate": () => ({ result: { objectId: "el", value: "complete" } }),
      "DOM.describeNode": () => ({ node: { backendNodeId: 10 } }),
      "DOM.getContentQuads": () => ({ quads: [[0, 0, 20, 0, 20, 20, 0, 20]] }),
      "DOM.getNodeForLocation": () => ({ backendNodeId: 10 }),
      ...more,
    });

  it("lets go of the button of a drag stopped between its press and its release", async () => {
    const stop = new AbortController();
    const { session, calls } = shop({
      "Input.dispatchMouseEvent": (p) => {
        if (p["type"] === "mouseMoved" && p["buttons"] === 1) stop.abort();
        return {};
      },
    });
    const page = new Page(session);
    await page.ready();
    await expect(page.step({ drag: { from: "#card", to: "#done" } }, stop.signal)).rejects.toBeInstanceOf(Stopped);
    const mouse = calls.filter((c) => c.method === "Input.dispatchMouseEvent").map((c) => c.params["type"]);
    expect(mouse.indexOf("mouseReleased")).toBeGreaterThan(mouse.indexOf("mousePressed"));
    expect(calls.at(-1)).toEqual({ method: "Input.setInterceptDrags", params: { enabled: false } });
  });

  it("releases what a command no longer waited for brings back, once it does", async () => {
    let answer: (r: Record<string, unknown>) => void = () => undefined;
    const { session, calls } = shop({
      "Runtime.evaluate": (p) =>
        String(p["expression"]).includes("present") ? new Promise((r) => (answer = r)) : { result: { objectId: "el", value: "complete" } },
    });
    const page = new Page(session);
    await page.ready();
    const stop = new AbortController();
    const waiting = page.step({ wait: { text: "never there" } }, stop.signal);
    await new Promise((r) => setTimeout(r, 20));
    stop.abort();
    await expect(waiting).rejects.toBeInstanceOf(Stopped);
    answer({ result: { objectId: "late" } });
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.filter((c) => c.method === "Runtime.releaseObject")).toEqual([{ method: "Runtime.releaseObject", params: { objectId: "late" } }]);
  });
});

describe("the time a page is given after typing", () => {
  it("is paid once for a run of fields filled in turn, after the last", async () => {
    // Each wait for the page to go still, with the least time it was given.
    const graces: number[] = [];
    const quiet = `(${inpage.domQuiet.toString()})(`;
    const { session } = tab({
      "Page.getFrameTree": () => FRAME,
      "Page.getNavigationHistory": () => HISTORY,
      "Page.createIsolatedWorld": () => ({ executionContextId: 9 }),
      "Runtime.evaluate": (p) => {
        const expression = String(p["expression"]);
        if (!expression.startsWith(quiet)) return { result: { objectId: "el", value: "complete" } };
        graces.push(Number(expression.slice(quiet.length).split(",")[1]));
        return { result: { value: true } };
      },
      "DOM.describeNode": () => ({ node: { backendNodeId: 10 } }),
      "DOM.resolveNode": () => ({ object: { objectId: "el" } }),
      "Runtime.callFunctionOn": (p) => ({ result: p["returnByValue"] ? { value: "x" } : {} }),
    });
    const page = new Page(session);
    const fills = Array.from({ length: 5 }, (_, i) => ({ fill: { target: `#f${i}`, text: "x" } }));
    await act({ page, capture: async () => undefined }, stepsOf(fills), "none");
    expect(graces).toEqual([150, 150, 150, 150, 400]);
  });

  it("is paid by the typing itself when a tick comes between it and a click", async () => {
    const graces: number[] = [];
    const quiet = `(${inpage.domQuiet.toString()})(`;
    let ticked = false;
    const { session } = tab({
      "Page.getFrameTree": () => FRAME,
      "Page.getNavigationHistory": () => HISTORY,
      "Page.createIsolatedWorld": () => ({ executionContextId: 9 }),
      "Runtime.evaluate": (p) => {
        const expression = String(p["expression"]);
        if (!expression.startsWith(quiet)) return { result: { objectId: "el", value: "complete" } };
        graces.push(Number(expression.slice(quiet.length).split(",")[1]));
        return { result: { value: true } };
      },
      "DOM.describeNode": () => ({ node: { backendNodeId: 10 } }),
      "DOM.resolveNode": () => ({ object: { objectId: "el" } }),
      "DOM.getContentQuads": () => ({ quads: [[0, 0, 10, 0, 10, 10, 0, 10]] }),
      "DOM.getNodeForLocation": () => ({ backendNodeId: 10 }),
      "Input.dispatchMouseEvent": (p) => {
        if (p["type"] === "mouseReleased") ticked = true;
        return {};
      },
      "Runtime.callFunctionOn": (p) => {
        if (String(p["functionDeclaration"]) === inpage.checkedOf.toString()) return { result: { value: ticked } };
        return { result: p["returnByValue"] ? { value: "x" } : {} };
      },
    });
    const page = new Page(session);
    await act({ page, capture: async () => undefined }, stepsOf([{ fill: { target: "#q", text: "x" } }, { check: "#box" }, { click: "#go" }]), "none");
    // The fill, then the tick's click, then the click: the floor once, after the typing and so before the click.
    expect(graces).toEqual([400, 150, 150]);
  });
});

describe("the time a page is given after a click that asks the server something", () => {
  /** A page whose one button is clicked, where the release of the click is when `onClick` says what the tab heard. */
  const clicker = (): ((onClick: (page: Page) => void) => Promise<{ ms: number; text: string }>) => {
    const made: { page?: Page; onClick?: (page: Page) => void } = {};
    const { session } = tab({
      "Page.getFrameTree": () => FRAME,
      "Page.getNavigationHistory": () => HISTORY,
      "Page.createIsolatedWorld": () => ({ executionContextId: 9 }),
      // The document goes still as soon as its grace has gone.
      "Runtime.evaluate": async (p) => {
        const expression = String(p["expression"]);
        const quiet = `(${inpage.domQuiet.toString()})(`;
        if (!expression.startsWith(quiet)) return { result: { objectId: "el", value: "complete" } };
        const [, grace, max] = expression.slice(quiet.length).split(",").map((n) => Number.parseFloat(n));
        await new Promise((r) => setTimeout(r, Math.min(grace!, max!)));
        return { result: { value: true } };
      },
      "DOM.describeNode": () => ({ node: { backendNodeId: 10 } }),
      "DOM.resolveNode": () => ({ object: { objectId: "el" } }),
      "DOM.getContentQuads": () => ({ quads: [[0, 0, 10, 0, 10, 10, 0, 10]] }),
      "DOM.getNodeForLocation": () => ({ backendNodeId: 10 }),
      "Input.dispatchMouseEvent": (p) => {
        if (p["type"] === "mouseReleased") made.onClick?.(made.page!);
        return {};
      },
    });
    const page = (made.page = new Page(session));
    return async (onClick) => {
      made.onClick = onClick;
      const start = Date.now();
      const seen = await act({ page, capture: async () => undefined }, stepsOf([{ click: "#go" }]), "none");
      return { ms: Date.now() - start, text: seen.text };
    };
  };
  /** One click on a page of its own. */
  const clicked = (onClick: (page: Page) => void): Promise<{ ms: number; text: string }> => clicker()(onClick);
  const sent = (page: Page, id: string): void => page.handle({ method: "Network.requestWillBeSent", params: { requestId: id, type: "Fetch", request: { url: "https://shop.example/api/report" } } });
  const heard = (page: Page, method: string, id: string, afterMs: number): void => void setTimeout(() => page.handle({ method: `Network.${method}`, params: { requestId: id } }), afterMs);

  it("is over once a response began and went quiet, saying the page may still be loading, until the page is seen to leave that address's answers unread", async () => {
    const click = clicker();
    const begun = (id: string) => (page: Page) => {
      sent(page, id);
      heard(page, "responseReceived", id, 20);
    };
    const first = await click(begun("1"));
    // The headers, the moment for more of it to come, then the time to draw what it brought: far short of the 2.5 s an open request is given.
    expect(first.ms).toBeGreaterThanOrEqual(250);
    expect(first.ms).toBeLessThan(1_200);
    // A body not read and one slow to come look the same from here, so it is not called settled; nor is the next, however long the first has sat.
    expect(first.text).toContain("still be loading");
    await new Promise((r) => setTimeout(r, 1_100));
    expect((await click(begun("2"))).text).toContain("still be loading");
    // Three begun and none ended: the page does not read them, and one more says nothing of loading.
    const third = await click(begun("3"));
    expect(third.ms).toBeLessThan(1_200);
    expect(third.text).not.toContain("still be loading");
    expect((await click(begun("4"))).text).not.toContain("still be loading");
  });

  it("goes on saying so for an address whose answer was only slow once: one endpoint for everything is not taken for a report left unread", async () => {
    const click = clicker();
    const slow = (id: string, endsMs: number) => (page: Page) => {
      page.handle({ method: "Network.requestWillBeSent", params: { requestId: id, type: "Fetch", request: { url: "https://shop.example/graphql" } } });
      heard(page, "responseReceived", id, 20);
      heard(page, "loadingFinished", id, endsMs);
    };
    expect((await click(slow("1", 900))).text).toContain("still be loading");
    await new Promise((r) => setTimeout(r, 1_300));
    // The same path, slow again a while later: said again.
    expect((await click(slow("2", 900))).text).toContain("still be loading");
    await new Promise((r) => setTimeout(r, 700));
    // And quick this time: whole before the step ends, so nothing to say.
    expect((await click(slow("3", 40))).text).not.toContain("still be loading");
  });

  it("takes an address for one left unread when a later answer from it comes whole while an earlier one stays open and silent past its time, and forgets that with the document", async () => {
    const click = clicker();
    const made: { page?: Page } = {};
    const began = Date.now();
    await click((page) => {
      made.page = page;
      sent(page, "1");
      heard(page, "responseReceived", "1", 20);
    });
    await click((page) => {
      sent(page, "2");
      heard(page, "responseReceived", "2", 10);
      heard(page, "loadingFinished", "2", 20);
    });
    // The earlier one may only be slower: nothing is taken from it yet.
    const soon = await click((page) => {
      sent(page, "3");
      heard(page, "responseReceived", "3", 20);
      heard(page, "loadingFinished", "3", 900);
    });
    expect(soon.text).toContain("still be loading");
    // Still open, nothing more of it heard, past the time any answer is waited for: it was never read.
    await new Promise((r) => setTimeout(r, Math.max(0, 3_100 - (Date.now() - began))));
    const third = await click((page) => {
      sent(page, "4");
      heard(page, "responseReceived", "4", 20);
    });
    expect(third.text).not.toContain("still be loading");
    // Another document: what the last one did with its answers says nothing of this one.
    made.page!.handle({ method: "Page.frameNavigated", params: { frame: { id: "F", url: "https://shop.example/next" } } });
    const fresh = await click((page) => {
      sent(page, "5");
      heard(page, "responseReceived", "5", 20);
    });
    expect(fresh.text).toContain("still be loading");
  });

  it("takes nothing from two calls at once to one endpoint where the older, begun first, is only slower and is read", async () => {
    const click = clicker();
    const began = Date.now();
    // Both asked by one click; the older flushes its headers early and its body comes last.
    await click((page) => {
      sent(page, "1");
      heard(page, "responseReceived", "1", 10);
      setTimeout(() => sent(page, "2"), 15);
      heard(page, "responseReceived", "2", 25);
      heard(page, "loadingFinished", "2", 45);
      heard(page, "dataReceived", "1", 600);
      heard(page, "loadingFinished", "1", 700);
    });
    await new Promise((r) => setTimeout(r, Math.max(0, 3_100 - (Date.now() - began))));
    const next = await click((page) => {
      sent(page, "3");
      heard(page, "responseReceived", "3", 20);
    });
    expect(next.text).toContain("still be loading");
  });

  it("says the page may still be loading when a body's pieces come slower than it waits for them, or its headers come long before it", async () => {
    const chunked = await clicked((page) => {
      sent(page, "1");
      heard(page, "responseReceived", "1", 20);
      for (const at of [500, 1_000]) heard(page, "dataReceived", "1", at);
      heard(page, "loadingFinished", "1", 1_500);
    });
    expect(chunked.ms).toBeLessThan(1_200);
    expect(chunked.text).toContain("still be loading");
    const early = await clicked((page) => {
      sent(page, "1");
      heard(page, "responseReceived", "1", 5);
      heard(page, "dataReceived", "1", 900);
      heard(page, "loadingFinished", "1", 900);
    });
    expect(early.ms).toBeLessThan(900);
    expect(early.text).toContain("still be loading");
  });

  it("is not called settled while a navigation the click began has not arrived", async () => {
    const { text } = await clicked((page) => {
      page.handle({ method: "Page.frameStartedLoading", params: { frameId: "F" } });
    });
    expect(text).toContain("still be loading");
  }, 20_000);

  it("lasts while a body is still coming in pieces, until it has ended", async () => {
    const { ms, text } = await clicked((page) => {
      sent(page, "1");
      heard(page, "responseReceived", "1", 20);
      for (const at of [150, 300, 450, 600, 750, 900]) heard(page, "dataReceived", "1", at);
      heard(page, "loadingFinished", "1", 1_000);
    });
    expect(ms).toBeGreaterThanOrEqual(1_000);
    expect(ms).toBeLessThan(2_000);
    expect(text).not.toContain("still be loading");
  });

  it("lasts the most worth waiting for a request no response has begun to, and says the page may still be loading", async () => {
    const { ms, text } = await clicked((page) => sent(page, "1"));
    expect(ms).toBeGreaterThanOrEqual(2_400);
    expect(text).toContain("still be loading");
  });

  it("waits out a navigation the click started, whatever its requests say", async () => {
    const { ms } = await clicked((page) => {
      page.handle({ method: "Page.frameStartedLoading", params: { frameId: "F" } });
      sent(page, "1");
      heard(page, "responseReceived", "1", 20);
      setTimeout(() => {
        page.handle({ method: "Page.lifecycleEvent", params: { frameId: "F", loaderId: "L2", name: "init" } });
        page.handle({ method: "Page.lifecycleEvent", params: { frameId: "F", loaderId: "L2", name: "DOMContentLoaded" } });
        page.handle({ method: "Page.frameStoppedLoading", params: { frameId: "F" } });
      }, 700);
    });
    expect(ms).toBeGreaterThanOrEqual(700);
  });
});

describe("a key pressed several times in one step", () => {
  /** A page that hears each key; `onKey` says what the tab does as the nth goes down. */
  const keyed = (onKey: (page: Page, n: number) => void, onTree: (page: Page, downs: number) => void = () => undefined): { page: Page; downs: () => number } => {
    const made: { page?: Page } = {};
    let downs = 0;
    const quiet = `(${inpage.domQuiet.toString()})(`;
    const { session } = tab({
      "Page.getFrameTree": () => {
        if (made.page) onTree(made.page, downs);
        return FRAME;
      },
      "Page.getNavigationHistory": () => HISTORY,
      "Page.createIsolatedWorld": () => ({ executionContextId: 9 }),
      "Runtime.evaluate": (p) => (String(p["expression"]).startsWith(quiet) ? { result: { value: true } } : { result: { objectId: "el", value: "complete" } }),
      "Input.dispatchKeyEvent": (p) => {
        if (p["type"] !== "keyUp") onKey(made.page!, ++downs);
        return {};
      },
    });
    made.page = new Page(session);
    return { page: made.page, downs: () => downs };
  };
  /** The tab going to another document, and that one ready a moment later. */
  const leaves = (page: Page): void => {
    page.handle({ method: "Page.frameStartedLoading", params: { frameId: "F" } });
    setTimeout(() => {
      page.handle({ method: "Page.lifecycleEvent", params: { frameId: "F", loaderId: "L2", name: "init" } });
      page.handle({ method: "Page.lifecycleEvent", params: { frameId: "F", loaderId: "L2", name: "DOMContentLoaded" } });
      page.handle({ method: "Page.frameStoppedLoading", params: { frameId: "F" } });
    }, 30);
  };

  it("goes to the document the step began on and no further: the press that sends the tab elsewhere is the last", async () => {
    const { page, downs } = keyed((p, n) => void (n === 2 && leaves(p)));
    const seen = await act({ page, capture: async () => undefined }, stepsOf([{ press: { key: "ArrowDown", times: 5 } }]), "none");
    expect(downs()).toBe(2);
    expect(seen.text).toBe("Done: pressed ArrowDown 2 of 5 times: the page began to load another, so the rest were not pressed.");
  });

  it("presses no more when Chrome says a key was taken before it says that the key sent the tab elsewhere", async () => {
    let left = false;
    const { page, downs } = keyed(
      () => undefined,
      // The word comes after the key's answer, and before the page's next one.
      (p, n) => void (n === 1 && !left && ((left = true), leaves(p))),
    );
    const seen = await act({ page, capture: async () => undefined }, stepsOf([{ press: { key: "ArrowDown", times: 5 } }]), "none");
    expect(downs()).toBe(1);
    expect(seen.text).toBe("Done: pressed ArrowDown 1 of 5 times: the page began to load another, so the rest were not pressed.");
  });

  it("asks what holds the run before each press after the first, and stops where it says so", async () => {
    const { page, downs } = keyed(() => undefined);
    await page.ready();
    let asked = 0;
    await expect(page.step({ press: { key: "ArrowDown", times: 5 } }, undefined, undefined, async () => (++asked === 3 ? "The tab left shop.example." : undefined))).rejects.toThrow("ArrowDown was pressed 3 of 5 times and no more. The tab left shop.example.");
    expect(downs()).toBe(3);
    expect(asked).toBe(3);
  });

  it("presses them all on a page that stays", async () => {
    const { page, downs } = keyed(() => undefined);
    const seen = await act({ page, capture: async () => undefined }, stepsOf([{ press: { key: "ArrowDown", times: 4 } }]), "none");
    expect(downs()).toBe(4);
    expect(seen.text).toBe("Done: pressed ArrowDown 4 times.");
  });
});

describe("refs after a step that ended with a response still coming", () => {
  /**
   * A page of three buttons, looked at so each has a ref. `clock` is the
   * document's own clock and `changedAt` when it last changed, both set by
   * the test; `onClick` says what the tab hears as the nth click lands.
   */
  const late = (onClick: (page: Page, n: number, at: { clock: number; changedAt: number }) => void) => {
    const at = { clock: 100, changedAt: 0 };
    // This side's clock: the real one, but held where it stood when the page's clock was last asked until `clock.run()`, so a test can have a thing heard in the very millisecond the page was last seen.
    const clock = { last: 0, held: undefined as number | undefined, hold: false, run: (): void => void (clock.held = undefined) };
    const now = (): number => (clock.last = clock.held ?? Math.max(clock.last, Date.now()));
    const made: { page?: Page } = {};
    let clicks = 0;
    const quiet = `(${inpage.domQuiet.toString()})(`;
    const { session } = tab({
      "Page.getFrameTree": () => FRAME,
      "Page.getNavigationHistory": () => HISTORY,
      "Page.createIsolatedWorld": () => ({ executionContextId: 9 }),
      "Runtime.evaluate": (p) => {
        const expression = String(p["expression"]);
        if (expression.startsWith(quiet)) return { result: { value: true } };
        if (expression.includes(inpage.controls.toString())) return { result: { objectId: "found" } };
        const since = /kosChanged\?\.at \?\? 0\) > ([\d.]+)/.exec(expression);
        if (since) return { result: { value: at.changedAt > Number(since[1]) } };
        if (expression.includes("performance.now()")) {
          if (clock.hold) clock.held = clock.last;
          return { result: { value: at.clock } };
        }
        return { result: { value: expression === "[scrollX, scrollY]" ? [0, 0] : true } };
      },
      "Runtime.getProperties": () => ({
        result: [
          { name: "kos", value: { value: JSON.stringify({ items: ["Next", "Archive", "Keep"].map((name) => ({ role: "button", name, states: [] })), total: 3 }) } },
          ...[0, 1, 2].map((i) => ({ name: String(i), value: { objectId: `n${i}` } })),
        ],
      }),
      "DOM.describeNode": (p) => ({ node: { backendNodeId: 10 + Number(String(p["objectId"]).slice(1)) } }),
      "DOM.resolveNode": () => ({ object: { objectId: "el" } }),
      "DOM.getContentQuads": () => ({ quads: [[0, 0, 10, 0, 10, 10, 0, 10]] }),
      // Nothing lies over any of them.
      "DOM.getNodeForLocation": () => ({}),
      "Input.dispatchMouseEvent": (p) => {
        if (p["type"] === "mouseReleased") onClick(made.page!, ++clicks, at);
        return {};
      },
    });
    const page = (made.page = new Page(session, { now }));
    return { page, at, clock, clicks: () => clicks };
  };
  const begins = (page: Page): void => {
    page.handle({ method: "Network.requestWillBeSent", params: { requestId: "1", type: "Fetch", request: { url: "https://shop.example/api/step" } } });
    setTimeout(() => page.handle({ method: "Network.responseReceived", params: { requestId: "1" } }), 10);
  };
  const lands = (page: Page, at: { clock: number; changedAt: number }): void => {
    page.handle({ method: "Network.loadingFinished", params: { requestId: "1" } });
    at.changedAt = at.clock + 1;
  };
  const STALE = /the page was still loading when it was last looked at and has changed since, so @e\d may not be what it was; look again/;

  it("refuses every ref of the old look once the late answer has changed the page, not only the first, until the page is looked at again", async () => {
    const { page, at, clicks } = late((p, n, clock) => {
      if (n === 1) begins(p);
      // The body lands as the second click does.
      if (n === 2) lands(p, clock);
    });
    await page.ready();
    await page.index();
    // Click, click @a, click @b in one run: the first ends with its answer begun; the second finds nothing changed yet and goes.
    expect(await page.step({ click: "@e1" })).toBe("clicked @e1");
    at.clock = 200;
    expect(await page.step({ click: "@e2" })).toBe("clicked @e2");
    at.clock = 300;
    await expect(page.step({ click: "@e3" })).rejects.toThrow(STALE);
    await expect(page.step({ click: "@e2" })).rejects.toThrow(STALE);
    await expect(page.step({ click: "@e3" })).rejects.toThrow(STALE);
    expect(clicks()).toBe(2);
    // Looked at again, its refs are of the page as it came to rest.
    await page.index();
    expect(await page.step({ click: "@e3" })).toBe("clicked @e3");
  });

  it("lets a run go on while the answer has not come: what a step itself changed is not the answer's doing", async () => {
    const { page, at, clicks } = late((p, n, clock) => {
      if (n === 1) begins(p);
      // Each click changes the page a little, as clicks do.
      clock.changedAt = clock.clock + 1;
      clock.clock += 50;
    });
    await page.ready();
    await page.index();
    for (const ref of ["@e1", "@e2", "@e3", "@e2"]) expect(await page.step({ click: ref })).toBe(`clicked ${ref}`);
    expect(clicks()).toBe(4);
    // Then it comes, between steps: the next ref is sent back for a look.
    lands(page, at);
    await expect(page.step({ click: "@e3" })).rejects.toThrow(STALE);
  });

  it("takes an answer read as it streams for landed once more of it has come, though it is still open", async () => {
    const { page, at, clock, clicks } = late((p, n, doc) => {
      if (n === 1) begins(p);
      // A piece of the body comes as the second click lands, in the very millisecond the page was last seen, and the page draws it; the response stays open.
      if (n === 2) {
        p.handle({ method: "Network.dataReceived", params: { requestId: "1" } });
        clock.run();
        doc.changedAt = doc.clock + 1;
        doc.clock += 50;
      }
    });
    await page.ready();
    await page.index();
    // From the first step's end, this side's clock stands still until the piece has come.
    clock.hold = true;
    expect(await page.step({ click: "@e1" })).toBe("clicked @e1");
    clock.hold = false;
    at.clock = 200;
    // The step the piece came during ends after the page drew it: that end is not when the page was last seen.
    expect(await page.step({ click: "@e2" })).toBe("clicked @e2");
    await expect(page.step({ click: "@e3" })).rejects.toThrow(STALE);
    expect(clicks()).toBe(2);
    await page.index();
    expect(await page.step({ click: "@e3" })).toBe("clicked @e3");
  });

  it("holds nothing when the answer came whole before the step ended", async () => {
    const { page } = late((p, n, clock) => {
      if (n !== 1) return;
      begins(p);
      setTimeout(() => lands(p, clock), 30);
    });
    await page.ready();
    await page.index();
    for (const ref of ["@e1", "@e2", "@e3"]) expect(await page.step({ click: ref })).toBe(`clicked ${ref}`);
  });
});

describe("a field that will not take the text", () => {
  it("says so without saying what was typed or what it holds", async () => {
    const quiet = `(${inpage.domQuiet.toString()})(`;
    const { session } = tab({
      "Page.getFrameTree": () => FRAME,
      "Page.createIsolatedWorld": () => ({ executionContextId: 9 }),
      "Runtime.evaluate": (p) => (String(p["expression"]).startsWith(quiet) ? { result: { value: true } } : { result: { objectId: "el", value: "complete" } }),
      "DOM.describeNode": () => ({ node: { backendNodeId: 10 } }),
      "DOM.resolveNode": () => ({ object: { objectId: "el" } }),
      "Runtime.callFunctionOn": (p) => {
        const fn = String(p["functionDeclaration"]);
        // A field cut to its maxlength: it holds the start of the password, never all of it.
        if (fn === inpage.valueOf.toString() || fn === inpage.setValue.toString()) return { result: { value: "hunter2-Sec" } };
        return { result: p["returnByValue"] ? { value: null } : {} };
      },
    });
    const page = new Page(session);
    const failed = await page.step({ fill: { target: "#password", text: "hunter2-Secret" } }).then(
      () => undefined,
      (err: unknown) => (err instanceof Error ? err.message : String(err)),
    );
    expect(failed).toMatch(/#password would not take the text as typed/);
    expect(failed).not.toContain("hunter2");
  });
});

describe("a field typing does not reach", () => {
  it("is not set directly when a person could not type into it: read-only, disabled or not drawn", async () => {
    const quiet = `(${inpage.domQuiet.toString()})(`;
    for (const off of ["read-only", "disabled", "hidden"]) {
      let set = 0;
      const { session } = tab({
        "Page.getFrameTree": () => FRAME,
        "Page.createIsolatedWorld": () => ({ executionContextId: 9 }),
        "Runtime.evaluate": (p) => (String(p["expression"]).startsWith(quiet) ? { result: { value: true } } : { result: { objectId: "el", value: "complete" } }),
        "DOM.describeNode": () => ({ node: { backendNodeId: 10 } }),
        "DOM.resolveNode": () => ({ object: { objectId: "el" } }),
        "Runtime.callFunctionOn": (p) => {
          const fn = String(p["functionDeclaration"]);
          // The typing changed nothing.
          if (fn === inpage.valueOf.toString()) return { result: { value: "1" } };
          if (fn === inpage.fieldOff.toString()) return { result: { value: off } };
          if (fn === inpage.setValue.toString()) set += 1;
          return { result: p["returnByValue"] ? { value: null } : {} };
        },
      });
      await expect(new Page(session).step({ fill: { target: "#qty", text: "50" } })).rejects.toThrow(`#qty is ${off}, so it cannot be filled`);
      expect(set).toBe(0);
    }
  });
});

describe("the outline of a page with a secret field", () => {
  it("hides a field's value by its markup, and one whose markup cannot be read", async () => {
    const nodes = [
      { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Pay" }, childIds: ["2", "3", "4"] },
      { nodeId: "2", parentId: "1", role: { value: "textbox" }, name: { value: "Number" }, value: { value: "4242424242424242" }, backendDOMNodeId: 2 },
      { nodeId: "3", parentId: "1", role: { value: "textbox" }, name: { value: "Note" }, value: { value: "gone" }, backendDOMNodeId: 3 },
      { nodeId: "4", parentId: "1", role: { value: "textbox" }, name: { value: "Email" }, value: { value: "ada@example.com" }, backendDOMNodeId: 4 },
    ];
    const markup: Record<number, string[]> = { 2: ["type", "text", "autocomplete", "cc-number"], 4: ["type", "email", "name", "email"] };
    const { session } = tab({
      "Page.getFrameTree": () => FRAME,
      "Accessibility.getFullAXTree": () => ({ nodes }),
      "DOM.describeNode": (p) => {
        const attributes = markup[Number(p["backendNodeId"])];
        if (!attributes) throw new Error("No node with given id found");
        return { node: { attributes } };
      },
    });
    const { text } = await new Page(session).tree();
    expect(text).toContain('textbox "Number" = "(hidden)"');
    expect(text).toContain('textbox "Note" = "(hidden)"');
    expect(text).toContain('textbox "Email" = "ada@example.com"');
    expect(text).not.toContain("4242");
  });
});

describe("the browser's clock", () => {
  it("dates a request heard late by when the browser sent it, and reads the clock afresh after a sleep", () => {
    const clock = new BrowserClock();
    // Heard 20 ms after the browser sent it, then one heard 500 ms late: dated when it was sent, not when heard.
    expect(clock.date(1_000, 1_020)).toBe(1_020);
    expect(clock.date(2_000, 2_520)).toBe(2_020);
    // The computer sleeps an hour; the clock the browser dates by stands still meanwhile. A request sent on waking is new, not an hour old.
    const woke = 2_520 + 3_600_000;
    expect(clock.date(3_000, woke + 10)).toBe(woke + 10);
    expect(clock.date(3_100, woke + 120)).toBe(woke + 110);
    // Nothing is dated after it was heard, whatever the browser says.
    expect(clock.date(3_300, woke + 200)).toBe(woke + 200);
  });
});

describe("a script of KOS's in a page", () => {
  const tree = (loader: string, origin: string): Record<string, unknown> => ({ frameTree: { frame: { id: "F", loaderId: loader, url: `${origin}/`, securityOrigin: origin } } });
  /** A page whose frames' own contexts are reported when Runtime is turned on, as Chrome does. */
  const scripted = (handlers: Record<string, Handler>, contexts: { frame: string; origin: string }[], options: ConstructorParameters<typeof Page>[1] = {}) => {
    const made: { page?: Page } = {};
    const t = tab({
      ...handlers,
      "Runtime.enable": () => {
        contexts.forEach((c, i) => made.page!.handle({ method: "Runtime.executionContextCreated", params: { context: { id: i + 1, uniqueId: `u${i + 1}`, origin: c.origin, auxData: { isDefault: true, frameId: c.frame } } } }));
        return {};
      },
    });
    const page = new Page(t.session, options);
    made.page = page;
    return { page, calls: t.calls };
  };

  it("runs only in the context checked, on its origin, and marks the document it ran in", async () => {
    const marked: string[] = [];
    const { page, calls } = scripted({ "Page.getFrameTree": () => tree("L1", "https://shop.example"), "Runtime.evaluate": () => ({ result: { type: "string", value: "ok" } }) }, [{ frame: "F", origin: "https://shop.example" }], {
      scripted: { has: () => false, mark: (l) => void marked.push(l) },
    });
    expect(await page.evaluate("1")).toBe("ok");
    const sent = calls.find((c) => c.method === "Runtime.evaluate")!.params;
    expect(sent["uniqueContextId"]).toBe("u1");
    expect(String(sent["expression"]).startsWith('if (self.origin !== "https://shop.example") throw')).toBe(true);
    expect(String(sent["expression"]).endsWith("\n1")).toBe(true);
    expect(calls.map((c) => c.method)).toContain("Runtime.disable");
    expect(marked).toEqual(["L1"]);
  });

  it("runs a script written as a function's body, which compiled to nothing on its own, as that body", async () => {
    const { page, calls } = scripted(
      {
        "Page.getFrameTree": () => tree("L1", "https://shop.example"),
        "Runtime.evaluate": (p) =>
          String(p["expression"]).includes("(async () => {")
            ? { result: { type: "number", value: 3 } }
            : { exceptionDetails: { text: "Uncaught", exception: { description: "SyntaxError: Illegal return statement" } } },
      },
      [{ frame: "F", origin: "https://shop.example" }],
      { scripted: { has: () => false, mark: () => undefined } },
    );
    expect(await page.evaluate("const n = 3;\nreturn n;")).toBe("3");
    expect(calls.filter((c) => c.method === "Runtime.evaluate").map((c) => String(c.params["expression"]).includes("(async () => {"))).toEqual([false, true]);
  });

  it("withholds the answer when the page loaded another document while it ran, and marks that one too", async () => {
    const marked: string[] = [];
    let trees = 0;
    const { page } = scripted(
      {
        "Page.getFrameTree": () => (++trees === 1 ? tree("L1", "https://elsewhere.example") : tree("L2", "https://bank.example")),
        "Runtime.evaluate": () => ({ result: { type: "string", value: "what the next page held" } }),
      },
      [{ frame: "F", origin: "https://elsewhere.example" }],
      { scripted: { has: () => false, mark: (l) => void marked.push(l) } },
    );
    await expect(page.evaluate("location.href = 'https://bank.example/'; await new Promise((r) => setTimeout(r, 900)); document.body.innerText")).rejects.toThrow(/answer is withheld/);
    expect(marked).toEqual(["L1", "L2"]);
  });

  it("is refused on a site a secret may be filled on, any frame's, an about:blank one by its own context's origin", async () => {
    const blocked = (o: string): string | undefined => (o === "https://bank.example" ? "a saved secret may be filled on this site" : undefined);
    const framed = scripted(
      { "Page.getFrameTree": () => ({ frameTree: { frame: { id: "F", loaderId: "L", securityOrigin: "https://news.example" }, childFrames: [{ frame: { id: "C", loaderId: "M", securityOrigin: "https://bank.example" } }] } }) },
      [{ frame: "F", origin: "https://news.example" }],
      { evalBlocked: blocked },
    );
    await expect(framed.page.evaluate("1")).rejects.toThrow(/refused on https:\/\/bank\.example: a saved secret may be filled on this site, so no script/);
    // A popup opened blank by the bank's page: its frame says no origin, its context says the bank's.
    const blank = scripted({ "Page.getFrameTree": () => tree("L", "://") }, [{ frame: "F", origin: "https://bank.example" }], { evalBlocked: blocked });
    await expect(blank.page.evaluate("localStorage.getItem('kept')")).rejects.toThrow(/refused on https:\/\/bank\.example/);
    for (const { calls } of [framed, blank]) expect(calls.some((c) => c.method === "Runtime.evaluate")).toBe(false);
  });
});

describe("what the agent is told of the page between its calls", () => {
  it("counts a dialog a page raises again and again, and keeps few kinds of them", async () => {
    const { session, calls } = tab({});
    const page = new Page(session, { gate: async () => true });
    for (let i = 0; i < 1000; i++) page.handle({ method: "Page.javascriptDialogOpening", params: { type: "alert", message: "again" } });
    for (let i = 0; i < 100; i++) page.handle({ method: "Page.javascriptDialogOpening", params: { type: "alert", message: `n${i}` } });
    // Every one is answered, as an open one holds the tab.
    expect(calls.filter((c) => c.method === "Page.handleJavaScriptDialog")).toHaveLength(1100);
    // A note of the owner's is kept whatever the page raised.
    await page.run(async () => undefined);
    const notes = page.takeNotes();
    expect(notes.length).toBe(22);
    expect(notes[0]).toBe('A alert dialog said "again", and was closed. (1,000 times)');
    expect(notes).toContain("The owner had this tab and has let go; what is on it may have changed, so look before acting on it.");
    expect(notes.at(-1)).toBe("81 more dialogs were not kept.");
    expect(page.takeNotes()).toEqual([]);
  });
});

describe("where the tab is", () => {
  it("is what the browser's history says, not the page's script, and an error when it says nothing", async () => {
    let said: Record<string, unknown> = HISTORY;
    const { session, calls } = tab({ "Page.getNavigationHistory": () => said });
    const page = new Page(session);
    expect(await page.whereAmI()).toEqual({ url: "https://shop.example/", title: "Shop" });
    expect(calls.some((c) => c.method === "Runtime.evaluate")).toBe(false);
    said = {};
    await expect(page.whereAmI()).rejects.toThrow(/did not say where the tab is/);
  });

  it("goes back or forward only to a page goto would open", async () => {
    const entries = [{ id: 1, url: "file:///Users/owner/notes.txt" }, { id: 2, url: "https://shop.example/" }, { id: 3, url: "chrome://settings/" }];
    const { session, calls } = tab({ "Page.getNavigationHistory": () => ({ currentIndex: 1, entries }) });
    const page = new Page(session);
    await expect(page.step({ go: "back" })).rejects.toThrow(/going back is refused: it is not a web page/);
    await expect(page.step({ go: "forward" })).rejects.toThrow(/going forward is refused/);
    expect(calls.some((c) => c.method === "Page.navigateToHistoryEntry")).toBe(false);
  });
});

describe("a key on a page holding a secret in a frame", () => {
  /** A page whose secret is in frame C's field 10; where the keyboard is, by frame, is `focus`; a frame not in `worlds` has none of KOS's own. */
  const holding = (focus: Record<string, { objectId: string; node: number; frameId?: string } | undefined>, worlds = ["F", "C"]) => {
    const ids = new Map(Object.values(focus).flatMap((f) => (f ? [[f.objectId, f] as const] : [])));
    const { session, calls } = tab({
      // Frame C is of the tab's own process: in its frame tree.
      "Page.getFrameTree": () => ({ frameTree: { ...FRAME.frameTree, childFrames: [{ frame: { id: "C", url: "https://shop.example/card" } }] } }),
      "Page.createIsolatedWorld": (p) => {
        const frame = String(p["frameId"]);
        if (!worlds.includes(frame)) throw Object.assign(new Error("not passed on"), { code: "method" });
        return { executionContextId: worlds.indexOf(frame) + 1 };
      },
      "Runtime.evaluate": (p) => {
        if (!String(p["expression"]).includes(inpage.focusedHere.toString())) return { result: { value: "complete" } };
        const at = focus[worlds[Number(p["contextId"]) - 1]!];
        return { result: at ? { objectId: at.objectId } : {} };
      },
      "DOM.describeNode": (p) => {
        const at = ids.get(String(p["objectId"]));
        return { node: { backendNodeId: at?.node, ...(at?.frameId ? { frameId: at.frameId } : {}) } };
      },
    });
    const page = new Page(session, { secrets: { taint: { loader: "L", nodes: new Map([["/10", "C"]]) }, urls: new Set(), filled: [] } });
    return { page, calls };
  };
  const typed = (calls: { method: string }[]): number => calls.filter((c) => c.method === "Input.dispatchKeyEvent").length;

  it("follows the keyboard down from the main frame: a frame left focused on its field takes no key", async () => {
    const field = { objectId: "field", node: 10 };
    const into = holding({ F: { objectId: "frame", node: 5, frameId: "C" }, C: field });
    await into.page.ready();
    await expect(into.page.step({ press: "x" })).rejects.toThrow(/is refused/);
    await expect(into.page.step({ press: "Backspace" })).rejects.toThrow(/is refused/);
    // The keyboard is on the main page's own field: the frame still says its field is focused, and that is no matter.
    const away = holding({ F: { objectId: "user", node: 7 }, C: field });
    await away.page.ready();
    await away.page.step({ press: "x" });
    await away.page.step({ press: "Meta+c" });
    expect(typed(away.calls)).toBeGreaterThan(0);
  });

  it("refuses only a copy where the keyboard cannot be followed, and lets go of a frame's fields when it goes", async () => {
    const { page, calls } = holding({ F: { objectId: "frame", node: 5, frameId: "C" } }, ["F"]);
    await page.ready();
    await expect(page.step({ press: "Meta+c" })).rejects.toThrow(/is refused/);
    await page.step({ press: "x" });
    expect(typed(calls)).toBeGreaterThan(0);
    // The frame went: the page is held whole, so no copy anywhere, and keys type.
    const gone = holding({ F: { objectId: "user", node: 7 } });
    await gone.page.ready();
    gone.page.handle({ method: "Page.frameDetached", params: { frameId: "C" } });
    await expect(gone.page.step({ press: "Meta+c" })).rejects.toThrow(/is refused/);
    await gone.page.step({ press: "Backspace" });
  });
});

describe("a probe of what the model asked (audit 5)", () => {
  it("says a probe that cannot run, rather than waiting it out as words that never came", async () => {
    const { session } = tab({ "Page.getFrameTree": () => FRAME, "Runtime.evaluate": () => ({ result: { value: false } }) });
    const page = new Page(session);
    await expect(page.step({ wait: { text: "Some words", ms: 2000 } })).rejects.toThrow(/cannot look into the page with its own world/);
  });

  it("runs only in KOS's own world holding its nonce, and makes the world again when an old id names another", async () => {
    let worlds = 0;
    let stale = true;
    const { session, calls } = tab({
      "Page.getFrameTree": () => FRAME,
      "Page.createIsolatedWorld": () => ({ executionContextId: 10 + ++worlds }),
      "Runtime.evaluate": (p) => {
        const expression = String(p["expression"]);
        if (!expression.includes("readPage")) return { result: { value: true } };
        if (stale) {
          stale = false;
          return { exceptionDetails: { exception: { description: "Error: the page's world changed under the probe" } } };
        }
        return { result: { value: { text: "Words.", links: [], matched: 1 } } };
      },
    });
    const page = new Page(session);
    expect(await page.read()).toBe("Words.");
    expect(worlds).toBe(2);
    // Every probe went to a world of KOS's, never the page's own (no contextId).
    expect(calls.filter((c) => c.method === "Runtime.evaluate").every((c) => typeof c.params["contextId"] === "number")).toBe(true);
    expect(calls.some((c) => c.method === "Page.createIsolatedWorld" && c.params["worldName"] !== "kos-hands")).toBe(false);
  });
});

describe("a probe that meets a slow or changing page (audit 6)", () => {
  it.each(["the device did not answer Runtime.evaluate in time", "Cannot find context with specified id"])("asks again after %s, rather than failing the wait", async (message) => {
    let first = true;
    const { session } = tab({
      "Page.getFrameTree": () => FRAME,
      "Page.createIsolatedWorld": () => ({ executionContextId: 9 }),
      "Runtime.evaluate": (p) => {
        if (!String(p["expression"]).includes("present")) return { result: { value: true } };
        if (first) {
          first = false;
          throw new Error(message);
        }
        return { result: { value: true } };
      },
    });
    const page = new Page(session);
    expect(await page.step({ wait: { text: "Some words", ms: 3000 } })).toMatch(/^"Some words" appeared after \d\.\ds$/);
  });
});

describe("a navigation the device never answered (final check)", () => {
  it("says it does not know where the tab is, rather than that the page is still loading", async () => {
    const { session } = tab({
      "Page.getFrameTree": () => FRAME,
      "Page.navigate": () => {
        throw new Error("the device did not answer Page.navigate in time");
      },
    });
    const page = new Page(session);
    await expect(page.goto("https://shop.example/next")).rejects.toThrow(/did not say whether https:\/\/shop\.example\/next opened/);
  });
});
