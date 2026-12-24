import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";

import { attendance, openDatabase, origin, ownership, type AuditEntry, type ModuleContext, type ToolRisk } from "@kos/harness";

import { SecretRefused, type SecretPut } from "@kos/browser";

import { jpegEdge, OwnerChrome, relayLine, type PageSecrets, type Relay } from "./chrome.js";
import { FakeDevice } from "./device.fixture.js";
import { DeviceHub } from "./hub.js";
import { DeviceError } from "./link.js";
import { rawPublicKey } from "./keys.js";
import { DeviceStore } from "./store.js";
import { computerModule } from "./tools.js";

/**
 * The owner's Chrome, paired through KOS for Chrome: a device that offers
 * tabs. Its session is asked for like a computer's; while a chat has one,
 * that chat's browser tools are driven through the extension.
 */

const hostPrivate = generateKeyPairSync("ed25519").privateKey;
type Handler = (input: Record<string, unknown>) => unknown;

function setup(opts: { panel?: () => string | undefined; audit?: (entry: AuditEntry) => void; secrets?: PageSecrets; scrub?: (text: string) => string } = {}) {
  const hub = new DeviceHub({
    store: new DeviceStore(openDatabase(":memory:")),
    hostKey: { privateKey: hostPrivate, publicKey: rawPublicKey(hostPrivate) },
    halted: () => false,
    beginTimeoutMs: 200,
    callTimeoutMs: 500,
    log: () => undefined,
    ...(opts.scrub ? { scrub: opts.scrub } : {}),
  });
  const chrome = new OwnerChrome(hub, opts.secrets);
  const tools = new Map<string, Handler>();
  const risks = new Map<string, ToolRisk | undefined>();
  const ctx: ModuleContext = {
    registerTool: (def, handler, risk) => {
      tools.set(def.name, handler as Handler);
      risks.set(def.name, risk);
    },
    unregisterTool: (name) => tools.delete(name),
  };
  const mod = computerModule({ hub, chrome, caller: () => "c1", titleOf: (id) => (id === "c1" ? "Shopping" : id), settleMs: 0, sleep: async () => undefined, ...(opts.panel ? { panelChrome: opts.panel } : {}), ...(opts.audit ? { audit: opts.audit } : {}) });
  void mod.activate(ctx);
  /** A paired Chrome, connected: the extension's hello, and its answers. */
  const pairChrome = (name = "Chrome on macOS"): FakeDevice => {
    const fake = new FakeDevice();
    fake.id = hub.pair({ code: hub.issueCode().code, name, platform: "chrome", publicKey: fake.publicKey }).device;
    fake.answers.set("session.begin", () => ({ ok: true, result: { granted: true, until: Date.now() + 15 * 60_000 } }));
    fake.answers.set("tabs.list", () => ({ ok: true, result: { tabs: [{ id: "77", url: "https://shop.example/cart", title: "Cart", handed: true }] } }));
    fake.answers.set("tabs.open", () => ({ ok: true, result: { tab: "88" } }));
    hub.accept(fake.socket);
    fake.hello({ app: { version: "0.1.0", platform: "chrome", os: "macOS" }, permissions: { tabs: true }, displays: [] });
    return fake;
  };
  return { hub, chrome, tools, risks, pairChrome, mod };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe("a session the owner allowed with one site's steps unasked", () => {
  it("acts alone on that site only, for that session only", async () => {
    const { hub, chrome, pairChrome } = setup();
    const fake = pairChrome();
    fake.answers.set("session.begin", () => ({ ok: true, result: { granted: true, until: Date.now() + 60_000, auto: { site: "shop.example" } } }));
    await hub.begin({ conversation: "c1", device: hub.find(fake.id)!, task: "t", requester: "r", minutes: 5 });
    expect(chrome.actsAlone("c1", "shop.example")).toBe(true);
    expect(chrome.actsAlone("c1", "bank.example")).toBe(false);
    expect(chrome.actsAlone("c2", "shop.example")).toBe(false);
    hub.end("c1");
    expect(chrome.actsAlone("c1", "shop.example")).toBe(false);
  });
});

describe("a site allowed as one origin", () => {
  it("covers that origin's pages, not the same host on another scheme or port", async () => {
    const { chrome, tools, pairChrome } = setup();
    const fake = pairChrome();
    fake.answers.set("session.begin", () => ({ ok: true, result: { granted: true, until: Date.now() + 60_000, auto: { site: "https://shop.example" } } }));
    fake.answers.set("cdp.send", (p) => {
      if (p["method"] === "Page.navigate") {
        queueMicrotask(() => fake.event("cdp.event", { session: p["session"], tab: p["tab"], method: "Page.lifecycleEvent", params: { frameId: "F", loaderId: "L1", name: "DOMContentLoaded" } }));
        return { ok: true, result: { frameId: "F", loaderId: "L1" } };
      }
      if (p["method"] === "Page.getFrameTree") return { ok: true, result: { frameTree: { frame: { id: "F", loaderId: "L0" } } } };
      return { ok: true, result: {} };
    });
    await attendance.run(true, () => tools.get("chrome.start")!({ task: "look" }));
    const tab = await chrome.tab("c1");
    await tab.page.ready();
    await tab.page.goto("https://shop.example/");
    const session = fake.calls.find((c) => c.method === "cdp.send")!.params["session"];
    const at = (url: string): void => fake.event("cdp.event", { session, tab: "88", method: "Page.frameNavigated", params: { frame: { id: "F", url } } });
    at("https://shop.example/cart");
    expect(chrome.actsAlone("c1", "shop.example")).toBe(true);
    // The same host, plain http or another port: not what the owner allowed.
    at("http://shop.example/cart");
    expect(chrome.siteOf("c1")).toBe("shop.example");
    expect(chrome.actsAlone("c1", "shop.example")).toBe(false);
    at("https://shop.example:8443/cart");
    expect(chrome.actsAlone("c1", "shop.example:8443")).toBe(false);
    at("https://pay.shop.example/");
    expect(chrome.actsAlone("c1", "pay.shop.example")).toBe(false);
    at("https://shop.example/");
    expect(chrome.actsAlone("c1", "bank.example")).toBe(false);
    expect(chrome.actsAlone("c1", "shop.example")).toBe(true);
  });
});

describe("the side panel's chat in the owner's Chrome", () => {
  it("starts its session unasked only for the owner's own words in the panel, showing them as the task", async () => {
    const at: { device?: string } = {};
    const audited: AuditEntry[] = [];
    const { hub, pairChrome, mod } = setup({ panel: () => at.device, audit: (e) => void audited.push(e) });
    const fake = pairChrome();
    at.device = fake.id;
    const as = (from: { surface: string; said: string } | undefined, owner = true) => () =>
      ownership.run(owner, () => (from ? origin.run(from, () => mod.beginPanelChrome("c1")) : mod.beginPanelChrome("c1")));
    // Typed into the same chat on the dashboard, passed on by a chat, or no surface at all: chrome.start is the way.
    for (const turn of [as({ surface: "dashboard", said: "buy it" }), as({ surface: "dispatch", said: "buy it" }), as(undefined), as({ surface: "chrome", said: "buy it" }, false)]) {
      await expect(turn()).rejects.toThrow(/not the owner speaking in the Chrome side panel.*chrome\.start/);
    }
    expect(fake.calls.filter((c) => c.method === "session.begin")).toEqual([]);
    await as({ surface: "chrome", said: "buy this mug" })();
    expect(fake.calls.find((c) => c.method === "session.begin")?.params).toMatchObject({ task: '"buy this mug"' });
    expect(hub.sessionOf("c1")).toBeDefined();
    // Written down as the start it stands for, as chrome.start is.
    expect(audited).toEqual([expect.objectContaining({ tool: "chrome.start", args: { task: '"buy this mug"', chrome: fake.id, unasked: true }, isError: false })]);
  });
});

describe("a Chrome paired through the extension", () => {
  it("connects with a browser's hello, and is answered when it pings", async () => {
    const { hub, pairChrome } = setup();
    const fake = pairChrome();
    expect(fake.welcome).toBeDefined();
    expect(hub.list()[0]).toMatchObject({ kind: "browser", online: true, permissions: { tabs: true } });
    const heard: string[] = [];
    const send = fake.socket.send;
    fake.socket.send = (text) => {
      heard.push(text);
      send(text);
    };
    fake.send({ t: "ping" });
    expect(heard).toContain('{"t":"pong"}');
    expect(fake.closed).toBeUndefined();
  });

  it("asks through KOS's approvals only when the owner's Chrome does not ask itself", () => {
    const { risks, pairChrome } = setup();
    const fake = pairChrome();
    const escalate = risks.get("chrome.start")!.escalate!;
    expect(escalate({ task: "t" })).toBe(false);
    fake.send({ t: "state", consent: "kos" });
    expect(escalate({ task: "t" })).toMatch(/without asking/);
    expect(risks.get("chrome.start")!.startsSession).toBe(true);
  });

  it("is offered chrome.start, not the computer's tools, and computer.start sends a Chrome there", async () => {
    const { tools, pairChrome } = setup();
    pairChrome();
    expect([...tools.keys()].sort()).toEqual(["chrome.end", "chrome.page", "chrome.start"]);
  });

  it("asks the owner for a session in their Chrome, only when the owner started the work, and tells the chat what it was handed", async () => {
    const { hub, chrome, tools, pairChrome } = setup();
    const fake = pairChrome();
    await expect(attendance.run(false, () => tools.get("chrome.start")!({ task: "check the cart" }))).rejects.toThrow(/did not start/);
    const said = (await attendance.run(true, () => tools.get("chrome.start")!({ task: "check the cart" }))) as string;
    expect(fake.calls.find((c) => c.method === "session.begin")?.params).toMatchObject({ task: "check the cart", requester: "Shopping" });
    expect(said).toMatch(/^Working in the owner's Chrome \(Chrome on macOS\) until this turn ends\. Your browser\.\* tools act there now, not in KOS's own browser/);
    expect(chrome.describe("c1")).toBe("the owner's Chrome (Chrome on macOS)");
    expect(said).toContain("Tabs the owner handed you: Cart");
    expect(hub.sessionOf("c1")?.target).toEqual({ kind: "tabs" });
    expect(chrome.active("c1")).toBe(true);
    expect(chrome.tabs("c1")).toEqual([{ id: "77", title: "Cart", url: "https://shop.example/cart" }]);
    expect(await tools.get("chrome.end")!({})).toMatch(/has their Chrome back/);
    expect(chrome.active("c1")).toBe(false);
  });

  it("says why the chat's last session in the owner's Chrome ended", async () => {
    const { tools, chrome, pairChrome } = setup();
    const fake = pairChrome();
    await attendance.run(true, () => tools.get("chrome.start")!({ task: "look" }));
    const session = fake.calls.find((c) => c.method === "session.begin")!.params["session"];
    fake.event("session.ended", { session, reason: "detached" });
    await expect(chrome.tab("c1")).rejects.toThrow(/No session in the owner's Chrome in this chat \(the last one ended: the owner closed Chrome's debugging bar\)\. chrome\.start/);
    // Said once: the next refusal has nothing new to tell.
    await expect(chrome.tab("c1")).rejects.toThrow(/^No session in the owner's Chrome in this chat\. chrome\.start/);
    await attendance.run(true, () => tools.get("chrome.start")!({ task: "look again" }));
    const again = fake.calls.filter((c) => c.method === "session.begin")[1]!.params["session"];
    fake.event("session.ended", { session: again, reason: "restarted" });
    await expect(chrome.tab("c1")).rejects.toThrow(/KOS for Chrome restarted/);
  });

  it("drives a tab of its own through the extension, its page hearing the tab's events", async () => {
    const { chrome, tools, pairChrome } = setup();
    const fake = pairChrome();
    fake.answers.set("cdp.send", (p) => {
      if (p["method"] === "Page.navigate") {
        // The page's own events come back as the extension's.
        queueMicrotask(() => fake.event("cdp.event", { session: p["session"], tab: p["tab"], method: "Page.lifecycleEvent", params: { frameId: "F", loaderId: "L1", name: "DOMContentLoaded" } }));
        return { ok: true, result: { frameId: "F", loaderId: "L1" } };
      }
      if (p["method"] === "Page.getFrameTree") return { ok: true, result: { frameTree: { frame: { id: "F", loaderId: "L0" } } } };
      return { ok: true, result: {} };
    });
    await attendance.run(true, () => tools.get("chrome.start")!({ task: "look" }));
    const tab = await chrome.tab("c1");
    expect(fake.calls.filter((c) => c.method === "tabs.open")).toHaveLength(1);
    await tab.page.ready();
    expect(await tab.page.goto("https://shop.example/")).toEqual({ stillLoading: false });
    const sent = fake.calls.filter((c) => c.method === "cdp.send").map((c) => c.params);
    expect(sent.every((p) => p["tab"] === "88")).toBe(true);
    expect(sent.some((p) => p["method"] === "Page.navigate")).toBe(true);
    // A navigation it heard about moves the tab's address, and so its site.
    fake.event("cdp.event", { session: sent[0]!["session"], tab: "88", method: "Page.frameNavigated", params: { frame: { id: "F", url: "https://shop.example/checkout" } } });
    expect(chrome.siteOf("c1")).toBe("shop.example");
    // And says its page moved under the agent, as the owner taking the Chrome over and handing it back does.
    const moved = chrome.spot("c1")!;
    expect(moved).toMatchObject({ tab: "88", url: "https://shop.example/checkout", session: sent[0]!["session"] });
    fake.event("session.paused", { session: sent[0]!["session"], reason: "owner" });
    fake.event("session.resumed", { session: sent[0]!["session"] });
    expect(chrome.spot("c1")!.moved).toBe(moved.moved + 2);
    // A route the page changed to itself (pushState) moves it too, and its address.
    fake.event("cdp.event", { session: sent[0]!["session"], tab: "88", method: "Page.navigatedWithinDocument", params: { frameId: "F", url: "https://shop.example/checkout/pay" } });
    expect(chrome.spot("c1")).toMatchObject({ url: "https://shop.example/checkout/pay", moved: moved.moved + 3 });
  });

  it("pictures a tab at the size asked, and asks an extension that sends the tab's whole size to draw it small", async () => {
    /** A JPEG as far as its frame header, which is all its size needs. */
    const jpeg = (width: number, height: number): string =>
      Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 3, ...Array(12).fill(0)]).toString("base64");
    for (const old of [false, true]) {
      const { chrome, tools, pairChrome } = setup();
      const fake = pairChrome();
      fake.answers.set("cdp.send", (p) => {
        const params = (p["params"] ?? {}) as { maxEdge?: number; clip?: { width: number; height: number; scale: number } };
        if (p["method"] === "Page.getLayoutMetrics") return { ok: true, result: { cssVisualViewport: { clientWidth: 2048, clientHeight: 1280 } } };
        if (p["method"] !== "Page.captureScreenshot") return { ok: true, result: {} };
        if (params.clip) return { ok: true, result: { data: jpeg(Math.round(params.clip.width * params.clip.scale), Math.round(params.clip.height * params.clip.scale)) } };
        return { ok: true, result: { data: old ? jpeg(2048, 1280) : jpeg(params.maxEdge!, Math.round((params.maxEdge! * 1280) / 2048)) } };
      });
      await attendance.run(true, () => tools.get("chrome.start")!({ task: "look" }));
      await chrome.tab("c1");
      for (let i = 0; i < 2; i++) expect(jpegEdge((await chrome.picture("c1", 1024))!)).toBe(1024);
      const shots = fake.calls.filter((c) => c.method === "cdp.send" && (c.params["method"] === "Page.captureScreenshot" || c.params["method"] === "Page.getLayoutMetrics"));
      // A new extension: one call a picture. An old one: found out once, then asked to draw it small.
      expect(shots.length).toBe(old ? 5 : 2);
    }
  });

  it("waits while the owner has taken over, and goes on when they hand it back", async () => {
    const { hub, chrome, tools, pairChrome } = setup();
    const fake = pairChrome();
    fake.answers.set("cdp.send", () => ({ ok: true, result: {} }));
    await attendance.run(true, () => tools.get("chrome.start")!({ task: "look" }));
    const session = hub.sessionOf("c1")!.id;
    const tab = await chrome.tab("c1");
    fake.event("session.paused", { session, reason: "owner" });
    let ran = false;
    const work = tab.page.run(async () => {
      ran = true;
      return tab.page.takeNotes();
    });
    await flush();
    expect(ran).toBe(false);
    fake.event("session.resumed", { session });
    expect(await work).toEqual([expect.stringMatching(/owner had this tab and has let go/)]);
  });

  it("follows the tabs the owner hands it and closes", async () => {
    const { hub, chrome, tools, pairChrome } = setup();
    const fake = pairChrome();
    await attendance.run(true, () => tools.get("chrome.start")!({ task: "look" }));
    fake.event("tab.handed", { tab: "99", url: "https://mail.example/", title: "Mail" });
    expect(chrome.tabsOf("c1")).toEqual(["77", "99"]);
    await chrome.useTab("c1", "99");
    expect(chrome.siteOf("c1")).toBe("mail.example");
    await expect(chrome.useTab("c1", "12345")).rejects.toThrow(/no such tab/);
    fake.event("tab.closed", { session: hub.sessionOf("c1")!.id, tab: "99" });
    expect(chrome.tabsOf("c1")).toEqual(["77"]);
  });

  it("works in the tab beside the side panel, and follows the owner to the next one they speak from", async () => {
    const { chrome, tools, pairChrome } = setup();
    const fake = pairChrome();
    fake.answers.set("tabs.list", () => ({ ok: true, result: { tabs: [{ id: "77", url: "https://shop.example/cart", title: "Cart", handed: true, focus: true }] } }));
    const said = (await attendance.run(true, () => tools.get("chrome.start")!({ task: "look" }))) as string;
    expect(said).toContain("in the tab the owner has open beside the side panel (Cart)");
    expect(chrome.tabs("c1")).toEqual([{ id: "77", title: "Cart", url: "https://shop.example/cart", current: true }]);
    await chrome.tab("c1");
    expect(fake.calls.some((c) => c.method === "tabs.open")).toBe(false);
    fake.event("tab.handed", { tab: "99", url: "https://mail.example/", title: "Mail", focus: true });
    expect(chrome.siteOf("c1")).toBe("mail.example");
  });

  it("takes a tab handed in one Chrome only into that Chrome's session", async () => {
    const { chrome, tools, pairChrome } = setup();
    pairChrome();
    const other = pairChrome("Chrome at work");
    await attendance.run(true, () => tools.get("chrome.start")!({ task: "look", chrome: "Chrome on macOS" }));
    other.event("tab.handed", { tab: "99", url: "https://mail.example/", title: "Mail", focus: true });
    expect(chrome.tabsOf("c1")).toEqual(["77"]);
  });
});

describe("a Chrome beside a computer", () => {
  it("offers both sets of tools, and keeps each to its own kind", async () => {
    const { hub, tools, pairChrome } = setup();
    pairChrome();
    const mac = new FakeDevice();
    mac.id = hub.pair({ code: hub.issueCode().code, name: "Studio MacBook", platform: "macos", publicKey: mac.publicKey }).device;
    hub.accept(mac.socket);
    mac.hello();
    expect([...tools.keys()].sort()).toEqual(["chrome.end", "chrome.page", "chrome.start", "computer.act", "computer.devices", "computer.end", "computer.start"]);
    await expect(attendance.run(true, () => tools.get("computer.start")!({ task: "x", device: "Chrome on macOS" }))).rejects.toThrow(/is the owner's Chrome, not a computer; chrome.start/);
  });
});

describe("a tab's commands through the extension", () => {
  const calls = (n: number) => Array.from({ length: n }, (_, i) => ({ method: "DOM.describeNode", params: { objectId: String(i) } }));
  /** The extension as it answers: a batch with each command's answer, or one command. */
  const extension = (old = false) => {
    const sent: { method: string; params: Record<string, unknown> }[] = [];
    const relay: Relay = async (method, params) => {
      sent.push({ method, params });
      if (method === "cdp.batch") {
        if (old) throw new DeviceError("bad_request", "cdp.batch is not something this extension does");
        const asked = params["calls"] as { params: { objectId: string } }[];
        if (asked.length > 100) throw new DeviceError("bad_request", "a batch is 1 to 100 commands");
        return { results: asked.map((c) => ({ result: { node: { backendNodeId: Number(c.params.objectId) } } })) };
      }
      return { node: { backendNodeId: Number((params["params"] as { objectId: string }).objectId) } };
    };
    return { sent, line: relayLine(relay, "88") };
  };

  it("sends a long batch a hundred at a time, its answers in order, and keeps batching", async () => {
    const { sent, line } = extension();
    const answers = await line.batch!(calls(250), true);
    expect(sent.map((s) => (s.params["calls"] as unknown[]).length)).toEqual([100, 100, 50]);
    expect(answers.map((a) => (a as { node: { backendNodeId: number } }).node.backendNodeId)).toEqual(Array.from({ length: 250 }, (_, i) => i));
    await line.batch!(calls(2), true);
    expect(sent.at(-1)?.method).toBe("cdp.batch");
  });

  it("sends an extension from before batches one command at a time, told by the method it does not have", async () => {
    const { sent, line } = extension(true);
    const answers = await line.batch!(calls(3), false);
    expect(answers).toEqual([0, 1, 2].map((n) => ({ node: { backendNodeId: n } })));
    expect(sent.map((s) => s.method)).toEqual(["cdp.batch", "cdp.send", "cdp.send", "cdp.send"]);
    await line.batch!(calls(2), false);
    expect(sent.slice(4).map((s) => s.method)).toEqual(["cdp.send", "cdp.send"]);
  });

  it("does not take another refusal for an old extension", async () => {
    const relay: Relay = async (method) => {
      if (method === "cdp.batch") throw new DeviceError("bad_request", "session required");
      return {};
    };
    const line = relayLine(relay, "88");
    await expect(line.batch!(calls(2), false)).rejects.toThrow("session required");
    await expect(line.batch!(calls(2), false)).rejects.toThrow("session required");
  });
});

describe("a saved secret in the owner's Chrome", () => {
  const PASSWORD = "Pw-canary-9x7q";
  const OTHER = "Other-site-canary";
  const put: SecretPut = { node: 41, frame: "F", doc: "L1", origin: "https://github.com", frameOrigin: "https://github.com", slot: "password", value: PASSWORD };
  /** The host's word on the vault: a value for github.com's pages, another for another site's. */
  const secrets: PageSecrets = {
    saved: () => [{ text: PASSWORD, digits: false }, { text: OTHER, digits: false }],
    savedFor: (origins) => (origins.some((o) => o.endsWith("github.com")) ? [{ text: PASSWORD, digits: false }] : origins.some((o) => o.endsWith("other.example")) ? [{ text: OTHER, digits: false }] : []),
    evalBlocked: () => undefined,
  };
  const started = async (over: Parameters<typeof setup>[0] = {}) => {
    const all = setup({ secrets, scrub: (t) => t.replaceAll(PASSWORD, "[secret]").replaceAll(OTHER, "[secret]"), ...over });
    const fake = all.pairChrome();
    await attendance.run(true, () => all.tools.get("chrome.start")!({ task: "sign in" }));
    await all.chrome.tab("c1");
    return { ...all, fake };
  };
  const putIn = (chrome: OwnerChrome, p: SecretPut): Promise<void> => (chrome as unknown as { putSecret(c: string, t: string, p: SecretPut): Promise<void> }).putSecret("c1", "88", p);

  it("sends the value in secret.fill alone, unscrubbed there and nowhere else", async () => {
    const { chrome, fake } = await started();
    fake.answers.set("secret.fill", () => ({ ok: true, result: { filled: true } }));
    await putIn(chrome, put);
    const fills = fake.calls.filter((c) => c.method === "secret.fill");
    expect(fills.map((c) => c.params)).toEqual([expect.objectContaining({ tab: "88", node: 41, frame: "F", doc: "L1", origin: "https://github.com", frameOrigin: "https://github.com", slot: "password", value: PASSWORD })]);
    expect(JSON.stringify(fake.calls.filter((c) => c.method !== "secret.fill"))).not.toContain(PASSWORD);
  });

  it("says the extension's refusals as KOS's own, and an extension from before secret.fill as unreachable", async () => {
    const { chrome, fake } = await started();
    fake.answers.set("secret.fill", () => ({ ok: false, code: "origin", message: "the page is on https://evil.example now" }));
    await expect(putIn(chrome, put)).rejects.toSatisfy((e) => e instanceof SecretRefused && e.code === "origin" && /evil\.example/.test(e.message));
    fake.answers.set("secret.fill", () => ({ ok: false, code: "bad_request", message: "secret.fill is not something this extension does" }));
    await expect(putIn(chrome, put)).rejects.toMatchObject({ code: "unreachable" });
    fake.answers.set("secret.fill", () => ({ ok: false, code: "paused", message: "the owner has taken over this tab" }));
    await expect(putIn(chrome, put)).rejects.toMatchObject({ code: "paused" });
  });

  it("pictures a page of a credential site through secret.picture, each frame given its own site's patterns and never another's", async () => {
    const { chrome, fake } = await started();
    fake.answers.set("tab.origins", () => ({ ok: true, result: { origins: ["https://github.com", "https://ads.example"] } }));
    fake.answers.set("secret.picture", () => ({ ok: true, result: { data: "SU1H" } }));
    expect(await chrome.picture("c1", 1024)).toBe("SU1H");
    const asked = fake.calls.find((c) => c.method === "secret.picture")!.params as { masks: Record<string, string[]>; maxEdge: number };
    expect(Object.keys(asked.masks)).toEqual(["https://github.com"]);
    expect(asked.masks["https://github.com"]!.join("")).toContain("canary");
    expect(JSON.stringify(asked)).not.toContain("Other");
    expect(fake.calls.some((c) => c.method === "cdp.send" && (c.params["params"] as { method?: string } | undefined)?.method === "Page.captureScreenshot")).toBe(false);
    // An extension from before secret.picture shows no picture of it at all.
    fake.answers.set("secret.picture", () => ({ ok: false, code: "bad_request", message: "secret.picture is not something this extension does" }));
    expect(await chrome.picture("c1", 1024)).toBeUndefined();
  });

  it("sends a filled value's pattern only to frames on the origins it was filled on, a frame of another process's among them", async () => {
    const { chrome, fake } = await started({ secrets: { saved: () => [], savedFor: () => [], evalBlocked: () => undefined } });
    const filled = (chrome as unknown as { held: Map<string, { filled: { text: string; digits: boolean; origins?: string[] }[] }> }).held.get("c1")!.filled;
    filled.push({ text: "4242424242424242", digits: true, origins: ["https://js.stripe.com"] });
    // The payment frame runs in a process of its own: the tab's frame tree leaves it out, and the extension names it.
    fake.answers.set("cdp.send", (p) => (p["method"] === "Page.getFrameTree" ? { ok: true, result: { frameTree: { frame: { id: "F", securityOrigin: "https://shop.example" } } } } : { ok: true, result: {} }));
    fake.answers.set("tab.origins", () => ({ ok: true, result: { origins: ["https://shop.example", "https://js.stripe.com", "https://ads.example"] } }));
    fake.answers.set("secret.picture", () => ({ ok: true, result: { data: "SU1H" } }));
    expect(await chrome.picture("c1", 1024)).toBe("SU1H");
    const asked = fake.calls.find((c) => c.method === "secret.picture")!.params as { masks: Record<string, string[]> };
    expect(Object.keys(asked.masks)).toEqual(["https://js.stripe.com"]);
    // An extension from before tab.origins is asked the tab's frame tree, as before.
    fake.answers.set("tab.origins", () => ({ ok: false, code: "bad_request", message: "tab.origins is not something this extension does" }));
    fake.answers.set("cdp.send", (p) =>
      p["method"] === "Page.getFrameTree" ? { ok: true, result: { frameTree: { frame: { id: "F", securityOrigin: "https://shop.example" }, childFrames: [{ frame: { id: "G", securityOrigin: "https://js.stripe.com" } }] } } } : { ok: true, result: {} },
    );
    await chrome.picture("c1", 1024);
    const again = fake.calls.filter((c) => c.method === "secret.picture").at(-1)!.params as { masks: Record<string, string[]> };
    expect(Object.keys(again.masks)).toEqual(["https://js.stripe.com"]);
  });

  it("holds a tab the extension says was filled before, in a new session, and masks what was filled there", async () => {
    const { chrome, fake, hub, tools } = await started({ secrets: { saved: () => [], savedFor: () => [], evalBlocked: () => undefined } });
    const start = async (): Promise<unknown> => attendance.run(true, () => tools.get("chrome.start")!({ task: "sign in" }));
    fake.answers.set("secret.fill", () => ({ ok: true, result: { filled: true } }));
    await putIn(chrome, put);
    hub.end("c1");
    // The extension keeps the tab held across sessions, and says so.
    fake.answers.set("tabs.list", () => ({ ok: true, result: { tabs: [{ id: "88", url: "https://github.com/login", title: "Sign in", held: { loader: "L1", urls: ["https://github.com/login"] } }] } }));
    await start();
    await chrome.useTab("c1", "88");
    const page = (await chrome.tab("c1")).page;
    fake.answers.set("cdp.send", (p) =>
      p["method"] === "Page.getFrameTree" ? { ok: true, result: { frameTree: { frame: { id: "F", loaderId: "L1", url: "https://github.com/login", securityOrigin: "https://github.com" } } } } : { ok: true, result: {} },
    );
    await (page as unknown as { prepare(): Promise<void> }).prepare();
    expect(page.holdsSecret()).toBe(true);
    fake.answers.set("tab.origins", () => ({ ok: true, result: { origins: ["https://github.com"] } }));
    fake.answers.set("secret.picture", () => ({ ok: true, result: { data: "SU1H" } }));
    await chrome.picture("c1", 1024);
    const asked = fake.calls.filter((c) => c.method === "secret.picture").at(-1)!.params as { masks: Record<string, string[]> };
    expect(asked.masks["https://github.com"]!.join("")).toContain("canary");
    // Once the extension says the tab is held no more, nothing is carried into the next session.
    fake.answers.set("tabs.list", () => ({ ok: true, result: { tabs: [{ id: "88", url: "https://github.com/next", title: "Next" }] } }));
    hub.end("c1");
    await start();
    await chrome.useTab("c1", "88").catch(() => undefined);
    expect((chrome as unknown as { carried: Map<string, unknown> }).carried.size).toBe(0);
  });

  it("keeps another conversation's tabs from a chat once that one filled a secret in them", async () => {
    const { chrome, fake, hub } = await started();
    fake.answers.set("secret.fill", () => ({ ok: true, result: { filled: true } }));
    await putIn(chrome, put);
    hub.end("c1");
    // The next chat's session lists the tab filled before, and a popup it opened: neither is its to take.
    fake.answers.set("tabs.list", () => ({ ok: true, result: { tabs: [{ id: "88", url: "https://github.com/login", title: "Sign in" }, { id: "77", url: "https://shop.example/cart", title: "Cart", handed: true }] } }));
    await hub.begin({ conversation: "c2", device: hub.find(fake.id)!, task: "t", requester: "r", minutes: 5 });
    await expect(chrome.useTab("c2", "88")).rejects.toThrow(/a secret was filled in its tabs/);
    // A tab no chat worked in is free to take.
    await chrome.useTab("c2", "77");
    // Its tabs closed, the chat that filled holds nothing back.
    fake.event("tab.closed", { session: hub.sessionOf("c2")!.id, tab: "88" });
    fake.answers.set("tabs.list", () => ({ ok: true, result: { tabs: [{ id: "88", url: "https://github.com/", title: "GitHub" }] } }));
    await chrome.useTab("c2", "88");
  });

  it("keeps another conversation's tab from a chat while the owner has the Chrome", async () => {
    const { chrome, fake, hub } = await started();
    hub.end("c1");
    fake.answers.set("tabs.list", () => ({ ok: true, result: { tabs: [{ id: "88", url: "https://shop.example/", title: "Shop" }] } }));
    await hub.begin({ conversation: "c2", device: hub.find(fake.id)!, task: "t", requester: "r", minutes: 5 });
    const session = hub.sessionOf("c2")!.id;
    fake.event("session.paused", { session, reason: "owner" });
    await flush();
    await expect(chrome.useTab("c2", "88")).rejects.toThrow(/the owner has the Chrome/);
    fake.event("session.resumed", { session });
    await flush();
    await chrome.useTab("c2", "88");
  });

  it("pictures a page of no credential site as it always has", async () => {
    const { chrome, fake } = await started();
    fake.answers.set("tab.origins", () => ({ ok: true, result: { origins: ["https://shop.example"] } }));
    fake.answers.set("cdp.send", (p) =>
      p["method"] === "Page.getFrameTree" ? { ok: true, result: { frameTree: { frame: { id: "F", securityOrigin: "https://shop.example" } } } } : p["method"] === "Page.captureScreenshot" ? { ok: true, result: { data: "SU1H" } } : { ok: true, result: {} },
    );
    expect(await chrome.picture("c1", 1024)).toBe("SU1H");
    expect(fake.calls.some((c) => c.method === "secret.picture")).toBe(false);
  });
});
