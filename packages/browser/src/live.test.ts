import { describe, expect, it, vi } from "vitest";

import type { CdpSocket } from "./cdp.js";
import type { ChromeHost } from "./chrome.js";
import { BrowserLive, DEFAULT_CONFIG, inputCommand, launchFor, parseBrowserConfig, parseInput, type BrowserConfig, type BrowserEvent } from "./live.js";

/**
 * KOS's eyes on the one Chrome: tabs and whose they are, a screencast of
 * the tab a watcher asks for, input to a tab, a tab per conversation in a
 * window of its own, and sign-ins kept across restarts.
 */

/** A Chrome that answers CDP the way the live view needs, in memory. */
class FakeChrome implements CdpSocket {
  sent: { id: number; method: string; params: Record<string, unknown>; sessionId?: string }[] = [];
  open = true;
  targets: Record<string, unknown>[] = [];
  nextTarget = 1;
  /** Whether a screenshot comes back: a page that has painted. */
  still = false;
  cookies: Record<string, unknown>[] = [];
  /** What it is asked and never answers: a Chrome too busy. */
  silent: string[] = [];
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;

  send(data: string): void {
    const m = JSON.parse(data) as { id: number; method: string; params: Record<string, unknown>; sessionId?: string };
    this.sent.push(m);
    if (this.silent.includes(m.method)) return;
    const reply = (result: Record<string, unknown>): void => this.onmessage?.({ data: JSON.stringify({ id: m.id, result }) });
    switch (m.method) {
      case "Target.getTargets":
        return reply({ targetInfos: this.targets });
      case "Target.createTarget": {
        const targetId = `T${this.nextTarget++}`;
        const url = typeof m.params["url"] === "string" ? m.params["url"] : "about:blank";
        this.targets.push({ targetId, type: "page", title: "", url });
        reply({ targetId });
        this.event("Target.targetCreated", { targetInfo: { targetId, type: "page", title: "", url } });
        return;
      }
      case "Target.attachToTarget":
        return reply({ sessionId: `S-${String(m.params["targetId"])}` });
      case "Page.captureScreenshot":
        return reply(this.still ? { data: "STILL" } : {});
      case "Page.getLayoutMetrics":
        return reply({ cssVisualViewport: { clientWidth: 1600, clientHeight: 1000 } });
      case "Target.closeTarget": {
        const id = String(m.params["targetId"]);
        this.targets = this.targets.filter((t) => t["targetId"] !== id);
        reply({ success: true });
        this.event("Target.targetDestroyed", { targetId: id });
        return;
      }
      case "Page.navigate":
        return reply(String(m.params["url"]).startsWith("https://bad.") ? { errorText: "net::ERR_NAME_NOT_RESOLVED" } : { frameId: "F1" });
      case "Page.getNavigationHistory":
        return reply({ currentIndex: 1, entries: [{ id: 10 }, { id: 11 }] });
      case "Browser.close":
        reply({});
        this.onclose?.();
        return;
      case "Storage.getCookies":
        return reply({ cookies: this.cookies });
      default:
        return reply({});
    }
  }
  close(): void {
    this.open = false;
  }
  event(method: string, params: Record<string, unknown>, sessionId?: string): void {
    this.onmessage?.({ data: JSON.stringify({ method, params, ...(sessionId ? { sessionId } : {}) }) });
  }
  calls(method: string): { params: Record<string, unknown>; sessionId?: string }[] {
    return this.sent.filter((m) => m.method === method);
  }
}

type Host = ChromeHost & { exits: (() => void)[]; state: "stopped" | "starting" | "running"; starts: number; stops: number; exited: number };

function fakeHost(chrome: FakeChrome): Host {
  const exits: (() => void)[] = [];
  const host = {
    state: "stopped" as "stopped" | "starting" | "running",
    exits,
    starts: 0,
    stops: 0,
    launch: { headed: false, found: "/opt/chrome" },
    onExit: (l: () => void) => {
      exits.push(l);
      return () => undefined;
    },
    ensure: async () => {
      host.state = "running";
      host.starts++;
      chrome.open = true;
      return chrome;
    },
    lost: () => {
      host.state = "stopped";
    },
    stop: () => {
      host.stops++;
      host.state = "stopped";
    },
    waitExit: async () => {
      host.exited++;
    },
    exited: 0,
  };
  return host as unknown as Host;
}

function setup(config: Partial<BrowserConfig> = {}) {
  const chrome = new FakeChrome();
  chrome.targets = [{ targetId: "T0", type: "page", title: "", url: "about:blank" }];
  const host = fakeHost(chrome);
  const reports: string[] = [];
  const downloads: unknown[] = [];
  let clock = 1000;
  const live = new BrowserLive({
    config: () => ({ ...DEFAULT_CONFIG, ...config }),
    chrome: host,
    maxFps: 10,
    report: (m) => reports.push(m),
    downloadsDir: "/w/.kos/browser-downloads",
    onDownload: (d) => downloads.push(d),
    now: () => clock,
  });
  return { live, chrome, host, reports, downloads, tick: (ms: number) => { clock += ms; } };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe("the live view of the one Chrome", () => {
  it("attaches on demand, lists the tabs, and tells watchers of changes", async () => {
    const { live, chrome, host } = setup();
    expect(live.status()).toMatchObject({ chrome: "stopped", attached: false, tabs: [] });
    const seen: BrowserEvent[] = [];
    live.subscribe((e) => seen.push(e));
    await flush();
    expect(host.state).toBe("running");
    expect(live.status()).toMatchObject({ attached: true, tabs: [{ id: "T0", url: "about:blank" }] });
    expect(chrome.calls("Target.setDiscoverTargets")[0]?.params).toEqual({ discover: true });
    chrome.event("Target.targetInfoChanged", { targetInfo: { targetId: "T0", type: "page", title: "Example", url: "https://example.com/" } });
    expect(seen.at(-1)).toEqual({ type: "tabs", tabs: [{ id: "T0", title: "Example", url: "https://example.com/" }] });
  });

  it("says why the browser is not running, to the watchers and to whoever asked, until it runs", async () => {
    const { live, host } = setup();
    const start = host.ensure;
    host.ensure = async () => {
      throw new Error("no Chrome found");
    };
    const seen: BrowserEvent[] = [];
    live.subscribe((e) => seen.push(e));
    await flush();
    expect(seen.at(-1)).toMatchObject({ type: "status", status: { attached: false, problem: "no Chrome found" } });
    await expect(live.openTab("https://example.com")).rejects.toThrow("no Chrome found");
    host.ensure = start;
    await live.ensure();
    expect(live.status().problem).toBeUndefined();
  });

  it("gives a conversation a tab in its own window, once, and knows whose it is", async () => {
    const { live, chrome } = setup();
    expect(await live.tabFor("c1")).toBe("T1");
    expect(chrome.calls("Target.createTarget")[0]?.params).toEqual({ url: "about:blank", newWindow: true });
    expect(await live.tabFor("c1")).toBe("T1");
    expect(live.tabOf("c1")).toBe("T1");
    expect(live.tabs()).toEqual([
      { id: "T0", title: "", url: "about:blank" },
      { id: "T1", title: "", url: "about:blank", owner: "c1" },
    ]);
    // The tab closing drops it, so the next call makes a fresh one.
    chrome.event("Target.targetDestroyed", { targetId: "T1" });
    expect(live.tabOf("c1")).toBeUndefined();
    expect(await live.tabFor("c1")).toBe("T2");
  });

  it("gives a popup to whoever's page opened it, leaving them where they were", async () => {
    const { live, chrome } = setup();
    await live.tabFor("c1");
    chrome.event("Target.targetCreated", { targetInfo: { targetId: "P1", type: "page", title: "", url: "https://pay.example/", openerId: "T1" } });
    expect(live.tabOf("c1")).toBe("T1");
    expect(live.tabsOf("c1")).toEqual(["T1", "P1"]);
    expect(live.tabs().find((t) => t.id === "P1")?.owner).toBe("c1");
  });

  it("drives a tab through one page that hears the tab's own events", async () => {
    const { live, chrome } = setup();
    const tab = await live.tabFor("c1");
    const page = await live.page(tab);
    expect(await live.page(tab)).toBe(page);
    await expect(live.page("nope")).rejects.toThrow(/no such tab/);
    await page.ready();
    expect(chrome.calls("Page.enable").every((c) => c.sessionId === "S-T1")).toBe(true);
    // A detached session takes its page with it; the next one is set up afresh.
    chrome.event("Target.detachedFromTarget", { sessionId: "S-T1", targetId: "T1" });
    expect(await live.page(tab)).not.toBe(page);
  });

  it("attaches a tab's frames of other processes, reaches a payment frame's, and never a challenge's", async () => {
    const { live, chrome } = setup();
    const tab = await live.tabFor("c1");
    const page = await live.page(tab);
    await page.ready();
    expect(chrome.calls("Target.setAutoAttach")[0]).toMatchObject({ sessionId: "S-T1", params: { autoAttach: true, flatten: true, waitForDebuggerOnStart: false } });
    const attach = (targetId: string, url: string): void => {
      chrome.event("Target.targetCreated", { targetInfo: { targetId, type: "iframe", url } });
      chrome.event("Target.attachedToTarget", { sessionId: `S-${targetId}`, targetInfo: { targetId, type: "iframe", url } }, "S-T1");
    };
    attach("PAY", "https://js.stripe.com/v3/elements-inner-card.html");
    attach("GATE", "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/turnstile/if/x");
    await flush();
    const session = (page as unknown as { session: { frame(id: string): unknown; frames(): string[] } }).session;
    expect(session.frames()).toEqual(["PAY"]);
    expect(session.frame("PAY")).toBeDefined();
    expect(session.frame("GATE")).toBeUndefined();
    // Kept attached, its Page domain left off: nothing of KOS's reaches it.
    expect(chrome.calls("Page.enable").some((c) => c.sessionId === "S-GATE")).toBe(false);
    // A frame gone to another site detaches: it is reached no more.
    chrome.event("Target.detachedFromTarget", { sessionId: "S-PAY", targetId: "PAY" }, "S-T1");
    expect(session.frame("PAY")).toBeUndefined();
  });

  it("says where a conversation's tab is, and counts each time its page moves under it", async () => {
    const { live, chrome } = setup();
    const tab = await live.tabFor("c1");
    await (await live.page(tab)).ready();
    const first = live.spot("c1")!;
    expect(first.tab).toBe(tab);
    chrome.event("Page.frameNavigated", { frame: { id: tab, url: "https://example.com/" } }, `S-${tab}`);
    chrome.event("Page.frameNavigated", { frame: { id: "F2", parentId: tab, url: "https://ads.example/" } }, `S-${tab}`);
    chrome.event("Page.navigatedWithinDocument", { frameId: tab, url: "https://example.com/#more" }, `S-${tab}`);
    expect(live.spot("c1")!.moved).toBe(first.moved + 2);
    live.hold(tab, "w1");
    live.release(tab, "w1");
    expect(live.spot("c1")!.moved).toBe(first.moved + 4);
    expect(live.spot("nobody")).toBeUndefined();
  });

  it("screencasts the watched tab, acks each frame, and stops when the last watcher leaves", async () => {
    const { live, chrome } = setup();
    await live.tabFor("c1");
    const frames: BrowserEvent[] = [];
    const off = live.subscribe((e) => {
      if (e.type === "frame" || e.type === "gone") frames.push(e);
    }, "T1");
    await flush();
    expect(chrome.calls("Target.attachToTarget")[0]?.params).toEqual({ targetId: "T1", flatten: true });
    const cast = chrome.calls("Page.startScreencast")[0];
    expect(cast?.sessionId).toBe("S-T1");
    expect(cast?.params).toMatchObject({ format: "jpeg", everyNthFrame: 6 });
    chrome.event("Page.screencastFrame", { data: "AAAA", sessionId: 7, metadata: { deviceWidth: 1600, deviceHeight: 1000, timestamp: 1700000000.5 } }, "S-T1");
    expect(frames[0]).toEqual({ type: "frame", tab: "T1", frame: { seq: 1, data: "AAAA", width: 1600, height: 1000, at: 1700000000500 } });
    expect(chrome.calls("Page.screencastFrameAck")[0]).toMatchObject({ params: { sessionId: 7 }, sessionId: "S-T1" });
    off();
    await flush();
    expect(chrome.calls("Page.stopScreencast")[0]?.sessionId).toBe("S-T1");
  });

  it("takes the first picture of a still page, and replays the newest to a watcher who joins", async () => {
    const { live, chrome } = setup();
    chrome.still = true;
    await live.tabFor("c1");
    const first: BrowserEvent[] = [];
    live.subscribe((e) => first.push(e), "T1");
    await flush();
    await flush();
    const shot = first.find((e) => e.type === "frame");
    expect(shot).toEqual({ type: "frame", tab: "T1", frame: { seq: 1, data: "STILL", width: 1600, height: 1000, at: expect.any(Number) } });
    const late: BrowserEvent[] = [];
    live.subscribe((e) => late.push(e), "T1");
    expect(late.find((e) => e.type === "frame")).toMatchObject({ frame: { data: "STILL" } });
    // Only one cast runs for the two of them.
    expect(chrome.calls("Page.startScreencast")).toHaveLength(1);
  });

  it("starts the cast again after a navigation, and pictures the page once it has loaded", async () => {
    const { live, chrome } = setup();
    chrome.still = true;
    await live.tabFor("c1");
    const frames: BrowserEvent[] = [];
    live.subscribe((e) => {
      if (e.type === "frame") frames.push(e);
    }, "T1");
    await flush();
    await flush();
    expect(chrome.calls("Page.startScreencast")).toHaveLength(1);
    expect(frames).toHaveLength(1);
    chrome.event("Page.frameNavigated", { frame: { id: "F1", url: "https://example.com/" } }, "S-T1");
    await flush();
    await flush();
    expect(chrome.calls("Page.startScreencast")).toHaveLength(2);
    chrome.event("Page.loadEventFired", { timestamp: 1 }, "S-T1");
    await flush();
    await flush();
    expect(frames.length).toBeGreaterThanOrEqual(3);
    expect(frames.at(-1)).toMatchObject({ frame: { data: "STILL", width: 1600 } });
    // A child frame's navigation is not the page's.
    chrome.event("Page.frameNavigated", { frame: { id: "F2", parentId: "F1", url: "https://ads.example/" } }, "S-T1");
    await flush();
    expect(chrome.calls("Page.startScreencast")).toHaveLength(2);
  });

  it("pictures a tab scaled to fit, and knows which site a conversation is on", async () => {
    const { live, chrome } = setup();
    chrome.still = true;
    await live.tabFor("c1");
    expect(live.siteOf("c1")).toBeUndefined();
    chrome.event("Target.targetInfoChanged", { targetInfo: { targetId: "T1", type: "page", title: "Shop", url: "https://shop.example.com/cart?x=1" } });
    expect(live.siteOf("c1")).toBe("shop.example.com");
    expect(live.siteOf("nobody")).toBeUndefined();
    expect(await live.capture("T1", 800)).toBe("STILL");
    const shot = chrome.calls("Page.captureScreenshot").at(-1);
    expect(shot?.params).toMatchObject({ format: "jpeg", clip: { x: 0, y: 0, width: 1600, height: 1000, scale: 0.5 } });
    expect(await live.capture("nope")).toBeUndefined();
  });

  it("tells a watcher of a tab that is not there, without starting anything", async () => {
    const { live, chrome } = setup();
    await live.tabFor("c1");
    const seen: BrowserEvent[] = [];
    live.subscribe((e) => seen.push(e), "T-from-before");
    await flush();
    expect(seen.some((e) => e.type === "gone" && e.tab === "T-from-before")).toBe(true);
    expect(chrome.calls("Target.attachToTarget")).toHaveLength(0);
  });

  it("says when the watched tab closes", async () => {
    const { live, chrome } = setup();
    await live.tabFor("c1");
    const seen: BrowserEvent[] = [];
    live.subscribe((e) => seen.push(e), "T1");
    await flush();
    chrome.event("Target.targetDestroyed", { targetId: "T1" });
    expect(seen.some((e) => e.type === "gone" && e.tab === "T1")).toBe(true);
  });

  it("passes input to the tab's session, only well-formed and only to a tab that exists", async () => {
    const { live, chrome } = setup();
    await live.tabFor("c1");
    await live.input("T1", { type: "input_mouse", eventType: "mousePressed", x: 10, y: 20, button: "left", clickCount: 1 });
    await live.input("T1", { type: "input_keyboard", eventType: "keyDown", key: "Enter", code: "Enter" });
    const mouse = chrome.calls("Input.dispatchMouseEvent")[0];
    expect(mouse?.sessionId).toBe("S-T1");
    expect(mouse?.params).toEqual({ type: "mousePressed", x: 10, y: 20, modifiers: 0, button: "left", clickCount: 1 });
    expect(chrome.calls("Input.dispatchKeyEvent")[0]?.params).toMatchObject({ type: "keyDown", key: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await expect(live.input("nope", { type: "input_mouse", eventType: "mouseMoved", x: 1, y: 1 })).rejects.toThrow(/no such tab/);
    await expect(live.input("T1", { type: "config" })).rejects.toThrow(/unknown input type/);
    expect(() => parseInput({ type: "input_mouse", eventType: "mousePressed", x: "1", y: 2 })).toThrow(/must be a number/);
  });

  it("forgets everything when Chrome dies, and says so", async () => {
    const { live, chrome, host } = setup();
    await live.tabFor("c1");
    const seen: BrowserEvent[] = [];
    live.subscribe((e) => seen.push(e), "T1");
    await flush();
    for (const l of host.exits) l();
    expect(chrome.open).toBe(false);
    expect(live.status()).toMatchObject({ attached: false, chrome: "stopped", tabs: [] });
    expect(seen.some((e) => e.type === "gone")).toBe(true);
    expect(live.tabOf("c1")).toBeUndefined();
  });
});

describe("the owner's tabs, and an agent's second one", () => {
  it("opens a tab that is nobody's, sends it places, and closes it", async () => {
    const { live, chrome } = setup();
    const seen: BrowserEvent[] = [];
    live.subscribe((e) => seen.push(e));
    await flush();
    const tab = await live.openTab("https://example.com");
    expect(chrome.calls("Target.createTarget")[0]?.params).toEqual({ url: "https://example.com", newWindow: true });
    expect(live.tabs().find((t) => t.id === tab)).toEqual({ id: tab, title: "", url: "https://example.com" });
    expect(seen.filter((e) => e.type === "tabs").length).toBeGreaterThan(1);

    await live.navigate(tab, "https://example.org/a");
    expect(chrome.calls("Page.navigate")[0]).toMatchObject({ params: { url: "https://example.org/a" }, sessionId: `S-${tab}` });
    await expect(live.navigate(tab, "https://bad.example/")).rejects.toThrow(/ERR_NAME_NOT_RESOLVED/);
    // The web only, as for an agent: a tab sent to a file would show it to whoever works in the tab next.
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "chrome://settings"]) await expect(live.navigate(tab, url)).rejects.toThrow(/addresses are not opened/);
    expect(chrome.calls("Page.navigate")).toHaveLength(2);
    await expect(live.navigate("nope", "https://x")).rejects.toThrow(/no such tab/);

    // History: at index 1 of 2 entries, back goes, forward has nowhere.
    expect(await live.history(tab, -1)).toBe(true);
    expect(chrome.calls("Page.navigateToHistoryEntry")[0]?.params).toEqual({ entryId: 10 });
    expect(await live.history(tab, 1)).toBe(false);
    await live.reload(tab);
    expect(chrome.calls("Page.reload")[0]?.sessionId).toBe(`S-${tab}`);

    // The owner's tab is not idle-closed: it is nobody's.
    expect(await live.closeIdle(0)).toEqual([]);
    await live.closeTab(tab);
    expect(live.tabs().map((t) => t.id)).not.toContain(tab);
    await expect(live.closeTab(tab)).rejects.toThrow(/no such tab/);
  });

  it("gives an agent a second tab of its own, which it is then on, and lists both as its", async () => {
    const { live } = setup();
    expect(await live.tabFor("c1")).toBe("T1");
    const second = await live.openTab("https://example.com", "c1");
    expect(second).toBe("T2");
    expect(live.tabOf("c1")).toBe("T2");
    expect(await live.tabFor("c1")).toBe("T2");
    expect(live.tabs().filter((t) => t.owner === "c1").map((t) => t.id)).toEqual(["T1", "T2"]);
    // Both go when the conversation idles out.
    expect(await live.closeIdle(0)).toEqual(["T1", "T2"]);
  });

  it("lets an agent take a tab, from the owner or from another agent, one holder at a time", async () => {
    const { live, chrome } = setup();
    const owners = await live.openTab("https://example.com");
    await live.tabFor("c1");
    await live.tabFor("c2");
    expect(() => live.useTab("c1", "nope")).toThrow(/no such tab/);

    live.useTab("c1", owners);
    expect(live.tabOf("c1")).toBe(owners);
    expect(live.tabs().find((t) => t.id === owners)?.owner).toBe("c1");

    // c2 takes it from c1, whose current tab moves back to its own.
    live.useTab("c2", owners);
    expect(live.tabOf("c2")).toBe(owners);
    expect(live.tabOf("c1")).toBe("T2");

    // Its current tab closing moves c2 to its other one.
    chrome.event("Target.targetDestroyed", { targetId: owners });
    expect(live.tabOf("c2")).toBe("T3");
  });

  it("takes no tab of another conversation's that the owner holds", async () => {
    const { live } = setup();
    const theirs = await live.tabFor("c1");
    live.hold(theirs, "window-1");
    expect(() => live.useTab("c2", theirs)).toThrow(/the owner has it now/);
    expect(live.tabOf("c1")).toBe(theirs);
    // A tab of no one's the owner holds is still theirs to point an agent at.
    const owners = await live.openTab("https://example.com");
    live.hold(owners, "window-1");
    live.useTab("c2", owners);
    expect(live.tabOf("c2")).toBe(owners);
  });

  it("closes Chrome and starts it again, dropping every tab and keeping the sign-ins", async () => {
    const { live, chrome, host } = setup();
    await live.tabFor("c1");
    chrome.cookies = [{ name: "sid", value: "v", domain: ".shop.example", path: "/", secure: true, httpOnly: true, session: true, sameSite: "Lax" }];
    await live.restart();
    expect(chrome.calls("Storage.setCookies")[0]?.params["cookies"]).toEqual([expect.objectContaining({ name: "sid", value: "v", domain: ".shop.example", expires: expect.any(Number) })]);
    expect(chrome.calls("Browser.close")).toHaveLength(1);
    // Waited for as it closes, as at shutdown, before any signal.
    expect(host.exited).toBe(1);
    expect(host.stops).toBe(1);
    expect(host.starts).toBe(2);
    expect(live.status()).toMatchObject({ attached: true, chrome: "running" });
    expect(live.tabOf("c1")).toBeUndefined();
  });

  it("hears each event once after a restart, so a dialog is answered once", async () => {
    const { live, chrome } = setup();
    await live.tabFor("c1");
    await live.restart();
    const tab = await live.tabFor("c1");
    await (await live.page(tab)).ready();
    chrome.event("Page.javascriptDialogOpening", { type: "alert", message: "hi" }, `S-${tab}`);
    await flush();
    expect(chrome.calls("Page.handleJavaScriptDialog").filter((c) => c.sessionId === `S-${tab}`)).toHaveLength(1);
  });

  it("starts a cast again on a new session when the tab's session is detached", async () => {
    const { live, chrome } = setup();
    const tab = await live.tabFor("c1");
    const unwatch = live.subscribe(() => undefined, tab);
    await flush();
    const casts = chrome.calls("Page.startScreencast").length;
    expect(casts).toBeGreaterThan(0);
    chrome.event("Target.detachedFromTarget", { sessionId: `S-${tab}`, targetId: tab });
    await flush();
    expect(chrome.calls("Target.attachToTarget").filter((c) => c.params["targetId"] === tab).length).toBe(2);
    expect(chrome.calls("Page.startScreencast").length).toBe(casts + 1);
    unwatch();
  });

  it("closes Chrome properly when KOS stops, its sign-ins kept first", async () => {
    const { live, chrome, host } = setup();
    await live.ensure();
    chrome.cookies = [{ name: "sid", value: "v", domain: "a.example", path: "/", secure: false, httpOnly: false, session: true }];
    await live.shutdown();
    const order = chrome.sent.map((m) => m.method).filter((m) => m === "Storage.setCookies" || m === "Browser.close");
    expect(order).toEqual(["Storage.setCookies", "Browser.close"]);
    // KOS waits for Chrome to be gone, so what it writes as it closes is written.
    expect(host.exited).toBe(1);
    await expect(live.ensure()).rejects.toThrow("KOS is stopping");
  });

  it("stops the Chrome it started when KOS stops, even one it had lost touch with, and waits until it has", async () => {
    const { live, host } = setup();
    await live.ensure();
    for (const l of host.exits) l();
    let gone!: () => void;
    host.stop = () => new Promise<void>((r) => (gone = r));
    let done = false;
    const closing = live.shutdown().then(() => (done = true));
    await flush();
    // Its line gone it closes by itself: given the time to, before any signal.
    expect(host.exited).toBe(1);
    expect(gone).toBeDefined();
    expect(done).toBe(false);
    // Nor does a turn still running start another meanwhile.
    await expect(live.ensure()).rejects.toThrow("KOS is stopping");
    gone();
    await closing;
  });

  it("asks a Chrome that says nothing of its cookies to close all the same, and signals it inside a host's 8 s", async () => {
    const { live, chrome, host } = setup();
    await live.ensure();
    chrome.silent = ["Storage.getCookies", "Browser.close"];
    host.waitExit = (ms) => new Promise((r) => setTimeout(r, ms));
    vi.useFakeTimers();
    try {
      const closing = live.shutdown();
      await vi.advanceTimersByTimeAsync(1_500);
      expect(chrome.calls("Browser.close")).toHaveLength(1);
      expect(host.stops).toBe(0);
      await vi.advanceTimersByTimeAsync(6_000);
      expect(host.stops).toBe(1);
      await closing;
    } finally {
      vi.useRealTimers();
    }
  });

  it("loads the configured extensions over the protocol once attached", async () => {
    const { live, chrome } = setup({ extensions: ["/x/one", "/x/two"] });
    await live.ensure();
    expect(chrome.calls("Extensions.loadUnpacked").map((c) => c.params["path"])).toEqual(["/x/one", "/x/two"]);
  });
});

describe("the owner taking a tab", () => {
  it("holds an agent's hands until the owner lets go, and tells it the page may have changed", async () => {
    const { live } = setup();
    const tab = await live.tabFor("c1");
    const page = await live.page(tab);
    await page.ready();
    live.hold(tab, "window-1");
    expect(live.tabs().find((t) => t.id === tab)).toMatchObject({ held: true });
    let ran = false;
    const work = page.run(async () => {
      ran = true;
      return page.takeNotes();
    });
    await flush();
    expect(ran).toBe(false);
    expect(live.tabs().find((t) => t.id === tab)).toMatchObject({ held: true, waiting: true });
    // Another window letting go of it changes nothing.
    live.release(tab, "window-2");
    await flush();
    expect(ran).toBe(false);
    live.release(tab, "window-1");
    expect(await work).toEqual(["The owner had this tab and has let go; what is on it may have changed, so look before acting on it."]);
    expect(live.tabs().find((t) => t.id === tab)).not.toHaveProperty("held");
  });

  it("no longer shows the tab waiting once the agent waiting on it is stopped", async () => {
    const { live } = setup();
    const tab = await live.tabFor("c1");
    const page = await live.page(tab);
    await page.ready();
    live.hold(tab, "window-1");
    const stop = new AbortController();
    const work = page.run(async () => "never", stop.signal);
    await flush();
    expect(live.tabs().find((t) => t.id === tab)).toMatchObject({ held: true, waiting: true });
    stop.abort();
    await expect(work).rejects.toThrow();
    await flush();
    expect(live.tabs().find((t) => t.id === tab)).toMatchObject({ held: true });
    expect(live.tabs().find((t) => t.id === tab)).not.toHaveProperty("waiting");
  });

  it("lets go of what a window held when it closes, and tells an agent that waited too long", async () => {
    const chrome = new FakeChrome();
    const live = new BrowserLive({
      config: () => DEFAULT_CONFIG,
      chrome: fakeHost(chrome),
      holdWaitMs: 20,
    });
    const tab = await live.tabFor("c1");
    const page = await live.page(tab);
    live.hold(tab, "w");
    await expect(page.run(async () => "never")).rejects.toThrow(/the owner has taken this tab/);
    live.releaseAll("w");
    expect(await page.run(async () => "now")).toBe("now");
    expect(() => live.hold("nope", "w")).toThrow(/no such tab/);
  });
});

describe("downloads and idle tabs", () => {
  it("has Chrome stage downloads by guid, and says whose each finished one is", async () => {
    const { live, chrome, downloads } = setup();
    await live.tabFor("c1");
    expect(chrome.calls("Browser.setDownloadBehavior")[0]?.params).toEqual({ behavior: "allowAndName", downloadPath: "/w/.kos/browser-downloads", eventsEnabled: true });
    chrome.event("Browser.downloadWillBegin", { frameId: "T1", guid: "g1", url: "https://x/report.pdf", suggestedFilename: "report.pdf" });
    chrome.event("Browser.downloadProgress", { guid: "g1", state: "inProgress", receivedBytes: 1, totalBytes: 2 });
    expect(downloads).toHaveLength(0);
    chrome.event("Browser.downloadProgress", { guid: "g1", state: "completed", receivedBytes: 2, totalBytes: 2 });
    expect(downloads).toEqual([{ guid: "g1", url: "https://x/report.pdf", suggestedFilename: "report.pdf", conversationId: "c1", stagingPath: "/w/.kos/browser-downloads/g1" }]);
    // A canceled one is forgotten; a stray tab's download has no owner.
    chrome.event("Browser.downloadWillBegin", { frameId: "T0", guid: "g2", url: "https://x/a", suggestedFilename: "a" });
    chrome.event("Browser.downloadProgress", { guid: "g2", state: "canceled" });
    chrome.event("Browser.downloadWillBegin", { frameId: "T0", guid: "g3", url: "https://x/b", suggestedFilename: "b" });
    chrome.event("Browser.downloadProgress", { guid: "g3", state: "completed" });
    expect(downloads).toHaveLength(2);
    expect(downloads[1]).not.toHaveProperty("conversationId");
  });

  it("closes tabs nobody has used for a while, keeping the busy ones, and binds afresh after", async () => {
    const { live, tick } = setup();
    await live.tabFor("c1");
    await live.tabFor("c2");
    tick(10 * 60_000);
    live.touch("c2");
    tick(15 * 60_000);
    // c1 idle 25 min, c2 idle 15 min; c3 would be busy.
    expect(await live.closeIdle(20 * 60_000)).toEqual(["T1"]);
    expect(live.tabOf("c1")).toBeUndefined();
    expect(live.tabOf("c2")).toBe("T2");
    tick(10 * 60_000);
    expect(await live.closeIdle(20 * 60_000, (id) => id === "c2")).toEqual([]);
    expect(await live.closeIdle(20 * 60_000)).toEqual(["T2"]);
    expect(await live.tabFor("c1")).toBe("T3");
  });
});

describe("idle tabs the owner is in", () => {
  it("closes no tab the owner holds or watches, and counts the owner's work in one as use", async () => {
    const { live, tick } = setup();
    const held = await live.tabFor("c1");
    const watched = await live.tabFor("c2");
    live.hold(held, "window-1");
    const unwatch = live.subscribe(() => undefined, watched);
    await flush();
    tick(25 * 60_000);
    expect(await live.closeIdle(20 * 60_000)).toEqual([]);
    // Let go just now: not idle yet.
    live.release(held, "window-1");
    unwatch();
    expect(await live.closeIdle(20 * 60_000)).toEqual([watched]);
    tick(25 * 60_000);
    expect(await live.closeIdle(20 * 60_000)).toEqual([held]);
  });
});

describe("clearing credential sites' service workers", () => {
  it("gives up on a list that never goes quiet, leaving the sites uncleared, and attaches meanwhile", async () => {
    vi.useFakeTimers();
    try {
      const chrome = new FakeChrome();
      const reports: string[] = [];
      let stream: ReturnType<typeof setInterval> | undefined;
      const send = chrome.send.bind(chrome);
      chrome.send = (data: string): void => {
        const m = JSON.parse(data) as { method: string; sessionId?: string };
        // A page somewhere registering a worker every 100 ms keeps the list from going quiet.
        if (m.method === "ServiceWorker.enable") stream = setInterval(() => chrome.event("ServiceWorker.workerRegistrationUpdated", { registrations: [{ scopeURL: "https://shop.example/s/", isDeleted: false }] }, m.sessionId), 100);
        send(data);
      };
      const live = new BrowserLive({
        config: () => DEFAULT_CONFIG,
        chrome: fakeHost(chrome),
        report: (m) => reports.push(m),
        workerSites: () => ["shop.example"],
      });
      await live.ensure();
      expect(live.status().attached).toBe(true);
      let done = false;
      void live.purgeWorkers([]).then(() => (done = true));
      await vi.advanceTimersByTimeAsync(2_000);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(done).toBe(true);
      expect(reports.join("\n")).toMatch(/never went quiet/);
      // Its own tab is closed, and nothing about the sites says they were cleared.
      expect(chrome.calls("Target.closeTarget")).toHaveLength(1);
      expect(chrome.calls("ServiceWorker.unregister")).toHaveLength(0);
      clearInterval(stream);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("how Chrome is set to run", () => {
  it("reads a stored config leniently, every wrong field the default's", () => {
    expect(parseBrowserConfig(undefined)).toEqual(DEFAULT_CONFIG);
    const full = parseBrowserConfig({
      headed: true,
      chrome: " /opt/chrome ",
      extensions: ["/x/one", "", 3, "/x/two"],
      search: "https://www.google.com/search?q=%s",
      viewport: { width: 1280, height: 800 },
    });
    expect(full).toEqual({ headed: true, chrome: "/opt/chrome", extensions: ["/x/one", "/x/two"], search: "https://www.google.com/search?q=%s", viewport: { width: 1280, height: 800 } });
    // A search with nowhere for the words, or a viewport that is not one, falls back.
    expect(parseBrowserConfig({ search: "https://example.com", viewport: { width: "wide" } })).toMatchObject({ search: DEFAULT_CONFIG.search, viewport: DEFAULT_CONFIG.viewport });
  });

  it("launches with the window the page needs: its frame added only when shown", () => {
    expect(launchFor({ ...DEFAULT_CONFIG, headed: true, chrome: "/opt/chrome", extensions: ["/x/one"] })).toEqual({
      headed: true,
      extensions: ["/x/one"],
      binary: "/opt/chrome",
      windowSize: { width: 1600, height: 1090 },
    });
    expect(launchFor(DEFAULT_CONFIG)).toEqual({ headed: false, extensions: [], windowSize: { width: 1600, height: 1000 } });
  });

  it("turns a wheel into a wheel and a move into a buttonless move", () => {
    expect(inputCommand({ type: "input_mouse", eventType: "mouseWheel", x: 1, y: 2, deltaY: 100 }).params).toEqual({ type: "mouseWheel", x: 1, y: 2, modifiers: 0, button: "left", deltaX: 0, deltaY: 100 });
    expect(inputCommand({ type: "input_mouse", eventType: "mouseMoved", x: 1, y: 2 }).params).toMatchObject({ button: "none" });
    expect(inputCommand({ type: "input_keyboard", eventType: "char", text: "a" }).params).toEqual({ type: "char", modifiers: 0, text: "a" });
  });
});
